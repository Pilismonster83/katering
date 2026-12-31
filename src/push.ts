// Web push (4.5): tartalom nélküli jelzés VAPID-aláírással. Az üzenet szövege nem megy át a push-szolgáltatón;
// a telefon a jelzésre általános értesítést mutat, a részletet az alkalmazás tölti be belépés után.
import type { Env } from "./types";

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const enc = new TextEncoder();

interface VapidKeys {
  publicKey: string; // base64url, nyers (65 bájt) P-256 pont
  privateJwk: JsonWebKey;
}

let cached: VapidKeys | null = null;

/** A VAPID-kulcspár: első használatkor előállítjuk és az adatbázisban tartjuk (a példány saját kulcsa). */
export async function vapidKeys(env: Env): Promise<VapidKeys> {
  if (cached) return cached;
  const row = await env.DB.prepare("SELECT value FROM app_secrets WHERE key = 'vapid'").first<{ value: string }>();
  if (row) return (cached = JSON.parse(row.value) as VapidKeys);
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer;
  const priv = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;
  const keys: VapidKeys = { publicKey: b64url(pub), privateJwk: priv };
  // Ha közben egy másik kérés már létrehozta, az övé marad érvényben.
  await env.DB.prepare("INSERT OR IGNORE INTO app_secrets (key, value) VALUES ('vapid', ?)").bind(JSON.stringify(keys)).run();
  const again = await env.DB.prepare("SELECT value FROM app_secrets WHERE key = 'vapid'").first<{ value: string }>();
  return (cached = JSON.parse(again!.value) as VapidKeys);
}

/** VAPID JWT (ES256) a push-szolgáltató címére. */
export async function vapidJwt(keys: VapidKeys, audience: string, subject: string, now = Date.now()): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `${header}.${claims}.${b64url(sig)}`;
}

export type PushResult = "ok" | "gone" | "error";

/** Egy jelzés egy eszközre. 404/410: a feliratkozás megszűnt (a hívó törli). */
export async function sendPush(env: Env, endpoint: string): Promise<{ result: PushResult; status?: number; error?: string }> {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { result: "gone", error: "Érvénytelen cím" };
  }
  if (url.protocol !== "https:") return { result: "gone", error: "Nem https" };
  const keys = await vapidKeys(env);
  const jwt = await vapidJwt(keys, url.origin, "mailto:hello@kiskopar.hu");
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `vapid t=${jwt}, k=${keys.publicKey}`, ttl: "3600", urgency: "high", "content-length": "0" },
    });
    if (res.status === 404 || res.status === 410) return { result: "gone", status: res.status };
    if (!res.ok) return { result: "error", status: res.status, error: (await res.text().catch(() => "")).slice(0, 200) };
    return { result: "ok", status: res.status };
  } catch (e) {
    return { result: "error", error: String(e).slice(0, 200) };
  }
}
