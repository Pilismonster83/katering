// Értesítések és vezetői üzenetek (4.5): saját értesítések, megnyitás, nyugtázás; push-feliratkozás; üzenetküldés.
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { WORK_ROLES, isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { vapidKeys } from "../push";
import { inShift, members, notify } from "../notify";

export const notifications = new Hono<AppEnv>();
export const push = new Hono<AppEnv>();
export const messages = new Hono<AppEnv>();

interface NotifRow {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  message_id: string | null;
  needs_ack: number;
  has_task: number;
  created_at: string;
  opened_at: string | null;
  acked_at: string | null;
  task_done_at: string | null;
  sender_name: string | null;
  task_text: string | null;
}

const dto = (r: NotifRow) => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  body: r.body,
  link: r.link,
  createdAt: r.created_at,
  openedAt: r.opened_at,
  needsAck: !!r.needs_ack,
  ackedAt: r.acked_at,
  task: r.has_task ? { text: r.task_text, doneAt: r.task_done_at } : null,
  from: r.sender_name,
});

/** Saját értesítések: a nyitott teendők (nyugtázás, feladat) és az utolsó 30 nap. */
notifications.get("/", async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      `SELECT n.*, u.display_name AS sender_name, m.task_text FROM notifications n
       LEFT JOIN messages m ON m.id = n.message_id LEFT JOIN users u ON u.id = m.sender_id
       WHERE n.user_id = ? AND n.unit_id = ? AND (n.created_at > ? OR n.opened_at IS NULL OR (n.needs_ack = 1 AND n.acked_at IS NULL) OR (n.has_task = 1 AND n.task_done_at IS NULL))
       ORDER BY n.created_at DESC LIMIT 100`,
    )
      .bind(a.user.id, a.unit.id, new Date(Date.now() - 30 * 86400_000).toISOString())
      .all<NotifRow>()
  ).results;
  return c.json(rows.map(dto));
});

/** Rövid összesítő a fejléchez és a service workerhez (általános szöveg a zárolt képernyőre). */
notifications.get("/summary", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(
    `SELECT COUNT(*) AS unread,
            SUM(CASE WHEN needs_ack = 1 AND acked_at IS NULL THEN 1 ELSE 0 END) AS ack,
            (SELECT kind FROM notifications WHERE user_id = ?1 AND opened_at IS NULL ORDER BY created_at DESC LIMIT 1) AS latest
     FROM notifications WHERE user_id = ?1 AND opened_at IS NULL`,
  )
    .bind(a.user.id)
    .first<{ unread: number; ack: number | null; latest: string | null }>();
  return c.json({ unread: r?.unread ?? 0, needsAck: r?.ack ?? 0, latestKind: r?.latest ?? null, unit: a.unit.name });
});

notifications.post("/open", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ ids: string[] }>(c);
  const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === "string").slice(0, 100) : [];
  if (!ids.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE notifications SET opened_at = ? WHERE user_id = ? AND opened_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`)
    .bind(new Date().toISOString(), a.user.id, ...ids)
    .run();
  return c.json({ ok: true });
});

notifications.post("/:id/ack", async (c) => {
  const a = c.get("actor");
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare("UPDATE notifications SET acked_at = COALESCE(acked_at, ?), opened_at = COALESCE(opened_at, ?) WHERE id = ? AND user_id = ?")
    .bind(now, now, c.req.param("id"), a.user.id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Nincs ilyen értesítés." }, 404);
  return c.json({ ok: true });
});

notifications.post("/:id/done", async (c) => {
  const a = c.get("actor");
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare(
    "UPDATE notifications SET task_done_at = COALESCE(task_done_at, ?), opened_at = COALESCE(opened_at, ?), acked_at = CASE WHEN needs_ack = 1 THEN COALESCE(acked_at, ?) ELSE acked_at END WHERE id = ? AND user_id = ? AND has_task = 1",
  )
    .bind(now, now, now, c.req.param("id"), a.user.id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Nincs ilyen feladat." }, 404);
  return c.json({ ok: true });
});

// --- Push-feliratkozás ---

push.get("/key", async (c) => c.json({ publicKey: (await vapidKeys(c.env)).publicKey }));

push.post("/subscribe", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ endpoint: string }>(c);
  const ep = String(b.endpoint ?? "");
  if (!/^https:\/\/[^\s]{10,2000}$/.test(ep)) return c.json({ error: "Érvénytelen feliratkozás." }, 400);
  const ua = (c.req.header("user-agent") ?? "").slice(0, 300);
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, user_agent) VALUES (?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, user_agent = excluded.user_agent, last_error = NULL, last_error_at = NULL`,
  )
    .bind(crypto.randomUUID(), a.user.id, ep, ua)
    .run();
  return c.json({ ok: true });
});

push.post("/unsubscribe", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ endpoint: string }>(c);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(String(b.endpoint ?? ""), a.user.id).run();
  return c.json({ ok: true });
});

