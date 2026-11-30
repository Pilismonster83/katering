import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, Env, User } from "../types";

// __Host- előtag: csak HTTPS, csak saját domain, path=/ – a süti nem szivárog aldomainekre.
export const SESSION_COOKIE = "__Host-katering_sid";
// Helyi fejlesztésnél (http://localhost) a __Host- süti nem állítható be.
const DEV_SESSION_COOKIE = "katering_sid";

// Saját mobilon hosszabb munkamenet, hogy a konyhában ne kelljen folyton belépni.
export const SESSION_DAYS = 30;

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

export async function createSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await c.env.DB.prepare(
    "INSERT INTO sessions (id_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)",
  )
    .bind(await sha256Hex(token), userId, expires.toISOString(), c.req.header("user-agent")?.slice(0, 300) ?? null)
    .run();
  setCookie(c, cookieName(c.env), token, {
    path: "/",
    httpOnly: true,
    secure: isSecure(c.env),
    sameSite: "Lax",
    expires,
  });
}

export async function loadSessionUser(c: Context<AppEnv>): Promise<User | null> {
  const token = getCookie(c, cookieName(c.env));
  if (!token) return null;
  const row = await c.env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ? AND s.expires_at > ? AND u.active = 1`,
  )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<User>();
  return row ?? null;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const name = cookieName(c.env);
  const token = getCookie(c, name);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256Hex(token)).run();
  }
  deleteCookie(c, name, { path: "/", secure: isSecure(c.env) });
}

/** Minden munkamenet törlése (pl. jelszócsere vagy letiltás után). */
export async function destroyAllSessions(env: Env, userId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}
