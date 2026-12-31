// Beosztás (4.6): műszakhelyek, alapidők a nyitvatartásból, ellenőrzések, közzétételi pillanatkép.
import type { Env, UnitRow, WorkRole } from "./types";
import { addDays, hoursFor, localParts, weekdayOf, zonedToUtc, type DayOverrides, type OpeningHours } from "./time";

/** Legkevesebb pihenőidő két műszak között (Mt. 104. §: 11 óra). */
export const REST_HOURS = 11;

export interface SlotRow {
  id: string;
  unit_id: string;
  day: string;
  role: WorkRole;
  start_time: string;
  end_time: string;
  user_id: string | null;
  note: string | null;
  missed_alert_at: string | null;
}

export interface SnapSlot {
  id: string;
  day: string;
  role: WorkRole;
  start: string;
  end: string;
  userId: string | null;
  note: string | null;
}

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function weekStartOf(day: string): string {
  return addDays(day, 1 - weekdayOf(day));
}

export function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

/** A műszakhely időtartama UTC-ben; ha a vég nem későbbi a kezdésnél, másnapra nyúlik. */
export function slotSpan(s: { day: string; start_time?: string; end_time?: string; start?: string; end?: string }, tz: string): { start: Date; end: Date } {
  const st = s.start_time ?? s.start!;
  const en = s.end_time ?? s.end!;
  const start = zonedToUtc(s.day, st, tz);
  let end = zonedToUtc(s.day, en, tz);
  if (end <= start) end = zonedToUtc(addDays(s.day, 1), en, tz);
  return { start, end };
}

export function slotHours(s: Parameters<typeof slotSpan>[0], tz: string): number {
  const { start, end } = slotSpan(s, tz);
  return (end.getTime() - start.getTime()) / 3600_000;
}

/** Alapértelmezett kezdés és vég: a nyitás előtt szerepenként (pultos 30, szakács 60 perc), vég a záráskor. */
export function defaultTimes(
  day: string,
  role: WorkRole,
  hours: OpeningHours,
  tz: string,
  overrides: DayOverrides,
  offsets: { pult: number; konyha: number },
): { start: string; end: string } | null {
  const h = hoursFor(day, hours, tz, overrides);
  if (!h) return null;
  const off = role === "pultos" ? offsets.pult : offsets.konyha;
  return { start: localParts(new Date(h.open.getTime() - off * 60_000), tz).time, end: localParts(h.close, tz).time };
}

export interface Warning {
  kind: "ures" | "dupla" | "piheno" | "szerep" | "elerhetoseg" | "szabadsag";
  day: string;
  slotIds: string[];
  text: string;
}

/**
 * Ellenőrzések a heti beosztásra: üres műszakhely, kétszer beosztott személy (átfedés vagy egy napon kétszer),
 * kevés pihenőidő, nem engedélyezett szerep. A szomszédos napok műszakhelyei a pihenőidőhöz kellenek (context).
 */
export function checkWeek(
  slots: SlotRow[],
  context: SlotRow[],
  tz: string,
  people: Map<string, { name: string; workRoles: WorkRole[] }>,
): Warning[] {
  const out: Warning[] = [];
  const name = (id: string) => people.get(id)?.name ?? "ismeretlen";
  for (const s of slots) {
    if (!s.user_id) out.push({ kind: "ures", day: s.day, slotIds: [s.id], text: `Üres műszakhely: ${s.day}, ${s.role === "pultos" ? "pultos" : "szakács"} ${s.start_time}–${s.end_time}` });
    else if (people.has(s.user_id) && !people.get(s.user_id)!.workRoles.includes(s.role))
      out.push({ kind: "szerep", day: s.day, slotIds: [s.id], text: `${name(s.user_id)} nem dolgozhat ${s.role === "pultos" ? "pultosként" : "szakácsként"} (${s.day}).` });
  }
  const weekIds = new Set(slots.map((s) => s.id));
  const all = [...slots, ...context.filter((c) => !weekIds.has(c.id))].filter((s) => s.user_id);
  const byUser = new Map<string, { s: SlotRow; start: number; end: number }[]>();
  for (const s of all) {
    const sp = slotSpan(s, tz);
    byUser.set(s.user_id!, [...(byUser.get(s.user_id!) ?? []), { s, start: sp.start.getTime(), end: sp.end.getTime() }]);
  }
  for (const [uid, list] of byUser) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      if (!weekIds.has(prev.s.id) && !weekIds.has(cur.s.id)) continue;
      if (cur.start < prev.end || cur.s.day === prev.s.day) {
        out.push({ kind: "dupla", day: cur.s.day, slotIds: [prev.s.id, cur.s.id], text: `${name(uid)} kétszer szerepel: ${prev.s.day} ${prev.s.start_time} és ${cur.s.day} ${cur.s.start_time}.` });
      } else if (cur.start - prev.end < REST_HOURS * 3600_000) {
        const h = Math.round(((cur.start - prev.end) / 3600_000) * 10) / 10;
        out.push({
          kind: "piheno",
          day: cur.s.day,
          slotIds: [prev.s.id, cur.s.id],
          text: `${name(uid)}: csak ${String(h).replace(".", ",")} óra pihenő ${prev.s.day} ${prev.s.end_time} és ${cur.s.day} ${cur.s.start_time} között (legalább ${REST_HOURS} óra kell).`,
        });
      }
    }
  }
  return out;
}

