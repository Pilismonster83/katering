import { describe, expect, it } from "vitest";
import { isoWeekKey, periodKey, periodLastDay } from "../src/time";
import { listWindow, parseWeekdays, unfinishedForShift, type Task, type TaskBoard } from "../src/lists";

describe("időszakok (heti, havi, éves takarítás)", () => {
  it("ISO hét: az év eleje és vége", () => {
    expect(isoWeekKey("2026-12-01")).toBe("2026-W49");
    expect(isoWeekKey("2027-01-01")).toBe("2026-W53");
    expect(isoWeekKey("2025-12-29")).toBe("2026-W01");
  });
  it("időszakkulcs és utolsó nap", () => {
    expect(periodKey("napi", "2026-12-01")).toBe("2026-12-01");
    expect(periodKey("havi", "2026-12-01")).toBe("2026-12");
    expect(periodKey("eves", "2026-12-01")).toBe("2026");
    expect(periodLastDay("heti", "2026-12-01")).toBe("2026-12-06");
    expect(periodLastDay("havi", "2026-02-10")).toBe("2026-02-28");
    expect(periodLastDay("havi", "2028-02-10")).toBe("2028-02-29");
    expect(periodLastDay("eves", "2026-05-05")).toBe("2026-12-31");
  });
});

describe("lista időablaka", () => {
  const hours = { open: new Date("2026-12-01T09:00:00Z"), close: new Date("2026-12-01T21:00:00Z") } as never;
  const off = { pult: 30, konyha: 60 };
  it("nyitás: a terület kezdési ideje előtt esedékes, nyitás után 1 órával késik", () => {
    const w = listWindow({ anchor: "nyitas", area: "konyha" }, hours, off);
    expect(w.due.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(w.late.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(listWindow({ anchor: "nyitas", area: "pult" }, hours, off).due.toISOString()).toBe("2026-12-01T08:30:00.000Z");
  });
  it("zárás: zárás előtt 1 órával esedékes, utána 1 órával késik", () => {
    const w = listWindow({ anchor: "zaras", area: "pult" }, hours, off);
    expect(w.due.toISOString()).toBe("2026-12-01T20:00:00.000Z");
    expect(w.late.toISOString()).toBe("2026-12-01T22:00:00.000Z");
  });
  it("napközben: zárás előtt 1 órával késik", () => {
    expect(listWindow({ anchor: "napkozben", area: "pult" }, hours, off).late.toISOString()).toBe("2026-12-01T20:00:00.000Z");
  });
});

describe("napválasztás és műszakzárás", () => {
  it("hibás napokat kiszűri", () => {
    expect(parseWeekdays("[3, 9, 1]")).toEqual([3, 1]);
    expect(parseWeekdays(null)).toBeNull();
    expect(parseWeekdays("x")).toBeNull();
  });
  it("műszakzáráskor csak a napi és a késő feladatok számítanak", () => {
    const t = (p: Partial<Task>): Task => ({ key: "k", type: "lista", area: "pult", title: "T", detail: null, dueAt: null, lateAt: null, state: "esedekes", daily: true, ...p });
    const board = {
      tasks: [
        t({ title: "Pult nyitás" }),
        t({ title: "Heti takarítás", daily: false }),
        t({ title: "Havi takarítás", daily: false, state: "kesik" }),
        t({ title: "Kész", state: "kesz" }),
        t({ title: "Ellenőrzés", type: "ellenorzes" }),
      ],
    } as unknown as TaskBoard;
    expect(unfinishedForShift(board)).toEqual(["Pult nyitás", "Havi takarítás"]);
  });
});
