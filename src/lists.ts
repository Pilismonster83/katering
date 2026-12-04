// 2. ütem: ellenőrző listák és a kiszolgáló által előállított, időben megjelenő feladatok (2.3 pont 3., 4.2 pont).
// A feladatokat nem tároljuk előre: minden lekérdezéskor az idő, a nyitvatartás és az elvégzett bejegyzések alapján
// számoljuk, így akkor is megjelennek, ha a telefon közben ki volt kapcsolva.
import type { Env, UnitRow } from "./types";
import { dayStatus, dayOverridesFor, openingHours, type DayStatus } from "./status";
import { addDays, hoursFor, localParts, periodKey, periodLastDay, weekdayOf, zonedToUtc, type DayHours, type Schedule } from "./time";

export type Area = "pult" | "konyha";
export type ChecklistKind = "nyitas" | "zaras" | "mosdo" | "sorcsap" | "takaritas";

export const KIND_LABELS: Record<ChecklistKind, string> = {
  nyitas: "Nyitás",
  zaras: "Zárás",
  mosdo: "Mosdó-ellenőrzés",
  sorcsap: "Sörcsap-mosás",
  takaritas: "Takarítás",
};

export interface ChecklistRow {
  id: string;
  unit_id: string;
  code: string;
  kind: ChecklistKind;
  area: Area;
  name: string;
  schedule: Schedule;
  weekdays: string | null;
  anchor: "nyitas" | "zaras" | "napkozben";
  needs_checker: number;
  item_notes: number;
  sort: number;
  active: number;
}

export interface ChecklistItemRow {
  id: string;
  checklist_id: string;
  text: string;
  sort: number;
  weekdays: string | null;
  link: "hutonaplo" | null;
  active: number;
}

export interface RunRow {
  id: string;
  unit_id: string;
  checklist_id: string;
  period: string;
  trigger: string | null;
  shift_id: string | null;
  started_by: string;
  started_at: string;
  status: "folyamatban" | "kesz";
  completed_by: string | null;
  completed_at: string | null;
  note: string | null;
  checked_by: string | null;
  checked_at: string | null;
}

export interface RunItemRow {
  run_id: string;
  item_id: string;
  sort: number;
  text: string;
  link: string | null;
  done: number;
  done_by: string | null;
  done_at: string | null;
  note: string | null;
}

export type TaskState = "kesz" | "var" | "esedekes" | "kesik";

export interface Task {
  key: string;
  type: "hutomeres" | "ujrameres" | "lista" | "ellenorzes";
  area: Area;
  title: string;
  detail: string | null;
  dueAt: string | null;
  lateAt: string | null;
  state: TaskState;
  /** Napi feladat-e (műszakzáráskor számít); a heti/havi/éves takarítás csak késéskor. */
  daily: boolean;
  checklistId?: string;
  period?: string;
  trigger?: string | null;
  runId?: string | null;
  completedBy?: string | null;
  slot?: "nyitas" | "zaras";
  equipmentId?: string;
  progress?: { done: number; total: number };
}

export function parseWeekdays(s: string | null): number[] | null {
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x) && x >= 1 && x <= 7) : null;
  } catch {
    return null;
  }
}

/** Kezdési idő a nyitás előtt szerepenként (Beállítások; alapértelmezés: pultos 30, szakács 60 perc). */
export async function startOffsets(env: Env, unitId: string): Promise<Record<Area, number>> {
  const { results } = await env.DB.prepare(
    "SELECT key, value FROM settings WHERE unit_id = ? AND key IN ('pultos_kezdes_perc_nyitas_elott', 'szakacs_kezdes_perc_nyitas_elott')",
  )
    .bind(unitId)
    .all<{ key: string; value: string }>();
  const m = Object.fromEntries(results.map((r) => [r.key, Number(JSON.parse(r.value))]));
  return { pult: m.pultos_kezdes_perc_nyitas_elott ?? 30, konyha: m.szakacs_kezdes_perc_nyitas_elott ?? 60 };
}

const MIN = 60_000;
const STATE_ORDER: Record<TaskState, number> = { kesik: 0, esedekes: 1, var: 2, kesz: 3 };

function stateFor(now: number, due: Date | null, late: Date | null, done: boolean): TaskState {
  if (done) return "kesz";
  if (late && now >= late.getTime()) return "kesik";
  if (!due || now >= due.getTime()) return "esedekes";
  return "var";
}

