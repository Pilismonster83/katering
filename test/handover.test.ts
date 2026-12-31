import { describe, expect, it } from "vitest";
import { rolesToClose } from "../src/routes/shift";
import { countDenoms } from "../src/routes/handover";
import type { ShiftRow } from "../src/types";

const shift = (roles: string[]) => ({ roles: JSON.stringify(roles) }) as ShiftRow;

describe("műszakzárás kettős szerepnél", () => {
  it("szerep megadása nélkül az egész műszak zárul", () => {
    expect(rolesToClose(shift(["pultos", "szakacs"]), undefined)).toEqual({ close: ["pultos", "szakacs"], keep: [] });
  });
  it("csak a pultos szerep zárható, a szakács marad", () => {
    expect(rolesToClose(shift(["pultos", "szakacs"]), ["pultos"])).toEqual({ close: ["pultos"], keep: ["szakacs"] });
  });
  it("csak a szakács szerep zárható, a pultos marad", () => {
    expect(rolesToClose(shift(["pultos", "szakacs"]), ["szakacs"])).toEqual({ close: ["szakacs"], keep: ["pultos"] });
  });
  it("a műszakban nem szereplő szerep hiba", () => {
    expect(rolesToClose(shift(["szakacs"]), ["pultos"])).toBeNull();
    expect(rolesToClose(shift(["pultos"]), [])).toBeNull();
    expect(rolesToClose(shift(["pultos"]), "pultos")).toBeNull();
  });
});

describe("kasszaátadás", () => {
  it("a fiók tartalma a címletjegyzékből", () => {
    expect(countDenoms({ "20000": 2, "1000": 3, "5": 1 })).toBe(43005);
    expect(countDenoms({})).toBe(0);
  });
});
