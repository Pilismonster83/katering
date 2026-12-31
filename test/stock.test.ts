import { describe, expect, it } from "vitest";
import {
  cleanCode,
  consumption,
  countQty,
  eanValid,
  fmtQty,
  isAlarming,
  matchSale,
  openFromWeight,
  parseSalesPaste,
  saleCategoryFromFruit,
  stockName,
  suggestFromPairs,
  variance,
} from "../src/stock";

const jager = { base_unit: "ml" as const, pack_size: 700, count_open: 1, tare_g: 500, full_g: 1180 };

describe("vonalkód", () => {
  it("tisztítás és EAN-ellenőrzés", () => {
    expect(cleanCode(" 5000112 637922 ")).toBe("5000112637922");
    expect(eanValid("5000112637922")).toBe(true);
    expect(eanValid("5000112637923")).toBe(false);
    expect(eanValid("96385074")).toBe(true);
    expect(eanValid("KISKOPAR-QR-1")).toBeNull();
  });
});

describe("standolt mennyiség", () => {
  it("nyitott üveg a tömegből, 0 és teli közé szorítva", () => {
    expect(openFromWeight(840, jager)).toBe(350);
    expect(openFromWeight(400, jager)).toBe(0);
    expect(openFromWeight(1300, jager)).toBe(700);
    expect(openFromWeight(840, { ...jager, tare_g: null })).toBeNull();
  });
  it("teli + mért + becsült + laza", () => {
    const r = countQty(jager, { full_qty: 3, open_weights: [840], open_parts: [0.5] });
    expect(r.qty).toBe(3 * 700 + 350 + 350);
    expect(r.errors).toEqual([]);
    expect(countQty({ ...jager, tare_g: null }, { open_weights: [800] }).errors.length).toBe(1);
    expect(countQty(jager, { full_qty: -1 }).errors.length).toBe(1);
    expect(countQty({ base_unit: "g", pack_size: 1, count_open: 0, tare_g: null, full_g: null }, { loose_qty: 1250 }).qty).toBe(1250);
  });
  it("olvasható kiírás", () => {
    expect(fmtQty(2450, { base_unit: "ml", pack_size: 700, pack_label: "üveg" })).toBe("3,5 üveg (2,45 l)");
    expect(fmtQty(12, { base_unit: "db", pack_size: 1 })).toBe("12 db");
  });
});

describe("javaslat az árrés-párosításból", () => {
  it("tömény: üveg + 4 cl és üveges eladás", () => {
    const s = suggestFromPairs([
      { product_key: "JAGERMEISTER 0,7L 35%", product: "JAGERMEISTER 0,7L 35%", ean: "4067700014412", unit: "PIECE", sale_item_id: "a", sale_name: "Jägermeister 4cl", sale_unit: "4 cl", sale_category: "tomeny", pack_qty: 17.5 },
      { product_key: "JAGERMEISTER 0,7L 35%", product: "JAGERMEISTER 0,7L 35%", ean: "4067700014412", unit: "PIECE", sale_item_id: "b", sale_name: "Jägermeister 0,7l", sale_unit: "0,7 l", sale_category: "tomeny", pack_qty: 1 },
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ name: "Jagermeister 0,7 l", base_unit: "ml", pack_size: 700, count_open: 1, factor: 700 });
    expect(s[0].recipes).toEqual([
      { sale_item_id: "a", sale_name: "Jägermeister 4cl", qty: 40 },
      { sale_item_id: "b", sale_name: "Jägermeister 0,7l", qty: 700 },
    ]);
    expect(stockName("COCA COLA 0.25")).toBe("Coca Cola 0,25 l");
  });
  it("karton üdítő és hordós sör", () => {
    const [cola] = suggestFromPairs([{ product_key: "COCA COLA 0.25", product: "COCA COLA 0.25", ean: null, unit: "PIECE", sale_item_id: "c", sale_name: "Coca Cola db", sale_unit: "db", sale_category: "udito", pack_qty: 24 }]);
    expect(cola).toMatchObject({ base_unit: "ml", pack_size: 250, factor: 24 * 250, count_open: 0 });
    expect(cola.recipes[0].qty).toBe(250);
    const [keg] = suggestFromPairs([{ product_key: "PILSNER URQUELL 30L", product: "PILSNER URQUELL 30L", ean: null, unit: "PIECE", sale_item_id: "p", sale_name: "Pilsner csapoltsör 0,3l", sale_unit: "0,3 l", sale_category: "sor", pack_qty: 100 }]);
    expect(keg).toMatchObject({ pack_size: 30000, pack_label: "hordó", count_open: 1, factor: 30000 });
    expect(keg.recipes[0].qty).toBe(300);
    const [chips] = suggestFromPairs([{ product_key: "CHIO CHIPS 60G", product: "CHIO CHIPS 60G", ean: null, unit: "PIECE", sale_item_id: "x", sale_name: "Chips db", sale_unit: "db", sale_category: "ragcsa", pack_qty: 1 }]);
    expect(chips).toMatchObject({ base_unit: "db", pack_size: 1, factor: 1 });
  });
});

