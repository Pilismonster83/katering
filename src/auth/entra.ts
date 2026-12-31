// Microsoft Entra ID (M365) belépés: OAuth 2.0 authorization code + PKCE, OpenID Connect.
// Egytenantos: csak az MTB-s tenant fiókjai léphetnek be (mtb.group és kiskopar.hu is ott van).
// A kódcserét a Worker végzi közvetlenül a Microsoft token végpontjával TLS-en keresztül,
// ezért az id_token tartalmát (aud, iss, tid, nonce, exp) ellenőrizzük; aláírás-ellenőrzés
// ebben az esetben az OIDC Core 3.1.3.7 szerint nem kötelező.

import type { Env } from "../types";

const SCOPES = "openid profile email";

export interface EntraFlowState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
}

export interface EntraIdentity {
  oid: string;
  email: string;
  name: string;
}

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomB64url(n = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function pkceChallenge(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

/**
 * A visszatérési cím arra a címre mutat, amelyen a felhasználó belép (a folyamat sütije is ahhoz tartozik),
 * de csak az APP_URL vagy az APP_URLS_EXTRA valamelyike lehet. Mindegyiket fel kell venni az Entra-alkalmazásba.
 */
export function redirectUri(env: Env, origin: string): string {
  const base = env.APP_URL.replace(/\/$/, "");
  const extra = (env.APP_URLS_EXTRA ?? "").split(",").map((u) => u.trim().replace(/\/$/, "")).filter(Boolean);
  return `${extra.includes(origin) ? origin : base}/auth/callback`;
}

export function authority(env: Env): string {
  return `https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/oauth2/v2.0`;
}

export async function startFlow(env: Env, origin: string, returnTo: string, loginHint?: string): Promise<{ url: string; flow: EntraFlowState }> {
  const flow: EntraFlowState = {
    state: randomB64url(),
    nonce: randomB64url(),
    verifier: randomB64url(48),
    returnTo,
  };
  const params = new URLSearchParams({
    client_id: env.ENTRA_CLIENT_ID,
    response_type: "code",
    redirect_uri: redirectUri(env, origin),
    response_mode: "query",
    scope: SCOPES,
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: await pkceChallenge(flow.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  if (loginHint) params.set("login_hint", loginHint);
  return { url: `${authority(env)}/authorize?${params}`, flow };
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("Hibás id_token");
  const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(json, (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Ellenőrzi az id_token állításait. Kivételt dob, ha valami nem stimmel. */
export function validateIdTokenClaims(
  claims: Record<string, unknown>,
  env: Env,
  nonce: string,
  nowSec = Math.floor(Date.now() / 1000),
): EntraIdentity {
  const expectedIss = `https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/v2.0`;
  if (claims.iss !== expectedIss) throw new Error("Ismeretlen kibocsátó (iss)");
  if (claims.aud !== env.ENTRA_CLIENT_ID) throw new Error("Hibás célközönség (aud)");
  if (claims.tid !== env.ENTRA_TENANT_ID) throw new Error("Másik tenant fiókja");
  if (claims.nonce !== nonce) throw new Error("Hibás nonce");
  if (typeof claims.exp !== "number" || claims.exp + 300 < nowSec) throw new Error("Lejárt token");
  if (typeof claims.oid !== "string") throw new Error("Hiányzó oid");
  const email = (claims.email ?? claims.preferred_username) as string | undefined;
  if (!email) throw new Error("Hiányzó e-mail cím");
  return { oid: claims.oid, email: email.toLowerCase(), name: (claims.name as string) ?? email };
}

export async function finishFlow(env: Env, origin: string, code: string, flow: EntraFlowState): Promise<EntraIdentity> {
  const body = new URLSearchParams({
    client_id: env.ENTRA_CLIENT_ID,
    client_secret: env.ENTRA_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(env, origin),
    code_verifier: flow.verifier,
    scope: SCOPES,
  });
  const res = await fetch(`${authority(env)}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Token csere sikertelen (${res.status}): ${err.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id_token?: string };
  if (!data.id_token) throw new Error("Nincs id_token a válaszban");
  return validateIdTokenClaims(decodeJwtPayload(data.id_token), env, flow.nonce);
}
