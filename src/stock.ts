// Készletgazdálkodás és standolás: tiszta számítások (a kiszolgáló és a tesztek közös része).
import { categoryFromFruit, saleVolume, stripAccents, volumeLiters } from "./margin";

export type BaseUnit = "ml" | "g" | "db";

export const STOCK_CATEGORIES = {
  udito: "Üdítő, víz",
  sor: "Sör, cider",
  bor: "Bor, pezsgő",
  tomeny: "Tömény, likőr",
  szorp: "Szörp, szirup",
  kave_tea: "Kávé, tea",
  ragcsa: "Rágcsa, édesség",
  hus: "Hús, hal",
  tejtermek: "Tejtermék, tojás",
  zoldseg: "Zöldség, gyümölcs",
  szaraz: "Szárazáru, fűszer",
  egyeb: "Egyéb",
} as const;
export type StockCategory = keyof typeof STOCK_CATEGORIES;
export const STOCK_CATEGORY_KEYS = Object.keys(STOCK_CATEGORIES) as StockCategory[];
/** Italok és rágcsák: tárolónként (üveg, doboz) standolunk. A többi alapanyag, receptúrából fogy. */
export const DRINK_CATEGORIES: StockCategory[] = ["udito", "sor", "bor", "tomeny", "szorp", "kave_tea", "ragcsa"];

export const MOVE_KINDS = {
  bevet: "Bevételezés",
  attarolas: "Áttárolás",
  selejt: "Selejt",
  korrekcio: "Korrekció",
  szemelyzeti: "Személyzeti fogyasztás",
  reprezentacio: "Reprezentáció, vendéglátás",
} as const;
export type MoveKind = keyof typeof MOVE_KINDS;

export const COUNT_KINDS = { napi: "Napi (műszakzárás)", heti: "Heti", havi: "Havi leltár", nyito: "Nyitókészlet", reszleges: "Részleges" } as const;
export type CountKind = keyof typeof COUNT_KINDS;

export function round(n: number, d = 2): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

// ---------------- Vonalkód ----------------

/** Gyári vonalkód tisztítása: szóköz, kötőjel ki. Számjegyes kódnál csak a számjegyek; QR-nál a szöveg (max 64). */
export function cleanCode(s: string): string {
  const t = String(s ?? "").trim();
  if (/^[\d\s-]+$/.test(t)) return t.replace(/\D/g, "");
  return t.slice(0, 64);
}