describe("eltérés", () => {
  it("elméleti készlet, hiány %-ban és forintban", () => {
    // nyitó 2100 ml, bevét 1400, eladás 50 × 40 = 2000 → elméleti 1500; standolt 1350 → −150 ml
    const v = variance(2100, { receipts: 1400, transfers: 0, scrap: 0, other: 0, sales: 2000 }, 1350, 10);
    expect(v.expected).toBe(1500);
    expect(v.diff).toBe(-150);
    expect(v.pct).toBe(-7); // a tényleges fogyáshoz (2150 ml) mérve
    expect(v.value).toBe(-1500);
    expect(isAlarming(v, { pct: 3, ft: 1000 })).toBe(true);
    expect(isAlarming(v, { pct: 3, ft: 2000 })).toBe(false);
    expect(isAlarming(variance(100, { receipts: 0, transfers: 0, scrap: 0, other: 0, sales: 0 }, 120, 1), { pct: 0, ft: 0 })).toBe(false);
  });
  it("recept szerinti fogyás", () => {
    const m = consumption(
      [
        { sale_item_id: "mojito", qty: 10 },
        { sale_item_id: "rum4", qty: 5 },
      ],
      [
        { sale_item_id: "mojito", stock_item_id: "rum", qty: 40 },
        { sale_item_id: "mojito", stock_item_id: "menta", qty: 8 },
        { sale_item_id: "rum4", stock_item_id: "rum", qty: 40 },
      ],
    );
    expect(m.get("rum")).toBe(600);
    expect(m.get("menta")).toBe(80);
  });
});

describe("Fruit termékforgalom beillesztve", () => {
  const text = [
    "Kategória\tTermék\tKiszerelés\tMennyiség\tTeljes bruttó ár\tTeljes nettó ár\tKedvezmény\tKedvezményes nettó ár\tKedvezményes bruttó ár",
    "Üdítők - üdítő üveges\t\t\t381\t259790\t204558\t31390\t179843\t228400",
    "\tCoca Cola\tdb\t108\t70200\t55276\t8970\t48213\t61230",
    "\tKinley tonic\tdb\t56\t36400\t28661\t4875\t24823\t31525",
    "Koktélok\t\t\t40\t100000\t0\t0\t0\t100000",
    "\tMojito\tdb\t40\t100000\t78740\t0\t78740\t100000",
    "Csapolt sörök\t\t\t103\t\t\t\t\t",
    "\tPeroni csapoltsör\t0,3l\t103\t87550\t68937\t0\t68937\t87550",
    "Összesen\t\t\t\t5412780\t4718813\t444822\t4323097\t4967958",
  ].join("\n");
  it("csoportsorok, kiszerelés a névben, kedvezményes bruttó", () => {
    const { rows, header } = parseSalesPaste(text);
    expect(header).toBe(true);
    expect(rows.map((r) => r.name)).toEqual(["Coca Cola db", "Kinley tonic db", "Mojito db", "Peroni csapoltsör 0,3l"]);
    expect(rows[0]).toMatchObject({ category: "Üdítők - üdítő üveges", qty: 108, amount: 61230 });
    expect(rows[2].category).toBe("Koktélok");
  });
  it("párosítás a cikktörzzsel (Fruit-név kiszereléssel)", () => {
    const items = [
      { id: "1", name: "Coca Cola db", external_code: "84" },
      { id: "2", name: "Peroni csapoltsör 0,3 l", external_code: null },
    ];
    expect(matchSale({ code: null, name: "Coca Cola db" }, items)).toBe("1");
    expect(matchSale({ code: null, name: "Peroni csapoltsör 0,3l" }, items)).toBe("2");
    expect(matchSale({ code: null, name: "Mojito db" }, items)).toBeNull();
    expect(saleCategoryFromFruit("Koktélok")).toBe("koktel");
    expect(saleCategoryFromFruit("Ételek")).toBe("etel");
    expect(saleCategoryFromFruit("Üdítők - üdítő üveges")).toBe("udito");
  });
});

describe("Fruit-koktélreceptek", () => {
  it("összetevő keresése név alapján", async () => {
    const { FRUIT_COCKTAILS, findSeedItem } = await import("../src/stock");
    const items = [{ name: "Coca Cola zéro 0,25 l" }, { name: "Coca Cola 0,25 l" }, { name: "Bacardi Carta Blanca 1 l" }, { name: "Cappy narancs 0,33 PET" }];
    const li = FRUIT_COCKTAILS.find((r) => r.key === "longislandicetea")!;
    expect(findSeedItem(li.ingredients[0], items)?.name).toBe("Coca Cola 0,25 l");
    expect(findSeedItem(li.ingredients[1], items)?.name).toBe("Bacardi Carta Blanca 1 l");
    const ts = FRUIT_COCKTAILS.find((r) => r.key === "tequilasunrise")!;
    expect(findSeedItem(ts.ingredients[1], items)).toBeNull();
    expect(li.ingredients.reduce((s, i) => s + (i.base_unit === "ml" && i.category === "tomeny" ? i.qty : 0), 0)).toBe(80);
  });
});
