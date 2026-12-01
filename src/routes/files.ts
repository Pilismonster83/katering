// Fényképek feltöltése és letöltése (R2). A letöltést a kiszolgáló mindig a gazda láthatósága szerint ellenőrzi
// (5. fejezet 11. szabály): amit valaki nem láthat, azt nem kapja meg.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { canSeePost } from "./journal";
import { canSeeReport } from "./incidents";

export const files = new Hono<AppEnv>();

const MAX_BYTES = 6 * 1024 * 1024;

function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

export interface AttachmentRow {
  id: string;
  unit_id: string;
  owner_type: "naplo" | "jelentes" | "jelentes_kieg" | null;
  owner_id: string | null;
  r2_key: string;
  content_type: string;
  size: number;
  created_by: string;
  created_at: string;
}

/** Fénykép feltöltése: a törzs maga a kép (a telefon előtte kicsinyíti). */
files.post("/", async (c) => {
  const a = c.get("actor");
  if (!c.env.FILES) return c.json({ error: "A fényképtárolás még nincs beállítva ezen a példányon." }, 503);
  const len = Number(c.req.header("content-length") ?? 0);
  if (len > MAX_BYTES) return c.json({ error: "A fénykép túl nagy (legfeljebb 6 MB)." }, 413);
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length || buf.length > MAX_BYTES) return c.json({ error: "Üres vagy túl nagy fájl." }, 400);
  const type = sniff(buf);
  if (!type) return c.json({ error: "Csak JPEG, PNG vagy WebP kép tölthető fel." }, 415);
  const id = crypto.randomUUID();
  const ext = type.split("/")[1].replace("jpeg", "jpg");
  const key = `${a.unit.id}/${new Date().toISOString().slice(0, 7)}/${id}.${ext}`;
  await c.env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("INSERT INTO attachments (id, unit_id, r2_key, content_type, size, created_by) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, a.unit.id, key, type, buf.length, a.user.id)
    .run();
  return c.json({ id, contentType: type, size: buf.length }, 201);
});

files.get("/:id", async (c) => {
  const a = c.get("actor");
  const f = await c.env.DB.prepare("SELECT * FROM attachments WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<AttachmentRow>();
  if (!f || !(await canSeeAttachment(c.env, a, f))) return c.json({ error: "Nincs ilyen fájl." }, 404);
  if (!c.env.FILES) return c.json({ error: "A fényképtárolás nincs beállítva." }, 503);
  const obj = await c.env.FILES.get(f.r2_key);
  if (!obj) return c.json({ error: "A fájl nem található." }, 404);
  return new Response(obj.body, {
    headers: { "content-type": f.content_type, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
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
  return false;
}

/** A feltöltő saját, még gazdátlan fájljainak hozzákapcsolása (legfeljebb 6). */
export async function attachStmts(env: Env, a: Actor, ids: unknown, ownerType: "naplo" | "jelentes" | "jelentes_kieg", ownerId: string) {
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

export async function attachmentsOf(env: Env, ownerType: string, ownerIds: string[]): Promise<Record<string, { id: string; contentType: string }[]>> {
  if (!ownerIds.length) return {};
  const rows = (
    await env.DB.prepare(
      `SELECT id, owner_id, content_type FROM attachments WHERE owner_type = ? AND owner_id IN (${ownerIds.map(() => "?").join(",")}) ORDER BY created_at`,
    )
      .bind(ownerType, ...ownerIds)
      .all<{ id: string; owner_id: string; content_type: string }>()
  ).results;
  const out: Record<string, { id: string; contentType: string }[]> = {};
  for (const r of rows) (out[r.owner_id] ??= []).push({ id: r.id, contentType: r.content_type });
  return out;
}
