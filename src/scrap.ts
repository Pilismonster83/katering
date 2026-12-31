// Selejtezési jegyzőkönyv: adatnézet, PDF (pdf-lib, beágyazott Liberation Sans a magyar ékezetekhez) és e-mail (Microsoft Graph).
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Env, UnitRow } from "./types";

export interface ScrapRow {
  id: string;
  unit_id: string;
  number: string | null;
  deviation_id: string | null;
  occurred_at: string;
  location: string | null;
  reason: string;
  method: string;
  note: string | null;
  created_by: string;
  created_at: string;
  status: "nyitott" | "lezart";
  closed_by: string | null;
  closed_at: string | null;
  mail_status: "nincs" | "elkuldve" | "hiba" | "nincs_beallitva";
  mail_at: string | null;
  mail_to: string | null;
  mail_error: string | null;
}

export interface ScrapItemRow {
  id: string;
  report_id: string;
  sort: number;
  product: string;
  quantity: number;
  unit: string;
}

export const SCRAP_METHODS = [
  "Kommunális hulladékba",
  "Állati eredetű melléktermék-gyűjtőbe (SZJ)",
  "Visszáru a szállítónak",
  "Egyéb (megjegyzésben)",
] as const;

export interface ScrapView {
  id: string;
  number: string | null;
  status: "nyitott" | "lezart";
  occurredAt: string;
  location: string | null;
  reason: string;
  method: string;
  note: string | null;
  deviation: { id: string; title: string } | null;
  createdBy: { id: string; name: string };
  createdAt: string;
  /** Hitelesítette (admin). */
  closed: { id: string; name: string; at: string } | null;
  mail: { status: ScrapRow["mail_status"]; at: string | null; to: string[]; error: string | null };
  items: { id: string; product: string; quantity: number; unit: string }[];
}

export async function loadScrap(env: Env, unitId: string, id: string): Promise<{ row: ScrapRow; view: ScrapView } | null> {
  const row = await env.DB.prepare("SELECT * FROM scrap_reports WHERE id = ? AND unit_id = ?").bind(id, unitId).first<ScrapRow>();
  if (!row) return null;
  const items = (await env.DB.prepare("SELECT * FROM scrap_items WHERE report_id = ? ORDER BY sort").bind(id).all<ScrapItemRow>()).results;
  const ids = [row.created_by, row.closed_by].filter(Boolean) as string[];
  const names = Object.fromEntries(
    (
      await env.DB.prepare(`SELECT id, display_name FROM users WHERE id IN (${ids.map(() => "?").join(",")})`)
        .bind(...ids)
        .all<{ id: string; display_name: string }>()
    ).results.map((r) => [r.id, r.display_name]),
  );
  const dev = row.deviation_id
    ? await env.DB.prepare("SELECT id, title FROM deviations WHERE id = ?").bind(row.deviation_id).first<{ id: string; title: string }>()
    : null;
  const view: ScrapView = {
    id: row.id,
    number: row.number,
    status: row.status,
    occurredAt: row.occurred_at,
    location: row.location,
    reason: row.reason,
    method: row.method,
    note: row.note,
    deviation: dev ?? null,
    createdBy: { id: row.created_by, name: names[row.created_by] ?? "" },
    createdAt: row.created_at,
    closed: row.closed_by ? { id: row.closed_by, name: names[row.closed_by] ?? "", at: row.closed_at! } : null,
    mail: { status: row.mail_status, at: row.mail_at, to: row.mail_to ? JSON.parse(row.mail_to) : [], error: row.mail_error },
    items: items.map((i) => ({ id: i.id, product: i.product, quantity: i.quantity, unit: i.unit })),
  };
  return { row, view };
}

// ---------------- Formázás ----------------

