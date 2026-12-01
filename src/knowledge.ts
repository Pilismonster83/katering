// Tudástár (specifikáció 4.3 és 4.7): közös jelek és a beküldött tartalom tisztítása. Tiszta függvények, tesztelhetők.

/** Allergének betűjele az M3 szerint. */
export const ALLERGENS = {
  A: "glutén",
  B: "rákfélék",
  C: "tojás",
  D: "hal",
  E: "földimogyoró",
  F: "szója",
  G: "tej",
  H: "diófélék",
  I: "zeller",
  J: "mustár",
  K: "szezámmag",
  L: "kén-dioxid, szulfitok",
  M: "csillagfürt",
  N: "puhatestűek",
} as const;
export type Allergen = keyof typeof ALLERGENS;

/** Készítési mód az M2 szerint. */
export const PREP_MODES = {
  R: "rendelésre frissen készül, azonnal kiadjuk",
  M: "előre készül, melegen tartjuk (CCP 4)",
  H: "előre készül, lehűtjük, rendelésre újramelegítjük (CCP 3, CCP 2)",
  F: "helyben készül, fagyasztva tároljuk",
  V: "vásárolt fagyasztott félkész, rendelésre sütjük",
  N: "hőkezelés nélkül adjuk ki",
} as const;

export const CARD_KINDS = { szabaly: "Szabály", helyzet: "Helyzetkártya" } as const;
export type CardKind = keyof typeof CARD_KINDS;
export const DISH_KINDS = { etel: "Étel", ital: "Ital" } as const;
export type DishKind = keyof typeof DISH_KINDS;

/** Naplók, amelyeknél a „Mi a teendő, ha…” gomb megjelenik (a HACCP-naplók és a hűtőnapló). */
export const LOG_KINDS = {
  huto: "Hűtő- és fagyasztónapló",
  hokezeles: "Hőkezelés, melegen tartás",
  lehutes: "Lehűtés",
  halatvetel: "Halátvétel",
  halbontas: "Halbontás",
  sushirizs: "Sushi-rizs",
  fagyasztas: "Saját fagyasztás",
  olajcsere: "Olajcsere",
  etelminta: "Ételminta",
  homero: "Hőmérő-ellenőrzés",
  aruatvetel: "Áruátvétel",
} as const;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
const opt = (v: unknown, max: number): string | null => str(v, max) || null;
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split("\n") : []).map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);

export interface CardInput {
  kind: CardKind;
  title: string;
  body: string;
  steps: string[];
  donts: string[];
  notify: string | null;
  phones: { label: string; number: string }[];
  incident: string | null;
  tags: string[];
  logKinds: string[];
  source: string | null;
  active: boolean;
  sort: number;
}

/** Kártya beküldött adatainak tisztítása. Hibánál a hibaüzenetet adja vissza. */
export function cleanCard(raw: unknown, incidentKeys: Set<string>): { card: CardInput } | { error: string } {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = s.kind === "helyzet" ? "helyzet" : s.kind === "szabaly" ? "szabaly" : null;
  if (!kind) return { error: "Válaszd ki a kártya fajtáját." };
  const title = str(s.title, 120);
  if (!title) return { error: "A cím kötelező." };
  const phones = (Array.isArray(s.phones) ? s.phones : [])
    .map((p) => (p && typeof p === "object" ? (p as Record<string, unknown>) : {}))
    .map((p) => ({ label: str(p.label, 60), number: str(p.number, 30).replace(/[^\d+]/g, "") }))
    .filter((p) => p.number.length >= 3)
    .slice(0, 6);
  const incident = opt(s.incident, 60);
  if (incident && !incidentKeys.has(incident)) return { error: "Ismeretlen jelentésfajta." };
  const logKinds = strList(s.logKinds, 20, 30).filter((k) => k in LOG_KINDS);
  const sort = Number(s.sort);
  return {
    card: {
      kind,
      title,
      body: str(s.body, 20_000),
      steps: strList(s.steps, 30, 500),
      donts: strList(s.donts, 30, 500),
      notify: opt(s.notify, 200),
      phones,
      incident,
      tags: strList(s.tags, 12, 40),
      logKinds,
      source: opt(s.source, 200),
      active: s.active !== false,
      sort: Number.isInteger(sort) ? Math.max(0, Math.min(sort, 10_000)) : 0,
    },
  };
}

