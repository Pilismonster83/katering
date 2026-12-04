// Naptár-feliratkozás (Ákos kérése, 2026-12-03): a beosztott műszakok titkos iCal-linken, Google-, iPhone- és Android-naptárba.
import { Hono } from "hono";
import type { AppEnv, Env, UnitRow } from "../types";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { parseSnap, slotSpan, weekRow, weekStartOf, type SlotRow } from "../roster";
import { buildIcs, type IcsEvent } from "../ics";

export const calendarApi = new Hono<AppEnv>();
export const calendarFeed = new Hono<{ Bindings: Env }>();

const TOKEN = /^[0-9a-f]{64}$/;
const ROLE = { pultos: "pultos", szakacs: "szakács" } as const;

function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * A dolgozó műszakjai minden egységében: ami a közzétett beosztásban az övé, vagy amit a vállalására visszaigazoltak.
 * (A szerkesztés alatti, közzé nem tett változás nem kerül a naptárba.)
 */
export async function shiftsOf(env: Env, userId: string, from: string, to: string): Promise<IcsEvent[]> {
  const units = (await env.DB.prepare("SELECT u.* FROM units u JOIN memberships m ON m.unit_id = u.id WHERE m.user_id = ?").bind(userId).all<UnitRow>()).results;
  const out: IcsEvent[] = [];
  for (const unit of units) {
    const [slots, confirmed] = await Promise.all([
      env.DB.prepare("SELECT * FROM roster_slots WHERE unit_id = ? AND user_id = ? AND day BETWEEN ? AND ?").bind(unit.id, userId, from, to).all<SlotRow>(),
      env.DB.prepare("SELECT slot_id FROM shift_offers WHERE unit_id = ? AND user_id = ? AND status = 'visszaigazolva' AND slot_id IS NOT NULL AND day BETWEEN ? AND ?")
        .bind(unit.id, userId, from, to)
        .all<{ slot_id: string }>(),
    ]);
    if (!slots.results.length) continue;
    const ok = new Set(confirmed.results.map((r) => r.slot_id));
    const published = new Map<string, Set<string>>();
    for (const ws of new Set(slots.results.map((s) => weekStartOf(s.day))))
      published.set(ws, new Set((parseSnap(await weekRow(env, unit.id, ws)) ?? []).filter((s) => s.userId === userId).map((s) => s.id)));
    for (const s of slots.results) {
      if (!ok.has(s.id) && !published.get(weekStartOf(s.day))?.has(s.id)) continue;
      const sp = slotSpan(s, unit.timezone);
      out.push({
        uid: `${s.id}@katering`,
        start: sp.start,
        end: sp.end,
        summary: `${unit.name}: ${ROLE[s.role]}`,
        description: [s.note, "Katering beosztás. Csere vagy átadás az alkalmazásban."].filter(Boolean).join("\n"),
        location: unit.address,
      });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Van-e élő link (a link maga is visszaadható: csak olvasásra jó, és a dolgozó bármikor újat kérhet). */
calendarApi.get("/", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT token, created_at, last_used_at FROM calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1")
    .bind(a.user.id)
    .first<{ token: string; created_at: string; last_used_at: string | null }>();
  return c.json(r ? { token: r.token, createdAt: r.created_at, lastUsedAt: r.last_used_at } : { token: null });
});

/** Új link: a korábbi megszűnik (például ha a link illetéktelen kézbe került). */
calendarApi.post("/link", async (c) => {
  const a = c.get("actor");
  const token = newToken();
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE calendar_feeds SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now, a.user.id),
    c.env.DB.prepare("INSERT INTO calendar_feeds (token, user_id) VALUES (?, ?)").bind(token, a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "calendar_feed", entityId: a.user.id }),
  ]);
  return c.json({ token, createdAt: now }, 201);
});

calendarApi.post("/revoke", async (c) => {
  const a = c.get("actor");
  await c.env.DB.prepare("UPDATE calendar_feeds SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(new Date().toISOString(), a.user.id).run();
  return c.json({ ok: true });
});

/** A feliratkozott naptár ezt kéri le (belépés nélkül, a titkos linkkel). Az elmúlt 30 nap és a következő 120 nap műszakjai. */
calendarFeed.get("/:file", async (c) => {
  const token = c.req.param("file").replace(/\.ics$/, "");
  if (!TOKEN.test(token)) return c.text("Nincs ilyen naptár.", 404);
  const f = await c.env.DB.prepare(
    "SELECT f.user_id, u.display_name FROM calendar_feeds f JOIN users u ON u.id = f.user_id WHERE f.token = ? AND f.revoked_at IS NULL AND u.active = 1",
  )
    .bind(token)
    .first<{ user_id: string; display_name: string }>();
  if (!f) return c.text("Nincs ilyen naptár (a linket visszavonták, kérj újat az alkalmazásban).", 404);
  const day = localParts(new Date(), "Europe/Budapest").day;
  const events = await shiftsOf(c.env, f.user_id, addDays(day, -30), addDays(day, 120));
  c.executionCtx.waitUntil(c.env.DB.prepare("UPDATE calendar_feeds SET last_used_at = ? WHERE token = ?").bind(new Date().toISOString(), token).run());
  return c.body(buildIcs("Műszakjaim (Katering)", events), 200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": 'inline; filename="muszakjaim.ics"',
    "Cache-Control": "private, max-age=900",
  });
});
