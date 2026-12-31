// Kasszazárás (specifikáció 4.13): mezők, címletjegyzék és egyeztetés. Tiszta függvények, tesztelhetők.

export const PLACES = { bisztro: "Bisztró", kitelepules: "Kitelepülés" } as const;
export type Place = keyof typeof PLACES;

export interface CashField {
  key: string;
  label: string;
  group: "forgalom" | "kartya" | "keszpenz";
  required?: boolean;
  hint?: string;
}

/** A papír zárólap első oldalának mezői (Ft). A kör a könyvelővel finomítható. */
export const CASH_FIELDS: CashField[] = [
  { key: "nyito", label: "Napi nyitó (váltó)", group: "forgalom", required: true },
  { key: "forgalom", label: "Napi összes forgalom (készpénz + kártya)", group: "forgalom", required: true },
  { key: "sztorno", label: "Sztornó", group: "forgalom" },
  { key: "kartya_terminal", label: "Kártya a terminál szerint", group: "kartya", required: true },
  { key: "kartya_penztargep", label: "Kártya a pénztárgép szerint", group: "kartya", required: true },
  { key: "kp_penztargep", label: "Készpénz a pénztárgép szerint", group: "keszpenz", required: true },
  { key: "befizetes", label: "Pénztári befizetések", group: "keszpenz" },
  { key: "kifizetes", label: "Pénztári kifizetések", group: "keszpenz" },
];

export const DENOMS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5] as const;

/** Csatolmányok fajtái (fénykép a bizonylatokról). */
export const ATT_KINDS = { terminal: "Kártyaterminál-zárás", forgalmi: "Napi forgalmi jelentés", nyitas: "Napi nyitás bizonylata", egyeb: "Egyéb" } as const;

export type Vals = Record<string, number>;
export type Denoms = Record<string, number>;

/** Beküldött értékek tisztítása: egész forint, 0 … 100 millió; az üres mező hiányzik. */
export function cleanVals(raw: unknown): { vals: Vals; invalid: string[] } {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const vals: Vals = {};
  const invalid: string[] = [];
  for (const f of CASH_FIELDS) {
    const v = src[f.key];
    if (v === undefined || v === null || v === "") continue;
    const n = typeof v === "number" ? v : Number(String(v).replace(/[\s.]/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > 100_000_000) invalid.push(f.label);
    else vals[f.key] = Math.round(n);
  }
  return { vals, invalid };
}

export function cleanDenoms(raw: unknown): { denoms: Denoms; invalid: string[] } {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const denoms: Denoms = {};
  const invalid: string[] = [];
  for (const d of DENOMS) {
    const v = src[String(d)];
    if (v === undefined || v === null || v === "") continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100_000) invalid.push(`${d} Ft`);
    else if (n > 0) denoms[String(d)] = n;
  }
  return { denoms, invalid };
}

export interface CashSummary {
  /** Címletenkénti részösszegek és a végösszeg (a fiók tartalma). */
  lines: { denom: number; count: number; amount: number }[];
  counted: number;
  /** Kártya: terminál − pénztárgép. */
  cardDiff: number | null;
  /** Elvárt fióktartalom: nyitó + pénztárgép szerinti készpénz + befizetés − kifizetés. */
  expectedCash: number | null;
  /** Számolt − elvárt. */
  cashDiff: number | null;
  /** Forgalom − (pénztárgép szerinti készpénz + kártya): tájékoztató ellenőrzés. */
  turnoverDiff: number | null;
  /** Ami a széfbe megy (borítékba): a fiók tartalma a váltó nélkül. */
  envelope: number;
  /** Van-e megjegyzést kívánó eltérés. */
  hasDifference: boolean;
  missing: string[];
}

export function summarize(vals: Vals, denoms: Denoms, float: number): CashSummary {
  const lines = DENOMS.map((d) => ({ denom: d, count: denoms[String(d)] ?? 0, amount: d * (denoms[String(d)] ?? 0) }));
  const counted = lines.reduce((s, l) => s + l.amount, 0);
  const has = (k: string) => typeof vals[k] === "number";
  const v = (k: string) => vals[k] ?? 0;
  const cardDiff = has("kartya_terminal") && has("kartya_penztargep") ? v("kartya_terminal") - v("kartya_penztargep") : null;
  const expectedCash = has("nyito") && has("kp_penztargep") ? v("nyito") + v("kp_penztargep") + v("befizetes") - v("kifizetes") : null;
  const cashDiff = expectedCash === null ? null : counted - expectedCash;
  const turnoverDiff = has("forgalom") && has("kp_penztargep") && has("kartya_penztargep") ? v("forgalom") - (v("kp_penztargep") + v("kartya_penztargep")) : null;
  const missing = CASH_FIELDS.filter((f) => f.required && !has(f.key)).map((f) => f.label);
  if (!counted) missing.push("Címletjegyzék");
  return {
    lines,
    counted,
    cardDiff,
    expectedCash,
    cashDiff,
    turnoverDiff,
    envelope: Math.max(0, counted - float),
    hasDifference: !!cardDiff || !!cashDiff || !!turnoverDiff,
    missing,
  };
}

export const huf = (n: number | null | undefined): string =>
  n === null || n === undefined ? "–" : `${n.toLocaleString("hu-HU").replace(/ /g, " ")} Ft`;

/** Mezőnkénti változások két állapot között (a változásnaplóhoz), olvasható mezőnévvel. */
export function diffCash(
  before: { vals: Vals; denoms: Denoms; note: string | null; cashierId?: string | null },
  after: { vals: Vals; denoms: Denoms; note: string | null; cashierId?: string | null },
): { field: string; old: unknown; new: unknown }[] {
  const out: { field: string; old: unknown; new: unknown }[] = [];
  for (const f of CASH_FIELDS) if ((before.vals[f.key] ?? null) !== (after.vals[f.key] ?? null)) out.push({ field: f.label, old: before.vals[f.key] ?? null, new: after.vals[f.key] ?? null });
  for (const d of DENOMS) {
    const k = String(d);
    if ((before.denoms[k] ?? 0) !== (after.denoms[k] ?? 0)) out.push({ field: `${d} Ft (db)`, old: before.denoms[k] ?? 0, new: after.denoms[k] ?? 0 });
  }
  if ((before.note ?? null) !== (after.note ?? null)) out.push({ field: "Megjegyzés", old: before.note ?? null, new: after.note ?? null });
  if (after.cashierId !== undefined && (before.cashierId ?? null) !== (after.cashierId ?? null)) out.push({ field: "Pultos", old: before.cashierId ?? null, new: after.cashierId ?? null });
  return out;
}
