import { describe, expect, it } from "vitest";
import { MONTHLY_QUESTIONS, cleanAnswers, prevPeriod, periodOf, trainingGaps } from "../src/leader";
import { reviewAreas } from "../src/routes/leader";

describe("havi belső ellenőrzőlista", () => {
  it("a 26.6 pont 16 kérdése", () => expect(MONTHLY_QUESTIONS).toHaveLength(16));
  it("hiányzó válaszok és leírás nélküli eltérések", () => {
    const qs = ["A", "B", "C"];
    const r = cleanAnswers([{ ok: true }, { ok: false, note: "  " }, { ok: "igen" }], qs);
    expect(r.answers.map((a) => a.ok)).toEqual([true, false, null]);
    expect(r.missing).toBe(1);
    expect(r.noNote).toEqual(["B"]);
  });
  it("a korábbi eltérés-azonosító megmarad, ha a kérdés ugyanaz", () => {
    const r = cleanAnswers([{ ok: false, note: "x", deviationId: "hamis" }], ["A"], [{ q: "A", ok: false, note: "x", deviationId: "d1" }]);
    expect(r.answers[0].deviationId).toBe("d1");
    expect(cleanAnswers([{ ok: false, note: "x" }], ["A"], [{ q: "Z", ok: false, note: null, deviationId: "d1" }]).answers[0].deviationId).toBeNull();
  });
  it("nem tömb bemenet", () => expect(cleanAnswers("x", ["A"]).missing).toBe(1));
  it("időszakok", () => {
    expect(periodOf("2026-12-01")).toBe("2026-12");
    expect(prevPeriod("2026-01")).toBe("2025-12");
    expect(prevPeriod("2026-10")).toBe("2026-09");
  });
});

describe("oktatási hiányok", () => {
  const today = "2026-12-01";
  it("új dolgozó: belépő és allergén hiányzik", () => {
    expect(trainingGaps([], { sushi: false }, today)).toEqual(["Belépő oktatás hiányzik", "Allergén-oktatás hiányzik"]);
  });
  it("sushi-felelősnél a sushi-oktatás is kell", () => {
    const l = [
      { kind: "belepo" as const, day: "2026-06-01", accepted: true },
      { kind: "allergen" as const, day: "2026-06-01", accepted: true },
    ];
    expect(trainingGaps(l, { sushi: true }, today)).toEqual(["Sushi-oktatás hiányzik"]);
    expect(trainingGaps(l, { sushi: false }, today)).toEqual([]);
  });
  it("éves ismétlő 365 nap után, el nem fogadott nyilatkozat", () => {
    const l = [
      { kind: "belepo" as const, day: "2025-11-01", accepted: true },
      { kind: "allergen" as const, day: "2025-11-01", accepted: false },
    ];
    expect(trainingGaps(l, { sushi: false }, today)).toEqual(["Éves ismétlő oktatás esedékes", "1 nyilatkozat nincs elfogadva"]);
    expect(trainingGaps([...l, { kind: "eves", day: "2026-11-20", accepted: true }], { sushi: false }, today)).toEqual(["1 nyilatkozat nincs elfogadva"]);
  });
});

describe("átnézési jog", () => {
  const base = { isSuperadmin: false, leaderRole: null, perms: [] as string[], workRoles: [] as string[] };
  it("admin mindkét terület", () => expect(reviewAreas({ ...base, leaderRole: "admin" } as never)).toEqual(["pult", "konyha"]));
  it("műszakfelelős a saját területe", () => {
    expect(reviewAreas({ ...base, perms: ["muszakfelelos"], workRoles: ["pultos"] } as never)).toEqual(["pult"]);
    expect(reviewAreas({ ...base, workRoles: ["pultos"] } as never)).toEqual([]);
  });
  it("könyvelő nem néz át", () => expect(reviewAreas({ ...base, leaderRole: "konyvelo" } as never)).toEqual([]));
});