export function toSnap(s: SlotRow): SnapSlot {
  return { id: s.id, day: s.day, role: s.role, start: s.start_time, end: s.end_time, userId: s.user_id, note: s.note };
}

/** Egy személy műszakjai a pillanatképben, összehasonlítható formában. */
export function userKey(snap: SnapSlot[], userId: string): string {
  return snap
    .filter((s) => s.userId === userId)
    .map((s) => `${s.day} ${s.start}-${s.end} ${s.role} ${s.note ?? ""}`)
    .sort()
    .join("|");
}

/** Kiket érint a változás két pillanatkép között (első közzétételnél mindenki, aki szerepel). */
export function affectedUsers(oldSnap: SnapSlot[] | null, newSnap: SnapSlot[]): string[] {
  const ids = new Set<string>();
  for (const s of [...(oldSnap ?? []), ...newSnap]) if (s.userId) ids.add(s.userId);
  return [...ids].filter((u) => !oldSnap || userKey(oldSnap, u) !== userKey(newSnap, u));
}

/** A műszakhely változása a közzétett állapothoz képest. */
export function slotChange(s: SlotRow, snap: SnapSlot[] | null): "uj" | "modositott" | null {
  if (!snap) return null;
  const o = snap.find((x) => x.id === s.id);
  if (!o) return "uj";
  return o.day !== s.day || o.role !== s.role || o.start !== s.start_time || o.end !== s.end_time || o.userId !== s.user_id || (o.note ?? null) !== (s.note ?? null)
    ? "modositott"
    : null;
}

export async function slotsBetween(env: Env, unitId: string, from: string, to: string): Promise<SlotRow[]> {
  return (
    await env.DB.prepare("SELECT * FROM roster_slots WHERE unit_id = ? AND day BETWEEN ? AND ? ORDER BY day, role, start_time")
      .bind(unitId, from, to)
      .all<SlotRow>()
  ).results;
}

export interface WeekRow {
  unit_id: string;
  week_start: string;
  version: number;
  published_at: string | null;
  published_by: string | null;
  snapshot: string | null;
}

export async function weekRow(env: Env, unitId: string, weekStart: string): Promise<WeekRow | null> {
  return env.DB.prepare("SELECT * FROM roster_weeks WHERE unit_id = ? AND week_start = ?").bind(unitId, weekStart).first<WeekRow>();
}

export function parseSnap(w: WeekRow | null): SnapSlot[] | null {
  if (!w?.snapshot) return null;
  try {
    return JSON.parse(w.snapshot) as SnapSlot[];
  } catch {
    return null;
  }
}

/** A személy mai (közzétett) műszakhelye a megadott időponthoz legközelebb, a műszakkezdés ajánlásához. */
export async function myScheduledSlot(env: Env, unit: UnitRow, userId: string, now = new Date()): Promise<SnapSlot | null> {
  const tz = unit.timezone;
  const today = localParts(now, tz).day;
  const days = [addDays(today, -1), today];
  const weeks = [...new Set(days.map(weekStartOf))];
  const cands: SnapSlot[] = [];
  for (const w of weeks) {
    const snap = parseSnap(await weekRow(env, unit.id, w));
    if (snap) cands.push(...snap.filter((s) => s.userId === userId && days.includes(s.day)));
  }
  let best: SnapSlot | null = null;
  let bestDist = Infinity;
  for (const s of cands) {
    const sp = slotSpan(s, tz);
    // A műszak előtt 3 órától a végéig számít „mostaninak”.
    if (now.getTime() < sp.start.getTime() - 3 * 3600_000 || now.getTime() > sp.end.getTime()) continue;
    const d = Math.abs(now.getTime() - sp.start.getTime());
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

/** Van-e közzétett beosztás a nap hetére (beugrás-jelölés csak akkor értelmes). */
export async function weekPublished(env: Env, unitId: string, day: string): Promise<boolean> {
  return !!(await weekRow(env, unitId, weekStartOf(day)))?.published_at;
}

export function weekLabel(weekStart: string): string {
  const end = addDays(weekStart, 6);
  const f = (d: string) => `${Number(d.slice(5, 7))}. ${Number(d.slice(8, 10))}.`;
  return `${weekStart.slice(0, 4)}. ${f(weekStart)}–${f(end)}`;
}

export const DAY_NAMES = ["", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"];
