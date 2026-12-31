import { describe, expect, it } from "vitest";
import { cleanDenoms, cleanVals, diffCash, summarize } from "../src/cash";
import { crc32, xlsx } from "../src/xlsx";

describe("kasszazárás", () => {
  const vals = { nyito: 50000, forgalom: 412000, kartya_terminal: 250000, kartya_penztargep: 250000, kp_penztargep: 162000, befizetes: 0, kifizetes: 12000 };
  it("egyeztetés: elvárt fióktartalom, különbözetek, borítékba tehető összeg", () => {
    // elvárt: 50 000 + 162 000 − 12 000 = 200 000
    const s = summarize(vals, { "20000": 9, "10000": 2 }, 50000);
    expect(s.counted).toBe(200000);
    expect(s.expectedCash).toBe(200000);
    expect(s.cashDiff).toBe(0);
    expect(s.cardDiff).toBe(0);
    expect(s.turnoverDiff).toBe(0);
    expect(s.envelope).toBe(150000);
    expect(s.hasDifference).toBe(false);
    expect(s.missing).toEqual([]);
    const h = summarize({ ...vals, kartya_terminal: 249500 }, { "20000": 9, "10000": 1, "5000": 1 }, 50000);
    expect(h.cashDiff).toBe(-5000);
    expect(h.cardDiff).toBe(-500);
    expect(h.hasDifference).toBe(true);
  });
  it("hiányzó kötelező mezők és üres címletjegyzék", () => {
    expect(summarize({ nyito: 50000 }, {}, 50000).missing).toContain("Címletjegyzék");
    expect(summarize({ nyito: 50000 }, {}, 50000).missing).toContain("Napi összes forgalom (készpénz + kártya)");
  });
  it("bemenet tisztítása: szóköz, pont mint ezres elválasztó; negatív és tört darab hibás", () => {
    expect(cleanVals({ forgalom: "412 000", nyito: "50.000" }).vals).toEqual({ forgalom: 412000, nyito: 50000 });
    expect(cleanVals({ forgalom: "-5" }).invalid.length).toBe(1);
    expect(cleanDenoms({ "20000": "3", "5": 0 }).denoms).toEqual({ "20000": 3 });
    expect(cleanDenoms({ "100": "1.5" }).invalid).toEqual(["100 Ft"]);
  });
  it("változások mezőnként, olvasható névvel", () => {
    const d = diffCash({ vals: { forgalom: 1 }, denoms: { "500": 2 }, note: null }, { vals: { forgalom: 2 }, denoms: { "500": 2, "100": 1 }, note: "x" });
    expect(d.map((x) => x.field)).toEqual(["Napi összes forgalom (készpénz + kártya)", "100 Ft (db)", "Megjegyzés"]);
  });
});

describe("xlsx", () => {
  it("CRC32 helyes", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("érvényes ZIP-fejléc és munkalapok", () => {
    const b = xlsx([{ name: "A", rows: [["Nap", "Összeg"], ["2026-12-01", 1000]] }, { name: "B", rows: [["x"]] }]);
    expect([b[0], b[1], b[2], b[3]]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(b);
    expect(text).toContain("xl/worksheets/sheet2.xml");
    expect(text).toContain("<v>1000</v>");
    expect(text).toContain("Összeg");
  });
});
