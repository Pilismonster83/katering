import { describe, expect, it } from "vitest";
import { cleanDoc, cleanInspection, reminderStage, scopeOfKind, validity } from "../src/authority";
import { canSeeDoc } from "../src/routes/authority";
import type { Actor } from "../src/types";

const actor = (o: Partial<Actor> & { id?: string }) =>
  ({ user: { id: o.id ?? "u1" }, unit: { id: "kiskopar", timezone: "Europe/Budapest" }, isSuperadmin: false, leaderRole: null, workRoles: ["pultos"], perms: [], ...o }) as unknown as Actor;

describe("iratok láthatósága", () => {
  const emp = { scope: "dolgozoi" as const, owner_user_id: "u1", shift_visible: 0, active: 1 };
  const comp = { scope: "ceges" as const, owner_user_id: null, shift_visible: 1, active: 1 };
  it("dolgozói irat: csak a dolgozó, az ügyvezető és a könyvelő", () => {
    expect(canSeeDoc(actor({}), emp, true)).toBe(true);
    expect(canSeeDoc(actor({ id: "u2" }), emp, true)).toBe(false);
    expect(canSeeDoc(actor({ id: "u2", leaderRole: "admin" }), emp, true)).toBe(false);
    expect(canSeeDoc(actor({ id: "u2", leaderRole: "konyvelo" }), emp, false)).toBe(true);
    expect(canSeeDoc(actor({ id: "u2", isSuperadmin: true }), emp, false)).toBe(true);
  });
  it("céges irat: vezető mindig, dolgozó csak műszakban és ha bemutatható", () => {
    expect(canSeeDoc(actor({}), comp, true)).toBe(true);
    expect(canSeeDoc(actor({}), comp, false)).toBe(false);
    expect(canSeeDoc(actor({}), { ...comp, shift_visible: 0 }, true)).toBe(false);
    expect(canSeeDoc(actor({ leaderRole: "admin" }), { ...comp, shift_visible: 0 }, false)).toBe(true);
  });
});

describe("irat adatai", () => {
  it("a fajta dönti el a kört; dolgozói irat nem lehet műszakban bemutatható", () => {
    expect(scopeOfKind("felir")).toBe("ceges");
    expect(scopeOfKind("egeszsegugyi")).toBe("dolgozoi");
    const r = cleanDoc({ kind: "egeszsegugyi", ownerUserId: "u1", shiftVisible: true });
    expect("doc" in r && r.doc.shiftVisible).toBe(false);
    expect("doc" in r && r.doc.title).toBe("Egészségügyi alkalmasság");
    expect(cleanDoc({ kind: "egeszsegugyi" })).toEqual({ error: "Válaszd ki, melyik dolgozó irata." });
    expect(cleanDoc({ kind: "x" })).toEqual({ error: "Válaszd ki az irat fajtáját." });
    expect(cleanDoc({ kind: "felir", validUntil: "2027-13" })).toEqual({ error: "Az érvényesség vége érvénytelen dátum." });
  });
  it("érvényesség és emlékeztető lépcsők", () => {
    expect(validity(null, "2026-12-01", 30)).toBeNull();
    expect(validity("2026-11-30", "2026-12-01", 30)).toBe("lejart");
    expect(validity("2026-12-20", "2026-12-01", 30)).toBe("hamarosan");
    expect(validity("2027-03-01", "2026-12-01", 30)).toBe("ervenyes");
    expect(reminderStage("2026-12-25", "2026-12-01", 30)).toBe("elore");
    expect(reminderStage("2026-12-05", "2026-12-01", 30)).toBe("het");
    expect(reminderStage("2026-12-01", "2026-12-01", 30)).toBe("lejar");
    expect(reminderStage("2027-02-01", "2026-12-01", 30)).toBeNull();
  });
});

describe("ellenőrzés rögzítése", () => {
  it("ellenőr és időpont kötelező, a határidős teendőhöz dátum kell", () => {
    expect(cleanInspection({ startedAt: "2026-12-01T10:00:00Z" })).toEqual({ error: "Add meg az ellenőr nevét." });
    expect(cleanInspection({ inspector: "Kiss Anna" })).toEqual({ error: "Add meg az ellenőrzés időpontját." });
    expect(cleanInspection({ inspector: "Kiss Anna", startedAt: "2026-12-01T10:00:00Z", tasks: [{ text: "Kártevőirtási munkalap pótlása" }] })).toEqual({ error: "Add meg a határidőt: Kártevőirtási munkalap pótlása" });
    const r = cleanInspection({ inspector: "Kiss Anna", startedAt: "2026-12-01T10:00:00Z", tasks: [{ text: "", dueDay: "" }, { text: "Pótlás", dueDay: "2026-12-15" }] });
    expect("insp" in r && r.insp.tasks).toEqual([{ text: "Pótlás", dueDay: "2026-12-15", ownerId: null }]);
  });
});
