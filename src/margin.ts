// Árrés-figyelő: tiszta számítások (párosítás, kiszerelés, árrés, Fruit-beillesztés értelmezése).
// A beszerzési adat a ONE-ból jön (NAV beszállítói számlatételek), a menüár a Fruitból (később a saját kasszából).

export const CATEGORIES = {
  udito: "Üdítők, ásványvíz",
  sor: "Sörök",
  bor: "Borok, pezsgők",
  tomeny: "Töményitalok",
  szorp: "Szörpök",
  ragcsa: "Rágcsák",
} as const;
export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as Category[];

export interface Thresholds {
  piros: number; // ez alatti %-os árrés: piros (elolvadt)
  sarga: number; // ez alatt: sárga (figyelni)
}
export type ThresholdSetting = Thresholds & { kategoriak?: Partial<Record<Category, Thresholds>> };
export const DEFAULT_THRESHOLDS: Thresholds = { piros: 45, sarga: 55 };

export function thresholdsFor(s: ThresholdSetting | null | undefined, cat: string): Thresholds {
  const base = { piros: s?.piros ?? DEFAULT_THRESHOLDS.piros, sarga: s?.sarga ?? DEFAULT_THRESHOLDS.sarga };
  const own = s?.kategoriak?.[cat as Category];
  return own ? { piros: own.piros, sarga: own.sarga } : base;
}

export function validThresholds(v: unknown): v is Thresholds {
  if (!v || typeof v !== "object") return false;
  const t = v as Thresholds;
  return Number.isFinite(t.piros) && Number.isFinite(t.sarga) && t.piros >= -100 && t.sarga <= 100 && t.piros <= t.sarga;
}

/** Fruit kategória → árrés-figyelő kategória. Ami nincs benne, első körben kimarad (ételek, kávé, koktél, jégkrém, vitrin). */
export function categoryFromFruit(cat: string, name = ""): Category | null {
  const c = cat.toLowerCase();
  if (/drs/.test(c) || /^drs\b/i.test(name)) return null;
  if (c.includes("szörp")) return "szorp";
  if (c.startsWith("rövid ital")) return "tomeny";
  if (c.startsWith("borok") || c.startsWith("bor")) return "bor";
  if (c.startsWith("sör")) return "sor";
  if (c.startsWith("üdítő")) return "udito";
  if (c.includes("snack")) return "ragcsa";
  return null;
}

// ---------------- Szövegkezelés ----------------

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** A párosítás kulcsa: a számlán szereplő név, egységesített írással. */
export function productKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toUpperCase();
}

const NOISE = new Set([
  "drs", "dob", "doboz", "dobozos", "vv", "pet", "uj", "db", "ml", "cl", "dl", "kg", "keg", "tobbutas", "egyutas", "uveg", "uveges",
  "the", "and", "es", "sz", "f", "r", "ize", "izu", "iz", "ital", "uditoital", "adag", "sor", "bor",
]);

