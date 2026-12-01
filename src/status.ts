// A nap állapota: elvárt hűtőmérések (nyitás, zárás), újramérések, nyitott eltérések.
import type { Env, EquipmentRow, ShiftRow, UnitRow } from "./types";
import { addDays, hoursFor, localParts, nextOpening, type DayOverrides, type OpeningHours } from "./time";

export async function closedDaysFor(env: Env, unitId: string, from: string, to: string): Promise<Set<string>> {
  const { results } = await env.DB.prepare("SELECT day FROM unit_closures WHERE unit_id = ? AND day BETWEEN ? AND ?")
    .bind(unitId, from, to)
    .all<{ day: string }>();
  return new Set(results.map((r) => r.day));
}

/** Rendkívüli zárva tartás és nyitvatartás az időszakra. */
export async function dayOverridesFor(env: Env, unitId: string, from: string, to: string): Promise<DayOverrides> {
  const [closed, extra] = await Promise.all([
    closedDaysFor(env, unitId, from, to),
    env.DB.prepare("SELECT day, open_time, close_time FROM unit_extra_openings WHERE unit_id = ? AND day BETWEEN ? AND ?")
      .bind(unitId, from, to)
      .all<{ day: string; open_time: string; close_time: string }>(),
  ]);
  return { closed, extra: new Map(extra.results.map((r) => [r.day, [r.open_time, r.close_time] as [string, string]])) };
}

export function openingHours(unit: UnitRow): OpeningHours {
  try {
    return JSON.parse(unit.opening_hours);
  } catch {
    return {};
  }
}

export interface SlotStatus {
  done: boolean;
  /** "vár" = még nem esedékes, "esedékes", "késik" */
  state: "kesz" | "var" | "esedekes" | "kesik";
  measurementId: string | null;
  value: number | null;
  status: string | null;
}

export interface EquipmentDayStatus {
  equipment: EquipmentRow;
  nyitas: SlotStatus;
  zaras: SlotStatus;
  recheck: { dueAt: string; overdue: boolean; measurementId: string } | null;
}

export interface DayStatus {
  day: string;
  open: boolean;
  /** Rendkívüli nyitvatartás a napra (pl. rendezvény), az okkal. */
  extraOpening: { reason: string | null } | null;
  openAt: string | null;
  closeAt: string | null;
  equipment: EquipmentDayStatus[];
  openDeviations: number;
}

/** A nyitási mérés a nyitás után 1 órával késik; a zárási a zárás után. Esedékes: nyitáskor, illetve zárás előtt 1 órával. */
const NYITAS_LATE_MIN = 60;
const ZARAS_DUE_BEFORE_MIN = 60;

interface MeasRow {
  id: string;
  equipment_id: string;
  slot: string;
  value_c: number;
  status: string;
  recheck_due_at: string | null;
  measured_at: string;
  corrects_id: string | null;
}

export async function dayStatus(env: Env, unit: UnitRow, now = new Date(), areas?: ("konyha" | "pult")[]): Promise<DayStatus> {
  const tz = unit.timezone;
  const day = localParts(now, tz).day;
  const overrides = await dayOverridesFor(env, unit.id, day, day);
  const hours = hoursFor(day, openingHours(unit), tz, overrides);

  let eq = (
    await env.DB.prepare("SELECT * FROM equipment WHERE unit_id = ? AND active = 1 ORDER BY sort, code").bind(unit.id).all<EquipmentRow>()
  ).results;
  if (areas) eq = eq.filter((e) => areas.includes(e.area));

  // A helyi nap méréseit a nap határai alapján kérjük le (nyitás előtt 3 órától zárás után 4 óráig).
  const from = hours ? new Date(hours.open.getTime() - 3 * 3600_000) : new Date(now.getTime() - 24 * 3600_000);
  const to = hours ? new Date(hours.close.getTime() + 4 * 3600_000) : now;
  const meas = (
    await env.DB.prepare(
      `SELECT m.id, m.equipment_id, m.slot, m.value_c, m.status, m.recheck_due_at, m.measured_at, m.corrects_id
       FROM measurements m
       WHERE m.unit_id = ? AND m.measured_at BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM measurements c WHERE c.corrects_id = m.id)
       ORDER BY m.measured_at`,
    )
      .bind(unit.id, from.toISOString(), to.toISOString())
      .all<MeasRow>()
  ).results;

  const nowMs = now.getTime();
  const slotState = (slot: "nyitas" | "zaras", m: MeasRow | undefined): SlotStatus => {
    if (m) return { done: true, state: "kesz", measurementId: m.id, value: m.value_c, status: m.status };
    let state: SlotStatus["state"] = "var";
    if (hours) {
      if (slot === "nyitas") {
        if (nowMs >= hours.open.getTime() + NYITAS_LATE_MIN * 60_000) state = "kesik";
        else if (nowMs >= hours.open.getTime() - 60 * 60_000) state = "esedekes";
      } else {
        if (nowMs > hours.close.getTime()) state = "kesik";
        else if (nowMs >= hours.close.getTime() - ZARAS_DUE_BEFORE_MIN * 60_000) state = "esedekes";
      }
    }
    return { done: false, state, measurementId: null, value: null, status: null };
  };

  const equipment = eq.map((e) => {
    const mine = meas.filter((m) => m.equipment_id === e.id);
    const last = mine[mine.length - 1];
    // Újramérés: a legutóbbi mérés kért újramérést, és azóta nem mértek.
    const recheck =
      last && last.recheck_due_at
        ? { dueAt: last.recheck_due_at, overdue: Date.parse(last.recheck_due_at) < nowMs, measurementId: last.id }
        : null;
    return {
      equipment: e,
      nyitas: slotState("nyitas", mine.find((m) => m.slot === "nyitas")),
      zaras: slotState("zaras", [...mine].reverse().find((m) => m.slot === "zaras")),
      recheck,
    };
  });

  const dev = await env.DB.prepare("SELECT COUNT(*) AS n FROM deviations WHERE unit_id = ? AND status = 'nyitott'")
    .bind(unit.id)
    .first<{ n: number }>();

  return {
    day,
    open: !!hours,
    extraOpening: overrides.extra.has(day) && !overrides.closed.has(day) ? { reason: await extraReason(env, unit.id, day) } : null,
    openAt: hours?.open.toISOString() ?? null,
    closeAt: hours?.close.toISOString() ?? null,
    equipment,
    openDeviations: dev?.n ?? 0,
  };
}

/**
 * Lezáratlan-e a műszak: nyitva van, és a kezdés napját követő első nyitás már elmúlt (2.3 pont 5.).
 */
export async function isUnclosed(env: Env, unit: UnitRow, shift: ShiftRow, now = new Date()): Promise<boolean> {
  if (shift.status !== "nyitott") return false;
  const tz = unit.timezone;
  const startDay = localParts(new Date(shift.started_at), tz).day;
  // A keresés 14 napra előre néz, ezért a rendkívüli napokat is addig töltjük be.
  const overrides = await dayOverridesFor(env, unit.id, startDay, addDays(startDay, 15));
  const next = nextOpening(startDay, openingHours(unit), tz, overrides);
  if (next) return now >= next;
  return now.getTime() - Date.parse(shift.started_at) > 24 * 3600_000;
}

async function extraReason(env: Env, unitId: string, day: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT reason FROM unit_extra_openings WHERE unit_id = ? AND day = ?").bind(unitId, day).first<{ reason: string | null }>();
  return r?.reason ?? null;
}