/** Napi lista esedékessége a nyitvatartáshoz képest. */
export function listWindow(cl: Pick<ChecklistRow, "anchor" | "area">, hours: DayHours, offsets: Record<Area, number>): { due: Date; late: Date } {
  const open = hours.open.getTime();
  const close = hours.close.getTime();
  if (cl.anchor === "nyitas") return { due: new Date(open - offsets[cl.area] * MIN), late: new Date(open + 60 * MIN) };
  if (cl.anchor === "zaras") return { due: new Date(close - 60 * MIN), late: new Date(close + 60 * MIN) };
  return { due: new Date(open), late: new Date(Math.max(open + 60 * MIN, close - 60 * MIN)) };
}

/** A hűtőnaplóhoz kötött listatétel teljesül-e: az adott terület összes berendezésének megvan a nyitási/zárási mérése. */
export function fridgeSlotDone(st: DayStatus, area: Area, slot: "nyitas" | "zaras"): boolean {
  const eq = st.equipment.filter((e) => e.equipment.area === area);
  return eq.every((e) => e[slot].done);
}

export function linkedSlot(kind: ChecklistKind): "nyitas" | "zaras" {
  return kind === "zaras" ? "zaras" : "nyitas";
}

export interface TaskBoard {
  day: string;
  open: boolean;
  openAt: string | null;
  closeAt: string | null;
  extraOpening: DayStatus["extraOpening"];
  fridge: DayStatus;
  tasks: Task[];
  sorcsapWeek: { done: number; needed: number };
}