/** EAN-8, EAN-13, UPC-A (12), GTIN-14 ellenőrzőszám. Más kód (QR, belső) nem ellenőrizhető: null. */
export function eanValid(code: string): boolean | null {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return null;
  const digits = code.split("").map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

// ---------------- Standolt mennyiség ----------------

export interface CountItem {
  base_unit: BaseUnit;
  pack_size: number;
  count_open: number;
  tare_g: number | null;
  full_g: number | null;
}

/** Nyitott tároló tartalma a mért tömegből; 0 és a teli kiszerelés közé szorítva. null: nincs üres/teli tömeg. */
export function openFromWeight(weightG: number, it: Pick<CountItem, "pack_size" | "tare_g" | "full_g">): number | null {
  if (it.tare_g == null || it.full_g == null || !(it.full_g > it.tare_g)) return null;
  const part = (weightG - it.tare_g) / (it.full_g - it.tare_g);
  return round(Math.min(1, Math.max(0, part)) * it.pack_size, 1);
}

export interface CountInput {
  full_qty?: number;
  open_weights?: number[];
  open_parts?: number[];
  loose_qty?: number;
}

export interface CountResult {
  qty: number;
  openQty: number;
  errors: string[];
}

/** Egy standolási sor összes mennyisége alapegységben. */
export function countQty(it: CountItem, inp: CountInput): CountResult {
  const errors: string[] = [];
  const full = Number(inp.full_qty ?? 0);
  if (!Number.isFinite(full) || full < 0) errors.push("A teli darabszám nem lehet negatív.");
  let openQty = 0;
  for (const w of inp.open_weights ?? []) {
    if (!Number.isFinite(w) || w < 0) {
      errors.push("Hibás tömeg.");
      continue;
    }
    const q = openFromWeight(w, it);
    if (q == null) errors.push("Ehhez a cikkhez nincs megadva az üres és a teli tömeg, ezért mérleggel nem számolható.");
    else openQty += q;
  }
  for (const p of inp.open_parts ?? []) {
    if (!Number.isFinite(p) || p < 0 || p > 1) errors.push("A töltöttség 0 és 1 közötti érték.");
    else openQty += p * it.pack_size;
  }
  const loose = Number(inp.loose_qty ?? 0);
  if (!Number.isFinite(loose) || loose < 0) errors.push("A laza mennyiség nem lehet negatív.");
  const qty = round((Number.isFinite(full) ? Math.max(0, full) : 0) * it.pack_size + openQty + (Number.isFinite(loose) ? Math.max(0, loose) : 0), 1);
  return { qty, openQty: round(openQty, 1), errors };
}

/** Olvasható mennyiség: „3,5 üveg (2450 ml)”, „1,2 kg”, „12 db”. */
export function fmtQty(qty: number, it: { base_unit: BaseUnit; pack_size: number; pack_label?: string | null }): string {
  const n = (v: number, d = 1) => v.toLocaleString("hu-HU", { maximumFractionDigits: d });
  const base =
    it.base_unit === "ml"
      ? Math.abs(qty) >= 1000
        ? `${n(qty / 1000, 2)} l`
        : `${n(qty, 0)} ml`
      : it.base_unit === "g"
        ? Math.abs(qty) >= 1000
          ? `${n(qty / 1000, 2)} kg`
          : `${n(qty, 0)} g`
        : `${n(qty, 1)} db`;
  if (it.pack_size > 1 && it.base_unit !== "db") return `${n(qty / it.pack_size, 2)} ${it.pack_label || "tároló"} (${base})`;
  return base;
}

// ---------------- Javaslat az árrés-párosításból ----------------

export interface LinkedPurchase {
  product_key: string;
  product: string; // legfrissebb számlanév
  ean: string | null;
  unit: string | null;
  sale_item_id: string;
  sale_name: string;
  sale_unit: string | null;
  sale_category: string;
  pack_qty: number; // árrés-párosítás: 1 számlázott egységből hány eladási egység
}

export interface StockSuggestion {
  key: string; // product_key (a készletcikk forrása)
  name: string;
  category: string;
  base_unit: BaseUnit;
  pack_size: number;
  pack_label: string;
  count_open: number;
  ean: string | null;
  factor: number; // 1 számlázott egység = factor alapegység
  recipes: { sale_item_id: string; sale_name: string; qty: number }[];
}

const PACK_LABEL: Record<string, string> = { sor: "üveg", bor: "üveg", tomeny: "üveg", szorp: "palack", udito: "üveg", kave_tea: "csomag", ragcsa: "db" };

/** A számlanév kiszerelés nélkül, rendes írással: „JAGERMEISTER 0,7L 35%” → „Jagermeister 0,7 l”. */
export function stockName(product: string): string {
  const vol = volumeLiters(product);
  let n = product
    .replace(/\s+/g, " ")
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ml|cl|dl|l)\b/gi, "")
    .replace(/\b\d+(?:[.,]\d+)?\s*%/g, "")
    .replace(/(^|\s)(?:0[.,]\d{1,2}|1[.,]5)(?=\s|$|\/)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (n === n.toUpperCase()) n = n.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, s, c) => s + c.toUpperCase());
  return vol ? `${n} ${String(vol).replace(".", ",")} l` : n;
}

/**
 * Az árrés-figyelő párosításaiból (számlatétel → menütétel, szorzóval) készletcikk- és receptjavaslat.
 * Egy számlatétel = egy készletcikk; a hozzá párosított menütételek a recept sorai.
 *   recept (alapegység / eladási egység) = a menütétel űrtartalma ml-ben, ha ismert; különben 1 db
 *   factor (alapegység / számlázott egység) = szorzó × recept
 *   kiszerelés = a számlatétel űrtartalma (üveg, hordó); ha nem ismert: a recept (az eladási egység a tároló)
 */