export function tokens(s: string): string[] {
  return stripAccents(s)
    .toLowerCase()
    .replace(/\b0(?:[.,]0)?\s*%|alkoholmentes|alk\.?\s*ment\.?|\bfree\b|\bnealko\b/g, " nulla ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length >= 3 && !/^\d+[a-z]{0,2}$/.test(t) && !NOISE.has(t));
}

/** Űrtartalom literben a névből: „0.25”, „0,5 L”, „1L”, „30L”, „5dl”, „4cl”, „330 ml”. */
export function volumeLiters(s: string): number | null {
  const t = s.toLowerCase().replace(/(\d),(\d)/g, "$1.$2");
  const m = /(\d+(?:\.\d+)?)\s*(ml|cl|dl|l)\b/.exec(t);
  if (m) {
    const v = parseFloat(m[1]);
    return m[2] === "ml" ? v / 1000 : m[2] === "cl" ? v / 100 : m[2] === "dl" ? v / 10 : v;
  }
  const bare = /(?:^|\s)(0\.\d{1,2}|1\.5)(?=\s|$|\/|\()/.exec(t);
  return bare ? parseFloat(bare[1]) : null;
}

/** Tömeg grammban: „60G”, „55 g”. */
export function grams(s: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s*g(?:r)?\b/i.exec(s);
  return m ? parseFloat(m[1].replace(",", ".")) : null;
}

/** Az eladási tétel kiszerelése a Fruit-névből: „Bumbu rum 0,7l” → „0,7 l”, „Coca Cola db” → „db”. */
export function saleUnitFromName(name: string): string | null {
  const m = /\s(\d+(?:[,.]\d+)?\s*(?:l|dl|cl)|l|db|adag)$/i.exec(name.trim());
  return m ? m[1].replace(/(\d)(l|dl|cl)$/i, "$1 $2") : null;
}

/** A tétel hozzávetőleges űrtartalma (l) az eladási egységből; „l” = 1 liter. */
export function saleVolume(saleUnit: string | null, name: string): number | null {
  if (saleUnit && /^l$/i.test(saleUnit.trim())) return 1;
  return volumeLiters(saleUnit ?? "") ?? volumeLiters(name);
}

// ---------------- Beszerzési sor ----------------

export interface PurchaseLine {
  company: string;
  supplier: string;
  invoice_number: string;
  issue_date: string;
  line_no: number;
  product: string;
  ean?: string | null;
  quantity: number;
  unit?: string | null;
  net_unit_price: number;
  net_amount?: number | null;
  vat_rate?: number | null;
  is_deposit?: number | boolean;
  is_discount?: number | boolean;
  is_credit_note?: number | boolean;
}

const SERVICE = /^(KEREK[IÍ]T[EÉ]S|LOGISZTIKAI D[IÍ]J|SZ[AÁ]LL[IÍ]T[AÁ]SI|FEL[AÁ]R|GLS|CO2 PALACK|SZ[EÉ]NSAVPALACK|G[OÖ]NGY|[UÜ]VEG |REKESZ|HORD[OÓ] |VISSZAV[AÁ]LT)/i;

/** Árhoz használható sor: nem betétdíj, nem kedvezmény, nem jóváírás, pozitív mennyiség és ár, nem szolgáltatás. */
export function usableLine(l: PurchaseLine): boolean {
  return !l.is_deposit && !l.is_discount && !l.is_credit_note && l.quantity > 0 && effectiveUnitPrice(l) > 0 && !SERVICE.test(l.product.trim());
}

/** Tényleges nettó egységár: ha a sor összege eltér a mennyiség × egységártól (pl. Metro kedvezmény), az összegből számol. */
export function effectiveUnitPrice(l: Pick<PurchaseLine, "quantity" | "net_unit_price" | "net_amount">): number {
  const unit = Number(l.net_unit_price) || 0;
  const amt = l.net_amount == null ? null : Number(l.net_amount);
  if (amt && amt > 0 && l.quantity > 0) {
    const eff = amt / l.quantity;
    if (unit <= 0 || Math.abs(eff - unit) / unit > 0.005) return eff;
  }
  return unit;
}

export function lineId(l: Pick<PurchaseLine, "company" | "invoice_number" | "line_no">): string {
  return `${l.company}|${l.invoice_number}|${l.line_no}`;
}

export function validLine(x: unknown): x is PurchaseLine {
  if (!x || typeof x !== "object") return false;
  const l = x as PurchaseLine;
  return (
    typeof l.company === "string" &&
    typeof l.supplier === "string" &&
    typeof l.invoice_number === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(l.issue_date)) &&
    Number.isInteger(l.line_no) &&
    typeof l.product === "string" &&
    l.product.trim().length > 0 &&
    Number.isFinite(l.quantity) &&
    Number.isFinite(l.net_unit_price)
  );
}

// ---------------- Párosítási javaslat ----------------

export interface SaleItemLite {
  id: string;
  name: string;
  category: string;
  sale_unit: string | null;
}

export interface Suggestion {
  itemId: string;
  name: string;
  score: number;
  packQty: number;
  exact: boolean; // a számlanév minden megkülönböztető szava megvan a menütételben (tömeges elfogadáshoz)
}

/** Hány eladási egység lesz egy beszerzési egységből. Hordó → poharak száma; karton (KA, CS) „10DB/CS” szerint; különben 1. */
export function packGuess(product: string, unit: string | null | undefined, item: Pick<SaleItemLite, "name" | "sale_unit" | "category"> | null): number {
  const pv = volumeLiters(product);
  const sv = item ? saleVolume(item.sale_unit, item.name) : null;
  if (pv && sv && pv >= 3 && pv / sv >= 2) return Math.round(pv / sv);
  // tömény, bor: más palackméret (1 l-es palack, 0,7 l-es eladási ár) → arányosan
  if (pv && sv && (item?.category === "tomeny" || item?.category === "bor") && pv <= 3 && sv <= 3 && Math.abs(pv - sv) > 0.01) return Math.round((pv / sv) * 10000) / 10000;
  const u = (unit ?? "").toUpperCase();
  if (!["PIECE", "DB", "Ü", "PA", "ZS", "KG", "KILOGRAM", "LITER", "L", ""].includes(u)) {
    const m = /(\d+)\s*DB\s*\/\s*(CS|KA|KARTON|DOB)/i.exec(product) ?? /\b(\d+)\s*X\s*\d/i.exec(product);
    if (m) return parseInt(m[1], 10);
  }
  return 1;
}

export function suggest(product: string, unit: string | null | undefined, items: SaleItemLite[], max = 3): Suggestion[] {
  const pt = new Set(tokens(product));
  if (!pt.size) return [];
  const pv = volumeLiters(product);
  const pg = grams(product);
  const out: Suggestion[] = [];
  for (const it of items) {
    const it_t = tokens(it.name);
    if (!it_t.length) continue;
    const common = it_t.filter((t) => pt.has(t) || [...pt].some((p) => p.length >= 5 && (p.startsWith(t) || t.startsWith(p))));
    if (!common.length) continue;
    let score = common.length / Math.max(it_t.length, 1);
    // a számlanév olyan megkülönböztető szava, ami a menütételben nincs (pl. ZERO, NULLA): kis levonás
    const extra = [...pt].filter((p) => !it_t.some((t) => t === p || (p.length >= 5 && (p.startsWith(t) || t.startsWith(p)))));
    if (extra.includes("nulla") || extra.includes("zero") || extra.includes("light")) score -= 0.35;
    score -= Math.min(0.3, 0.05 * extra.length);
    if (["nulla", "zero", "light"].some((m) => it_t.includes(m) && !pt.has(m))) score -= 0.35;
    // márkanév (első szó) egyezése sokat számít
    if (pt.has(it_t[0])) score += 0.3;
    const sv = saleVolume(it.sale_unit, it.name);
    if (pv && sv) {
      if (Math.abs(pv - sv) < 0.01) score += 0.4;
      else if (pv >= 3 && sv <= 1) score += 0.1; // hordó → csapolt
      else score -= 0.25;
    }
    const ig = grams(it.name);
    if (pg && ig) score += Math.abs(pg - ig) < 1 ? 0.2 : -0.4;
    out.push({ itemId: it.id, name: it.name, score: Math.round(score * 100) / 100, packQty: packGuess(product, unit, it), exact: extra.length === 0 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}

// ---------------- Árrés ----------------

export interface MarginResult {
  netSale: number; // nettó eladási ár (Ft)
  nominal: number; // nettó eladási ár − beszerzési egységár (Ft)
  pct: number; // árrés a nettó eladási ár %-ában
}

export function margin(grossSale: number, vatRate: number, unitCost: number): MarginResult {
  const netSale = grossSale / (1 + vatRate / 100);
  const nominal = netSale - unitCost;
  return { netSale: round2(netSale), nominal: round2(nominal), pct: netSale > 0 ? Math.round((nominal / netSale) * 1000) / 10 : 0 };
}

/** Bruttó beszerzési egységár: a számla nettó egységára a számlán szereplő ÁFA-kulccsal (ha hiányzik, 27 %). */
export function grossCost(netCost: number, costVat: number | null | undefined): number {
  const v = Number.isFinite(Number(costVat)) && costVat !== null && costVat !== undefined ? Number(costVat) : 27;
  return round2(netCost * (1 + v / 100));
}

export interface GrossMarginResult {
  grossSale: number; // bruttó menüár (Ft)
  grossCost: number; // bruttó beszerzési egységár (Ft)
  nominal: number; // bruttó menüár − bruttó beszerzési ár (Ft)
  pct: number; // árrés a bruttó menüár %-ában
  netPct: number; // ugyanez nettó/nettó alapon (eltérő ÁFA-kulcsnál ez a valós, levonható ÁFÁ-val)
  vatMismatch: boolean; // a beszerzés és az eladás ÁFA-kulcsa eltér
}

/** Ákos kérése (2026-12-04): bruttó beszerzési árat a bruttó menüárhoz. Azonos ÁFA-kulcsnál a % ugyanaz, mint nettóban. */
export function grossMargin(grossSale: number, saleVat: number, netCost: number, costVat: number | null | undefined): GrossMarginResult {
  const gc = grossCost(netCost, costVat);
  const nominal = grossSale - gc;
  const net = margin(grossSale, saleVat, netCost);
  const cv = costVat === null || costVat === undefined ? 27 : Number(costVat);
  return {
    grossSale,
    grossCost: gc,
    nominal: round2(nominal),
    pct: grossSale > 0 ? Math.round((nominal / grossSale) * 1000) / 10 : 0,
    netPct: net.pct,
    vatMismatch: cv !== saleVat,
  };
}

export type Level = "piros" | "sarga" | "zold";
export function level(pct: number, t: Thresholds): Level {
  return pct < t.piros ? "piros" : pct < t.sarga ? "sarga" : "zold";
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------- Fruit „Termék árak” beillesztés ----------------

export interface FruitRow {
  code: string | null;
  name: string;
  fruitCategory: string;
  category: Category | null;
  vat: number;
  price: number | null;
}

function num(s: string | undefined): number | null {
  if (s == null) return null;
  const t = s.replace(/\s|Ft/g, "").replace(",", ".");
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/**
 * A Fruit admin „Termék árak” táblázata kijelölve és bemásolva (Ctrl+A, Ctrl+C), vagy Excelből / CSV-ből.
 * Oszlopok a fejléc szerint (Kiszerelés ID, Termék, Kategória, ÁFA, Kalkulációs ár, Ár); fejléc nélkül ebben a sorrendben.
 */
export function parseFruitPaste(text: string): FruitRow[] {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : ";";
  const split = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
  let idx = { code: 0, name: 1, cat: 2, vat: 3, price: 5 };
  let start = 0;
  const hi = lines.findIndex((l) => {
    const cs = split(l).map((x) => x.toLowerCase());
    return cs.some((x) => /^term[eé]k/.test(x)) && cs.some((x) => /(^|\s)[aá]r$/.test(x));
  });
  if (hi >= 0 && hi < 5) {
    const h = split(lines[hi]).map((x) => x.toLowerCase());
    const find = (re: RegExp) => h.findIndex((x) => re.test(x));
    const price = h.findIndex((x) => /^(eladási )?ár$/.test(x));
    idx = {
      code: find(/id|kód|cikkszám/),
      name: find(/^term[eé]k( neve)?$|^n[eé]v$/),
      cat: find(/kateg/),
      vat: find(/áfa|afa/),
      price: price >= 0 ? price : find(/(^|\s)ár$/),
    };
    start = hi + 1;
  }
  const out: FruitRow[] = [];
  for (const l of lines.slice(start)) {
    const c = split(l);
    const name = c[idx.name] ?? "";
    if (!name) continue;
    const fruitCategory = idx.cat >= 0 ? (c[idx.cat] ?? "") : "";
    const vatM = /(\d+)\s*%/.exec(idx.vat >= 0 ? (c[idx.vat] ?? "") : "");
    out.push({
      code: idx.code >= 0 && c[idx.code] ? c[idx.code] : null,
      name,
      fruitCategory,
      category: categoryFromFruit(fruitCategory, name),
      vat: vatM ? parseInt(vatM[1], 10) : 27,
      price: num(c[idx.price]),
    });
  }
  return out;
}

/** Töménynél és bornál csak az üveges (palackos) sor kell az árrés-figyelőbe; a 2 cl / 4 cl / 1 dl sorok kimaradnak. */
export function isGlassServing(name: string, cat: Category | null): boolean {
  if (cat !== "tomeny" && cat !== "bor") return false;
  return /\s\d+(?:[,.]\d+)?\s*(cl|dl)$/i.test(name.trim()) || /\sdl$/i.test(name.trim());
}
