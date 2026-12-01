import type { Context, MiddlewareHandler } from "hono";
import type { Actor, AppEnv, MembershipRow, UnitRow } from "./types";
import { PERMS, WORK_ROLES, isAdmin, isLeader, parseJsonArray } from "./types";
import { loadSessionUser } from "./auth/session";

/**
 * Betölti a belépett felhasználót és az egységbeli jogait.
 * Egység: az `x-unit` fejléc vagy a `katering_unit` süti (egységváltó), ha a felhasználó tagja (szuperadmin bármelyik), különben az első tagsága.
 * Minden adat egységhez tartozik; a lekérdezések az actor.unit.id-re szűrnek (5. fejezet, 12. szabály).
 */
export const requireActor: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await loadSessionUser(c);
  if (!user) return c.json({ error: "Nincs belépve." }, 401);
  c.set("user", user);

  const wanted = c.req.header("x-unit") ?? /(?:^|;\s*)katering_unit=([\w-]{1,64})/.exec(c.req.header("cookie") ?? "")?.[1];
  const memberships = (
    await c.env.DB.prepare("SELECT * FROM memberships WHERE user_id = ? ORDER BY unit_id").bind(user.id).all<MembershipRow>()
  ).results;

  let membership: MembershipRow | undefined = memberships.find((m) => m.unit_id === wanted) ?? memberships[0];
  let unit: UnitRow | null = null;
  if (user.is_superadmin && wanted && !memberships.some((m) => m.unit_id === wanted)) {
    unit = await c.env.DB.prepare("SELECT * FROM units WHERE id = ?").bind(wanted).first<UnitRow>();
    membership = undefined;
  } else if (membership) {
    unit = await c.env.DB.prepare("SELECT * FROM units WHERE id = ?").bind(membership.unit_id).first<UnitRow>();
  } else if (user.is_superadmin) {
    unit = await c.env.DB.prepare("SELECT * FROM units ORDER BY created_at LIMIT 1").first<UnitRow>();
  }
  if (!unit) return c.json({ error: "Nincs egységhez rendelve. Szólj a vezetőnek." }, 403);

  c.set("actor", {
    user,
    unit,
    isSuperadmin: !!user.is_superadmin,
    leaderRole: membership?.leader_role ?? null,
    workRoles: parseJsonArray(membership?.work_roles, WORK_ROLES),
    perms: parseJsonArray(membership?.perms, PERMS),
  });
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isAdmin(c.get("actor"))) return c.json({ error: "Ehhez admin jog kell." }, 403);
  await next();
};

export const requireLeader: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isLeader(c.get("actor"))) return c.json({ error: "Ehhez vezetői jog kell." }, 403);
  await next();
};

export function forbidden(c: Context<AppEnv>, msg = "Nincs jogosultságod.") {
  return c.json({ error: msg }, 403);
}

export async function readJson<T>(c: Context<AppEnv>): Promise<Partial<T>> {
  return (await c.req.json<T>().catch(() => ({}))) as Partial<T>;
}