/** A nap feladatai a megadott területekre. */
export async function computeTasks(env: Env, unit: UnitRow, now: Date, areas: Area[]): Promise<TaskBoard> {
  const tz = unit.timezone;
  const day = localParts(now, tz).day;
  const nowMs = now.getTime();
  const fridge = await dayStatus(env, unit, now, areas);
  const overrides = await dayOverridesFor(env, unit.id, day, day);
  const hours = hoursFor(day, openingHours(unit), tz, overrides);
  const offsets = await startOffsets(env, unit.id);
  const tasks: Task[] = [];

  // --- Hűtők: nyitási és zárási mérés területenként, újramérések ---
  for (const area of areas) {
    const eq = fridge.equipment.filter((e) => e.equipment.area === area);
    if (!eq.length) continue;
    if (hours) {
      for (const slot of ["nyitas", "zaras"] as const) {
        const done = eq.filter((e) => e[slot].done).length;
        const worst = eq
          .filter((e) => !e[slot].done)
          .map((e) => e[slot].state)
          .sort((a, b) => STATE_ORDER[a] - STATE_ORDER[b])[0];
        const w = listWindow({ anchor: slot, area }, hours, offsets);
        tasks.push({
          key: `huto:${area}:${slot}`,
          type: "hutomeres",
          area,
          title: slot === "nyitas" ? "Hűtők nyitási mérése" : "Hűtők zárási mérése",
          detail: `${done}/${eq.length} berendezés`,
          dueAt: (slot === "nyitas" ? new Date(hours.open.getTime() - 60 * MIN) : w.due).toISOString(),
          lateAt: (slot === "nyitas" ? new Date(hours.open.getTime() + 60 * MIN) : hours.close).toISOString(),
          state: done === eq.length ? "kesz" : (worst ?? "var"),
          daily: true,
          slot,
          progress: { done, total: eq.length },
        });
      }
    }
    for (const e of eq) {
      if (!e.recheck) continue;
      tasks.push({
        key: `ujrameres:${e.equipment.id}`,
        type: "ujrameres",
        area,
        title: `${e.equipment.code} újramérése`,
        detail: e.equipment.name,
        dueAt: e.recheck.dueAt,
        lateAt: e.recheck.dueAt,
        state: e.recheck.overdue ? "kesik" : nowMs >= Date.parse(e.recheck.dueAt) - 10 * MIN ? "esedekes" : "var",
        daily: true,
        equipmentId: e.equipment.id,
      });
    }
  }

  // --- Ellenőrző listák ---
  const lists = (
    await env.DB.prepare("SELECT * FROM checklists WHERE unit_id = ? AND active = 1 ORDER BY sort, name").bind(unit.id).all<ChecklistRow>()
  ).results.filter((l) => areas.includes(l.area));
  const weekday = weekdayOf(day);
  const periods = [...new Set([day, periodKey("heti", day), periodKey("havi", day), periodKey("eves", day)])];
  const runs = lists.length
    ? (
        await env.DB.prepare(
          `SELECT r.*, (SELECT COUNT(*) FROM checklist_run_items i WHERE i.run_id = r.id) AS total,
                  (SELECT COUNT(*) FROM checklist_run_items i WHERE i.run_id = r.id AND i.done = 1) AS done_n
           FROM checklist_runs r WHERE r.unit_id = ? AND r.period IN (${periods.map(() => "?").join(",")}) ORDER BY r.started_at`,
        )
          .bind(unit.id, ...periods)
          .all<RunRow & { total: number; done_n: number }>()
      ).results
    : [];
  const runsOf = (listId: string, period: string, trigger: string | null = null) =>
    runs.filter((r) => r.checklist_id === listId && r.period === period && (r.trigger ?? null) === trigger);
  const pickRun = (rs: (RunRow & { total: number; done_n: number })[]) => rs.find((r) => r.status === "folyamatban") ?? rs[rs.length - 1] ?? null;
  const progressOf = (cl: ChecklistRow, r: (RunRow & { total: number; done_n: number }) | null) => {
    if (!r) return undefined;
    // A hűtőnaplóhoz kötött tétel a mérésekből teljesül.
    return { done: r.done_n, total: r.total };
  };

  for (const cl of lists) {
    if (cl.schedule === "napi") {
      const wds = parseWeekdays(cl.weekdays);
      if (!hours || (wds && !wds.includes(weekday))) continue;
      const rs = runsOf(cl.id, day);
      const run = pickRun(rs);
      const done = rs.some((r) => r.status === "kesz");
      const w = listWindow(cl, hours, offsets);
      tasks.push({
        key: `lista:${cl.id}:${day}`,
        type: "lista",
        area: cl.area,
        title: cl.name,
        detail: null,
        dueAt: w.due.toISOString(),
        lateAt: w.late.toISOString(),
        state: stateFor(nowMs, w.due, w.late, done),
        daily: true,
        checklistId: cl.id,
        period: day,
        trigger: null,
        runId: run?.id ?? null,
        completedBy: done ? (rs.find((r) => r.status === "kesz")?.completed_by ?? null) : null,
        progress: progressOf(cl, run),
      });
    } else {
      const period = periodKey(cl.schedule, day);
      const rs = runsOf(cl.id, period);
      const run = pickRun(rs);
      const done = rs.some((r) => r.status === "kesz");
      const last = periodLastDay(cl.schedule, day);
      const lateAt = zonedToUtc(addDays(last, 1), "00:00", tz);
      tasks.push({
        key: `lista:${cl.id}:${period}`,
        type: "lista",
        area: cl.area,
        title: cl.name,
        detail: { heti: "ezen a héten", havi: "ebben a hónapban", eves: "ebben az évben" }[cl.schedule as "heti" | "havi" | "eves"],
        dueAt: null,
        lateAt: lateAt.toISOString(),
        state: done ? "kesz" : day === last ? "kesik" : "esedekes",
        daily: false,
        checklistId: cl.id,
        period,
        trigger: null,
        runId: run?.id ?? null,
        progress: progressOf(cl, run),
      });
    }
    // Takarítás: a végzőtől különböző személy ellenőrzi.
    if (cl.needs_checker) {
      for (const r of runs.filter((x) => x.checklist_id === cl.id && x.status === "kesz" && !x.checked_by)) {
        tasks.push({
          key: `ellenorzes:${r.id}`,
          type: "ellenorzes",
          area: cl.area,
          title: `${cl.name} – ellenőrzés`,
          detail: "a végzőtől különböző személy igazolja",
          dueAt: r.completed_at,
          lateAt: null,
          state: "esedekes",
          daily: false,
          checklistId: cl.id,
          period: r.period,
          runId: r.id,
          completedBy: r.completed_by,
        });
      }
    }
  }

  // --- Sörcsap: hordócsere után, és hetente legalább kétszer ---
  const sorcsap = lists.find((l) => l.kind === "sorcsap");
  const weekStart = addDays(day, 1 - weekday);
  const weekStartUtc = zonedToUtc(weekStart, "00:00", tz).toISOString();
  let sorcsapWeek = { done: 0, needed: 2 };
  if (sorcsap) {
    const doneRuns = (
      await env.DB.prepare(
        "SELECT completed_at FROM checklist_runs WHERE unit_id = ? AND checklist_id = ? AND status = 'kesz' AND completed_at >= ? ORDER BY completed_at",
      )
        .bind(unit.id, sorcsap.id, zonedToUtc(addDays(day, -7), "00:00", tz).toISOString())
        .all<{ completed_at: string }>()
    ).results;
    sorcsapWeek = { done: doneRuns.filter((r) => r.completed_at >= weekStartUtc).length, needed: 2 };
    // Hordócsere: ha utána még nem volt kész sörcsap-mosás.
    const keg = await env.DB.prepare("SELECT * FROM keg_changes WHERE unit_id = ? AND at >= ? ORDER BY at DESC LIMIT 1")
      .bind(unit.id, zonedToUtc(addDays(day, -7), "00:00", tz).toISOString())
      .first<{ id: string; at: string; note: string | null }>();
    if (keg && !doneRuns.some((r) => r.completed_at >= keg.at)) {
      const rs = (
        await env.DB.prepare("SELECT * FROM checklist_runs WHERE unit_id = ? AND checklist_id = ? AND trigger = ? ORDER BY started_at")
          .bind(unit.id, sorcsap.id, `hordo:${keg.id}`)
          .all<RunRow>()
      ).results;
      const run = rs.find((r) => r.status === "folyamatban") ?? null;
      const late = new Date(Math.max(Date.parse(keg.at) + 2 * 3600_000, hours ? hours.close.getTime() : 0));
      tasks.push({
        key: `lista:${sorcsap.id}:hordo:${keg.id}`,
        type: "lista",
        area: sorcsap.area,
        title: "Sörcsap-mosás hordócsere után",
        detail: `hordócsere: ${localParts(new Date(keg.at), tz).time}${keg.note ? " · " + keg.note : ""}`,
        dueAt: keg.at,
        lateAt: late.toISOString(),
        state: stateFor(nowMs, new Date(keg.at), late, false),
        daily: true,
        checklistId: sorcsap.id,
        period: localParts(new Date(keg.at), tz).day,
        trigger: `hordo:${keg.id}`,
        runId: run?.id ?? null,
      });
    }
    // Heti legalább két mosás: péntektől jelez, ha még nincs meg (a szerdai rendes mosás nem duplázódik).
    const hasDailyTask = tasks.some((t) => t.checklistId === sorcsap.id && t.period === day && t.daily && !t.trigger);
    if (hours && weekday >= 5 && sorcsapWeek.done < 2 && !hasDailyTask) {
      const rs = runsOf(sorcsap.id, day, "heti");
      const run = pickRun(rs);
      const done = rs.some((r) => r.status === "kesz");
      tasks.push({
        key: `lista:${sorcsap.id}:${day}:heti`,
        type: "lista",
        area: sorcsap.area,
        title: "Sörcsap-mosás (heti legalább kétszer)",
        detail: `ezen a héten eddig ${sorcsapWeek.done}×`,
        dueAt: hours.open.toISOString(),
        lateAt: weekday === 7 ? hours.close.toISOString() : null,
        state: done ? "kesz" : weekday === 7 && nowMs >= hours.close.getTime() ? "kesik" : "esedekes",
        daily: weekday === 7,
        checklistId: sorcsap.id,
        period: day,
        trigger: "heti",
        runId: run?.id ?? null,
      });
    }
  }

  tasks.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  return {
    day,
    open: !!hours,
    openAt: hours?.open.toISOString() ?? null,
    closeAt: hours?.close.toISOString() ?? null,
    extraOpening: fridge.extraOpening,
    fridge,
    tasks,
    sorcsapWeek,
  };
}

/** Műszakzáráskor el nem végzett feladatok: a mai napi feladatok, újramérések, és a késésben lévő ismétlődők. */
export function unfinishedForShift(board: TaskBoard): string[] {
  return board.tasks
    .filter((t) => t.state !== "kesz" && t.type !== "ellenorzes" && (t.daily || t.state === "kesik"))
    .map((t) => `${t.title}${t.detail ? ` (${t.detail})` : ""}`);
}
