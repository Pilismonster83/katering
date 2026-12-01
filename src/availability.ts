// 11. ütem: elérhetőség, szabadság, cserekérés (4.6 „Későbbre”). Tiszta függvények.
import { weekdayOf } from "./time";
import { HHMM, DAY, type Warning } from "./roster";

export interface AvailRow {
  id: string;
  user_id: string;
  day: string | null;
  weekday: number | null;
  from_time: string | null;
  to_time: string | null;
  note: string | null;
}

export interface LeaveRow {
  id: string;
  user_id: string;
  from_day: string;
  to_day: string;
  status: "kert" | "jovahagyva" | "elutasitva" | "visszavonva";
}

export const WEEKDAY_NAMES = ["", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"];

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Percekben [kezdés, vég); ha a vég nem későbbi, másnapra nyúlik. */
function span(from: string, to: string): [number, number] {
  const a = mins(from);
  let b = mins(to);
  if (b <= a) b += 24 * 60;
  return [a, b];
}

/** Érvényes-e az elérhetőségi bejegyzés az adott napra, és ütközik-e a műszak időtartamával. */
export function availConflict(av: Pick<AvailRow, "day" | "weekday" | "from_time" | "to_time">, slot: { day: string; start: string; end: string }): boolean {
  if (av.day ? av.day !== slot.day : av.weekday !== weekdayOf(slot.day)) return false;
  if (!av.from_time || !av.to_time) return true;
  const [s0, s1] = span(slot.start, slot.end);
  const [a0, a1] = span(av.from_time, av.to_time);
  return s0 < a1 && a0 < s1;
}

export function availText(av: Pick<AvailRow, "day" | "weekday" | "from_time" | "to_time">): string {
  const when = av.day ? av.day : `minden ${WEEKDAY_NAMES[av.weekday ?? 0]}`;
  return `${when}, ${av.from_time && av.to_time ? `${av.from_time}–${av.to_time}` : "egész nap"}`;
}

/** Figyelmeztetés a beosztásban: valaki olyankor van beosztva, amikor jelezte, hogy nem ér rá, vagy szabadságon van. */
export function availabilityWarnings(
  slots: { id: string; day: string; start_time: string; end_time: string; user_id: string | null }[],
  avail: AvailRow[],
  leaves: LeaveRow[],
  name: (id: string) => string,
): Warning[] {
  const out: Warning[] = [];
  for (const s of slots) {
    if (!s.user_id) continue;
    const lv = leaves.find((l) => l.user_id === s.user_id && (l.status === "jovahagyva" || l.status === "kert") && l.from_day <= s.day && s.day <= l.to_day);
    if (lv)
      out.push({
        kind: "szabadsag",
        day: s.day,
        slotIds: [s.id],
        text: `${name(s.user_id)} ${lv.status === "jovahagyva" ? "szabadságon van" : "szabadságot kért"} (${lv.from_day}–${lv.to_day}), de be van osztva: ${s.day} ${s.start_time}.`,
      });
    const av = avail.find((a) => a.user_id === s.user_id && availConflict(a, { day: s.day, start: s.start_time, end: s.end_time }));
    if (av)
      out.push({
        kind: "elerhetoseg",
        day: s.day,
        slotIds: [s.id],
        text: `${name(s.user_id)} jelezte, hogy nem ér rá (${availText(av)}${av.note ? `: ${av.note}` : ""}), de be van osztva: ${s.day} ${s.start_time}–${s.end_time}.`,
      });
  }
  return out;
}

/** Beküldött elérhetőségi bejegyzés ellenőrzése. */
export function cleanAvailability(b: { day?: unknown; weekday?: unknown; from?: unknown; to?: unknown; note?: unknown }, today: string):
  | { day: string | null; weekday: number | null; from: string | null; to: string | null; note: string | null }
  | { error: string } {
  const day = typeof b.day === "string" && b.day ? b.day : null;
  const weekday = b.weekday === undefined || b.weekday === null || b.weekday === "" ? null : Number(b.weekday);
  if ((day === null) === (weekday === null)) return { error: "Adj meg egy napot, vagy egy hét napját ismétlődőnek." };
  if (day !== null && (!DAY.test(day) || day < today)) return { error: "A nap mai vagy későbbi legyen." };
  if (weekday !== null && !(Number.isInteger(weekday) && weekday >= 1 && weekday <= 7)) return { error: "Érvénytelen nap." };
  const from = typeof b.from === "string" && b.from ? b.from : null;
  const to = typeof b.to === "string" && b.to ? b.to : null;
  if ((from === null) !== (to === null)) return { error: "Az időablakhoz kezdés és vég is kell (vagy egyik sem: egész nap)." };
  if (from && (!HHMM.test(from) || !HHMM.test(to!))) return { error: "Időpont: ÓÓ:PP." };
  if (from && from === to) return { error: "A kezdés és a vég nem lehet ugyanaz." };
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 300) || null : null;
  return { day, weekday, from, to, note };
}

export type SwapStatus = "nyitott" | "elfogadva" | "jovahagyva" | "elutasitva" | "visszavonva" | "lejart";

/** Ki mit tehet egy cserekéréssel. */
export function swapActions(
  r: { status: SwapStatus; from_user: string; to_user: string | null; slotDay: string; slotRole: string },
  me: { id: string; admin: boolean; workRoles: string[] },
  today: string,
): { accept: boolean; withdraw: boolean; decide: boolean } {
  const live = r.slotDay >= today;
  return {
    accept: live && r.status === "nyitott" && me.id !== r.from_user && (r.to_user ? r.to_user === me.id : me.workRoles.includes(r.slotRole)),
    withdraw: live && (r.status === "nyitott" || r.status === "elfogadva") && me.id === r.from_user,
    decide: live && r.status === "elfogadva" && me.admin,
  };
}