export function fmtQty(n: number): string {
  return new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 3 }).format(n).replace(/ | /g, " ");
}
export function fmtLocal(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("hu-HU", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

// ---------------- PDF ----------------

export interface Fonts {
  regular: Uint8Array;
  bold: Uint8Array;
}

/** A betűkészletek a statikus fájlok közül jönnek (public/fonts), így nem nő a Worker mérete. */
export async function loadFonts(env: Env): Promise<Fonts> {
  const get = async (name: string) => {
    const r = await env.ASSETS.fetch(new Request(`https://assets.local/fonts/${name}`));
    if (!r.ok) throw new Error(`Betűkészlet nem található: ${name}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  const [regular, bold] = await Promise.all([get("LiberationSans-Regular.ttf"), get("LiberationSans-Bold.ttf")]);
  return { regular, bold };
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= width || !line) line = t;
      else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

export async function scrapPdf(v: ScrapView, unit: UnitRow, fonts: Fonts, generatedAt = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = await doc.embedFont(fonts.regular, { subset: true });
  const b = await doc.embedFont(fonts.bold, { subset: true });
  const title = `Selejtezési jegyzőkönyv${v.number ? ` ${v.number}` : ""}`;
  doc.setTitle(title);
  doc.setAuthor(unit.company || unit.name);
  doc.setCreator("Katering HACCP");
  const tz = unit.timezone;
  const W = 595.28;
  const H = 841.89;
  const M = 48;
  const grey = rgb(0.42, 0.44, 0.47);
  const line = rgb(0.75, 0.75, 0.75);
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
  };
  const need = (h: number) => {
    if (y - h < M + 30) newPage();
  };
  const text = (s: string, x: number, size = 10, font = f, color = rgb(0, 0, 0)) => page.drawText(s, { x, y, size, font, color });
  const right = (s: string, xr: number, size = 10, font = f) => page.drawText(s, { x: xr - font.widthOfTextAtSize(s, size), y, size, font });

  // Fejléc
  text(unit.company || unit.name, M, 10, b);
  right(v.number ? `Sorszám: ${v.number}` : "TERVEZET – nincs hitelesítve", W - M, 10, b);
  y -= 13;
  const addr = [unit.name !== unit.company ? unit.name : null, unit.address, unit.felir ? `FELIR: ${unit.felir}` : null].filter(Boolean).join(" · ");
  if (addr) text(addr, M, 9, f, grey);
  y -= 28;
  text("SELEJTEZÉSI JEGYZŐKÖNYV", M, 18, b);
  y -= 8;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.5 });
  y -= 22;

  const field = (label: string, value: string) => {
    const lines = wrap(value || "–", f, 10, W - 2 * M - 150);
    need(lines.length * 13 + 4);
    text(label, M, 9, f, grey);
    for (const l of lines) {
      text(l, M + 150, 10);
      y -= 13;
    }
    y -= 3;
  };
  field("Selejtezés időpontja", fmtLocal(v.occurredAt, tz));
  field("Helyszín", v.location || "");
  field("A selejtezés oka", v.reason);
  if (v.deviation) field("Kapcsolódó eltérés", v.deviation.title);
  field("Megsemmisítés módja", v.method);
  if (v.note) field("Megjegyzés", v.note);
  y -= 10;

  // Tételek
  const qx = W - M - 80; // a mennyiség jobb széle
  const header = () => {
    need(40);
    page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 18, color: rgb(0.94, 0.94, 0.93) });
    y += 2;
    text("#", M + 2, 9, b);
    text("Termék", M + 22, 9, b);
    right("Mennyiség", qx, 9, b);
    text("Me.", qx + 8, 9, b);
    y -= 18;
  };
  header();
  v.items.forEach((it, i) => {
    const lines = wrap(it.product, f, 10, qx - M - 90);
    const h = lines.length * 13 + 6;
    if (y - h < M + 30) {
      newPage();
      header();
    }
    const top = y;
    text(String(i + 1), M + 2);
    right(fmtQty(it.quantity), qx);
    text(it.unit, qx + 8);
    for (const l of lines) {
      text(l, M + 22);
      y -= 13;
    }
    y = Math.min(y, top - 13) - 4;
    page.drawLine({ start: { x: M, y: y + 9 }, end: { x: W - M, y: y + 9 }, thickness: 0.5, color: line });
  });
  y -= 6;
  need(20);
  text(`Összesen ${v.items.length} tétel. A tételek értékét a könyvelés állapítja meg.`, M + 22, 9, f, grey);
  y -= 34;

  // Résztvevők
  need(110);
  text("Résztvevők és jóváhagyás", M, 11, b);
  y -= 18;
  const person = (role: string, p: { name: string; at: string } | null) => {
    text(role, M, 9, f, grey);
    text(p ? p.name : "–", M + 150, 10, b);
    if (p) right(fmtLocal(p.at, tz), W - M, 10);
    y -= 16;
  };
  person("Rögzítette", { name: v.createdBy.name, at: v.createdAt });
  person("Hitelesítette", v.closed);
  y -= 12;
  for (const l of wrap(
    "A jegyzőkönyv elektronikusan készült a Katering HACCP rendszerben. A rögzítő és a hitelesítő a saját, személyes azonosítójával lépett be; ez a kézi aláírást helyettesíti. A rendszer minden módosítást naplóz.",
    f,
    8.5,
    W - 2 * M,
  )) {
    need(12);
    text(l, M, 8.5, f, grey);
    y -= 11;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const s = `${title} · készült: ${fmtLocal(generatedAt.toISOString(), tz)} · ${i + 1}/${pages.length} oldal`;
    p.drawText(s, { x: M, y: M - 20, size: 8, font: f, color: grey });
  });
  return doc.save();
}

// ---------------- E-mail (Microsoft Graph) ----------------

export function mailConfigured(env: Env): boolean {
  return !!(env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET && env.ENTRA_TENANT_ID);
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function scrapMailBody(v: ScrapView, unit: UnitRow): string {
  const rows = v.items.map((i) => `<tr><td>${escHtml(i.product)}</td><td style="text-align:right">${fmtQty(i.quantity)}</td><td>${escHtml(i.unit)}</td></tr>`).join("");
  return `<p>Tisztelt Címzett!</p>
<p>Mellékelten küldjük a(z) ${escHtml(unit.name)} <b>${escHtml(v.number ?? "")}</b> sorszámú, hitelesített selejtezési jegyzőkönyvét a leselejtezett termékek könyveléséhez.</p>
<p>Selejtezés időpontja: ${fmtLocal(v.occurredAt, unit.timezone)}<br>Oka: ${escHtml(v.reason)}<br>Megsemmisítés módja: ${escHtml(v.method)}</p>
<table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse"><tr><th>Termék</th><th>Mennyiség</th><th>Me.</th></tr>${rows}</table>
<p>Rögzítette: ${escHtml(v.createdBy.name)} · Hitelesítette: ${escHtml(v.closed?.name ?? "–")}</p>
<p style="color:#666">Ezt a levelet a Katering HACCP rendszer küldte automatikusan.</p>`;
}

/** Levél küldése a feladó postafiókjából (alkalmazásengedély: Mail.Send, a postafiókra korlátozva). */
export async function sendMail(env: Env, opts: { from: string; to: string[]; subject: string; html: string; attachment?: { name: string; bytes: Uint8Array } }): Promise<void> {
  const tokenRes = await fetch(`https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env.ENTRA_CLIENT_ID,
      client_secret: env.ENTRA_CLIENT_SECRET,
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  const tok = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!tokenRes.ok || !tok.access_token) throw new Error(`Microsoft-bejelentkezés sikertelen: ${tok.error_description?.split("\n")[0] ?? tokenRes.status}`);
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(opts.from)}/sendMail`, {
    method: "POST",
    headers: { authorization: `Bearer ${tok.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: opts.subject,
        body: { contentType: "HTML", content: opts.html },
        toRecipients: opts.to.map((address) => ({ emailAddress: { address } })),
        attachments: opts.attachment
          ? [{ "@odata.type": "#microsoft.graph.fileAttachment", name: opts.attachment.name, contentType: "application/pdf", contentBytes: base64(opts.attachment.bytes) }]
          : [],
      },
      saveToSentItems: true,
    }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(`Levélküldés sikertelen (${res.status}): ${e.error?.message ?? ""}`.trim());
  }
}
