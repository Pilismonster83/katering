// 2. ütem, backoffice: ellenőrző listák szerkesztése (admin) és a kitöltések naplója.
// A szerkesztés nem írja át a már kitöltött listákat: azok a kitöltéskori pillanatképet őrzik.
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { readJson, requireAdmin } from "../context";
import { changeStmt, diffStmts } from "../changelog";
import type { ChecklistItemRow, ChecklistRow } from "../lists";
import { KIND_LABELS } from "../lists";
import { addDays, localParts, zonedToUtc } from "../time";

export const adminLists = new Hono<AppEnv>();
adminLists.use("*", requireAdmin);

const KINDS = ["nyitas", "zaras", "mosdo", "sorcsap", "takaritas"] as const;
const AREAS = ["pult", "konyha"] as const;
const SCHEDULES = ["napi", "heti", "havi", "eves"] as const;
const ANCHORS = ["nyitas", "zaras", "napkozben"] as const;

function weekdaysValue(v: unknown): string | null {
  if (v === null || v === undefined || (Array.isArray(v) && (v.length === 0 || v.length === 7))) return null;
  if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x) && x >= 1 && x <= 7)) throw new Error("Hibás napválasztás.");
  return JSON.stringify([...new Set(v as number[])].sort());
}

function listDto(l: ChecklistRow, items: ChecklistItemRow[]) {
  return {
    id: l.id,
    code: l.code,
    kind: l.kind,
    kindLabel: KIND_LABELS[l.kind],
    area: l.area,
    name: l.name,
    schedule: l.schedule,
    weekdays: l.weekdays ? JSON.parse(l.weekdays) : null,
    anchor: l.anchor,
    needsChecker: !!l.needs_checker,
    itemNotes: !!l.item_notes,
    active: !!l.active,
    items: items
      .filter((i) => i.checklist_id === l.id)
      .map((i) => ({ id: i.id, text: i.text, sort: i.sort, weekdays: i.weekdays ? JSON.parse(i.weekdays) : null, link: i.link, active: !!i.active })),
  };
}

adminLists.get("/", async (c) => {
  const a = c.get("actor");
  const ls = (await c.env.DB.prepare("SELECT * FROM checklists WHERE unit_id = ? ORDER BY active DESC, sort, name").bind(a.unit.id).all<ChecklistRow>()).results;
  const items = (
    await c.env.DB.prepare(
      "SELECT i.* FROM checklist_items i JOIN checklists l ON l.id = i.checklist_id WHERE l.unit_id = ? ORDER BY i.sort, i.created_at",
    )
      .bind(a.unit.id)
      .all<ChecklistItemRow>()
  ).results;
  return c.json(ls.map((l) => listDto(l, items)));
});

