import { describe, expect, it } from "vitest";
import { affectedUsers, checkWeek, defaultTimes, slotChange, slotHours, weekStartOf, type SlotRow, type SnapSlot } from "../src/roster";
import { vapidJwt } from "../src/push";

const TZ = "Europe/Budapest";
const slot = (o: Partial<SlotRow>): SlotRow => ({
  id: o.id ?? Math.random().toString(36).slice(2),
  unit_id: "u",
  day: "2026-12-07",
  role: "pultos",
  start_time: "11:30",
  end_time: "23:00",
  user_id: null,
  note: null,
  missed_alert_at: null,
  ...o,
});
const people = new Map([
  ["anna", { name: "Anna", workRoles: ["pultos" as const] }],
  ["bela", { name: "Béla", workRoles: ["pultos" as const, "szakacs" as const] }],
]);

describe("beosztás", () => {
  it("a hét hétfőn kezdődik", () => {
    expect(weekStartOf("2026-12-07")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-13")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-01")).toBe("2026-11-30");
  });

  it("alapidő: pultos fél órával, szakács egy órával nyitás előtt, vég a záráskor", () => {
    const hours = { "1": ["12:00", "23:00"] as [string, string] };
    const ov = { closed: new Set<string>(), extra: new Map() };
    expect(defaultTimes("2026-12-07", "pultos", hours, TZ, ov, { pult: 30, konyha: 60 })).toEqual({ start: "11:30", end: "23:00" });
    expect(defaultTimes("2026-12-07", "szakacs", hours, TZ, ov, { pult: 30, konyha: 60 })).toEqual({ start: "11:00", end: "23:00" });
    expect(defaultTimes("2026-12-08", "pultos", hours, TZ, ov, { pult: 30, konyha: 60 })).toBeNull();
  });

  it("éjfélen átnyúló műszak hossza", () => {
    expect(slotHours({ day: "2026-12-07", start_time: "18:00", end_time: "02:00" }, TZ)).toBe(8);
  });

  it("jelzi az üres helyet, a dupla beosztást, a kevés pihenőt és a nem engedélyezett szerepet", () => {
    const w = [
      slot({ id: "a", user_id: null }),
      slot({ id: "b", user_id: "anna", day: "2026-12-08", start_time: "11:30", end_time: "23:00" }),
      slot({ id: "c", user_id: "anna", day: "2026-12-09", start_time: "08:00", end_time: "16:00" }),
      slot({ id: "d", user_id: "bela", day: "2026-12-10", start_time: "10:00", end_time: "15:00" }),
      slot({ id: "e", user_id: "bela", day: "2026-12-10", role: "szakacs", start_time: "14:00", end_time: "22:00" }),
      slot({ id: "f", user_id: "anna", day: "2026-12-11", role: "szakacs" }),
    ];
    const kinds = checkWeek(w, [], TZ, people).map((x) => x.kind);
    expect(kinds).toContain("ures");
    expect(kinds).toContain("piheno"); // 23:00 → 08:00 = 9 óra
    expect(kinds).toContain("dupla");
    expect(kinds).toContain("szerep");
  });

  it("11 óra pihenő elég", () => {
    const w = [slot({ id: "b", user_id: "anna", day: "2026-12-08", end_time: "22:00" }), slot({ id: "c", user_id: "anna", day: "2026-12-09", start_time: "09:00" })];
    expect(checkWeek(w, [], TZ, people)).toEqual([]);
  });

  it("újraközzétételnél csak azt értesítjük, akit a változás érint", () => {
    const old: SnapSlot[] = [
      { id: "1", day: "2026-12-07", role: "pultos", start: "11:30", end: "23:00", userId: "anna", note: null },
      { id: "2", day: "2026-12-07", role: "szakacs", start: "11:00", end: "23:00", userId: "bela", note: null },
    ];
    const next = [old[0], { ...old[1], start: "10:00" }];
    expect(affectedUsers(null, next).sort()).toEqual(["anna", "bela"]);
    expect(affectedUsers(old, next)).toEqual(["bela"]);
    expect(affectedUsers(old, [old[0], { ...old[1], userId: "anna" }]).sort()).toEqual(["anna", "bela"]);
    expect(slotChange(slot({ id: "2", role: "szakacs", start_time: "10:00", end_time: "23:00", user_id: "bela" }), old)).toBe("modositott");
    expect(slotChange(slot({ id: "9" }), old)).toBe("uj");
  });
});

describe("web push", () => {
  it("VAPID JWT ES256-tal, ellenőrizhető aláírással", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;
    const jwt = await vapidJwt({ publicKey: "x", privateJwk: jwk }, "https://fcm.googleapis.com", "mailto:hello@kiskopar.hu", 1_000_000_000_000);
    const [h, c, s] = jwt.split(".");
    const dec = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (x.length % 4)) % 4)), (ch) => ch.charCodeAt(0));
    expect(JSON.parse(new TextDecoder().decode(dec(h)))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(new TextDecoder().decode(dec(c)))).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "mailto:hello@kiskopar.hu", exp: 1_000_000_000 + 12 * 3600 });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, kp.publicKey, dec(s), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});
