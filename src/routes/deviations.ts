// Eltérés- és intézkedésnapló (M11). Csak a HACCP-felelős (admin) zárhatja le.
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt, diffStmts } from "../changelog";

export const deviations = new Hono<AppEnv>();

interface DevRow {
  id: string;
  unit_id: string;
  source_type: string;
  source_id: string | null;
  occurred_at: string;
  title: string;
  description: string | null;
  location: string | null;
  product: string | null;
  immediate_action: string | null;
  reported_by: string | null;
  cause: string | null;
  prevention: string | null;
  status: "nyitott" | "lezart";
  closed_by: string | null;
  closed_at: string | null;
}

deviations.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["d.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (q.status === "nyitott" || q.status === "lezart") {
    where.push("d.status = ?");
    args.push(q.status);
  }
  if (q.from) {
    where.push("d.occurred_at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("d.occurred_at < ?");
    args.push(q.to);
  }
  // A dolgozó a nyitott eltéréseket látja (a nyitóképernyőn jelezzük), a lezárt részleteket a vezető.
  if (!isLeader(a) && q.status !== "nyitott") {
    where.push("d.reported_by = ?");
    args.push(a.user.id);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT d.*, r.display_name AS reported_by_name, cl.display_name AS closed_by_name,
            (SELECT s.id FROM scrap_reports s WHERE s.deviation_id = d.id ORDER BY s.created_at LIMIT 1) AS scrap_id,
            (SELECT s.number FROM scrap_reports s WHERE s.deviation_id = d.id ORDER BY s.created_at LIMIT 1) AS scrap_number
     FROM deviations d
     LEFT JOIN users r ON r.id = d.reported_by
     LEFT JOIN users cl ON cl.id = d.closed_by
     WHERE ${where.join(" AND ")}
     ORDER BY d.status = 'lezart', d.occurred_at DESC
     LIMIT 500`,
  )
    .bind(...args)
    .all();
  return c.json(results);
});

/** Kézi eltérés felvétele (bárki, aki be van lépve). */
deviations.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ title: string; description: string; location: string; product: string; immediateAction: string; occurredAt: string }>(c);
  const title = (b.title ?? "").trim();
  if (!title) return c.json({ error: "Írd le röviden, mi történt." }, 400);
  if (!(b.immediateAction ?? "").trim()) return c.json({ error: "Az azonnali intézkedés kötelező." }, 400);
  let occurred = new Date();
  if (b.occurredAt) {
    const t = new Date(b.occurredAt);
    if (!Number.isNaN(t.getTime()) && t <= new Date()) occurred = t;
  }
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO deviations (id, unit_id, source_type, occurred_at, title, description, location, product, immediate_action, reported_by)
       VALUES (?, ?, 'kezi', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      a.unit.id,
      occurred.toISOString(),
      title.slice(0, 300),
      b.description?.trim() || null,
      b.location?.trim() || null,
      b.product?.trim() || null,
      b.immediateAction!.trim(),
      a.user.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "deviation", entityId: id, newValue: title }),
  ]);
  return c.json({ id }, 201);
});

/** Ok és megelőző intézkedés rögzítése (admin), lezárásig. */
deviations.patch("/:id", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const d = await c.env.DB.prepare("SELECT * FROM deviations WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<DevRow>();
  if (!d) return c.json({ error: "Nincs ilyen eltérés." }, 404);
  if (d.status === "lezart") return c.json({ error: "Lezárt eltérés nem módosítható." }, 409);
  const b = await readJson<{ cause: string; prevention: string }>(c);
  const after: Record<string, unknown> = {};
  if (b.cause !== undefined) after.cause = b.cause.trim() || null;
  if (b.prevention !== undefined) after.prevention = b.prevention.trim() || null;
  if (!Object.keys(after).length) return c.json({ error: "Nincs módosítás." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE deviations SET cause = COALESCE(?, cause), prevention = COALESCE(?, prevention) WHERE id = ?").bind(
      after.cause ?? null,
      after.prevention ?? null,
      d.id,
    ),
    ...diffStmts(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "deviation", entityId: d.id }, d as unknown as Record<string, unknown>, after),
  ]);
  return c.json({ ok: true });
});

deviations.post("/:id/close", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Eltérést csak a HACCP-felelős zárhat le." }, 403);
  const d = await c.env.DB.prepare("SELECT * FROM deviations WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<DevRow>();
  if (!d) return c.json({ error: "Nincs ilyen eltérés." }, 404);
  if (d.status === "lezart") return c.json({ error: "Már le van zárva." }, 409);
  const b = await readJson<{ cause: string; prevention: string }>(c);
  const cause = (b.cause ?? d.cause ?? "").trim();
  const prevention = (b.prevention ?? d.prevention ?? "").trim();
  if (!cause || !prevention) return c.json({ error: "Lezárás előtt add meg az okot és a megelőző intézkedést." }, 400);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE deviations SET cause = ?, prevention = ?, status = 'lezart', closed_by = ?, closed_at = ? WHERE id = ?").bind(
      cause,
      prevention,
      a.user.id,
      now,
      d.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "close", entity: "deviation", entityId: d.id, newValue: { cause, prevention } }),
  ]);
  return c.json({ ok: true });
});
