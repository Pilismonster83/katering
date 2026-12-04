// Helyi idő (Europe/Budapest) számítások. Az időpontokat UTC-ben tároljuk,
// a "nap" és a nyitvatartás viszont helyi idő szerint értendő.

export type OpeningHours = Record<string, [string, string] | null>; // "1".."7" (hétfő..vasárnap)

export interface LocalParts {
  day: string; // YYYY-MM-DD
  time: string; // HH:MM
  weekday: number; // 1 = hétfő … 7 = vasárnap
}

export function localParts(date: Date, tz: string): LocalParts {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: wd };
}

/** Helyi nap + "HH:MM" → UTC Date, az adott időzóna aktuális eltolásával (nyári időszámítás is). */
export function zonedToUtc(day: string, hhmm: string, tz: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  // Első becslés UTC-ként, majd az eltolással korrigálunk (kétszer, hogy DST-váltásnál is pontos legyen).
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const lp = localParts(new Date(guess), tz);
    const [ly, lm, ld] = lp.day.split("-").map(Number);
    const [lh, lmin] = lp.time.split(":").map(Number);
    const asIfUtc = Date.UTC(ly, lm - 1, ld, lh, lmin);
    guess += Date.UTC(y, m - 1, d, hh, mm) - asIfUtc;
  }
  return new Date(guess);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function weekdayOf(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = vasárnap
  return wd === 0 ? 7 : wd;
}

export interface DayHours {
  open: Date;
  close: Date;
}

/** Rendkívüli zárva tartás és rendkívüli nyitvatartás napjai (helyi nap → nyitás, zárás). */
export interface DayOverrides {
  closed: ReadonlySet<string>;
  extra: ReadonlyMap<string, [string, string]>;
}

function asOverrides(o: ReadonlySet<string> | DayOverrides): DayOverrides {
  return o instanceof Set ? { closed: o, extra: new Map() } : (o as DayOverrides);
}

/**
 * Az adott helyi nap nyitvatartása UTC-ben, vagy null, ha zárva.
 * Sorrend: rendkívüli zárva tartás → rendkívüli nyitvatartás → heti nyitvatartás.
 * Ha a zárás éjfél utánra esik (pl. 01:00), a zárás a következő napra kerül.
 */
export function hoursFor(day: string, hours: OpeningHours, tz: string, overrides: ReadonlySet<string> | DayOverrides): DayHours | null {
  const o = asOverrides(overrides);
  if (o.closed.has(day)) return null;
  const h = o.extra.get(day) ?? hours[String(weekdayOf(day))];
  if (!h) return null;
  const open = zonedToUtc(day, h[0], tz);
  let close = zonedToUtc(day, h[1], tz);
  if (close <= open) close = zonedToUtc(addDays(day, 1), h[1], tz);
  return { open, close };
}

/** A `day` utáni első nyitvatartási nap nyitása (legfeljebb 14 napot keres). */
export function nextOpening(day: string, hours: OpeningHours, tz: string, closedDays: ReadonlySet<string> | DayOverrides): Date | null {
  for (let i = 1; i <= 14; i++) {
    const h = hoursFor(addDays(day, i), hours, tz, closedDays);
    if (h) return h.open;
  }
  return null;
}

/** Nyitási vagy zárási mérésnek számít-e: a nyitvatartási nap első fele nyitás, a második zárás. */
export function defaultSlot(now: Date, hours: DayHours | null): "nyitas" | "zaras" {
  if (!hours) return "nyitas";
  const mid = (hours.open.getTime() + hours.close.getTime()) / 2;
  return now.getTime() < mid ? "nyitas" : "zaras";
}

// --- Ismétlődő listák időszakai (2. ütem) ---

export type Schedule = "napi" | "heti" | "havi" | "eves";

/** ISO-hét kulcsa, pl. 2026-W49 (a hét hétfőn kezdődik). */
export function isoWeekKey(day: string): string {
  const d = new Date(day + "T12:00:00Z");
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd); // az adott hét csütörtöke dönti el az évet
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Az időszak kulcsa, amelybe a helyi nap esik. */
export function periodKey(schedule: Schedule, day: string): string {
  if (schedule === "heti") return isoWeekKey(day);
  if (schedule === "havi") return day.slice(0, 7);
  if (schedule === "eves") return day.slice(0, 4);
  return day;
}

/** Az időszak utolsó helyi napja (vasárnap, hónap vége, december 31.). */
export function periodLastDay(schedule: Schedule, day: string): string {
  if (schedule === "heti") return addDays(day, 7 - weekdayOf(day));
  if (schedule === "havi") {
    const [y, m] = day.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  if (schedule === "eves") return `${day.slice(0, 4)}-12-31`;
  return day;
}