export function suggestFromPairs(rows: LinkedPurchase[]): StockSuggestion[] {
  const by = new Map<string, LinkedPurchase[]>();
  for (const r of rows) by.set(r.product_key, [...(by.get(r.product_key) ?? []), r]);
  const out: StockSuggestion[] = [];
  for (const [key, list] of by) {
    const first = list[0];
    const purchaseVol = volumeLiters(first.product);
    const recipes = list.map((r) => {
      const v = saleVolume(r.sale_unit, r.sale_name);
      return { r, ml: v ? round(v * 1000, 1) : null };
    });
    const liquid = recipes.some((x) => x.ml != null) || purchaseVol != null;
    const base: BaseUnit = liquid ? "ml" : "db";
    const recipeQty = (x: (typeof recipes)[number]) => (base === "db" ? 1 : (x.ml ?? (purchaseVol ? purchaseVol * 1000 : 1)));
    const packSize = base === "db" ? 1 : purchaseVol ? round(purchaseVol * 1000, 1) : recipeQty(recipes[0]);
    // A szorzó minden párosításnál ugyanazt a számlázott egységet írja le; az elsőből számolunk.
    const factor = round((first.pack_qty > 0 ? first.pack_qty : 1) * recipeQty(recipes[0]), 2);
    const cat = first.sale_category in STOCK_CATEGORIES ? first.sale_category : "egyeb";
    out.push({
      key,
      name: stockName(first.product),
      category: cat,
      base_unit: base,
      pack_size: packSize,
      pack_label: packSize >= 10000 ? "hordó" : (PACK_LABEL[cat] ?? "db"),
      count_open: base === "ml" && (["tomeny", "bor", "szorp"].includes(cat) || packSize >= 10000) ? 1 : 0,
      ean: first.ean && eanValid(cleanCode(first.ean)) ? cleanCode(first.ean) : null,
      factor,
      recipes: recipes.map((x) => ({ sale_item_id: x.r.sale_item_id, sale_name: x.r.sale_name, qty: round(recipeQty(x), 1) })),
    });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name, "hu"));
}

// ---------------- Eltérés ----------------

export interface Flow {
  receipts: number; // bevételezés
  transfers: number; // áttárolás (előjeles)
  scrap: number; // selejt (negatív)
  other: number; // korrekció, személyzeti, reprezentáció (előjeles)
  sales: number; // recept szerinti eladás (pozitív szám = fogyás)
}

export interface Variance {
  expected: number;
  diff: number; // standolt − elméleti
  pct: number | null; // az elméleti fogyás (nyitó + bevét − elméleti) %-ában
  value: number | null; // Ft (nettó)
}

/** Elméleti készlet és eltérés. opening: az előző standolás; counted: a mostani. */
export function variance(opening: number, flow: Flow, counted: number, unitCost: number | null): Variance {
  const expected = round(opening + flow.receipts + flow.transfers + flow.scrap + flow.other - flow.sales, 1);
  const diff = round(counted - expected, 1);
  const usage = opening + flow.receipts + flow.transfers + flow.scrap + flow.other - counted; // tényleges fogyás
  const base = Math.max(Math.abs(flow.sales), Math.abs(usage));
  return {
    expected,
    diff,
    pct: base > 0 ? round((diff / base) * 100, 1) : null,
    value: unitCost != null ? Math.round(diff * unitCost) : null,
  };
}

export interface VarianceThreshold {
  pct: number;
  ft: number;
}

/** Jelzendő-e az eltérés: hiány (negatív) és a %-os és a forintos küszöböt is átlépi. */
export function isAlarming(v: Variance, t: VarianceThreshold): boolean {
  if (v.diff >= 0) return false;
  const pctOver = v.pct == null || Math.abs(v.pct) > t.pct;
  const ftOver = v.value == null || Math.abs(v.value) > t.ft;
  return pctOver && ftOver;
}

