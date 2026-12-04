import { describe, expect, it } from "vitest";
import {
  categoryFromFruit,
  effectiveUnitPrice,
  isGlassServing,
  level,
  margin,
  packGuess,
  parseFruitPaste,
  productKey,
  saleUnitFromName,
  suggest,
  thresholdsFor,
  usableLine,
  volumeLiters,
} from "../src/margin";

const line = (p: Partial<Parameters<typeof usableLine>[0]>) => ({
  company: "PIL",
  supplier: "Teszt Kft.",
  invoice_number: "A-1",
  issue_date: "2026-12-01",
  line_no: 1,
  product: "COCA COLA 0.25",
  quantity: 24,
  unit: "PIECE",
  net_unit_price: 233,
  net_amount: 5592,
  ...p,
});

describe("beszerzési sor", () => {
  it("betétdíj, jóváírás, kerekítés, logisztika nem ár", () => {
    expect(usableLine(line({}))).toBe(true);
    expect(usableLine(line({ is_deposit: 1 }))).toBe(false);
    expect(usableLine(line({ is_credit_note: 1, quantity: -1 }))).toBe(false);
    expect(usableLine(line({ product: "KEREKÍTÉS(ÁFA)", net_unit_price: 0, net_amount: 0 }))).toBe(false);
    expect(usableLine(line({ product: "LOGISZTIKAI DÍJ", quantity: 1, net_unit_price: 1350, net_amount: 1350 }))).toBe(false);
    expect(usableLine(line({ product: "ÜVEG COCA 0.25" }))).toBe(false);
  });
  it("kedvezményes sornál az összegből számol", () => {
    expect(effectiveUnitPrice({ quantity: 1, net_unit_price: 11567.79, net_amount: 8618.79 })).toBeCloseTo(8618.79);
    expect(effectiveUnitPrice({ quantity: 24, net_unit_price: 233.083333, net_amount: 5594 })).toBeCloseTo(233.08, 1);
    expect(effectiveUnitPrice({ quantity: 20, net_unit_price: 177, net_amount: 0 })).toBe(177);
  });
  it("kulcs: egységes írás", () => {
    expect(productKey("  Unicum 1L     40% ")).toBe("UNICUM 1L 40%");
  });
});

describe("űrtartalom, kiszerelés", () => {
  it("névből", () => {
    expect(volumeLiters("COCA COLA 0.25")).toBe(0.25);
    expect(volumeLiters("PILSNER URQUELL 30L")).toBe(30);
    expect(volumeLiters("Bumbu rum 0,7l")).toBe(0.7);
    expect(volumeLiters("Piroska szörp szódával 5dl")).toBe(0.5);
    expect(volumeLiters("Primátor Lager 11° 5% 0,5 L/20+ü+r-többutas")).toBe(0.5);
    expect(volumeLiters("Coca Cola db")).toBeNull();
    expect(saleUnitFromName("Bumbu rum 0,7l")).toBe("0,7 l");
    expect(saleUnitFromName("Jägermeister l")).toBe("l");
    expect(saleUnitFromName("Coca Cola db")).toBe("db");
  });
  it("hordó → korsók száma, palackméret aránya, egyébként 1", () => {
    expect(packGuess("PILSNER URQUELL 30L", "PIECE", { name: "Pilsner csapoltsör 0,5l", sale_unit: "0,5 l", category: "sor" })).toBe(60);
    expect(packGuess("PILSNER URQUELL 30L", "PIECE", { name: "Pilsner csapoltsör 0,3l", sale_unit: "0,3 l", category: "sor" })).toBe(100);
    expect(packGuess("0.7L METAXA 7* 40%", "DB", { name: "Metaxa 7* l", sale_unit: "l", category: "tomeny" })).toBe(0.7);
    expect(packGuess("PERONI STILE CAPRI 0.33", "PIECE", { name: "Peroni csapoltsör 0,5l", sale_unit: "0,5 l", category: "sor" })).toBe(1);
    expect(packGuess("113.5G BEYOND BURGER (10DB/CS)", "KA", null)).toBe(10);
    expect(packGuess("COCA COLA 0.25", "PIECE", { name: "Coca Cola db", sale_unit: "db", category: "udito" })).toBe(1);
  });
});

