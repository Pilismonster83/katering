import { describe, expect, it } from "vitest";
import { evaluate, limitText } from "../src/rules";
import { addDays, defaultSlot, hoursFor, localParts, nextOpening, zonedToUtc, type OpeningHours } from "../src/time";

const huto = { kind: "huto" as const, min_c: 0, max_c: 5, discard_above_c: 10 };
const hal = { kind: "huto" as const, min_c: 0, max_c: 2, discard_above_c: 5 };
const fagy = { kind: "fagyaszto" as const, min_c: null, max_c: -18, discard_above_c: null };

describe("hűtő határértékek (CCP 1)", () => {
  it("határon belül megfelelő", () => {
    expect(evaluate(4, huto).status).toBe("megfelelo");
    expect(evaluate(5, huto).status).toBe("megfelelo");
    expect(evaluate(0, huto).status).toBe("megfelelo");
  });
  it("5–10 °C: eltérés, újramérés 1 óra múlva", () => {
    const e = evaluate(7, huto);
    expect(e.status).toBe("elteres");
    expect(e.recheckMinutes).toBe(60);
  });
  it("10 °C fölött selejt", () => {
    expect(evaluate(10.5, huto).status).toBe("selejt");
    expect(evaluate(10, huto).status).toBe("elteres");
  });
  it("halhűtő: 2 °C fölött eltérés, 5 °C fölött selejt", () => {
    expect(evaluate(2, hal).status).toBe("megfelelo");
    expect(evaluate(3, hal).status).toBe("elteres");
    expect(evaluate(5.5, hal).status).toBe("selejt");
  });
  it("fagyasztó: −18 fölött eltérés", () => {
    expect(evaluate(-20, fagy).status).toBe("megfelelo");
    expect(evaluate(-18, fagy).status).toBe("megfelelo");
    expect(evaluate(-15, fagy).status).toBe("elteres");
  });
  it("határérték szövege", () => {
    expect(limitText(huto)).toBe("0 – 5 °C");
    expect(limitText(fagy)).toBe("≤ -18 °C");
  });
});

const tz = "Europe/Budapest";
const hours: OpeningHours = { "1": null, "2": null, "3": ["12:00", "23:00"], "4": ["12:00", "23:00"], "5": ["12:00", "23:30"], "6": ["12:00", "23:30"], "7": ["12:00", "20:00"] };

describe("helyi idő és nyitvatartás", () => {
  it("téli és nyári időszámítás", () => {
    expect(zonedToUtc("2026-12-02", "12:00", tz).toISOString()).toBe("2026-12-02T11:00:00.000Z");
    expect(zonedToUtc("2026-07-01", "12:00", tz).toISOString()).toBe("2026-07-01T10:00:00.000Z");
    expect(localParts(new Date("2026-12-02T23:30:00Z"), tz)).toEqual({ day: "2026-12-03", time: "00:30", weekday: 4 });
  });
  it("hétfő zárva, szerda nyitva", () => {
    expect(hoursFor("2026-11-30", hours, tz, new Set())).toBeNull(); // hétfő
    const sz = hoursFor("2026-12-02", hours, tz, new Set())!;
    expect(sz.open.toISOString()).toBe("2026-12-02T11:00:00.000Z");
    expect(sz.close.toISOString()).toBe("2026-12-02T22:00:00.000Z");
  });
  it("rendkívüli zárva tartás", () => {
    expect(hoursFor("2026-12-02", hours, tz, new Set(["2026-12-02"]))).toBeNull();
  });
  it("rendkívüli nyitvatartás hétfőn (rendezvény), éjfél utáni zárással", () => {
    const o = { closed: new Set<string>(), extra: new Map<string, [string, string]>([["2026-11-30", ["10:00", "01:00"]]]) };
    const h = hoursFor("2026-11-30", hours, tz, o)!;
    expect(h.open.toISOString()).toBe("2026-11-30T09:00:00.000Z");
    expect(h.close.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    // vasárnap után a következő nyitás a hétfői rendezvény, nem a szerda
    expect(nextOpening("2026-11-29", hours, tz, o)!.toISOString()).toBe("2026-11-30T09:00:00.000Z");
  });
  it("rendkívüli zárva tartás erősebb a rendkívüli nyitásnál", () => {
    const o = { closed: new Set(["2026-11-30"]), extra: new Map<string, [string, string]>([["2026-11-30", ["10:00", "22:00"]]]) };
    expect(hoursFor("2026-11-30", hours, tz, o)).toBeNull();
  });
  it("következő nyitás: vasárnap után szerda", () => {
    expect(nextOpening("2026-12-06", hours, tz, new Set())!.toISOString()).toBe("2026-12-09T11:00:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("nyitási vagy zárási mérés", () => {
    const h = hoursFor("2026-12-02", hours, tz, new Set());
    expect(defaultSlot(new Date("2026-12-02T11:30:00Z"), h)).toBe("nyitas");
    expect(defaultSlot(new Date("2026-12-02T21:30:00Z"), h)).toBe("zaras");
  });
});

import { cleanFields, fieldText } from "../src/incident-types";
describe("jelentés fajtánkénti mezői", () => {
  it("baleset: kötelező mezők, típusok", () => {
    const r = cleanFields("incidens", "baleset", { injured: "dolgozo", injury: "  vágás az ujjon ", ambulance: "on", ismeretlen: "x" });
    expect(r.missing).toEqual([]);
    expect(r.fields).toEqual({ injured: "dolgozo", injury: "vágás az ujjon", ambulance: true });
    expect(cleanFields("incidens", "baleset", { injured: "macska" }).missing).toEqual(["Ki sérült?", "A sérülés leírása"]);
  });
  it("vásárlói panasz: elérhetőség csak visszajelzéskérésnél", () => {
    expect(cleanFields("incidens", "vasarloi", { complaint: "hideg leves", contact: "06301234567" }).fields.contact).toBeUndefined();
    expect(cleanFields("incidens", "vasarloi", { complaint: "hideg", feedback_requested: true, contact: "x@y.hu" }).fields.contact).toBe("x@y.hu");
    expect(fieldText("incidens", "vasarloi", { complaint: "hideg", complaint_book: true })).toEqual([
      { label: "Mit kifogásolt", value: "hideg" },
      { label: "Bekerült a vásárlók könyvébe", value: "igen" },
    ]);
  });
});