/** Próbaüzenet a saját eszközökre (vezetett beállítás utolsó lépése). */
push.post("/test", async (c) => {
  const a = c.get("actor");
  await notify(c.env, a.unit.id, [{ userId: a.user.id, kind: "proba", title: "Próbaüzenet", body: "Ha ezt a telefonod jelezte, az értesítések működnek.", link: "#/m/ertesitesek" }]);
  const r = await c.env.DB.prepare("SELECT push_status FROM notifications WHERE user_id = ? AND kind = 'proba' ORDER BY created_at DESC LIMIT 1")
    .bind(a.user.id)
    .first<{ push_status: string }>();
  return c.json({ status: r?.push_status ?? "nincs_eszkoz" });
});

/** Kinél működik az értesítés (admin). */
push.get("/status", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const people = await members(c.env, a.unit.id);
  const subs = (
    await c.env.DB.prepare(
      "SELECT user_id, COUNT(*) AS devices, MAX(last_ok_at) AS last_ok, MAX(last_error_at) AS last_error_at, MAX(last_error) AS last_error FROM push_subscriptions GROUP BY user_id",
    ).all<{ user_id: string; devices: number; last_ok: string | null; last_error_at: string | null; last_error: string | null }>()
  ).results;
  const m = new Map(subs.map((s) => [s.user_id, s]));
  return c.json(
    people
      .map((p) => {
        const s = m.get(p.id);
        return {
          userId: p.id,
          name: p.name,
          workRoles: p.workRoles,
          devices: s?.devices ?? 0,
          lastOk: s?.last_ok ?? null,
          lastError: s?.last_error_at && (!s.last_ok || s.last_error_at > s.last_ok) ? s.last_error : null,
        };
      })
      .sort((x, y) => x.name.localeCompare(y.name, "hu")),
  );
});

// --- Vezetői üzenet ---

messages.post("/", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Üzenetet admin joggal lehet küldeni." }, 403);
  const b = await readJson<{ targetType: string; targetValue: string; text: string; needsAck: boolean; taskText: string }>(c);
  const text = String(b.text ?? "").trim();
  if (!text) return c.json({ error: "Írd meg az üzenetet." }, 400);
  if (text.length > 2000) return c.json({ error: "Az üzenet legfeljebb 2000 karakter." }, 400);
  const tt = b.targetType;
  let recipients: string[] = [];
  const people = await members(c.env, a.unit.id);
  if (tt === "szemely") {
    if (!people.some((p) => p.id === b.targetValue)) return c.json({ error: "Válassz címzettet." }, 400);
    recipients = [b.targetValue!];
  } else if (tt === "szerep") {
    if (!WORK_ROLES.includes(b.targetValue as never)) return c.json({ error: "Válassz szerepet." }, 400);
    recipients = (await inShift(c.env, a.unit.id)).filter((s) => s.roles.includes(b.targetValue as never)).map((s) => s.userId);
  } else if (tt === "muszak") {
    recipients = (await inShift(c.env, a.unit.id)).map((s) => s.userId);
  } else if (tt === "mindenki") {
    recipients = people.filter((p) => p.workRoles.length || p.isAdmin).map((p) => p.id);
  } else return c.json({ error: "Válaszd ki, kinek szól." }, 400);
  recipients = [...new Set(recipients)].filter((u) => u !== a.user.id || tt === "szemely");
  if (!recipients.length) return c.json({ error: tt === "szerep" || tt === "muszak" ? "Most senki sincs műszakban ebben a körben." : "Nincs címzett." }, 400);
  const taskText = String(b.taskText ?? "").trim() || null;
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO messages (id, unit_id, sender_id, target_type, target_value, text, needs_ack, task_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      a.user.id,
      tt,
      tt === "szemely" || tt === "szerep" ? b.targetValue : null,
      text,
      b.needsAck ? 1 : 0,
      taskText,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "send", entity: "message", entityId: id, newValue: { targetType: tt, recipients: recipients.length } }),
  ]);
  await notify(
    c.env,
    a.unit.id,
    recipients.map((u) => ({
      userId: u,
      kind: "uzenet" as const,
      title: taskText ? `Feladat: ${taskText}` : `Üzenet: ${text.slice(0, 60)}${text.length > 60 ? "…" : ""}`,
      body: text,
      link: "#/m/ertesitesek",
      messageId: id,
      needsAck: !!b.needsAck,
      hasTask: !!taskText,
      escalate: true,
    })),
  );
  return c.json({ id, recipients: recipients.length }, 201);
});

/** Elküldött üzenetek címzettenkénti állapottal (elküldve, megnyitva, nyugtázva, kész). */
messages.get("/", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const msgs = (
    await c.env.DB.prepare(
      `SELECT m.*, u.display_name AS sender FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.unit_id = ? ORDER BY m.created_at DESC LIMIT 50`,
    )
      .bind(a.unit.id)
      .all<Record<string, unknown> & { id: string }>()
  ).results;
  if (!msgs.length) return c.json([]);
  const rec = (
    await c.env.DB.prepare(
      `SELECT n.message_id, n.user_id, u.display_name AS name, n.push_status, n.opened_at, n.acked_at, n.task_done_at, n.repeated_at, n.forwarded_at
       FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.message_id IN (${msgs.map(() => "?").join(",")})`,
    )
      .bind(...msgs.map((m) => m.id))
      .all<{ message_id: string } & Record<string, unknown>>()
  ).results;
  return c.json(msgs.map((m) => ({ ...m, recipients: rec.filter((r) => r.message_id === m.id) })));
});

