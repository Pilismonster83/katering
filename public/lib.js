// Közös segédfüggvények a felülethez.

export const $app = document.getElementById("app");

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      credentials: "same-origin",
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers: opts.body !== undefined ? { "content-type": "application/json" } : {},
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    throw new ApiError("Nincs kapcsolat a kiszolgálóval.", 0, null);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Hiba (${res.status})`, res.status, data);
  return data;
}

const TZ = "Europe/Budapest";
export function fmtTime(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("hu-HU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
}
export function fmtDateTime(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("hu-HU", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
export function fmtDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("hu-HU", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
}
export function localDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
/** Helyi nap kezdete UTC ISO-ban (a lekérdezésekhez). */
export function dayStartIso(day) {
  // A böngésző helyi órája Magyarországon Europe/Budapest; más zónában is jó közelítés a lekérdezéshez.
  const [y, m, d] = day.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0));
  const off = new Date(guess.toLocaleString("en-US", { timeZone: TZ })).getTime() - new Date(guess.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return new Date(guess.getTime() - off).toISOString();
}
export function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function fmtC(v) {
  return v === null || v === undefined ? "–" : `${Number(v).toLocaleString("hu-HU", { maximumFractionDigits: 1 })} °C`;
}

export const STATUS_LABEL = { megfelelo: "megfelelő", elteres: "eltérés", selejt: "selejt" };
export const SLOT_LABEL = { nyitas: "nyitás", zaras: "zárás", ujrameres: "újramérés", egyeb: "egyéb" };

/** Kliensoldali előzetes értékelés (a kiszolgáló dönt véglegesen). */
export function outsideLimits(value, eq) {
  if (eq.maxC !== null && value > eq.maxC) return true;
  if (eq.minC !== null && value < eq.minC) return true;
  return false;
}

export function parseNumber(s) {
  const n = Number(String(s).trim().replace(",", ".").replace("−", "-"));
  return Number.isFinite(n) ? n : null;
}

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(16).slice(2);
}

export function toast(msg, kind = "ok") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}

// ---------------- Offline puffer (5. fejezet 7. szabály) ----------------
// A be nem küldött mérést a telefon tárolja, és újrapróbálja. A clientId miatt nem duplikálódik.

const OUTBOX = "katering.outbox.v1";

function readOutbox() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX) || "[]");
  } catch {
    return [];
  }
}
function writeOutbox(items) {
  try {
    localStorage.setItem(OUTBOX, JSON.stringify(items));
  } catch {
    /* tárhely nem elérhető */
  }
  document.dispatchEvent(new CustomEvent("outbox-changed", { detail: items.length }));
}
export function outboxCount() {
  return readOutbox().length;
}
export function enqueue(path, body) {
  const items = readOutbox();
  items.push({ path, body, queuedAt: new Date().toISOString() });
  writeOutbox(items);
}

let flushing = false;
export async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  try {
    let items = readOutbox();
    while (items.length) {
      const it = items[0];
      try {
        await api(it.path, { body: it.body });
      } catch (e) {
        if (e.status === 0 || e.status >= 500 || e.status === 401) break; // később újra
        // Végleges hiba (pl. jogosultság): nem próbáljuk újra, de jelezzük.
        toast(`Egy tárolt bejegyzést nem sikerült elküldeni: ${e.message}`, "bad");
      }
      items = readOutbox().slice(1);
      writeOutbox(items);
    }
  } finally {
    flushing = false;
  }
}
window.addEventListener("online", flushOutbox);
setInterval(flushOutbox, 30_000);

/** Mérés küldése: ha nincs kapcsolat, pufferbe kerül (az esemény idejével, így utólag is helyes időponttal rögzül). */
export async function sendMeasurement(body) {
  // Az időpontot a kiszolgáló adja; csak pufferelésnél küldjük a telefon szerinti esemény-időt.
  const full = { ...body, clientId: body.clientId || uuid() };
  try {
    return await api("/api/fridge/measurements", { body: full });
  } catch (e) {
    if (e.status === 0 || e.status >= 500) {
      enqueue("/api/fridge/measurements", { ...full, measuredAt: full.measuredAt || new Date().toISOString() });
      return { queued: true };
    }
    throw e;
  }
}
