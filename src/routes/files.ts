// Csatolmányok (kép, PDF) feltöltése és letöltése (R2). A letöltést a kiszolgáló mindig a gazda láthatósága szerint ellenőrzi
// (5. fejezet 11. szabály): amit valaki nem láthat, azt nem kapja meg.
import { Hono } from "hono";
import { cashAttachmentVisible } from "./cash";
import { eventAttachmentVisible } from "./events";
import { inspectionAttachmentVisible } from "./authority";
import type { Actor, AppEnv, Env } from "../types";
import { canSeePost } from "./journal";
import { canSeeReport } from "./incidents";

export const files = new Hono<AppEnv>();

const MAX_BYTES = 10 * 1024 * 1024;

function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf";
  return null;
}

/** A böngésző által küldött fájlnév megtisztítása (fejlécben URL-kódolva érkezik). */
export function cleanName(raw: string | undefined): string | null {
  if (!raw) return null;
  let n = raw;
  try {
    n = decodeURIComponent(raw);
  } catch {
    /* marad nyersen */
  }
  n = n.replace(/[\\/\u0000-\u001f"<>|:*?]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return n || null;
}

export interface AttachmentRow {
  id: string;
  unit_id: string;
  owner_type: "naplo" | "jelentes" | "jelentes_kieg" | "haccp" | "kassza" | "termek" | "rendezveny" | "ellenorzes" | "irat" | "irat_levett" | "fejlesztes" | null;
  owner_id: string | null;
  r2_key: string;
  content_type: string;
  size: number;
  created_by: string;
  created_at: string;
  name: string | null;
}

/** Feltöltés: a törzs maga a fájl (a képet a böngésző előtte kicsinyíti), a név az x-file-name fejlécben. */
files.post("/", async (c) => {
  const a = c.get("actor");
  if (!c.env.FILES) return c.json({ error: "A fényképtárolás még nincs beállítva ezen a példányon." }, 503);
  const len = Number(c.req.header("content-length") ?? 0);
  if (len > MAX_BYTES) return c.json({ error: "A fájl túl nagy (legfeljebb 10 MB)." }, 413);
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length || buf.length > MAX_BYTES) return c.json({ error: "Üres vagy túl nagy fájl." }, 400);
  const type = sniff(buf);
  if (!type) return c.json({ error: "Csak kép (JPEG, PNG, WebP) vagy PDF tölthető fel." }, 415);
  const name = cleanName(c.req.header("x-file-name"));
  const id = crypto.randomUUID();
  const ext = type === "application/pdf" ? "pdf" : type.split("/")[1].replace("jpeg", "jpg");
  const key = `${a.unit.id}/${new Date().toISOString().slice(0, 7)}/${id}.${ext}`;
  await c.env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("INSERT INTO attachments (id, unit_id, r2_key, content_type, size, created_by, name) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, a.unit.id, key, type, buf.length, a.user.id, name)
    .run();
  return c.json({ id, contentType: type, size: buf.length, name }, 201);
});

files.get("/:id", async (c) => {
  const a = c.get("actor");
  const f = await c.env.DB.prepare("SELECT * FROM attachments WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<AttachmentRow>();
  if (!f || !(await canSeeAttachment(c.env, a, f))) return c.json({ error: "Nincs ilyen fájl." }, 404);
  if (!c.env.FILES) return c.json({ error: "A fényképtárolás nincs beállítva." }, 503);
  const obj = await c.env.FILES.get(f.r2_key);
  if (!obj) return c.json({ error: "A fájl nem található." }, 404);
  const fname = f.name || `${f.id}.${f.r2_key.split(".").pop()}`;
  return new Response(obj.body, {
    headers: {
      "content-type": f.content_type,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(fname)}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
});

async function canSeeAttachment(env: Env, a: Actor, f: AttachmentRow): Promise<boolean> {
  if (!f.owner_type) return f.created_by === a.user.id;
  if (f.owner_type === "naplo") return canSeePost(env, a, f.owner_id!);
  if (f.owner_type === "jelentes") return canSeeReport(env, a, f.owner_id!);
  if (f.owner_type === "jelentes_kieg") {
    const add = await env.DB.prepare("SELECT report_id FROM incident_additions WHERE id = ?").bind(f.owner_id).first<{ report_id: string }>();
    return !!add && canSeeReport(env, a, add.report_id);
  }
  // HACCP-napló okmánya, szállítólevele: az egység minden tagja láthatja (ugyanígy a bejegyzést is).
  if (f.owner_type === "haccp") return true;
  // Kasszazárás bizonylatai: aki a zárást láthatja.
  if (f.owner_type === "kassza") return cashAttachmentVisible(env, a, f.owner_id!);
  // Termékkártya fényképe: az egység minden tagja láthatja.
  if (f.owner_type === "termek") return true;
  // Rendezvény helyszínrajza, fényképei: aki a rendezvényt láthatja.
  if (f.owner_type === "rendezveny") return eventAttachmentVisible(env, a, f.owner_id!);
  // Hatósági ellenőrzés jegyzőkönyve: a vezetők és a rögzítő.
  if (f.owner_type === "ellenorzes") return inspectionAttachmentVisible(env, a, f.owner_id!);
  // Fejlesztési kérés képernyőfotója: a kéréseket az egység minden tagja látja.
  if (f.owner_type === "fejlesztes") return true;
  // Iratok fájljai itt soha: csak az /api/docs útvonalon, jogosultság-ellenőrzéssel és naplózva.
  return false;
}

/** A feltöltő saját, még gazdátlan fájljainak hozzákapcsolása (legfeljebb 6). */
export async function attachStmts(env: Env, a: Actor, ids: unknown, ownerType: "naplo" | "jelentes" | "jelentes_kieg" | "haccp" | "kassza" | "rendezveny" | "ellenorzes" | "irat" | "fejlesztes", ownerId: string) {
  const list = Array.isArray(ids) ? [...new Set(ids.filter((x) => typeof x === "string"))].slice(0, 6) : [];
  if (!list.length) return [];
  const own = (
    await env.DB.prepare(
      `SELECT id FROM attachments WHERE unit_id = ? AND created_by = ? AND owner_type IS NULL AND id IN (${list.map(() => "?").join(",")})`,
    )
      .bind(a.unit.id, a.user.id, ...list)
      .all<{ id: string }>()
  ).results.map((r) => r.id);
  return own.map((id) => env.DB.prepare("UPDATE attachments SET owner_type = ?, owner_id = ? WHERE id = ? AND owner_type IS NULL").bind(ownerType, ownerId, id));
}

export async function attachmentsOf(env: Env, ownerType: string, ownerIds: string[]): Promise<Record<string, { id: string; contentType: string; name: string | null }[]>> {
  if (!ownerIds.length) return {};
  const rows = (
    await env.DB.prepare(
      `SELECT id, owner_id, content_type, name FROM attachments WHERE owner_type = ? AND owner_id IN (${ownerIds.map(() => "?").join(",")}) ORDER BY created_at`,
    )
      .bind(ownerType, ...ownerIds)
      .all<{ id: string; owner_id: string; content_type: string; name: string | null }>()
  ).results;
  const out: Record<string, { id: string; contentType: string; name: string | null }[]> = {};
  for (const r of rows) (out[r.owner_id] ??= []).push({ id: r.id, contentType: r.content_type, name: r.name });
  return out;
}
