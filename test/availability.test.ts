import { describe, expect, it } from "vitest";
import { availConflict, availabilityWarnings, cleanAvailability, swapActions } from "../src/availability";
import { unitSlug } from "../src/routes/units";

const slot = { day: "2026-12-04", start: "11:30", end: "23:00" }; // péntek
describe("elérhetőség", () => {
  it("egész nap egy adott napon", () => {
    expect(availConflict({ day: "2026-12-04", weekday: null, from_time: null, to_time: null }, slot)).toBe(true);
    expect(availConflict({ day: "2026-12-05", weekday: null, from_time: null, to_time: null }, slot)).toBe(false);
  });
  it("heti ismétlődő, időablak átfedése", () => {
    expect(availConflict({ day: null, weekday: 5, from_time: "08:00", to_time: "12:00" }, slot)).toBe(true);
    expect(availConflict({ day: null, weekday: 5, from_time: "08:00", to_time: "11:30" }, slot)).toBe(false);
    expect(availConflict({ day: null, weekday: 4, from_time: null, to_time: null }, slot)).toBe(false);
  });
  it("éjfélen átnyúló műszak", () => {
    expect(availConflict({ day: "2026-12-04", weekday: null, from_time: "23:30", to_time: "23:59" }, { day: "2026-12-04", start: "18:00", end: "01:00" })).toBe(true);
  });
  it("figyelmeztetés szabadságra és elérhetőségre", () => {
    const w = availabilityWarnings(
      [{ id: "s1", day: "2026-12-04", start_time: "11:30", end_time: "23:00", user_id: "u1" }, { id: "s2", day: "2026-12-04", start_time: "11:00", end_time: "23:00", user_id: null }],
      [{ id: "a", user_id: "u1", day: null, weekday: 5, from_time: null, to_time: null, note: "egyetem" }],
      [{ id: "l", user_id: "u1", from_day: "2026-12-01", to_day: "2026-12-05", status: "jovahagyva" }],
      () => "Anna",
    );
    expect(w.map((x) => x.kind)).toEqual(["szabadsag", "elerhetoseg"]);
    expect(w[1].text).toContain("egyetem");
  });
  it("elutasított szabadság nem számít", () => {
    expect(availabilityWarnings([{ id: "s1", day: "2026-12-04", start_time: "11:30", end_time: "23:00", user_id: "u1" }], [], [{ id: "l", user_id: "u1", from_day: "2026-12-01", to_day: "2026-12-05", status: "elutasitva" }], () => "x")).toEqual([]);
  });
  it("bevitel ellenőrzése", () => {
    expect(cleanAvailability({ day: "2026-12-04" }, "2026-12-01")).toMatchObject({ day: "2026-12-04", weekday: null, from: null });
    expect(cleanAvailability({ weekday: "3", from: "08:00", to: "12:00" }, "2026-12-01")).toMatchObject({ weekday: 3, from: "08:00" });
    expect("error" in cleanAvailability({ day: "2026-11-30" }, "2026-12-01")).toBe(true);
    expect("error" in cleanAvailability({ day: "2026-12-04", weekday: 3 }, "2026-12-01")).toBe(true);
    expect("error" in cleanAvailability({ weekday: 3, from: "08:00" }, "2026-12-01")).toBe(true);
    expect("error" in cleanAvailability({ weekday: 8 }, "2026-12-01")).toBe(true);
  });
});

describe("cserekérés", () => {
  const r = { status: "nyitott" as const, from_user: "u1", to_user: null, slotDay: "2026-12-04", slotRole: "pultos" };
  const t = "2026-12-01";
  it("bárkinek szóló kérést az fogadhat el, akinek megvan a szerepe", () => {
    expect(swapActions(r, { id: "u2", admin: false, workRoles: ["pultos"] }, t).accept).toBe(true);
    expect(swapActions(r, { id: "u2", admin: false, workRoles: ["szakacs"] }, t).accept).toBe(false);
    expect(swapActions(r, { id: "u1", admin: false, workRoles: ["pultos"] }, t)).toEqual({ accept: false, withdraw: true, decide: false });
  });
  it("névre szóló kérés", () => {
    expect(swapActions({ ...r, to_user: "u3" }, { id: "u2", admin: false, workRoles: ["pultos"] }, t).accept).toBe(false);
    expect(swapActions({ ...r, to_user: "u3" }, { id: "u3", admin: false, workRoles: ["pultos"] }, t).accept).toBe(true);
  });
  it("vezetői döntés csak elfogadás után, múltbeli műszaknál semmi", () => {
    expect(swapActions(r, { id: "a", admin: true, workRoles: [] }, t).decide).toBe(false);
    expect(swapActions({ ...r, status: "elfogadva" }, { id: "a", admin: true, workRoles: [] }, t).decide).toBe(true);
    expect(swapActions({ ...r, status: "elfogadva" }, { id: "a", admin: true, workRoles: [] }, "2026-12-05")).toEqual({ accept: false, withdraw: false, decide: false });
  });
});

describe("egység azonosító", () => {
  it("ékezet nélkül, kötőjellel", () => expect(unitSlug("Kiskopár Büfé – Óbuda")).toBe("kiskopar-bufe-obuda"));
});