describe("javaslat", () => {
  const items = [
    { id: "cola", name: "Coca Cola db", category: "udito", sale_unit: "db" },
    { id: "zero", name: "Coca cola zéro db", category: "udito", sale_unit: "db" },
    { id: "mil", name: "Primator Mother in law 4,7% sör db", category: "sor", sale_unit: "db" },
    { id: "free", name: "Primator Mother in law (free) alkoholmentes 0,5% sör db", category: "sor", sale_unit: "db" },
    { id: "chio", name: "Chio sós 60g db", category: "ragcsa", sale_unit: "db" },
    { id: "bumbu", name: "Bumbu rum 0,7l", category: "tomeny", sale_unit: "0,7 l" },
  ];
  it("a legjobb egyezés elöl", () => {
    expect(suggest("COCA COLA 0.25", "PIECE", items)[0].itemId).toBe("cola");
    expect(suggest("COCA COLA ZERO 0.5 (DRS)", "PIECE", items)[0].itemId).toBe("zero");
    expect(suggest("Primátor Mother in law 11° 4,7% 0,5 L/20+ü+r-többutas", "PIECE", items)[0].itemId).toBe("mil");
    expect(suggest("Primátor Mother in law (free) alkoholmentes 0,5% 0,5 L/20+ü+r-többutas", "PIECE", items)[0].itemId).toBe("free");
    expect(suggest("CHIO 60G SÓS", "PIECE", items)[0].itemId).toBe("chio");
    expect(suggest("BUMBU ORIGINAL RUM 0.7 40% (DRS)", "PIECE", items)[0].itemId).toBe("bumbu");
  });
  it("alapanyagnál nincs erős javaslat", () => {
    const s = suggest("850G ARO TEJFÖL VÖDRÖS 20%", "DB", items);
    expect(s.every((x) => x.score < 0.8)).toBe(true);
  });
});

describe("árrés", () => {
  it("nettó eladási árhoz képest", () => {
    const m = margin(650, 27, 233.08); // Coca-Cola 0,25: 650 Ft bruttó, 233 Ft nettó beszerzés
    expect(m.netSale).toBeCloseTo(511.81, 1);
    expect(m.nominal).toBeCloseTo(278.73, 1);
    expect(m.pct).toBeCloseTo(54.5, 1);
  });
  it("színkód és kategória-küszöb", () => {
    const t = thresholdsFor({ piros: 50, sarga: 65, kategoriak: { tomeny: { piros: 60, sarga: 70 } } }, "tomeny");
    expect(t).toEqual({ piros: 60, sarga: 70 });
    expect(level(55, t)).toBe("piros");
    expect(level(55, thresholdsFor({ piros: 50, sarga: 65 }, "udito"))).toBe("sarga");
    expect(level(80, t)).toBe("zold");
  });
});

describe("Fruit beillesztés", () => {
  const text = [
    "Kiszerelés ID\tTermék\tKategória\tÁFA\tKalkulációs ár\tÁr\tkiskoparbistro",
    "84\tCoca Cola db\tÜdítők - üdítő üveges\tItal (27%)\t\t650\t650",
    "368\tHázias húsleves adag\tÉtelek\tEtel (5%)\t\t2450\t2450",
    "327\tBumbu rum 0,7l\tRövid italok - Rum\tItal (27%)\t\t31500\t31500",
    "100000040\tBumbu rum 4cl\tRövid italok - Rum\tItal (27%)\t\t2000\t2000",
    "505\tPiroska málna szörp csapvízzel 5dl\tHelyben készített alkoholmentes ital - Szörpök\tItal (5%)\t\t450\t450",
    "94\tDRS db\tÜdítők\tDRS (0%)\t\t50\t50",
  ].join("\n");
  it("oszlopok a fejléc szerint, kategória, ÁFA", () => {
    const r = parseFruitPaste(text);
    expect(r).toHaveLength(6);
    expect(r[0]).toMatchObject({ code: "84", name: "Coca Cola db", category: "udito", vat: 27, price: 650 });
    expect(r[1].category).toBeNull();
    expect(r[4]).toMatchObject({ category: "szorp", vat: 5, price: 450 });
    expect(r[5].category).toBeNull();
    expect(isGlassServing(r[3].name, r[3].category)).toBe(true);
    expect(isGlassServing(r[2].name, r[2].category)).toBe(false);
  });
  it("kategória-leképezés", () => {
    expect(categoryFromFruit("Ételek - Snack")).toBe("ragcsa");
    expect(categoryFromFruit("Sörök - hordós sör")).toBe("sor");
    expect(categoryFromFruit("Koktélok")).toBeNull();
  });
});

describe("bruttó/bruttó árrés", async () => {
  const { grossMargin, grossCost } = await import("../src/margin");
  it("azonos ÁFA-kulcsnál a % megegyezik a nettóval, a Ft bruttó", () => {
    const m = grossMargin(650, 27, 233.08, 27);
    expect(grossCost(233.08, 27)).toBe(296.01);
    expect(m.grossCost).toBe(296.01);
    expect(m.nominal).toBe(353.99);
    expect(m.pct).toBe(m.netPct);
    expect(m.vatMismatch).toBe(false);
  });
  it("eltérő ÁFA-kulcsot jelez, a nettó árrést is visszaadja", () => {
    const m = grossMargin(800, 27, 300, 18);
    expect(m.vatMismatch).toBe(true);
    expect(m.grossCost).toBe(354);
    expect(m.pct).toBe(55.8);
    expect(m.netPct).toBe(52.4);
  });
  it("hiányzó ÁFA-kulcsnál 27 %", () => {
    expect(grossCost(100, null)).toBe(127);
  });
});
