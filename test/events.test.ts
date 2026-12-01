import { describe, expect, it } from "vitest";
import { EVENT_PHASES, OUTDOOR_PHASES, cleanLessons, defaultDue, haccpItems, inventory, phaseOpen, roundPrice } from "../src/events";

const ph = (k: string) => [...EVENT_PHASES, ...OUTDOOR_PHASES].find((p) => p.key === k)!;

describe("rendezvény", () => {
  it("a szakaszok a nap közeledtével nyílnak meg", () => {
    expect(phaseOpen(ph("egyeztetes"), "2026-12-20", "2026-11-01").open).toBe(true);
    expect(phaseOpen(ph("het1"), "2026-12-20", "2026-12-12")).toEqual({ opensOn: "2026-12-13", open: false });
    expect(phaseOpen(ph("het1"), "2026-12-20", "2026-12-13").open).toBe(true);
    expect(phaseOpen(ph("aznap"), "2026-12-20", "2026-12-19").open).toBe(false);
  });

  it("határidő: a szakasz szerint, de nem a létrehozás előtt", () => {
    expect(defaultDue(ph("het2_4"), "2026-12-31", "2026-12-01")).toBe("2026-12-17");
    expect(defaultDue(ph("egyeztetes"), "2026-12-10", "2026-12-01")).toBe("2026-12-01");
    expect(defaultDue(ph("utana"), "2026-12-10", "2026-12-01")).toBe("2026-12-12");
  });

  it("HACCP-teendők az ételekből: melegen tartás, lehűtés + újramelegítés, ételminta 29 adag fölött", () => {
    const r = haccpItems("rendezveny", "Céges vacsora", [
      { id: "m1", name: "Gulyás", portions: 40, service: "meleg" },
      { id: "m2", name: "Pörkölt", portions: 29, service: "lehutott" },
      { id: "m3", name: "Saláta", portions: 50, service: "hideg" },
    ]);
    expect(r.map((x) => x.autoKey)).toEqual(["m1:meleg", "m1:minta", "m2:lehutes", "m2:ujramelegites", "m3:minta"]);
    expect(r.find((x) => x.autoKey === "m2:lehutes")!.phase).toBe("elozo");
    expect(r.find((x) => x.autoKey === "m1:minta")!.link).toContain("adag=40");
    expect(haccpItems("kitelepules", "Majális", [{ id: "k", name: "Lángos", portions: 10, service: "meleg" }])[0].phase).toBe("helyszin");
  });

  it("leltárív: fogyás, várható bevétel, eszközhiány", () => {
    const inv = inventory([
      { kind: "termek", text: "RePohár", qty_out: 200, qty_back: 120, price: 1000, unit: "db" },
      { kind: "termek", text: "Csapolt sör", qty_out: 100, qty_back: 30, price: 1200, unit: "l" },
      { kind: "termek", text: "Bor", qty_out: 10, qty_back: null, price: 4000, unit: "palack" },
      { kind: "eszkoz", text: "Sörnyitó", qty_out: 2, qty_back: 1, price: null, unit: "db" },
      { kind: "eszkoz", text: "Szék", qty_out: 2, qty_back: 2, price: null, unit: "db" },
      { kind: "teendo", text: "x", qty_out: null, qty_back: null, price: null, unit: null },
    ]);
    expect(inv.expectedRevenue).toBe(80 * 1000 + 70 * 1200);
    expect(inv.missing).toEqual([{ text: "Sörnyitó", unit: "db", out: 2, back: 1, missing: 1 }]);
    expect(inv.notBack).toBe(1);
    expect(roundPrice(1249)).toBe(1200);
  });

  it("lezárás: mindhárom tapasztalat kötelező", () => {
    expect(cleanLessons({ jol: "a", hianyzott: "", maskepp: "c" })).toBeNull();
    expect(cleanLessons({ jol: " a ", hianyzott: "b", maskepp: "c" })).toEqual({ jol: "a", hianyzott: "b", maskepp: "c" });
  });
});
