import { Hono } from "hono";
import type { AppEnv, Role, User } from "../types";
import { BACKOFFICE_ROLES, ROLES, ROLE_LABELS, USER_ADMIN_ROLES } from "../types";
import { hashPassword, passwordProblem, verifyPassword } from "../auth/password";
import { destroyAllSessions, loadSessionUser } from "../auth/session";
import { audit } from "../audit";

export const api = new Hono<AppEnv>();

// Hitelesítés minden /api hívásra.
api.use("*", async (c, next) => {
  const user = await loadSessionUser(c);
  if (!user) return c.json({ error: "Nincs belépve." }, 401);
  c.set("user", user);
  await next();
});

function publicUser(u: User) {
  return {
    id: u.id,
    displayName: u.display_name,
    authMethod: u.auth_method,
    email: u.email,
    username: u.username,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role],
    active: !!u.active,
    mustChangePassword: !!u.must_change_password,
    createdAt: u.created_at,
  };
}

api.get("/me", (c) => {
  const u = c.get("user");
  return c.json({
    user: publicUser(u),
    canBackoffice: BACKOFFICE_ROLES.has(u.role),
    canManageUsers: USER_ADMIN_ROLES.has(u.role),
  });
});

api.get("/roles", (c) => c.json(ROLES.map((r) => ({ id: r, label: ROLE_LABELS[r] }))));

// Saját jelszó cseréje (csak jelszavas fióknál)
api.post("/me/password", async (c) => {
  const u = c.get("user");
  if (u.auth_method !== "password") return c.json({ error: "Microsoft-fióknál a jelszót a Microsoftnál kell módosítani." }, 400);
  const body = await c.req.json<{ current?: string; next?: string }>().catch(() => ({}) as Record<string, never>);
  if (!u.password_hash || !(await verifyPassword(body.current ?? "", u.password_hash))) {
    return c.json({ error: "A jelenlegi jelszó hibás." }, 400);
  }
  const problem = passwordProblem(body.next ?? "");
  if (problem) return c.json({ error: problem }, 400);
  await c.env.DB.prepare(
    "UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
  )
    .bind(await hashPassword(body.next!), u.id)
    .run();
  await audit(c.env, u.id, "user.password_changed", "user", u.id);
  return c.json({ ok: true });
});

// --- Felhasználókezelés (admin, HACCP-felelős) ---

const users = new Hono<AppEnv>();
users.use("*", async (c, next) => {
  if (!USER_ADMIN_ROLES.has(c.get("user").role)) return c.json({ error: "Nincs jogosultságod." }, 403);
  await next();
});

users.get("/", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM users ORDER BY active DESC, display_name").all<User>();
  return c.json(results.map(publicUser));
});

interface UserInput {
  displayName?: string;
  authMethod?: "m365" | "password";
  email?: string;
  username?: string;
  password?: string;
  role?: Role;
}

function validRole(r: unknown): r is Role {
  return typeof r === "string" && (ROLES as readonly string[]).includes(r);
}

/** Admin szerepet csak admin oszthat ki. */
function canAssign(actor: User, role: Role): boolean {
  return role !== "admin" || actor.role === "admin";
}

users.post("/", async (c) => {
  const actor = c.get("user");
  const b = await c.req.json<UserInput>().catch(() => ({}) as UserInput);
  const displayName = (b.displayName ?? "").trim();
  if (!displayName) return c.json({ error: "A név kötelező." }, 400);
  if (!validRole(b.role)) return c.json({ error: "Érvénytelen szerepkör." }, 400);
  if (!canAssign(actor, b.role)) return c.json({ error: "Admin szerepet csak admin adhat." }, 403);

  const id = crypto.randomUUID();
  try {
    if (b.authMethod === "m365") {
      const email = (b.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: "Érvényes e-mail cím kell." }, 400);
      await c.env.DB.prepare(
        "INSERT INTO users (id, display_name, auth_method, email, role) VALUES (?, ?, 'm365', ?, ?)",
      )
        .bind(id, displayName, email, b.role)
        .run();
    } else if (b.authMethod === "password") {
      const username = (b.username ?? "").trim();
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
        return c.json({ error: "A felhasználónév 3–40 karakter: betű, szám, pont, kötőjel, aláhúzás." }, 400);
      }
      const problem = passwordProblem(b.password ?? "");
      if (problem) return c.json({ error: problem }, 400);
      await c.env.DB.prepare(
        "INSERT INTO users (id, display_name, auth_method, username, password_hash, must_change_password, role) VALUES (?, ?, 'password', ?, ?, 1, ?)",
      )
        .bind(id, displayName, username, await hashPassword(b.password!), b.role)
        .run();
    } else {
      return c.json({ error: "Válassz belépési módot." }, 400);
    }
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Ez az e-mail cím vagy felhasználónév már foglalt." }, 409);
    throw e;
  }
  await audit(c.env, actor.id, "user.created", "user", id, { role: b.role, authMethod: b.authMethod });
  const created = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
  return c.json(publicUser(created!), 201);
});

users.patch("/:id", async (c) => {
  const actor = c.get("user");
  const id = c.req.param("id");
  const target = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
  if (!target) return c.json({ error: "Nincs ilyen felhasználó." }, 404);
  if (target.role === "admin" && actor.role !== "admin") return c.json({ error: "Admint csak admin módosíthat." }, 403);

  const b = await c.req.json<{ displayName?: string; role?: Role; active?: boolean; password?: string }>()
    .catch(() => ({}) as Record<string, never>);
  const sets: string[] = [];
  const vals: unknown[] = [];

  if (b.displayName !== undefined) {
    const n = b.displayName.trim();
    if (!n) return c.json({ error: "A név nem lehet üres." }, 400);
    sets.push("display_name = ?");
    vals.push(n);
  }
  if (b.role !== undefined) {
    if (!validRole(b.role)) return c.json({ error: "Érvénytelen szerepkör." }, 400);
    if (!canAssign(actor, b.role)) return c.json({ error: "Admin szerepet csak admin adhat." }, 403);
    if (target.id === actor.id && b.role !== actor.role) return c.json({ error: "A saját szerepkörödet nem módosíthatod." }, 400);
    sets.push("role = ?");
    vals.push(b.role);
  }
  if (b.active !== undefined) {
    if (target.id === actor.id && !b.active) return c.json({ error: "Saját magadat nem tilthatod le." }, 400);
    sets.push("active = ?");
    vals.push(b.active ? 1 : 0);
  }
  let resetPassword = false;
  if (b.password !== undefined) {
    if (target.auth_method !== "password") return c.json({ error: "Microsoft-fióknak nincs itteni jelszava." }, 400);
    const problem = passwordProblem(b.password);
    if (problem) return c.json({ error: problem }, 400);
    sets.push("password_hash = ?", "must_change_password = 1");
    vals.push(await hashPassword(b.password));
    resetPassword = true;
  }
  if (!sets.length) return c.json({ error: "Nincs módosítás." }, 400);

  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  await c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (resetPassword || b.active === false) await destroyAllSessions(c.env, id);
  await audit(c.env, actor.id, "user.updated", "user", id, {
    ...b,
    password: b.password !== undefined ? "(új jelszó)" : undefined,
  });
  const updated = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
  return c.json(publicUser(updated!));
});

api.route("/users", users);
