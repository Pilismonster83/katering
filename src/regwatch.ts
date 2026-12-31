// Jogszabályfigyelő: jogszabályok hatályos változatának követése a Nemzeti Jogszabálytárban (njt.jog.gov.hu),
// az MTB ONE jogszabályfigyelőjének mintájára. Itt a tiszta (tesztelhető) logika; a lekérdezés és a mentés a
// routes/regwatch.ts-ben van.

export const NJT = "https://njt.jog.gov.hu";

export const DOMAINS = [
  "Élelmiszer-higiénia",
  "Vendéglátás, üzlet",
  "NTAK, turizmus",
  "Pénztárgép és adó",
  "Foglalkoztatás",
  "Munkavédelem, tűzvédelem",
  "Környezet, hulladék",
  "Fogyasztóvédelem",
  "Egyéb",
] as const;

export const KINDS: Record<string, string> = { torveny: "Törvény", rendelet: "Rendelet", eu: "Uniós rendelet", egyeb: "Egyéb" };
export const PRIORITIES: Record<string, string> = { kiemelt: "Kiemelt", fontos: "Fontos", normal: "Normál" };

/** Az njt-azonosító kiolvasása a linkből: https://njt.jog.gov.hu/jogszabaly/2007-68-20-82 → 2007-68-20-82. */
export function njtDocId(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.hostname !== "njt.jog.gov.hu") return null;
  const m = /^\/jogszabaly\/(\d{4}-\d{1,4}-[0-9A-Z]{2}-[0-9A-Z]{2})(?:\.\d+)?\/?$/i.exec(u.pathname);
  return m ? m[1].toUpperCase() : null;
}

export interface NjtVersion {
  comingIntoForce: string;
  expiresOn?: string | null;
  version?: number;
  current?: boolean;
}

export interface ParsedVersions {
  hataly: string; // a hatályos változat kezdőnapja
  version: number | null;
  next: string | null; // a legközelebbi, már ismert dátumú módosítás
  nextUndated: boolean; // van kihirdetett, de dátum nélküli módosítás (az njt 3000-01-01-gyel jelöli)
}

/** A változatlista (POST /ajax/collectAllDocumentVersion.json) értelmezése. today: helyi nap (YYYY-MM-DD). */
export function parseVersions(json: unknown, today: string): ParsedVersions | null {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data) || !data.length) return null;
  const list = data
    .filter((v): v is NjtVersion => !!v && typeof (v as NjtVersion).comingIntoForce === "string")
    .map((v) => ({ from: v.comingIntoForce.slice(0, 10), to: v.expiresOn ? String(v.expiresOn).slice(0, 10) : null, version: v.version ?? null, current: !!v.current }));
  if (!list.length) return null;
  const cur =
    list.find((v) => v.current) ??
    list.filter((v) => v.from <= today && (!v.to || v.to > today)).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  if (!cur) return null;
  const later = list.filter((v) => v.from > cur.from && v.from > today);
  const dated = later.filter((v) => v.from < "2999-01-01").sort((a, b) => (a.from < b.from ? -1 : 1));
  return {
    hataly: cur.from,
    version: cur.version,
    next: dated[0]?.from ?? null,
    nextUndated: later.some((v) => v.from >= "2999-01-01"),
  };
}

export interface WatchState {
  hataly: string | null;
  hataly_prev: string | null;
  version_no: number | null;
  next_date: string | null;
  next_undated: number;
  changed_at: string | null;
}

export interface CheckResult {
  update: WatchState & { last_checked: string; last_error: null };
  events: { kind: "valtozas" | "varhato"; from: string | null; to: string }[];
}

/** Az ellenőrzés eredményének összevetése a tárolt állapottal: új hatályos változat, új várható módosítás. */
export function applyCheck(prev: WatchState, p: ParsedVersions, nowIso: string): CheckResult {
  const events: CheckResult["events"] = [];
  let hatalyPrev = prev.hataly_prev;
  let changedAt = prev.changed_at;
  if (prev.hataly && p.hataly !== prev.hataly) {
    hatalyPrev = prev.hataly;
    changedAt = nowIso;
    events.push({ kind: "valtozas", from: prev.hataly, to: p.hataly });
  }
  if (p.next && p.next !== prev.next_date) events.push({ kind: "varhato", from: prev.next_date, to: p.next });
  return {
    update: {
      hataly: p.hataly,
      hataly_prev: hatalyPrev,
      version_no: p.version,
      next_date: p.next,
      next_undated: p.nextUndated ? 1 : 0,
      changed_at: changedAt,
      last_checked: nowIso,
      last_error: null,
    },
    events,
  };
}

export interface FlagRow {
  active: number;
  doc_id: string | null;
  hataly: string | null;
  next_date: string | null;
  next_undated: number;
  changed_at: string | null;
  acked_at: string | null;
  register_date: string | null;
  last_error: string | null;
}

export interface Flags {
  changed: boolean; // új hatályos változat, még nem vették tudomásul
  stale: boolean; // az eljárásrend régebbi változathoz igazodik, mint a hatályos
  planned: boolean; // ismert, még nem hatályos módosítás
  manual: boolean; // nincs automatikus figyelés (nem njt-link)
  error: boolean;
}

export function flags(r: FlagRow): Flags {
  return {
    changed: !!r.changed_at && (!r.acked_at || r.acked_at < r.changed_at),
    stale: !!r.hataly && (!r.register_date || r.register_date < r.hataly),
    planned: !!r.next_date || !!r.next_undated,
    manual: !r.doc_id,
    error: !!r.last_error,
  };
}

/** Szűrő a listához (ONE: changed, stale, planned, nolink, error). */
export const FILTERS = { valtozott: "changed", atvezetendo: "stale", varhato: "planned", kezi: "manual", hiba: "error" } as const;
export type FilterKey = keyof typeof FILTERS;

/** njt-dátum megjelenítése: 2026-11-19 → 2026.11.19. */
export function huDate(d: string | null | undefined): string {
  return d ? d.replaceAll("-", ".") : "–";
}

/** Megmaradt-e még ellenőrizni ma (helyi idő szerint 5 órától, naponta egyszer). */
export function dueForCheck(lastChecked: string | null, now: Date, localHour: number): boolean {
  if (localHour < 5) return false;
  if (!lastChecked) return true;
  return now.getTime() - new Date(lastChecked).getTime() > 20 * 3600_000;
}