/** Új lista (pl. új helyiség takarítása, rendkívüli ellenőrzés). */
adminLists.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown>>(c);
  const name = String(b.name ?? "").trim();
  if (!name) return c.json({ error: "Add meg a lista nevét." }, 400);
  if (!KINDS.includes(b.kind as never) || !AREAS.includes(b.area as never) || !SCHEDULES.includes(b.schedule as never) || !ANCHORS.includes(b.anchor as never)) {
    return c.json({ error: "Hibás listatípus, terület, ismétlődés vagy időpont." }, 400);
  }
  let wd: string | null;
  try {
    wd = weekdaysValue(b.weekdays);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const id = crypto.randomUUID();
  const sort = (await c.env.DB.prepare("SELECT COALESCE(MAX(sort), 0) + 10 AS n FROM checklists WHERE unit_id = ?").bind(a.unit.id).first<{ n: number }>())!.n;
  const data = {
    code: `egyedi-${id.slice(0, 8)}`,
    kind: b.kind,
    area: b.area,
    name,
    schedule: b.schedule,
    weekdays: wd,
    anchor: b.anchor,
    needs_checker: b.needsChecker ? 1 : 0,
    item_notes: b.itemNotes ? 1 : 0,
    sort,
  };
  const cols = Object.keys(data);
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO checklists (id, unit_id, ${cols.join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})`).bind(
      id,
      a.unit.id,
      ...cols.map((k) => (data as Record<string, unknown>)[k]),
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "checklist", entityId: id, newValue: data }),
  ]);
  return c.json({ id }, 201);
});

adminLists.patch("/:id", async (c) => {
  const a = c.get("actor");
  const l = await c.env.DB.prepare("SELECT * FROM checklists WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ChecklistRow>();
  if (!l) return c.json({ error: "Nincs ilyen lista." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const d: Record<string, unknown> = {};
  try {
    if (b.name !== undefined) {
      const n = String(b.name).trim();
      if (!n) throw new Error("A név nem lehet üres.");
      d.name = n;
    }
    if (b.weekdays !== undefined) d.weekdays = weekdaysValue(b.weekdays);
    if (b.schedule !== undefined) {
      if (!SCHEDULES.includes(b.schedule as never)) throw new Error("Hibás ismétlődés.");
      d.schedule = b.schedule;
    }
    if (b.anchor !== undefined) {
      if (!ANCHORS.includes(b.anchor as never)) throw new Error("Hibás időpont.");
      d.anchor = b.anchor;
    }
    if (b.area !== undefined) {
      if (!AREAS.includes(b.area as never)) throw new Error("Hibás terület.");
      d.area = b.area;
    }
    if (b.needsChecker !== undefined) d.needs_checker = b.needsChecker ? 1 : 0;
    if (b.itemNotes !== undefined) d.item_notes = b.itemNotes ? 1 : 0;
    if (b.active !== undefined) d.active = b.active ? 1 : 0;
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const cols = Object.keys(d);
  if (!cols.length) return c.json({ error: "Nincs módosítás." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE checklists SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...cols.map((k) => d[k]), l.id),
    ...diffStmts(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "checklist", entityId: l.id }, l as unknown as Record<string, unknown>, d),
  ]);
  return c.json({ ok: true });
});

adminLists.post("/:id/items", async (c) => {
  const a = c.get("actor");
  const l = await c.env.DB.prepare("SELECT * FROM checklists WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ChecklistRow>();
  if (!l) return c.json({ error: "Nincs ilyen lista." }, 404);
  const b = await readJson<{ text?: string; weekdays?: number[] | null }>(c);
  const text = (b.text ?? "").trim();
  if (!text) return c.json({ error: "A tétel szövege nem lehet üres." }, 400);
  let wd: string | null;
  try {
    wd = weekdaysValue(b.weekdays);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const id = crypto.randomUUID();
  const sort = (await c.env.DB.prepare("SELECT COALESCE(MAX(sort), 0) + 10 AS n FROM checklist_items WHERE checklist_id = ?").bind(l.id).first<{ n: number }>())!.n;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays) VALUES (?, ?, ?, ?, ?)").bind(id, l.id, text, sort, wd),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "checklist_item", entityId: id, newValue: { list: l.name, text, weekdays: wd } }),
  ]);
  return c.json({ id }, 201);
});

async function loadItem(c: { env: AppEnv["Bindings"] }, unitId: string, id: string) {
  return c.env.DB.prepare("SELECT i.* FROM checklist_items i JOIN checklists l ON l.id = i.checklist_id WHERE i.id = ? AND l.unit_id = ?")
    .bind(id, unitId)
    .first<ChecklistItemRow>();
}

adminLists.patch("/items/:id", async (c) => {
  const a = c.get("actor");
  const it = await loadItem(c, a.unit.id, c.req.param("id"));
  if (!it) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const d: Record<string, unknown> = {};
  try {
    if (b.text !== undefined) {
      const t = String(b.text).trim();
      if (!t) throw new Error("A tétel szövege nem lehet üres.");
      d.text = t;
    }
    if (b.weekdays !== undefined) d.weekdays = weekdaysValue(b.weekdays);
    if (b.active !== undefined) d.active = b.active ? 1 : 0;
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const cols = Object.keys(d);
  if (!cols.length) return c.json({ error: "Nincs módosítás." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE checklist_items SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...cols.map((k) => d[k]), it.id),
    ...diffStmts(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "checklist_item", entityId: it.id }, it as unknown as Record<string, unknown>, d),
  ]);
  return c.json({ ok: true });
});

/** Sorrend: a tétel helycseréje a szomszédjával. */
adminLists.post("/items/:id/move", async (c) => {
  const a = c.get("actor");
  const it = await loadItem(c, a.unit.id, c.req.param("id"));
  if (!it) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const { dir } = await readJson<{ dir: number }>(c);
  const all = (await c.env.DB.prepare("SELECT * FROM checklist_items WHERE checklist_id = ? ORDER BY sort, created_at").bind(it.checklist_id).all<ChecklistItemRow>()).results;
  const i = all.findIndex((x) => x.id === it.id);
  const j = i + ((dir ?? 1) < 0 ? -1 : 1);
  if (j < 0 || j >= all.length) return c.json({ ok: true });
  [all[i], all[j]] = [all[j], all[i]];
  await c.env.DB.batch([
    ...all.map((x, n) => c.env.DB.prepare("UPDATE checklist_items SET sort = ? WHERE id = ?").bind((n + 1) * 10, x.id)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "reorder", entity: "checklist_item", entityId: it.id, newValue: { dir } }),
  ]);
  return c.json({ ok: true });
});

/** Kitöltések naplója időszakra (backoffice „Listanapló”). */
adminLists.get("/runs", async (c) => {
  const a = c.get("actor");
  const tz = a.unit.timezone;
  const today = localParts(new Date(), tz).day;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("from") ?? "") ? c.req.query("from")! : addDays(today, -6);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("to") ?? "") ? c.req.query("to")! : today;
  const listId = c.req.query("checklistId");
  const runs = (
    await c.env.DB.prepare(
      `SELECT r.*, l.name AS list_name, l.kind, l.area, l.needs_checker,
              su.display_name AS started_by_name, cu.display_name AS completed_by_name, ku.display_name AS checked_by_name
       FROM checklist_runs r JOIN checklists l ON l.id = r.checklist_id
       LEFT JOIN users su ON su.id = r.started_by LEFT JOIN users cu ON cu.id = r.completed_by LEFT JOIN users ku ON ku.id = r.checked_by
       WHERE r.unit_id = ? AND r.started_at >= ? AND r.started_at < ? ${listId ? "AND r.checklist_id = ?" : ""}
       ORDER BY r.started_at DESC LIMIT 500`,
    )
      .bind(a.unit.id, zonedToUtc(from, "00:00", tz).toISOString(), zonedToUtc(addDays(to, 1), "00:00", tz).toISOString(), ...(listId ? [listId] : []))
      .all<Record<string, unknown> & { id: string }>()
  ).results;
  const items = runs.length
    ? (
        await c.env.DB.prepare(
          `SELECT i.*, u.display_name AS done_by_name FROM checklist_run_items i LEFT JOIN users u ON u.id = i.done_by
           WHERE i.run_id IN (${runs.map(() => "?").join(",")}) ORDER BY i.sort`,
        )
          .bind(...runs.map((r) => r.id))
          .all<Record<string, unknown> & { run_id: string }>()
      ).results
    : [];
  return c.json({ from, to, runs: runs.map((r) => ({ ...r, items: items.filter((i) => i.run_id === r.id) })) });
});