export interface DishInput {
  kind: DishKind;
  menuGroup: string | null;
  name: string;
  price: number | null;
  allergens: Allergen[];
  allergenNote: string | null;
  prepMode: string | null;
  prepNote: string | null;
  special: 0 | 1 | null;
  description: string | null;
  origin: string | null;
  taste: string | null;
  serving: string | null;
  faq: { q: string; a: string }[];
  photoId: string | null;
  isNew: boolean;
  ackRequired: boolean;
  active: boolean;
  sort: number;
}

export function cleanDish(raw: unknown): { dish: DishInput } | { error: string } {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = s.kind === "ital" ? "ital" : s.kind === "etel" ? "etel" : null;
  if (!kind) return { error: "Étel vagy ital?" };
  const name = str(s.name, 120);
  if (!name) return { error: "A név kötelező." };
  let price: number | null = null;
  if (s.price !== undefined && s.price !== null && s.price !== "") {
    const n = typeof s.price === "number" ? s.price : Number(String(s.price).replace(/[\s.]/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return { error: "Érvénytelen ár." };
    price = Math.round(n);
  }
  const allergens = [...new Set((Array.isArray(s.allergens) ? s.allergens : []).filter((x): x is Allergen => typeof x === "string" && x in ALLERGENS))].sort();
  const prepMode = opt(s.prepMode, 20);
  // Az M2 jelei (R, M, H, F, V, N); a papíron előfordul „M vagy H”, „N + R”, „F vagy hűtve” is.
  if (prepMode && !/^(—|[RMHFVN](\s*(vagy|\+|,)\s*([RMHFVN]|hűtve))*)$/.test(prepMode)) return { error: "A készítési mód az M2 jeleivel adható meg (R, M, H, F, V, N; pl. „M vagy H”, „N + R”)." };
  const faq = (Array.isArray(s.faq) ? s.faq : [])
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ q: str(x.q, 300), a: str(x.a, 1000) }))
    .filter((x) => x.q && x.a)
    .slice(0, 20);
  const sort = Number(s.sort);
  return {
    dish: {
      kind,
      menuGroup: opt(s.menuGroup, 80),
      name,
      price,
      allergens,
      allergenNote: opt(s.allergenNote, 1000),
      prepMode,
      prepNote: opt(s.prepNote, 500),
      special: s.special === true || s.special === 1 ? 1 : s.special === false || s.special === 0 ? 0 : null,
      description: opt(s.description, 2000),
      origin: opt(s.origin, 2000),
      taste: opt(s.taste, 2000),
      serving: opt(s.serving, 2000),
      faq,
      photoId: opt(s.photoId, 64),
      isNew: s.isNew === true,
      ackRequired: s.ackRequired === true,
      active: s.active !== false,
      sort: Number.isInteger(sort) ? Math.max(0, Math.min(sort, 10_000)) : 0,
    },
  };
}

/** Különleges ital: kézi jelölés, ha van; különben az árküszöb dönt. Ételnél csak kézi jelölés. */
export function isSpecial(d: { kind: string; price: number | null; special: number | null }, threshold: number): boolean {
  if (d.special === 1) return true;
  if (d.special === 0) return false;
  return d.kind === "ital" && d.price !== null && threshold > 0 && d.price >= threshold;
}

/** A termékkártya tartalma (ennek változása új nyugtázást kér). */
export const cardContent = (d: { description: string | null; origin: string | null; taste: string | null; serving: string | null; faq: string; photo_id: string | null }) =>
  JSON.stringify([d.description, d.origin, d.taste, d.serving, d.faq, d.photo_id]);