/** Recept szerinti fogyás: Σ eladott db × recept-mennyiség készletcikkenként. */
export function consumption(sales: { sale_item_id: string; qty: number }[], recipes: { sale_item_id: string; stock_item_id: string; qty: number }[]): Map<string, number> {
  const bySale = new Map<string, { stock_item_id: string; qty: number }[]>();
  for (const r of recipes) bySale.set(r.sale_item_id, [...(bySale.get(r.sale_item_id) ?? []), r]);
  const out = new Map<string, number>();
  for (const s of sales) for (const r of bySale.get(s.sale_item_id) ?? []) out.set(r.stock_item_id, round((out.get(r.stock_item_id) ?? 0) + s.qty * r.qty, 2));
  return out;
}

// ---------------- Eladások beillesztése (Fruit termékforgalom) ----------------

export interface SalesRow {
  code: string | null;
  name: string; // a Fruit-név kiszereléssel: „Coca Cola db”, „Peroni csapoltsör 0,3l”
  category: string | null; // a Fruit kategóriája (Üdítők, Koktélok, Ételek…)
  qty: number;
  amount: number | null; // bruttó, kedvezménnyel
}

function num(s: string | undefined): number | null {
  if (s == null) return null;
  const t = s.replace(/\s| |Ft|db/gi, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/**
 * Termékenkénti eladás a Fruit „Termékforgalom” kimutatásából (Excelben megnyitva, kijelölve és bemásolva), vagy CSV-ből.
 * Fruit-oszlopok: Kategória, Termék, Kiszerelés, Mennyiség, Teljes bruttó ár, …, Kedvezményes bruttó ár, …
 * A kategória csak a csoport első (összesítő) sorában szerepel; az összesítő és az „Összesen” sor kimarad.
 */
export function parseSalesPaste(text: string): { rows: SalesRow[]; header: boolean } {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!lines.length) return { rows: [], header: false };
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : ";";
  const split = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
  let idx = { code: -1, cat: -1, name: 0, unit: -1, qty: 1, amount: 2 };
  let start = 0;
  let header = false;
  const hi = lines.findIndex((l) => {
    const cs = split(l).map((x) => stripAccents(x.toLowerCase()));
    return cs.some((x) => /termek|megnevezes|^nev$|cikk/.test(x)) && cs.some((x) => /mennyiseg|^db$|darab|eladott/.test(x));
  });
  if (hi >= 0 && hi < 8) {
    const h = split(lines[hi]).map((x) => stripAccents(x.toLowerCase()));
    const find = (...res: RegExp[]) => {
      for (const re of res) {
        const i = h.findIndex((x) => re.test(x));
        if (i >= 0) return i;
      }
      return -1;
    };
    idx = {
      code: find(/(^|\s)id$|kod|cikkszam/),
      cat: find(/kategoria|csoport/),
      name: find(/^termek( neve)?$|megnevezes|^nev$/, /^termek|^cikk$/),
      unit: find(/kiszereles/),
      qty: find(/mennyiseg|^db$|darab|eladott/),
      amount: find(/kedvezmenyes brutto/, /brutto/, /osszeg|ertek|forgalom/),
    };
    start = hi + 1;
    header = true;
  }
  const rows: SalesRow[] = [];
  let cat: string | null = null;
  for (const l of lines.slice(start)) {
    const c = split(l);
    const catCell = idx.cat >= 0 ? (c[idx.cat] ?? "") : "";
    const base = c[idx.name] ?? "";
    if (/^(összesen|osszesen|mindösszesen|total|végösszeg)/i.test(catCell || base)) continue;
    if (catCell && !base) {
      cat = catCell; // csoport-összesítő sor
      continue;
    }
    if (catCell) cat = catCell;
    if (!base) continue;
    const unit = idx.unit >= 0 ? (c[idx.unit] ?? "").trim() : "";
    const qty = num(c[idx.qty]);
    if (qty == null || qty === 0) continue;
    rows.push({ code: idx.code >= 0 && c[idx.code] ? c[idx.code] : null, name: unit ? `${base} ${unit}` : base, category: cat, qty, amount: idx.amount >= 0 ? num(c[idx.amount]) : null });
  }
  return { rows, header };
}

/** Összevetési kulcs: ékezet, kis-nagybetű, szóköz nélkül („Bumbu rum 4 cl” = „Bumbu rum 4cl”). */
export function saleKey(s: string): string {
  return stripAccents(s).toLowerCase().replace(/(\d),(\d)/g, "$1.$2").replace(/[^a-z0-9.]+/g, "");
}

/** Eladási sor párosítása a cikktörzzsel: kód, majd a név (kiszereléssel). */
export function matchSale(row: Pick<SalesRow, "code" | "name">, items: { id: string; name: string; external_code: string | null }[]): string | null {
  if (row.code) {
    const byCode = items.find((i) => i.external_code === row.code);
    if (byCode) return byCode.id;
  }
  const k = saleKey(row.name);
  return items.find((i) => saleKey(i.name) === k)?.id ?? null;
}

/** A Fruit kategóriájából a cikktörzs kategóriája, ha az ital/rágcsa nem ismerhető fel: koktél, étel, egyéb. */
export function saleCategoryFromFruit(fruitCat: string | null, name = ""): string {
  const known = categoryFromFruit(fruitCat ?? "", name);
  if (known) return known;
  const c = stripAccents((fruitCat ?? "").toLowerCase());
  if (/koktel|cocktail|mix/.test(c)) return "koktel";
  if (/etel|reggeli|desszert|suti|leves|pizza|sushi|menu/.test(c)) return "etel";
  if (/kave|tea/.test(c)) return "kave_tea";
  return "egyeb";
}

// ---------------- Fruit-koktélreceptúrák (Ákos képernyőfotói, 2026-12-04) ----------------

export interface SeedIngredient {
  match: string[]; // a készletcikk nevének kulcsában (saleKey) mind szerepeljen
  not?: string[]; // és ezek ne
  name: string; // ha nincs ilyen készletcikk, ezzel a névvel vesszük fel
  category: string;
  base_unit: BaseUnit;
  pack_size: number; // feltételezett kiszerelés új cikknél (ellenőrizendő)
  pack_label: string;
  count_open: number;
  qty: number; // alapegység / adag
}
export interface SeedRecipe {
  key: string; // a Fruit-név eleje (saleKey)
  name: string; // új menütételnél
  ingredients: SeedIngredient[];
}

const spirit = (match: string[], name: string, qtyCl: number): SeedIngredient => ({ match, name, category: "tomeny", base_unit: "ml", pack_size: 700, pack_label: "üveg", count_open: 1, qty: qtyCl * 10 });

export const FRUIT_COCKTAILS: SeedRecipe[] = [
  {
    key: "longislandicetea",
    name: "Long Island Ice Tea db",
    ingredients: [
      { match: ["cocacola", "0.25"], not: ["zero"], name: "Coca Cola 0,25 l", category: "udito", base_unit: "ml", pack_size: 250, pack_label: "üveg", count_open: 0, qty: 250 },
      spirit(["bacardi"], "Bacardi fehér rum 0,7 l", 2),
      spirit(["sierra"], "Sierra Tequila 0,7 l", 2),
      spirit(["finlandia"], "Finlandia vodka 0,7 l", 2),
      spirit(["beefeater"], "Beefeater gin 0,7 l", 2),
    ],
  },
  {
    key: "aperolspricc",
    name: "Aperol spricc db",
    ingredients: [
      { match: ["prosecco"], name: "Ca di Rajo Prosecco 0,75 l", category: "bor", base_unit: "ml", pack_size: 750, pack_label: "üveg", count_open: 1, qty: 90 },
      spirit(["aperol"], "Aperol 0,7 l", 6),
    ],
  },
  {
    key: "tequilasunrise",
    name: "Tequila Sunrise koktél db",
    ingredients: [
      spirit(["sierra"], "Sierra Tequila 0,7 l", 4),
      { match: ["cappynarancs", "0.25"], name: "Cappy narancs 0,25 l", category: "udito", base_unit: "ml", pack_size: 250, pack_label: "üveg", count_open: 0, qty: 250 },
    ],
  },
];

/** Melyik meglévő készletcikk felel meg az összetevőnek (a név kulcsa alapján). */
export function findSeedItem<T extends { name: string }>(ing: Pick<SeedIngredient, "match" | "not">, items: T[]): T | null {
  return items.find((i) => {
    const k = saleKey(i.name);
    return ing.match.every((m) => k.includes(m)) && !(ing.not ?? []).some((m) => k.includes(m));
  }) ?? null;
}
