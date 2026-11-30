import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, Env, UserRow } from "../types";

// __Host- előtag: csak HTTPS, csak saját domain, path=/.
export const SESSION_COOKIE = "__Host-katering_sid";
const DEV_SESSION_COOKIE = "katering_sid";

/** Tartós munkamenet: 30 nap, használatkor megújul (2.2 pont). */
export const SESSION_DAYS = 30;
/** A megújítást legfeljebb ennyi időnként írjuk az adatbázisba. */
const RENEW_AFTER_MS = 6 * 3600_000;

function isSecure(env: Env): boolean {
  return env.APP_URL.startsWith("https://");
}

function cookieName(env: Env): string {
  return isSecure(env) ? SESSION_COOKIE : DEV_SESSION_COOKIE;
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(input: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function setSessionCookie(c: Context<AppEnv>, token: string, expires: Date) {
  setCookie(c, cookieName(c.env), token, {
    path: "/",
    httpOnly: true,
    secure: isSecure(c.env),
    sameSite: "Lax",
    expires,
  });
}

export async function createSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await c.env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, expires.toISOString(), c.req.header("user-agent")?.slice(0, 300) ?? null)
    .run();
  setSessionCookie(c, token, expires);
}

interface SessionJoin extends UserRow {
  s_last_used_at: string;
}

export async function loadSessionUser(c: Context<AppEnv>): Promise<UserRow | null> {
  const token = getCookie(c, cookieName(c.env));
  if (!token) return null;
  const idHash = await sha256Hex(token);
  const now = new Date();
  const row = await c.env.DB.prepare(
    `SELECT u.*, s.last_used_at AS s_last_used_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ? AND s.expires_at > ? AND s.revoked_at IS NULL AND u.active = 1`,
  )
    .bind(idHash, now.toISOString())
    .first<SessionJoin>();
  if (!row) return null;

  // Megújuló munkamenet: használatkor a lejárat újra 30 nap.
  if (now.getTime() - Date.parse(row.s_last_used_at) > RENEW_AFTER_MS) {
    const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
    await c.env.DB.prepare("UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id_hash = ?")
      .bind(now.toISOString(), expires.toISOString(), idHash)
      .run();
    setSessionCookie(c, token, expires);
  }
  const { s_last_used_at: _ignored, ...user } = row;
  return user;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const name = cookieName(c.env);
  const token = getCookie(c, name);
  if (token) {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL")
      .bind(new Date().toISOString(), await sha256Hex(token))
      .run();
  }
  deleteCookie(c, name, { path: "/", secure: isSecure(c.env) });
}

/** A felhasználó összes munkamenetének visszavonása (elveszett telefon, kilépő dolgozó, jelszó-visszaállítás). */
export async function revokeAllSessions(env: Env, userId: string, byUserId: string | null): Promise<number> {
  const r = await env.DB.prepare(
    "UPDATE sessions SET revoked_at = ?, revoked_by = ? WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?",
  )
    .bind(new Date().toISOString(), byUserId, userId, new Date().toISOString())
    .run();
  return r.meta.changes ?? 0;
}
