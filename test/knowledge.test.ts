import { describe, expect, it } from "vitest";
import { cardContent, cleanCard, cleanDish, isSpecial } from "../src/knowledge";

const INC = new Set(["incidens:rendorseg"]);

describe("tudástár", () => {
  it("kártya: kötelező cím, ismert jelentésfajta, tisztított számok és naplók", () => {
    expect(cleanCard({ kind: "helyzet" }, INC)).toEqual({ error: "A cím kötelező." });
    expect(cleanCard({ kind: "helyzet", title: "x", incident: "incidens:ismeretlen" }, INC)).toEqual({ error: "Ismeretlen jelentésfajta." });
    const r = cleanCard(
      { kind: "helyzet", title: " Dulakodás ", steps: "Hívd a 112-t\n\nÉrtesítsd a vezetőt", phones: [{ label: "Segélyhívó", number: "1 12" }, { label: "rossz", number: "x" }], logKinds: ["huto", "nincs"], incident: "incidens:rendorseg" },
      INC,
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.card.title).toBe("Dulakodás");
    expect(r.card.steps).toEqual(["Hívd a 112-t", "Értesítsd a vezetőt"]);
    expect(r.card.phones).toEqual([{ label: "Segélyhívó", number: "112" }]);
    expect(r.card.logKinds).toEqual(["huto"]);
  });

  it("tétel: allergén csak A–N, ár egész forint, M2-jel ellenőrzése", () => {
    const r = cleanDish({ kind: "ital", name: "Pilsner", price: "1 290", allergens: ["A", "Z", "A"], prepMode: "M vagy H" });
    if ("error" in r) throw new Error(r.error);
    expect(r.dish.price).toBe(1290);
    expect(r.dish.allergens).toEqual(["A"]);
    expect(r.dish.special).toBeNull();
    expect("error" in cleanDish({ kind: "etel", name: "x", prepMode: "Q" })).toBe(true);
    for (const m of ["N + R", "F vagy hűtve", "R vagy F", "—"]) expect("error" in cleanDish({ kind: "etel", name: "x", prepMode: m })).toBe(false);
    expect("error" in cleanDish({ kind: "etel" })).toBe(true);
  });

  it("különleges ital: árküszöb, kézi felülírás", () => {
    expect(isSpecial({ kind: "ital", price: 2600, special: null }, 2500)).toBe(true);
    expect(isSpecial({ kind: "ital", price: 2400, special: null }, 2500)).toBe(false);
    expect(isSpecial({ kind: "ital", price: 2600, special: 0 }, 2500)).toBe(false);
    expect(isSpecial({ kind: "ital", price: 900, special: 1 }, 2500)).toBe(true);
    expect(isSpecial({ kind: "etel", price: 9000, special: null }, 2500)).toBe(false);
    expect(isSpecial({ kind: "ital", price: null, special: null }, 2500)).toBe(false);
  });

  it("a kártya tartalmának változása felismerhető (új nyugtázás)", () => {
    const a = { description: "x", origin: null, taste: null, serving: null, faq: "[]", photo_id: null };
    expect(cardContent(a)).toBe(cardContent({ ...a }));
    expect(cardContent(a)).not.toBe(cardContent({ ...a, serving: "hidegen" }));
  });
});
