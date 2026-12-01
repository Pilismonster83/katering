import { Hono } from "hono";
import type { AppEnv, ShiftRow } from "../types";
import { canRecord as canRecordCash, canSeeAll as canSeeAllCash } from "./cash";
import { LEADER_LABELS, PERM_LABELS, WORK_ROLE_LABELS, isAdmin, isLeader, parseJsonArray, WORK_ROLES } from "../types";
import { hashPassword, passwordProblem, verifyPassword } from "../auth/password";
import { readJson } from "../context";
import { logChange } from "../changelog";
import { isUnclosed } from "../status";

export const me = new Hono<AppEnv>();

me.get("/me", async (c) => {
  const a = c.get("actor");
  const shift = await c.env.DB.prepare(
    "SELECT * FROM shifts WHERE user_id = ? AND unit_id = ? AND status = 'nyitott' ORDER BY started_at DESC LIMIT 1",
  )
    .bind(a.user.id, a.unit.id)
    .first<ShiftRow>();
  return c.json({
    user: {
      id: a.user.id,
      displayName: a.user.display_name,
      authMethod: a.user.auth_method,
      email: a.user.email,
      username: a.user.username,
      mustChangePassword: a.user.auth_method === "password" && !!a.user.must_change_password,
    },
    unit: { id: a.unit.id, name: a.unit.name, logo: a.unit.logo ?? null },
    // Egységváltó: a tagságok egységei (szuperadmin: mind).
    units: (
      await c.env.DB.prepare(
        a.isSuperadmin
          ? "SELECT id, name, logo FROM units ORDER BY name"
          : "SELECT u.id, u.name, u.logo FROM units u JOIN memberships m ON m.unit_id = u.id WHERE m.user_id = ? ORDER BY u.name",
      )
        .bind(...(a.isSuperadmin ? [] : [a.user.id]))
        .all<{ id: string; name: string; logo: string | null }>()
    ).results,
    leaderRole: a.isSuperadmin ? "superadmin" : a.leaderRole,
    leaderLabel: a.isSuperadmin ? LEADER_LABELS.superadmin : a.leaderRole ? LEADER_LABELS[a.leaderRole] : null,
    workRoles: a.workRoles.map((r) => ({ id: r, label: WORK_ROLE_LABELS[r] })),
    perms: a.perms.map((p) => ({ id: p, label: PERM_LABELS[p] })),
    isAdmin: isAdmin(a),
    isLeader: isLeader(a),
    cash: { record: canRecordCash(a), seeAll: canSeeAllCash(a) },
    // Dokumentumtár: céges iratokat a vezetők, dolgozói iratokat az ügyvezető és a könyvelő kezel.
    docs: { company: isLeader(a), employee: a.isSuperadmin || a.leaderRole === "konyvelo" },
    shift: shift
      ? {
          id: shift.id,
          roles: parseJsonArray(shift.roles, WORK_ROLES),
          startedAt: shift.started_at,
          unclosed: await isUnclosed(c.env, a.unit, shift),
        }
      : null,
    serverTime: new Date().toISOString(),
  });
});

me.post("/me/password", async (c) => {
  const u = c.get("user");
  if (u.auth_method !== "password") return c.json({ error: "Microsoft-fióknál a jelszót a Microsoftnál kell módosítani." }, 400);
  const body = await readJson<{ current: string; next: string }>(c);
  if (!u.password_hash || !(await verifyPassword(body.current ?? "", u.password_hash))) {
    return c.json({ error: "A jelenlegi jelszó hibás." }, 400);
  }
  const problem = passwordProblem(body.next ?? "");
  if (problem) return c.json({ error: problem }, 400);
  if (body.next === body.current) return c.json({ error: "Az új jelszó nem egyezhet a régivel." }, 400);
  await c.env.DB.prepare(
    "UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
  )
    .bind(await hashPassword(body.next!), u.id)
    .run();
  await logChange(c.env, { userId: u.id, action: "password_changed", entity: "user", entityId: u.id });
  return c.json({ ok: true });
});

// --- Piszkozatok: a félig kitöltött űrlap a kiszolgálón marad (2.3 pont 2.) ---

const KEY_RE = /^[a-z0-9:_-]{1,80}$/i;

me.get("/drafts/:key", async (c) => {
  const key = c.req.param("key");
  if (!KEY_RE.test(key)) return c.json({ error: "Hibás kulcs." }, 400);
  const row = await c.env.DB.prepare("SELECT data, updated_at FROM drafts WHERE user_id = ? AND form_key = ?")
    .bind(c.get("user").id, key)
    .first<{ data: string; updated_at: string }>();
  return c.json(row ? { data: JSON.parse(row.data), updatedAt: row.updated_at } : { data: null });
});

me.put("/drafts/:key", async (c) => {
  const key = c.req.param("key");
  if (!KEY_RE.test(key)) return c.json({ error: "Hibás kulcs." }, 400);
  const body = await c.req.text();
  if (body.length > 20_000) return c.json({ error: "Túl nagy piszkozat." }, 400);
  try {
    JSON.parse(body);
  } catch {
    return c.json({ error: "Hibás adat." }, 400);
  }
  await c.env.DB.prepare(
    `INSERT INTO drafts (user_id, form_key, data, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT (user_id, form_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(c.get("user").id, key, body)
    .run();
  return c.json({ ok: true });
});

me.delete("/drafts/:key", async (c) => {
  await c.env.DB.prepare("DELETE FROM drafts WHERE user_id = ? AND form_key = ?").bind(c.get("user").id, c.req.param("key")).run();
  return c.json({ ok: true });
});
