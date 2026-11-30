import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, User } from "../types";
import { finishFlow, startFlow, type EntraFlowState } from "../auth/entra";
import { verifyPassword } from "../auth/password";
import { createSession, destroySession } from "../auth/session";
import { audit } from "../audit";

const FLOW_COOKIE_SECURE = "__Host-katering_oidc";
const FLOW_COOKIE_DEV = "katering_oidc";

// Jelszavas belépés zárolása: 15 percen belül 5 hibás próbálkozás után.
const LOCK_WINDOW_MIN = 15;
const LOCK_MAX_FAILURES = 5;

/** Csak saját, relatív útvonalra engedünk visszairányítani (open redirect ellen). */
export function safeReturnTo(v: string | undefined | null): string {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/";
  return v;
}

export const authRoutes = new Hono<AppEnv>();

// --- Microsoft-fiók (M365) ---

authRoutes.get("/login/m365", async (c) => {
  if (!c.env.ENTRA_CLIENT_ID) return c.text("A Microsoft-belépés még nincs beállítva (ENTRA_CLIENT_ID).", 503);
  const returnTo = safeReturnTo(c.req.query("returnTo"));
  const { url, flow } = await startFlow(c.env, returnTo);
  const secure = c.env.APP_URL.startsWith("https://");
  setCookie(c, secure ? FLOW_COOKIE_SECURE : FLOW_COOKIE_DEV, JSON.stringify(flow), {
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "Lax",
    maxAge: 600,
  });
  return c.redirect(url, 302);
});

authRoutes.get("/callback", async (c) => {
  const secure = c.env.APP_URL.startsWith("https://");
  const cookieName = secure ? FLOW_COOKIE_SECURE : FLOW_COOKIE_DEV;
  const raw = getCookie(c, cookieName);
  deleteCookie(c, cookieName, { path: "/", secure });

  const fail = (msg: string) => c.redirect(`/?loginError=${encodeURIComponent(msg)}`, 302);

  const err = c.req.query("error");
  if (err) return fail("A Microsoft-belépés megszakadt.");
  if (!raw) return fail("A belépés lejárt, próbáld újra.");

  let flow: EntraFlowState;
  try {
    flow = JSON.parse(raw);
  } catch {
    return fail("A belépés lejárt, próbáld újra.");
  }
  const code = c.req.query("code");
  if (!code || c.req.query("state") !== flow.state) return fail("Érvénytelen belépési kérés.");

  let identity;
  try {
    identity = await finishFlow(c.env, code, flow);
  } catch (e) {
    console.error("Entra belépési hiba", e);
    return fail("A Microsoft-belépés nem sikerült.");
  }

  const db = c.env.DB;
  // 1) Már összekötött fiók oid alapján; 2) előre felvett felhasználó e-mail alapján.
  let user =
    (await db.prepare("SELECT * FROM users WHERE entra_oid = ?").bind(identity.oid).first<User>()) ??
    (await db
      .prepare("SELECT * FROM users WHERE auth_method = 'm365' AND email = ? AND entra_oid IS NULL")
      .bind(identity.email)
      .first<User>());

  // 3) Rendszerindítás: a BOOTSTRAP_ADMIN_EMAILS listában szereplők első belépéskor admint kapnak.
  if (!user) {
    const bootstrap = (c.env.BOOTSTRAP_ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (bootstrap.includes(identity.email)) {
      const id = crypto.randomUUID();
      await db
        .prepare(
          "INSERT INTO users (id, display_name, auth_method, email, entra_oid, role) VALUES (?, ?, 'm365', ?, ?, 'admin')",
        )
        .bind(id, identity.name, identity.email, identity.oid)
        .run();
      user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<User>();
      await audit(c.env, id, "user.bootstrap_admin", "user", id, { email: identity.email });
    }
  }

  if (!user) return fail(`A(z) ${identity.email} fióknak nincs hozzáférése. Kérj hozzáférést az üzletvezetőtől.`);
  if (!user.active) return fail("A fiókod le van tiltva.");

  if (!user.entra_oid) {
    await db
      .prepare("UPDATE users SET entra_oid = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(identity.oid, user.id)
      .run();
  }

  await createSession(c, user.id);
  await audit(c.env, user.id, "auth.login", "user", user.id, { method: "m365" });
  return c.redirect(safeReturnTo(flow.returnTo), 302);
});

// --- Felhasználónév + jelszó (konyhai dolgozók saját mobilon) ---

authRoutes.post("/login/password", async (c) => {
  const body = await c.req.json<{ username?: string; password?: string }>().catch(() => ({}) as Record<string, never>);
  const username = (body.username ?? "").trim();
  const password = body.password ?? "";
  if (!username || !password) return c.json({ error: "Add meg a felhasználónevet és a jelszót." }, 400);

  const db = c.env.DB;
  const since = new Date(Date.now() - LOCK_WINDOW_MIN * 60_000).toISOString();
  const failures = await db
    .prepare("SELECT COUNT(*) AS n FROM login_failures WHERE username = ? AND at > ?")
    .bind(username, since)
    .first<{ n: number }>();
  if ((failures?.n ?? 0) >= LOCK_MAX_FAILURES) {
    return c.json({ error: `Túl sok sikertelen próbálkozás. Próbáld újra ${LOCK_WINDOW_MIN} perc múlva.` }, 429);
  }

  const user = await db
    .prepare("SELECT * FROM users WHERE auth_method = 'password' AND username = ?")
    .bind(username)
    .first<User>();

  const ok = user?.password_hash ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !ok || !user.active) {
    await db.prepare("INSERT INTO login_failures (username) VALUES (?)").bind(username).run();
    return c.json({ error: "Hibás felhasználónév vagy jelszó." }, 401);
  }

  await db.prepare("DELETE FROM login_failures WHERE username = ?").bind(username).run();
  await createSession(c, user.id);
  await audit(c.env, user.id, "auth.login", "user", user.id, { method: "password" });
  return c.json({ ok: true, mustChangePassword: !!user.must_change_password });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});
