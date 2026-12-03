import { describe, expect, it } from "vitest";
import { buildIcs, fold, icsText } from "../src/ics";

describe("iCal", () => {
  it("escape", () => expect(icsText("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne"));
  it("hajtogatás 75 oktettnél, ékezetet nem vág", () => {
    const l = "SUMMARY:" + "á".repeat(60);
    const f = fold(l);
    for (const part of f.split("\r\n")) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    expect(f.replace(/\r\n /g, "")).toBe(l);
  });
  it("esemény UTC-időkkel, CRLF", () => {
    const s = buildIcs("Műszakjaim", [{ uid: "s1@katering", start: new Date("2026-12-17T10:30:00Z"), end: new Date("2026-12-17T22:00:00Z"), summary: "Kiskopár Bisztró: pultos", location: "Pilisborosjenő, Fő u. 1." }], new Date("2026-12-03T18:00:00Z"));
    expect(s).toContain("DTSTART:20261217T103000Z\r\n");
    expect(s).toContain("DTEND:20261217T220000Z\r\n");
    expect(s).toContain("LOCATION:Pilisborosjenő\\, Fő u. 1.");
    expect(s.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(s.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
