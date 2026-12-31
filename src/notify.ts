// Értesítések (4.5): rögzítés az adatbázisban (ez a mérvadó), majd jelzés a feliratkozott eszközökre.
import type { Env, Perm, WorkRole } from "./types";
import { PERMS, WORK_ROLES, parseJsonArray } from "./types";
import { sendPush } from "./push";

export type NotifKind = "feladat" | "uzenet" | "riasztas" | "beosztas" | "emlekezteto" | "hianyzo" | "tovabbitas" | "proba";

export interface NewNotif {
  userId: string;
  kind: NotifKind;
  title: string;
  body?: string | null;
  link?: string | null;
  messageId?: string | null;
  sourceId?: string | null;
  dedupeKey?: string | null;
  needsAck?: boolean;
  hasTask?: boolean;
  /** Ha nem nyitják meg: ismétlés, majd továbbítás. */
  escalate?: boolean;
}

/** Értesítések rögzítése és jelzés küldése. Visszaadja az újonnan létrejött azonosítókat (a már meglévő, azonos kulcsú kimarad). */
export async function notify(env: Env, unitId: string, items: NewNotif[]): Promise<string[]> {
  if (!items.length) return [];
  const res = await env.DB.batch(
    items.map((n) =>
      env.DB.prepare(
        `INSERT OR IGNORE INTO notifications (id, unit_id, user_id, kind, title, body, link, message_id, source_id, dedupe_key, needs_ack, has_task, escalate)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, user_id`,
      ).bind(
        crypto.randomUUID(),
        unitId,
        n.userId,
        n.kind,
        n.title.slice(0, 200),
        n.body?.slice(0, 2000) ?? null,
        n.link ?? null,
        n.messageId ?? null,
        n.sourceId ?? null,
        n.dedupeKey ?? null,
        n.needsAck ? 1 : 0,
        n.hasTask ? 1 : 0,
        n.escalate ? 1 : 0,
      ),
    ),
  );
  const created = res.flatMap((r) => (r.results as { id: string; user_id: string }[]) ?? []);
  if (!created.length) return [];
  const byUser = new Map<string, string[]>();
  for (const r of created) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.id]);
  await Promise.all([...byUser].map(([userId, ids]) => pushAndMark(env, userId, ids)));
  return created.map((r) => r.id);
}

/** Jelzés a személy minden eszközére; az értesítéseken rögzítjük, sikerült-e. */
export async function pushAndMark(env: Env, userId: string, ids: string[]): Promise<string> {
  const status = await pushToUser(env, userId);
  const now = new Date().toISOString();
  await env.DB.batch(ids.map((id) => env.DB.prepare("UPDATE notifications SET pushed_at = ?, push_status = ? WHERE id = ?").bind(now, status, id)));
  return status;
}

export async function pushToUser(env: Env, userId: string): Promise<"elkuldve" | "nincs_eszkoz" | "hiba"> {
  const subs = (await env.DB.prepare("SELECT id, endpoint FROM push_subscriptions WHERE user_id = ?").bind(userId).all<{ id: string; endpoint: string }>()).results;
  if (!subs.length) return "nincs_eszkoz";
  const now = new Date().toISOString();
  let ok = 0;
  for (const s of subs) {
    const r = await sendPush(env, s.endpoint);
    if (r.result === "ok") {
      ok++;
      await env.DB.prepare("UPDATE push_subscriptions SET last_ok_at = ? WHERE id = ?").bind(now, s.id).run();
    } else if (r.result === "gone") {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(s.id).run();
    } else {
      await env.DB.prepare("UPDATE push_subscriptions SET last_error = ?, last_error_at = ? WHERE id = ?")
        .bind(`${r.status ?? ""} ${r.error ?? ""}`.trim(), now, s.id)
        .run();
    }
  }
  return ok ? "elkuldve" : "hiba";
}

// --- Címzettek ---

interface MemberRow {
  user_id: string;
  display_name: string;
  leader_role: string | null;
  is_superadmin: number;
  work_roles: string;
  perms: string;
}

export async function members(env: Env, unitId: string) {
  const rows = (
    await env.DB.prepare(
      `SELECT u.id AS user_id, u.display_name, u.is_superadmin, m.leader_role, m.work_roles, m.perms
       FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.unit_id = ? AND u.active = 1`,
    )
      .bind(unitId)
      .all<MemberRow>()
  ).results;
  return rows.map((r) => ({
    id: r.user_id,
    name: r.display_name,
    isAdmin: !!r.is_superadmin || r.leader_role === "admin",
    isSuperadmin: !!r.is_superadmin,
    leaderRole: r.leader_role,
    workRoles: parseJsonArray(r.work_roles, WORK_ROLES),
    perms: parseJsonArray(r.perms, PERMS),
  }));
}

export async function permHolders(env: Env, unitId: string, perm: Perm): Promise<string[]> {
  return (await members(env, unitId)).filter((m) => m.perms.includes(perm)).map((m) => m.id);
}

export async function admins(env: Env, unitId: string): Promise<string[]> {
  return (await members(env, unitId)).filter((m) => m.isAdmin).map((m) => m.id);
}

/** Akik most műszakban vannak (nyitott műszak), szerepeikkel. */
export async function inShift(env: Env, unitId: string): Promise<{ userId: string; roles: WorkRole[] }[]> {
  const rows = (
    await env.DB.prepare("SELECT user_id, roles FROM shifts WHERE unit_id = ? AND status = 'nyitott' AND started_at > ?")
      .bind(unitId, new Date(Date.now() - 20 * 3600_000).toISOString())
      .all<{ user_id: string; roles: string }>()
  ).results;
  return rows.map((r) => ({ userId: r.user_id, roles: parseJsonArray(r.roles, WORK_ROLES) }));
}
