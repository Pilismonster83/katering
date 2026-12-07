// Készletgazdálkodás és standolás (Ákos kérése, 2026-12-04; az iBar mintájára, a Katering cikktörzsére építve).
// Dolgozó (pultos, szakács) és admin: standolás telefonon (vonalkód, darab, nyitott üveg grammban), áttárolás.
// Admin: készletcikkek, receptek, raktárhelyek, bevételezés a ONE-számlákból, eladások betöltése, eltéréskimutatás.
import { Hono, type Context } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { localParts } from "../time";
import { effectiveUnitPrice, productKey, saleUnitFromName, usableLine, type PurchaseLine } from "../margin";
import {
  COUNT_KINDS,
  DRINK_CATEGORIES,
  MOVE_KINDS,
  STOCK_CATEGORIES,
  cleanCode,
  consumption,
  countQty,
  eanValid,
  isAlarming,
  matchSale,
  parseSalesPaste,
  saleCategoryFromFruit,
  saleKey,
  FRUIT_COCKTAILS,
  findSeedItem,
  round,
  suggestFromPairs,
  variance,
  type BaseUnit,
  type CountKind,
  type LinkedPurchase,
  type MoveKind,
  type StockCategory,
  type VarianceThreshold,
} from "../stock";

export const stock = new Hono<AppEnv>();

const canWork = (a: Actor) => a.workRoles.length > 0 || isAdmin(a);
stock.use("*", async (c, next) => {
  if (!canWork(c.get("actor"))) return c.json({ error: "A standoláshoz pultos, szakács vagy admin szerep kell." }, 403);
  await next();
});
function adminOnly(c: Context<AppEnv>) {
  return isAdmin(c.get("actor")) ? null : c.json({ error: "Ehhez admin jog kell." }, 403);
}

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const newId = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;

export interface StockItemRow {
  id: string;
  unit_id: string;
  name: string;
  category: string;
  base_unit: BaseUnit;
  pack_size: number;
  pack_label: string | null;
  count_open: number;
  tare_g: number | null;
  full_g: number | null;
  sale_location_id: string | null;
  receive_location_id: string | null;
  min_qty: number | null;
  cost_override: number | null;
  note: string | null;
  active: number;
}
interface LocationRow {
  id: string;
  name: string;
  kind: string;
  sort: number;
  active: number;
}
interface CountRow {
  id: string;
  unit_id: string;
  day: string;
  kind: CountKind;
  locations: string;
  scope: string | null;
  status: string;
  note: string | null;
  started_at: string;
  started_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
}
interface LineRow {
  id: number;
  count_id: string;
  item_id: string;
  location_id: string;
  full_qty: number;
  open_weights: string | null;
  open_parts: string | null;
  loose_qty: number;
  qty: number;
  method: string | null;
  updated_at: string;
  updated_by: string | null;
}

const jsonArr = <T>(s: string | null | undefined): T[] => {
  try {
    const v = JSON.parse(s ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

async function locations(env: Env, unitId: string, all = false) {
  return (
    await env.DB.prepare(`SELECT id, name, kind, sort, active FROM stock_locations WHERE unit_id = ? ${all ? "" : "AND active = 1"} ORDER BY sort, name`)
      .bind(unitId)
      .all<LocationRow>()
  ).results;
}
async function items(env: Env, unitId: string, all = false) {
  return (await env.DB.prepare(`SELECT * FROM stock_items WHERE unit_id = ? ${all ? "" : "AND active = 1"} ORDER BY category, name`).bind(unitId).all<StockItemRow>()).results;
}

/** Honnan fogy az eladás, hová érkezik a bevét: a cikkre beállított hely, különben a fajta szerinti első hely. */
function defaultLocs(locs: LocationRow[]) {
  const byKind = (k: string) => locs.find((l) => l.kind === k)?.id ?? locs[0]?.id ?? null;
  return {
    sale: (it: StockItemRow) => it.sale_location_id ?? (DRINK_CATEGORIES.includes(it.category as StockCategory) ? byKind("pult") : byKind("konyha")),
    receive: (it: StockItemRow) =>
      it.receive_location_id ?? locs.find((l) => l.kind === "raktar")?.id ?? (DRINK_CATEGORIES.includes(it.category as StockCategory) ? byKind("pult") : byKind("konyha")),
  };
}

/** Nettó egységár alapegységre (Ft/ml, Ft/g, Ft/db): kézi ár, különben a legfrissebb párosított ONE-számlasor. */
async function unitCosts(env: Env, unitId: string): Promise<Map<string, { cost: number; date: string | null; source: string }>> {
  const rows = (
    await env.DB.prepare(
      `SELECT p.*, l.stock_item_id, l.factor FROM purchase_lines p
       JOIN stock_purchase_links l ON l.unit_id = p.unit_id AND l.product_key = p.product_key AND l.stock_item_id IS NOT NULL
       WHERE p.unit_id = ? ORDER BY p.issue_date DESC, p.invoice_number DESC`,
    )
      .bind(unitId)
      .all<PurchaseLine & { stock_item_id: string; factor: number }>()
  ).results;
  const out = new Map<string, { cost: number; date: string | null; source: string }>();
  for (const r of rows) {
    if (out.has(r.stock_item_id) || !usableLine(r)) continue;
    out.set(r.stock_item_id, { cost: effectiveUnitPrice(r) / (r.factor > 0 ? r.factor : 1), date: r.issue_date, source: r.supplier });
  }
  const manual = (await env.DB.prepare("SELECT id, cost_override FROM stock_items WHERE unit_id = ? AND cost_override IS NOT NULL").bind(unitId).all<{ id: string; cost_override: number }>()).results;
  for (const m of manual) out.set(m.id, { cost: m.cost_override, date: null, source: "kézi ár" });
  return out;
}

// ---------------- Törzsadatok (mindenkinek olvasható) ----------------

stock.get("/meta", async (c) => {
  const a = c.get("actor");
  const its = await items(c.env, a.unit.id);
  const codes = (await c.env.DB.prepare("SELECT code, item_id FROM stock_item_codes WHERE unit_id = ?").bind(a.unit.id).all<{ code: string; item_id: string }>()).results;
  return c.json({
    categories: STOCK_CATEGORIES,
    drinkCategories: DRINK_CATEGORIES,
    countKinds: COUNT_KINDS,
    moveKinds: MOVE_KINDS,
    locations: await locations(c.env, a.unit.id),
    items: its,
    codes,
    today: today(a),
    isAdmin: isAdmin(a),
  });
});

stock.get("/lookup", async (c) => {
  const a = c.get("actor");
  const code = cleanCode(c.req.query("code") ?? "");
  if (!code) return c.json({ error: "Nincs kód." }, 400);
  const it = await c.env.DB.prepare(
    `SELECT i.* FROM stock_item_codes k JOIN stock_items i ON i.id = k.item_id WHERE k.unit_id = ? AND k.code = ?`,
  )
    .bind(a.unit.id, code)
    .first<StockItemRow>();
  // Ha a kód még nincs a cikkhez rendelve, de egy ONE-számlasoron szerepel, a párosított cikket javasoljuk.
  let hint: { item_id: string; product: string } | null = null;
  if (!it) {
    hint = await c.env.DB.prepare(
      `SELECT l.stock_item_id AS item_id, p.product FROM purchase_lines p JOIN stock_purchase_links l ON l.unit_id = p.unit_id AND l.product_key = p.product_key
       WHERE p.unit_id = ? AND REPLACE(p.ean, ' ', '') = ? AND l.stock_item_id IS NOT NULL LIMIT 1`,
    )
      .bind(a.unit.id, code)
      .first<{ item_id: string; product: string }>();
  }
  return c.json({ code, valid: eanValid(code), item: it ?? null, hint });
});

/** Ismeretlen vonalkód hozzárendelése egy készletcikkhez (standolás közben a dolgozó is megteheti). */
stock.post("/codes", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ code: string; item_id: string }>(c);
  const code = cleanCode(b.code ?? "");
  if (!code || code.length < 4) return c.json({ error: "Hibás kód." }, 400);
  const it = await c.env.DB.prepare("SELECT id, name FROM stock_items WHERE id = ? AND unit_id = ?").bind(b.item_id ?? "", a.unit.id).first<{ id: string; name: string }>();
  if (!it) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const old = await c.env.DB.prepare("SELECT item_id FROM stock_item_codes WHERE unit_id = ? AND code = ?").bind(a.unit.id, code).first<{ item_id: string }>();
  if (old && old.item_id !== it.id && !isAdmin(a)) return c.json({ error: "Ez a kód már egy másik cikkhez tartozik; átírni csak admin tudja." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO stock_item_codes (unit_id, code, item_id, created_by) VALUES (?, ?, ?, ?) ON CONFLICT(unit_id, code) DO UPDATE SET item_id = excluded.item_id, created_by = excluded.created_by",
    ).bind(a.unit.id, code, it.id, a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "stock_item", entityId: it.id, field: "vonalkód", oldValue: old?.item_id ?? null, newValue: code }),
  ]);
  return c.json({ ok: true, code, item_id: it.id });
});

stock.delete("/codes/:code", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  await c.env.DB.prepare("DELETE FROM stock_item_codes WHERE unit_id = ? AND code = ?").bind(a.unit.id, c.req.param("code")).run();
  return c.json({ ok: true });
});

// ---------------- Standolás ----------------

stock.get("/counts", async (c) => {
  const a = c.get("actor");
  const status = c.req.query("status");
  const rows = (
    await c.env.DB.prepare(
      `SELECT s.*, u.display_name AS started_name, v.display_name AS closed_name,
         (SELECT COUNT(*) FROM stock_count_lines l WHERE l.count_id = s.id) AS line_count
       FROM stock_counts s LEFT JOIN users u ON u.id = s.started_by LEFT JOIN users v ON v.id = s.closed_by
       WHERE s.unit_id = ? AND s.status != 'torolt' ${status ? "AND s.status = ?" : ""} ORDER BY s.day DESC, s.started_at DESC LIMIT 100`,
    )
      .bind(...(status ? [a.unit.id, status] : [a.unit.id]))
      .all<CountRow & { started_name: string | null; closed_name: string | null; line_count: number }>()
  ).results;
  return c.json({ counts: rows.map((r) => ({ ...r, locations: jsonArr<string>(r.locations), scope: jsonArr<string>(r.scope) })) });
});

stock.post("/counts", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ day: string; kind: CountKind; locations: string[]; scope: string[]; note: string }>(c);
  const kind = (b.kind ?? "napi") as CountKind;
  if (!(kind in COUNT_KINDS)) return c.json({ error: "Ismeretlen standolásfajta." }, 400);
  if (kind !== "napi" && kind !== "reszleges" && !isAdmin(a)) return c.json({ error: "Heti, havi és nyitó leltárt admin indíthat." }, 403);
  const day = isDay(b.day) ? b.day : today(a);
  if (day > today(a)) return c.json({ error: "Jövőbeli napra nem lehet standolni." }, 400);
  const locs = await locations(c.env, a.unit.id);
  const chosen = (Array.isArray(b.locations) ? b.locations : []).filter((id) => locs.some((l) => l.id === id));
  if (!chosen.length) return c.json({ error: "Válassz legalább egy raktárhelyet." }, 400);
  const scope = (Array.isArray(b.scope) ? b.scope : []).filter((x) => x in STOCK_CATEGORIES);
  // Ugyanarra a napra és helyre nem indulhat két nyitott standolás.
  const open = (await c.env.DB.prepare("SELECT id, locations FROM stock_counts WHERE unit_id = ? AND day = ? AND status = 'nyitott'").bind(a.unit.id, day).all<{ id: string; locations: string }>()).results;
  const clash = open.find((o) => jsonArr<string>(o.locations).some((l) => chosen.includes(l)));
  if (clash) return c.json({ error: "Erre a napra és helyre már fut egy standolás; azt folytasd.", id: clash.id }, 409);
  const id = newId("st");
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO stock_counts (id, unit_id, day, kind, locations, scope, note, started_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      day,
      kind,
      JSON.stringify(chosen),
      scope.length ? JSON.stringify(scope) : null,
      (b.note ?? "").toString().slice(0, 500) || null,
      a.user.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "stock_count", entityId: id, newValue: { day, kind, locations: chosen } }),
  ]);
  return c.json({ ok: true, id });
});

async function loadCount(env: Env, unitId: string, id: string) {
  return env.DB.prepare("SELECT * FROM stock_counts WHERE id = ? AND unit_id = ? AND status != 'torolt'").bind(id, unitId).first<CountRow>();
}

stock.get("/counts/:id", async (c) => {
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s) return c.json({ error: "Nincs ilyen standolás." }, 404);
  const lines = (
    await c.env.DB.prepare(`SELECT l.*, u.display_name AS updated_name FROM stock_count_lines l LEFT JOIN users u ON u.id = l.updated_by WHERE l.count_id = ? ORDER BY l.updated_at DESC`)
      .bind(s.id)
      .all<LineRow & { updated_name: string | null }>()
  ).results;
  const locIds = jsonArr<string>(s.locations);
  // Előző standolt mennyiség helyenként (segítség a számoláshoz).
  const prev = (
    await c.env.DB.prepare(
      `SELECT l.item_id, l.location_id, l.qty, c.day FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
       WHERE c.unit_id = ? AND c.status = 'lezart' AND c.day <= ? AND c.id != ?
         AND c.day = (SELECT MAX(c2.day) FROM stock_count_lines l2 JOIN stock_counts c2 ON c2.id = l2.count_id
                      WHERE c2.unit_id = c.unit_id AND c2.status = 'lezart' AND c2.day <= ? AND c2.id != ? AND l2.item_id = l.item_id AND l2.location_id = l.location_id)`,
    )
      .bind(a.unit.id, s.day, s.id, s.day, s.id)
      .all<{ item_id: string; location_id: string; qty: number; day: string }>()
  ).results.filter((p) => locIds.includes(p.location_id));
  return c.json({
    count: { ...s, locations: locIds, scope: jsonArr<string>(s.scope) },
    lines: lines.map((l) => ({ ...l, open_weights: jsonArr<number>(l.open_weights), open_parts: jsonArr<number>(l.open_parts) })),
    prev,
    canClose: s.status === "nyitott" && (isAdmin(a) || s.started_by === a.user.id || s.kind === "napi" || s.kind === "reszleges"),
  });
});

stock.put("/counts/:id/lines", async (c) => {
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s) return c.json({ error: "Nincs ilyen standolás." }, 404);
  if (s.status !== "nyitott") return c.json({ error: "A standolás már le van zárva." }, 409);
  const b = await readJson<{ item_id: string; location_id: string; full_qty: number; open_weights: number[]; open_parts: number[]; loose_qty: number; method: string }>(c);
  if (!jsonArr<string>(s.locations).includes(b.location_id ?? "")) return c.json({ error: "Ez a raktárhely nem része a standolásnak." }, 400);
  const it = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(b.item_id ?? "", a.unit.id).first<StockItemRow>();
  if (!it) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const weights = (Array.isArray(b.open_weights) ? b.open_weights : []).map(Number).slice(0, 20);
  const parts = (Array.isArray(b.open_parts) ? b.open_parts : []).map(Number).slice(0, 20);
  const r = countQty(it, { full_qty: Number(b.full_qty ?? 0), open_weights: weights, open_parts: parts, loose_qty: Number(b.loose_qty ?? 0) });
  if (r.errors.length) return c.json({ error: r.errors[0] }, 400);
  if (r.qty > 1e7) return c.json({ error: "Túl nagy mennyiség." }, 400);
  await c.env.DB.prepare(
    `INSERT INTO stock_count_lines (count_id, item_id, location_id, full_qty, open_weights, open_parts, loose_qty, qty, method, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(count_id, item_id, location_id) DO UPDATE SET full_qty = excluded.full_qty, open_weights = excluded.open_weights,
       open_parts = excluded.open_parts, loose_qty = excluded.loose_qty, qty = excluded.qty, method = excluded.method,
       updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  )
    .bind(
      s.id,
      it.id,
      b.location_id,
      Number(b.full_qty ?? 0),
      weights.length ? JSON.stringify(weights) : null,
      parts.length ? JSON.stringify(parts) : null,
      Number(b.loose_qty ?? 0),
      r.qty,
      ["vonalkod", "kereses", "lista"].includes(b.method ?? "") ? b.method : null,
      a.user.id,
    )
    .run();
  return c.json({ ok: true, qty: r.qty, openQty: r.openQty });
});

stock.delete("/counts/:id/lines/:item/:loc", async (c) => {
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s || s.status !== "nyitott") return c.json({ error: "Csak nyitott standolásból lehet sort törölni." }, 409);
  await c.env.DB.prepare("DELETE FROM stock_count_lines WHERE count_id = ? AND item_id = ? AND location_id = ?").bind(s.id, c.req.param("item"), c.req.param("loc")).run();
  return c.json({ ok: true });
});

stock.post("/counts/:id/close", async (c) => {
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s) return c.json({ error: "Nincs ilyen standolás." }, 404);
  if (s.status !== "nyitott") return c.json({ error: "Már le van zárva." }, 409);
  if (!(isAdmin(a) || s.started_by === a.user.id || s.kind === "napi" || s.kind === "reszleges")) return c.json({ error: "Ezt a leltárt admin zárja le." }, 403);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM stock_count_lines WHERE count_id = ?").bind(s.id).first<{ n: number }>();
  if (!n?.n) return c.json({ error: "Még nincs standolt tétel." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE stock_counts SET status = 'lezart', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), closed_by = ? WHERE id = ?").bind(a.user.id, s.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "stock_count", entityId: s.id, field: "status", oldValue: "nyitott", newValue: "lezart" }),
  ]);
  const v = await countVariance(c.env, a.unit.id, { ...s, status: "lezart" });
  return c.json({ ok: true, summary: v.summary });
});

/** Lezárt standolás újranyitása vagy törlése (admin, indoklással). */
stock.post("/counts/:id/reopen", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s) return c.json({ error: "Nincs ilyen standolás." }, 404);
  const b = await readJson<{ reason: string; remove: boolean }>(c);
  const reason = (b.reason ?? "").toString().trim();
  if (reason.length < 3) return c.json({ error: "Add meg az okát." }, 400);
  const status = b.remove ? "torolt" : "nyitott";
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE stock_counts SET status = ?, closed_at = NULL, closed_by = NULL WHERE id = ?").bind(status, s.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "stock_count", entityId: s.id, field: "status", oldValue: s.status, newValue: status, reason }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Eltérés ----------------

interface VarRow {
  item_id: string;
  name: string;
  category: string;
  base_unit: BaseUnit;
  pack_size: number;
  pack_label: string | null;
  location_id: string;
  location: string;
  opening: number | null;
  openingDay: string | null;
  receipts: number;
  transfers: number;
  scrap: number;
  other: number;
  sales: number;
  counted: number | null;
  expected: number | null;
  diff: number | null;
  pct: number | null;
  value: number | null;
  unitCost: number | null;
  alarm: boolean;
}

/**
 * Elméleti készlet és eltérés tételenként és helyenként.
 * Nyitó: az adott cikk + hely legutóbbi lezárt standolása a záró nap ELŐTT. Mozgások és eladások: (nyitó nap, záró nap].
 * count = null: a mai elméleti készlet (áttekintés), a legutóbbi standolástól máig.
 */
async function theoretical(
  env: Env,
  unitId: string,
  endDay: string,
  counted: Map<string, number> | null,
  excludeCount: string | null,
  locFilter: string[] | null,
): Promise<{ rows: VarRow[]; warnings: string[] }> {
  const locs = await locations(env, unitId, true);
  const its = await items(env, unitId);
  const dl = defaultLocs(locs.filter((l) => l.active));
  const costs = await unitCosts(env, unitId);
  const t = await setting<VarianceThreshold>(env, unitId, "keszlet_elteres_kuszob", { pct: 3, ft: 2000 });
  // Nyitó: legutóbbi lezárt sor (cikk + hely) a záró nap előtt (áttekintésnél: a záró nappal bezárólag).
  const cmp = counted ? "<" : "<=";
  const opening = (
    await env.DB.prepare(
      `SELECT l.item_id, l.location_id, l.qty, c.day FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
       WHERE c.unit_id = ? AND c.status = 'lezart' AND c.day ${cmp} ? AND c.id != ?
       ORDER BY c.day DESC, c.closed_at DESC`,
    )
      .bind(unitId, endDay, excludeCount ?? "")
      .all<{ item_id: string; location_id: string; qty: number; day: string }>()
  ).results;
  const open = new Map<string, { qty: number; day: string }>();
  for (const o of opening) if (!open.has(`${o.item_id}|${o.location_id}`)) open.set(`${o.item_id}|${o.location_id}`, { qty: o.qty, day: o.day });
  const minDay = [...open.values()].reduce((m, o) => (o.day < m ? o.day : m), endDay);
  const moves = (
    await env.DB.prepare("SELECT item_id, location_id, day, kind, qty FROM stock_moves WHERE unit_id = ? AND day > ? AND day <= ?").bind(unitId, minDay, endDay).all<{
      item_id: string;
      location_id: string;
      day: string;
      kind: MoveKind;
      qty: number;
    }>()
  ).results;
  const imports = (
    await env.DB.prepare("SELECT id, day_from, day_to FROM sales_imports WHERE unit_id = ? AND status = 'aktiv' AND day_to > ? AND day_from <= ?").bind(unitId, minDay, endDay).all<{
      id: string;
      day_from: string;
      day_to: string;
    }>()
  ).results;
  const recipes = (
    await env.DB.prepare("SELECT r.sale_item_id, r.stock_item_id, r.qty FROM recipe_lines r JOIN stock_items i ON i.id = r.stock_item_id WHERE i.unit_id = ?").bind(unitId).all<{
      sale_item_id: string;
      stock_item_id: string;
      qty: number;
    }>()
  ).results;
  const salesByImport = new Map<string, { sale_item_id: string; qty: number }[]>();
  if (imports.length) {
    const ph = imports.map(() => "?").join(",");
    const sl = (
      await env.DB.prepare(`SELECT import_id, sale_item_id, SUM(qty) AS qty FROM sales_lines WHERE sale_item_id IS NOT NULL AND import_id IN (${ph}) GROUP BY import_id, sale_item_id`)
        .bind(...imports.map((i) => i.id))
        .all<{ import_id: string; sale_item_id: string; qty: number }>()
    ).results;
    for (const s of sl) salesByImport.set(s.import_id, [...(salesByImport.get(s.import_id) ?? []), s]);
  }
  const warnings = new Set<string>();
  const rows: VarRow[] = [];
  const locName = new Map(locs.map((l) => [l.id, l.name]));
  const keys = new Set<string>([...open.keys(), ...(counted ? counted.keys() : [])]);
  if (!counted) for (const m of moves) keys.add(`${m.item_id}|${m.location_id}`);
  for (const it of its) {
    for (const loc of locs) {
      const k = `${it.id}|${loc.id}`;
      const saleLoc = dl.sale(it) === loc.id;
      if (!keys.has(k) && !(saleLoc && !counted)) continue;
      if (locFilter && !locFilter.includes(loc.id)) continue;
      const o = open.get(k) ?? null;
      const from = o?.day ?? null;
      const inRange = (d: string) => (from == null || d > from) && d <= endDay;
      const flow = { receipts: 0, transfers: 0, scrap: 0, other: 0, sales: 0 };
      for (const m of moves) {
        if (m.item_id !== it.id || m.location_id !== loc.id || !inRange(m.day)) continue;
        if (m.kind === "bevet") flow.receipts += m.qty;
        else if (m.kind === "attarolas") flow.transfers += m.qty;
        else if (m.kind === "selejt") flow.scrap += m.qty;
        else flow.other += m.qty;
      }
      if (saleLoc) {
        for (const imp of imports) {
          const inside = (from == null || imp.day_from > from) && imp.day_to <= endDay;
          const overlaps = imp.day_to > (from ?? "0000") && imp.day_from <= endDay;
          if (!overlaps) continue;
          if (!inside) {
            warnings.add(`A ${imp.day_from} – ${imp.day_to} eladási adat csak részben esik a standolások közé, ezért nem számoltuk bele (${it.name}).`);
            continue;
          }
          flow.sales += consumption(salesByImport.get(imp.id) ?? [], recipes).get(it.id) ?? 0;
        }
      }
      const cnt = counted ? (counted.get(k) ?? null) : null;
      const cost = costs.get(it.id)?.cost ?? null;
      const base = o?.qty ?? 0;
      const v = variance(base, flow, cnt ?? 0, cost);
      const hasData = o != null || flow.receipts || flow.transfers || flow.scrap || flow.other || flow.sales || cnt != null;
      if (!hasData) continue;
      rows.push({
        item_id: it.id,
        name: it.name,
        category: it.category,
        base_unit: it.base_unit,
        pack_size: it.pack_size,
        pack_label: it.pack_label,
        location_id: loc.id,
        location: locName.get(loc.id) ?? loc.id,
        opening: o?.qty ?? null,
        openingDay: o?.day ?? null,
        receipts: round(flow.receipts, 1),
        transfers: round(flow.transfers, 1),
        scrap: round(flow.scrap, 1),
        other: round(flow.other, 1),
        sales: round(flow.sales, 1),
        counted: cnt,
        expected: v.expected,
        diff: counted && cnt != null && o ? v.diff : null,
        pct: counted && cnt != null && o ? v.pct : null,
        value: counted && cnt != null && o ? v.value : null,
        unitCost: cost != null ? round(cost, 4) : null,
        alarm: !!(counted && cnt != null && o && isAlarming(v, t)),
      });
    }
  }
  return { rows, warnings: [...warnings].slice(0, 20) };
}

async function countVariance(env: Env, unitId: string, s: CountRow) {
  const lines = (await env.DB.prepare("SELECT item_id, location_id, qty FROM stock_count_lines WHERE count_id = ?").bind(s.id).all<{ item_id: string; location_id: string; qty: number }>()).results;
  const counted = new Map(lines.map((l) => [`${l.item_id}|${l.location_id}`, l.qty]));
  const { rows, warnings } = await theoretical(env, unitId, s.day, counted, s.id, jsonArr<string>(s.locations));
  const scope = jsonArr<string>(s.scope);
  const inScope = rows.filter((r) => !scope.length || scope.includes(r.category));
  const notCounted = inScope.filter((r) => r.counted == null && r.opening != null);
  const summary = {
    lines: lines.length,
    noBaseline: inScope.filter((r) => r.counted != null && r.opening == null).length,
    alarms: inScope.filter((r) => r.alarm).length,
    shortageFt: inScope.reduce((s2, r) => s2 + (r.value != null && r.value < 0 ? r.value : 0), 0),
    surplusFt: inScope.reduce((s2, r) => s2 + (r.value != null && r.value > 0 ? r.value : 0), 0),
    notCounted: notCounted.length,
  };
  return { rows: inScope, warnings, summary };
}

stock.get("/counts/:id/variance", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const s = await loadCount(c.env, a.unit.id, c.req.param("id"));
  if (!s) return c.json({ error: "Nincs ilyen standolás." }, 404);
  const v = await countVariance(c.env, a.unit.id, s);
  const t = await setting<VarianceThreshold>(c.env, a.unit.id, "keszlet_elteres_kuszob", { pct: 3, ft: 2000 });
  return c.json({ count: { ...s, locations: jsonArr<string>(s.locations), scope: jsonArr<string>(s.scope) }, ...v, threshold: t });
});

/** Mai elméleti készlet (a legutóbbi standolás + mozgások − eladás), értékkel és minimumfigyeléssel. */
stock.get("/overview", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const { rows, warnings } = await theoretical(c.env, a.unit.id, today(a), null, null, null);
  const its = new Map((await items(c.env, a.unit.id)).map((i) => [i.id, i]));
  const byItem = new Map<string, { total: number; value: number | null; min: number | null }>();
  for (const r of rows) {
    const x = byItem.get(r.item_id) ?? { total: 0, value: 0, min: its.get(r.item_id)?.min_qty ?? null };
    x.total += r.expected ?? 0;
    x.value = r.unitCost != null && x.value != null ? x.value + (r.expected ?? 0) * r.unitCost : null;
    byItem.set(r.item_id, x);
  }
  const lastCount = await c.env.DB.prepare("SELECT MAX(day) AS day FROM stock_counts WHERE unit_id = ? AND status = 'lezart'").bind(a.unit.id).first<{ day: string | null }>();
  const lastSales = await c.env.DB.prepare("SELECT MAX(day_to) AS day FROM sales_imports WHERE unit_id = ? AND status = 'aktiv'").bind(a.unit.id).first<{ day: string | null }>();
  const noRecipe = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM sale_items s WHERE s.unit_id = ? AND s.active = 1 AND NOT EXISTS (SELECT 1 FROM recipe_lines r WHERE r.sale_item_id = s.id)`,
  )
    .bind(a.unit.id)
    .first<{ n: number }>();
  return c.json({
    rows,
    totals: [...byItem.entries()].map(([id, x]) => ({ item_id: id, total: round(x.total, 1), value: x.value != null ? Math.round(x.value) : null, low: x.min != null && x.total < x.min })),
    warnings,
    meta: { lastCount: lastCount?.day ?? null, lastSales: lastSales?.day ?? null, noRecipe: noRecipe?.n ?? 0, items: its.size },
  });
});

// ---------------- Mozgások ----------------

stock.get("/moves", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const from = isDay(c.req.query("from")) ? c.req.query("from")! : "0000-00-00";
  const rows = (
    await c.env.DB.prepare(
      `SELECT m.*, i.name AS item_name, i.base_unit, i.pack_size, i.pack_label, l.name AS location_name, u.display_name AS created_name
       FROM stock_moves m JOIN stock_items i ON i.id = m.item_id JOIN stock_locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.created_by
       WHERE m.unit_id = ? AND m.day >= ? ORDER BY m.day DESC, m.created_at DESC LIMIT 500`,
    )
      .bind(a.unit.id, from)
      .all()
  ).results;
  return c.json({ moves: rows });
});

/** Kézi mozgás: áttárolás (raktár → pult; a dolgozó is), selejt, korrekció, személyzeti fogyasztás (admin). */
stock.post("/moves", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ kind: MoveKind; item_id: string; from_location: string; to_location: string; location_id: string; qty: number; day: string; note: string }>(c);
  const kind = b.kind as MoveKind;
  if (!(kind in MOVE_KINDS) || kind === "bevet") return c.json({ error: "Ismeretlen mozgásfajta." }, 400);
  if (kind !== "attarolas" && !isAdmin(a)) return c.json({ error: "Selejtet, korrekciót admin rögzít (a selejtezési jegyzőkönyv külön marad)." }, 403);
  const it = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(b.item_id ?? "", a.unit.id).first<StockItemRow>();
  if (!it) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const qty = Number(b.qty);
  if (!Number.isFinite(qty) || qty === 0 || Math.abs(qty) > 1e7) return c.json({ error: "Hibás mennyiség." }, 400);
  const day = isDay(b.day) ? b.day : today(a);
  const locs = await locations(c.env, a.unit.id);
  const has = (id: unknown) => typeof id === "string" && locs.some((l) => l.id === id);
  const note = (b.note ?? "").toString().slice(0, 300) || null;
  const stmts: D1PreparedStatement[] = [];
  const ins = (loc: string, q: number, pair: string | null) =>
    c.env.DB.prepare("INSERT INTO stock_moves (id, unit_id, item_id, location_id, day, kind, qty, ref_type, pair_id, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'kezi', ?, ?, ?)").bind(
      newId("mv"),
      a.unit.id,
      it.id,
      loc,
      day,
      kind,
      round(q, 2),
      pair,
      note,
      a.user.id,
    );
  if (kind === "attarolas") {
    if (!has(b.from_location) || !has(b.to_location) || b.from_location === b.to_location) return c.json({ error: "Add meg, honnan hová kerül." }, 400);
    if (qty < 0) return c.json({ error: "A mennyiség pozitív legyen." }, 400);
    const pair = newId("pr");
    stmts.push(ins(b.from_location!, -qty, pair), ins(b.to_location!, qty, pair));
  } else {
    if (!has(b.location_id)) return c.json({ error: "Add meg a raktárhelyet." }, 400);
    const q = kind === "korrekcio" ? qty : -Math.abs(qty);
    if (kind === "korrekcio" && !note) return c.json({ error: "A korrekcióhoz indoklás kell." }, 400);
    stmts.push(ins(b.location_id!, q, null));
  }
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "stock_move", entityId: it.id, field: kind, newValue: { qty, day }, reason: note }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

stock.delete("/moves/:id", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const m = await c.env.DB.prepare("SELECT * FROM stock_moves WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<{ id: string; pair_id: string | null; kind: string; qty: number; item_id: string }>();
  if (!m) return c.json({ error: "Nincs ilyen mozgás." }, 404);
  await c.env.DB.batch([
    m.pair_id ? c.env.DB.prepare("DELETE FROM stock_moves WHERE unit_id = ? AND pair_id = ?").bind(a.unit.id, m.pair_id) : c.env.DB.prepare("DELETE FROM stock_moves WHERE id = ?").bind(m.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "stock_move", entityId: m.item_id, field: m.kind, oldValue: m.qty }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Admin: készletcikkek ----------------

function cleanItem(b: Record<string, unknown>, locIds: string[]) {
  const name = String(b.name ?? "").trim().slice(0, 120);
  if (!name) throw new Error("Add meg a nevét.");
  const category = String(b.category ?? "egyeb");
  if (!(category in STOCK_CATEGORIES)) throw new Error("Ismeretlen kategória.");
  const base = String(b.base_unit ?? "db") as BaseUnit;
  if (!["ml", "g", "db"].includes(base)) throw new Error("Az alapegység ml, g vagy db.");
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(String(v).replace(",", ".")));
  const pack = n(b.pack_size) ?? 1;
  if (!(pack > 0) || pack > 1e6) throw new Error("A kiszerelés pozitív szám.");
  const tare = n(b.tare_g);
  const full = n(b.full_g);
  if ((tare != null && !(tare >= 0)) || (full != null && !(full > 0))) throw new Error("Hibás tömeg.");
  if (tare != null && full != null && full <= tare) throw new Error("A teli tömeg nagyobb legyen az üresnél.");
  const loc = (v: unknown) => (typeof v === "string" && locIds.includes(v) ? v : null);
  const min = n(b.min_qty);
  const cost = n(b.cost_override);
  if ([min, cost].some((x) => x != null && (!Number.isFinite(x) || x < 0))) throw new Error("Hibás szám.");
  return {
    name,
    category,
    base_unit: base,
    pack_size: pack,
    pack_label: String(b.pack_label ?? "").trim().slice(0, 30) || null,
    count_open: b.count_open ? 1 : 0,
    tare_g: tare,
    full_g: full,
    sale_location_id: loc(b.sale_location_id),
    receive_location_id: loc(b.receive_location_id),
    min_qty: min,
    cost_override: cost,
    note: String(b.note ?? "").trim().slice(0, 500) || null,
  };
}

stock.get("/items/:id", async (c) => {
  const a = c.get("actor");
  const it = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<StockItemRow>();
  if (!it) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const codes = (await c.env.DB.prepare("SELECT code, created_at FROM stock_item_codes WHERE item_id = ? ORDER BY created_at").bind(it.id).all()).results;
  const recipes = (
    await c.env.DB.prepare("SELECT r.sale_item_id, r.qty, s.name AS sale_name, s.sale_unit, s.price FROM recipe_lines r JOIN sale_items s ON s.id = r.sale_item_id WHERE r.stock_item_id = ? ORDER BY s.name")
      .bind(it.id)
      .all()
  ).results;
  const links = (await c.env.DB.prepare("SELECT product_key, factor FROM stock_purchase_links WHERE unit_id = ? AND stock_item_id = ?").bind(a.unit.id, it.id).all()).results;
  const cost = (await unitCosts(c.env, a.unit.id)).get(it.id) ?? null;
  return c.json({ item: it, codes, recipes, links, cost });
});

stock.post("/items", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown>>(c);
  let v;
  try {
    v = cleanItem(b, (await locations(c.env, a.unit.id)).map((l) => l.id));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const id = newId("sk");
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO stock_items (id, unit_id, name, category, base_unit, pack_size, pack_label, count_open, tare_g, full_g, sale_location_id, receive_location_id, min_qty, cost_override, note, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, a.unit.id, v.name, v.category, v.base_unit, v.pack_size, v.pack_label, v.count_open, v.tare_g, v.full_g, v.sale_location_id, v.receive_location_id, v.min_qty, v.cost_override, v.note, a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "stock_item", entityId: id, newValue: v.name }),
  ];
  const code = cleanCode(String(b.code ?? ""));
  if (code) stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO stock_item_codes (unit_id, code, item_id, created_by) VALUES (?, ?, ?, ?)").bind(a.unit.id, code, id, a.user.id));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id });
});

stock.put("/items/:id", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const old = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<StockItemRow>();
  if (!old) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  let v;
  try {
    v = cleanItem({ ...old, ...b }, (await locations(c.env, a.unit.id)).map((l) => l.id));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const active = b.active === undefined ? old.active : b.active ? 1 : 0;
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE stock_items SET name = ?, category = ?, base_unit = ?, pack_size = ?, pack_label = ?, count_open = ?, tare_g = ?, full_g = ?, sale_location_id = ?,
         receive_location_id = ?, min_qty = ?, cost_override = ?, note = ?, active = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = ? WHERE id = ?`,
    ).bind(v.name, v.category, v.base_unit, v.pack_size, v.pack_label, v.count_open, v.tare_g, v.full_g, v.sale_location_id, v.receive_location_id, v.min_qty, v.cost_override, v.note, active, a.user.id, old.id),
  ];
  for (const [k, nv] of Object.entries({ ...v, active }))
    if ((old as unknown as Record<string, unknown>)[k] !== nv) stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "stock_item", entityId: old.id, field: k, oldValue: (old as unknown as Record<string, unknown>)[k], newValue: nv }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

/** Két készletcikk összevonása (pl. ugyanaz a rum két beszállítótól): a forrás kódjai, receptjei, mozgásai a célhoz kerülnek. */
stock.post("/items/:id/merge", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ into: string }>(c);
  const src = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<StockItemRow>();
  const dst = await c.env.DB.prepare("SELECT * FROM stock_items WHERE id = ? AND unit_id = ?").bind(b.into ?? "", a.unit.id).first<StockItemRow>();
  if (!src || !dst || src.id === dst.id) return c.json({ error: "Válassz egy másik cikket, amibe összevonod." }, 400);
  if (src.base_unit !== dst.base_unit) return c.json({ error: "Csak azonos alapegységű cikkek vonhatók össze." }, 400);
  const openCount = await c.env.DB.prepare(
    "SELECT 1 FROM stock_count_lines l JOIN stock_counts s ON s.id = l.count_id WHERE l.item_id = ? AND EXISTS (SELECT 1 FROM stock_count_lines l2 WHERE l2.count_id = l.count_id AND l2.item_id = ? AND l2.location_id = l.location_id) LIMIT 1",
  )
    .bind(src.id, dst.id)
    .first();
  if (openCount) return c.json({ error: "Mindkét cikket ugyanabban a standolásban, ugyanazon a helyen számolták; előbb az egyik sort töröld." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE stock_item_codes SET item_id = ? WHERE item_id = ?").bind(dst.id, src.id),
    c.env.DB.prepare("UPDATE OR IGNORE recipe_lines SET stock_item_id = ? WHERE stock_item_id = ?").bind(dst.id, src.id),
    c.env.DB.prepare("DELETE FROM recipe_lines WHERE stock_item_id = ?").bind(src.id),
    c.env.DB.prepare("UPDATE stock_purchase_links SET stock_item_id = ? WHERE stock_item_id = ?").bind(dst.id, src.id),
    c.env.DB.prepare("UPDATE stock_moves SET item_id = ? WHERE item_id = ?").bind(dst.id, src.id),
    c.env.DB.prepare("UPDATE stock_count_lines SET item_id = ? WHERE item_id = ?").bind(dst.id, src.id),
    c.env.DB.prepare("UPDATE stock_items SET active = 0, note = COALESCE(note || ' ', '') || ? WHERE id = ?").bind(`(összevonva: ${dst.name})`, src.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "stock_item", entityId: src.id, field: "összevonás", oldValue: src.name, newValue: dst.name }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Admin: receptek ----------------

stock.get("/recipes", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const sales = (
    await c.env.DB.prepare("SELECT id, name, category, sale_unit, price, vat_rate, external_code FROM sale_items WHERE unit_id = ? AND active = 1 ORDER BY category, name").bind(a.unit.id).all<{
      id: string;
      name: string;
      category: string;
      sale_unit: string | null;
      price: number | null;
      vat_rate: number;
    }>()
  ).results;
  const lines = (
    await c.env.DB.prepare("SELECT r.sale_item_id, r.stock_item_id, r.qty, r.note FROM recipe_lines r JOIN sale_items s ON s.id = r.sale_item_id WHERE s.unit_id = ?").bind(a.unit.id).all<{
      sale_item_id: string;
      stock_item_id: string;
      qty: number;
      note: string | null;
    }>()
  ).results;
  const costs = await unitCosts(c.env, a.unit.id);
  const by = new Map<string, typeof lines>();
  for (const l of lines) by.set(l.sale_item_id, [...(by.get(l.sale_item_id) ?? []), l]);
  return c.json({
    sales: sales.map((s) => {
      const ls = by.get(s.id) ?? [];
      const known = ls.every((l) => costs.has(l.stock_item_id));
      const cost = ls.reduce((sum, l) => sum + l.qty * (costs.get(l.stock_item_id)?.cost ?? 0), 0);
      return { ...s, lines: ls, cost: ls.length && known ? round(cost, 1) : null };
    }),
  });
});

/** Egy eladási tétel teljes receptje (felülírja a régit). Üres lista: nincs recept. */
stock.put("/recipes/:saleId", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const sale = await c.env.DB.prepare("SELECT id, name FROM sale_items WHERE id = ? AND unit_id = ?").bind(c.req.param("saleId"), a.unit.id).first<{ id: string; name: string }>();
  if (!sale) return c.json({ error: "Nincs ilyen eladási tétel." }, 404);
  const b = await readJson<{ lines: { stock_item_id: string; qty: number | string; note?: string }[] }>(c);
  const ids = new Set((await items(c.env, a.unit.id)).map((i) => i.id));
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 40).map((l) => ({ id: l.stock_item_id, qty: Number(String(l.qty).replace(",", ".")), note: (l.note ?? "").toString().slice(0, 200) || null }));
  for (const l of lines) {
    if (!ids.has(l.id)) return c.json({ error: "Ismeretlen készletcikk a receptben." }, 400);
    if (!(l.qty > 0) || l.qty > 1e6) return c.json({ error: "A recept mennyisége pozitív szám." }, 400);
  }
  if (new Set(lines.map((l) => l.id)).size !== lines.length) return c.json({ error: "Egy készletcikk csak egyszer szerepelhet; add össze a mennyiséget." }, 400);
  const old = (await c.env.DB.prepare("SELECT stock_item_id, qty FROM recipe_lines WHERE sale_item_id = ?").bind(sale.id).all()).results;
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM recipe_lines WHERE sale_item_id = ?").bind(sale.id),
    ...lines.map((l) => c.env.DB.prepare("INSERT INTO recipe_lines (sale_item_id, stock_item_id, qty, note, created_by) VALUES (?, ?, ?, ?, ?)").bind(sale.id, l.id, l.qty, l.note, a.user.id)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "recipe", entityId: sale.id, field: sale.name, oldValue: old, newValue: lines.map((l) => ({ stock_item_id: l.id, qty: l.qty })) }),
  ]);
  return c.json({ ok: true });
});

/** Saját (nem Fruit-) eladási tétel felvétele, pl. új koktél vagy étel receptjéhez. */
stock.post("/sale-items", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ name: string; category: string; price: number; sale_unit: string }>(c);
  const name = (b.name ?? "").toString().trim().slice(0, 120);
  if (!name) return c.json({ error: "Add meg a nevét." }, 400);
  const id = newId("si");
  await c.env.DB.prepare("INSERT INTO sale_items (id, unit_id, category, name, sale_unit, price, source, updated_by) VALUES (?, ?, ?, ?, ?, ?, 'kezi', ?)")
    .bind(id, a.unit.id, (b.category ?? "egyeb").toString().slice(0, 30), name, (b.sale_unit ?? "").toString().slice(0, 30) || null, Number(b.price) > 0 ? Math.round(Number(b.price)) : null, a.user.id)
    .run();
  return c.json({ ok: true, id });
});

// ---------------- Admin: javaslat az árrés-párosításból ----------------

async function linkedPurchases(env: Env, unitId: string): Promise<LinkedPurchase[]> {
  return (
    await env.DB.prepare(
      `SELECT l.product_key, l.pack_qty, s.id AS sale_item_id, s.name AS sale_name, s.sale_unit, s.category AS sale_category,
         (SELECT p.product FROM purchase_lines p WHERE p.unit_id = l.unit_id AND p.product_key = l.product_key ORDER BY p.issue_date DESC LIMIT 1) AS product,
         (SELECT p.ean FROM purchase_lines p WHERE p.unit_id = l.unit_id AND p.product_key = l.product_key AND p.ean IS NOT NULL AND p.ean != '' ORDER BY p.issue_date DESC LIMIT 1) AS ean,
         (SELECT p.unit FROM purchase_lines p WHERE p.unit_id = l.unit_id AND p.product_key = l.product_key ORDER BY p.issue_date DESC LIMIT 1) AS unit
       FROM purchase_links l JOIN sale_items s ON s.id = l.sale_item_id
       WHERE l.unit_id = ? AND l.ignored = 0 AND s.active = 1
         AND NOT EXISTS (SELECT 1 FROM stock_purchase_links k WHERE k.unit_id = l.unit_id AND k.product_key = l.product_key)
       ORDER BY l.product_key`,
    )
      .bind(unitId)
      .all<LinkedPurchase>()
  ).results.filter((r) => r.product);
}

stock.get("/suggest", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const sugg = suggestFromPairs(await linkedPurchases(c.env, a.unit.id));
  // Ha egy menütételnek már van receptje, azt nem írjuk felül.
  const withRecipe = new Set((await c.env.DB.prepare("SELECT DISTINCT r.sale_item_id FROM recipe_lines r JOIN sale_items s ON s.id = r.sale_item_id WHERE s.unit_id = ?").bind(a.unit.id).all<{ sale_item_id: string }>()).results.map((r) => r.sale_item_id));
  return c.json({ suggestions: sugg.map((s) => ({ ...s, recipes: s.recipes.map((r) => ({ ...r, exists: withRecipe.has(r.sale_item_id) })) })) });
});

/** Kiválasztott javaslatok felvétele: készletcikk + vonalkód + számlatétel-kapcsolat + recept (meglévő receptet nem ír felül). */
stock.post("/suggest/apply", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ keys: string[]; into?: Record<string, string> }>(c);
  const keys = new Set(Array.isArray(b.keys) ? b.keys : []);
  if (!keys.size) return c.json({ error: "Nincs kiválasztott tétel." }, 400);
  const sugg = suggestFromPairs(await linkedPurchases(c.env, a.unit.id)).filter((s) => keys.has(s.key));
  const withRecipe = new Set((await c.env.DB.prepare("SELECT DISTINCT r.sale_item_id FROM recipe_lines r JOIN sale_items s ON s.id = r.sale_item_id WHERE s.unit_id = ?").bind(a.unit.id).all<{ sale_item_id: string }>()).results.map((r) => r.sale_item_id));
  const existing = new Set((await items(c.env, a.unit.id)).map((i) => i.id));
  const stmts: D1PreparedStatement[] = [];
  let created = 0;
  for (const s of sugg) {
    // „into”: a javaslatot meglévő készletcikkhez kötjük (pl. ugyanaz a termék másik beszállítótól).
    const into = b.into?.[s.key];
    const id = into && existing.has(into) ? into : newId("sk");
    if (id !== into) {
      created++;
      stmts.push(
        c.env.DB.prepare("INSERT INTO stock_items (id, unit_id, name, category, base_unit, pack_size, pack_label, count_open, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
          id,
          a.unit.id,
          s.name,
          s.category,
          s.base_unit,
          s.pack_size,
          s.pack_label,
          s.count_open,
          a.user.id,
        ),
      );
    }
    stmts.push(
      c.env.DB.prepare("INSERT OR REPLACE INTO stock_purchase_links (unit_id, product_key, stock_item_id, factor, created_by) VALUES (?, ?, ?, ?, ?)").bind(a.unit.id, s.key, id, s.factor, a.user.id),
    );
    if (s.ean) stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO stock_item_codes (unit_id, code, item_id, created_by) VALUES (?, ?, ?, ?)").bind(a.unit.id, s.ean, id, a.user.id));
    for (const r of s.recipes) {
      if (withRecipe.has(r.sale_item_id)) continue;
      withRecipe.add(r.sale_item_id);
      stmts.push(c.env.DB.prepare("INSERT OR IGNORE INTO recipe_lines (sale_item_id, stock_item_id, qty, created_by) VALUES (?, ?, ?, ?)").bind(r.sale_item_id, id, r.qty, a.user.id));
    }
  }
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "stock_item", field: "javaslatból", newValue: { created, linked: sugg.length } }));
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, created, linked: sugg.length });
});

// ---------------- Admin: számlatétel ↔ készletcikk ----------------

stock.get("/links", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      `SELECT g.product_key, g.product, g.supplier, g.last_date, g.unit, g.n, k.stock_item_id, k.factor, k.ignored, i.name AS item_name, i.base_unit
       FROM (SELECT product_key, MAX(product) AS product, MAX(supplier) AS supplier, MAX(issue_date) AS last_date, MAX(unit) AS unit, COUNT(*) AS n
             FROM purchase_lines WHERE unit_id = ? AND is_deposit = 0 AND is_credit_note = 0 GROUP BY product_key) g
       LEFT JOIN stock_purchase_links k ON k.unit_id = ? AND k.product_key = g.product_key
       LEFT JOIN stock_items i ON i.id = k.stock_item_id
       ORDER BY (k.product_key IS NOT NULL), g.last_date DESC LIMIT 2000`,
    )
      .bind(a.unit.id, a.unit.id)
      .all()
  ).results;
  return c.json({ links: rows });
});

stock.put("/links", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ product_key: string; stock_item_id: string | null; factor: number | string; ignored: boolean }>(c);
  const key = productKey(b.product_key ?? "");
  if (!key) return c.json({ error: "Hiányzó számlatétel." }, 400);
  if (b.ignored) {
    await c.env.DB.prepare("INSERT OR REPLACE INTO stock_purchase_links (unit_id, product_key, stock_item_id, factor, ignored, created_by) VALUES (?, ?, NULL, 1, 1, ?)").bind(a.unit.id, key, a.user.id).run();
    return c.json({ ok: true });
  }
  if (b.stock_item_id === null) {
    await c.env.DB.prepare("DELETE FROM stock_purchase_links WHERE unit_id = ? AND product_key = ?").bind(a.unit.id, key).run();
    return c.json({ ok: true });
  }
  const it = await c.env.DB.prepare("SELECT id FROM stock_items WHERE id = ? AND unit_id = ?").bind(b.stock_item_id ?? "", a.unit.id).first();
  if (!it) return c.json({ error: "Nincs ilyen készletcikk." }, 404);
  const f = Number(String(b.factor ?? "").replace(",", "."));
  if (!(f > 0) || f > 1e7) return c.json({ error: "Add meg, 1 számlázott egység hány alapegység (pl. 0,7 l-es üveg = 700 ml)." }, 400);
  await c.env.DB.prepare("INSERT OR REPLACE INTO stock_purchase_links (unit_id, product_key, stock_item_id, factor, ignored, created_by) VALUES (?, ?, ?, ?, 0, ?)").bind(a.unit.id, key, b.stock_item_id, f, a.user.id).run();
  return c.json({ ok: true });
});

// ---------------- Admin: bevételezés a ONE-számlákból ----------------

/** Párosított, még be nem vételezett számlasorok a megadott naptól (alap: az első standolás napja). */
async function pendingReceipts(env: Env, unitId: string, from: string) {
  return (
    await env.DB.prepare(
      `SELECT p.id, p.supplier, p.invoice_number, p.issue_date, p.product, p.quantity, p.unit, p.net_unit_price, p.net_amount,
         p.is_deposit, p.is_discount, p.is_credit_note, k.stock_item_id, k.factor, i.name AS item_name, i.base_unit, i.pack_size, i.pack_label
       FROM purchase_lines p JOIN stock_purchase_links k ON k.unit_id = p.unit_id AND k.product_key = p.product_key AND k.stock_item_id IS NOT NULL
       JOIN stock_items i ON i.id = k.stock_item_id
       WHERE p.unit_id = ? AND p.issue_date >= ? AND p.is_deposit = 0 AND p.is_discount = 0 AND p.quantity != 0
         AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.unit_id = p.unit_id AND m.ref_type = 'purchase_line' AND m.ref_id = p.id)
       ORDER BY p.issue_date, p.invoice_number, p.line_no`,
    )
      .bind(unitId, from)
      .all<{ id: string; issue_date: string; stock_item_id: string; factor: number; quantity: number; item_name: string; product: string }>()
  ).results;
}

async function receiptsFrom(env: Env, unitId: string, q: string | undefined): Promise<string> {
  if (isDay(q)) return q;
  const first = await env.DB.prepare("SELECT MIN(day) AS day FROM stock_counts WHERE unit_id = ? AND status = 'lezart'").bind(unitId).first<{ day: string | null }>();
  return first?.day ?? "9999-12-31";
}

stock.get("/receipts", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const from = await receiptsFrom(c.env, a.unit.id, c.req.query("from"));
  const unlinked = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT p.product_key) AS n FROM purchase_lines p WHERE p.unit_id = ? AND p.issue_date >= ? AND p.is_deposit = 0
       AND NOT EXISTS (SELECT 1 FROM stock_purchase_links k WHERE k.unit_id = p.unit_id AND k.product_key = p.product_key)`,
  )
    .bind(a.unit.id, from)
    .first<{ n: number }>();
  return c.json({ from: from === "9999-12-31" ? null : from, pending: await pendingReceipts(c.env, a.unit.id, from), unlinked: unlinked?.n ?? 0 });
});

/** A függő számlasorok bevételezése: mozgás a cikk bevételezési helyére, a számla napjára. Jóváírás = negatív. */
stock.post("/receipts/post", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ from: string; ids: string[] }>(c);
  const from = await receiptsFrom(c.env, a.unit.id, b.from);
  let rows = await pendingReceipts(c.env, a.unit.id, from);
  if (Array.isArray(b.ids) && b.ids.length) rows = rows.filter((r) => b.ids!.includes(r.id));
  if (!rows.length) return c.json({ error: "Nincs bevételezendő számlasor." }, 400);
  const locs = await locations(c.env, a.unit.id);
  const dl = defaultLocs(locs);
  const its = new Map((await items(c.env, a.unit.id, true)).map((i) => [i.id, i]));
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    const it = its.get(r.stock_item_id);
    const loc = it ? dl.receive(it) : null;
    if (!it || !loc) continue;
    stmts.push(
      c.env.DB.prepare("INSERT OR IGNORE INTO stock_moves (id, unit_id, item_id, location_id, day, kind, qty, ref_type, ref_id, note, created_by) VALUES (?, ?, ?, ?, ?, 'bevet', ?, 'purchase_line', ?, ?, ?)").bind(
        newId("mv"),
        a.unit.id,
        it.id,
        loc,
        r.issue_date,
        round(r.quantity * (r.factor > 0 ? r.factor : 1), 2),
        r.id,
        r.product.slice(0, 200),
        a.user.id,
      ),
    );
  }
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "stock_move", field: "bevet", newValue: { lines: stmts.length, from } }));
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, posted: stmts.length - 1 });
});

// ---------------- Admin: eladások ----------------

stock.get("/sales", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const imports = (
    await c.env.DB.prepare(`SELECT s.*, u.display_name AS created_name FROM sales_imports s LEFT JOIN users u ON u.id = s.created_by WHERE s.unit_id = ? AND s.status = 'aktiv' ORDER BY s.day_to DESC LIMIT 100`)
      .bind(a.unit.id)
      .all()
  ).results;
  const unmatched = (
    await c.env.DB.prepare(
      `SELECT l.name, l.code, SUM(l.qty) AS qty FROM sales_lines l JOIN sales_imports s ON s.id = l.import_id
       WHERE s.unit_id = ? AND s.status = 'aktiv' AND l.sale_item_id IS NULL GROUP BY l.name, l.code ORDER BY qty DESC LIMIT 200`,
    )
      .bind(a.unit.id)
      .all()
  ).results;
  const noRecipe = (
    await c.env.DB.prepare(
      `SELECT si.id, si.name, si.category, SUM(l.qty) AS qty FROM sales_lines l JOIN sales_imports s ON s.id = l.import_id JOIN sale_items si ON si.id = l.sale_item_id
       WHERE s.unit_id = ? AND s.status = 'aktiv' AND NOT EXISTS (SELECT 1 FROM recipe_lines r WHERE r.sale_item_id = si.id)
       GROUP BY si.id ORDER BY qty DESC LIMIT 200`,
    )
      .bind(a.unit.id)
      .all()
  ).results;
  return c.json({ imports, unmatched, noRecipe });
});

stock.post("/sales/import", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ day_from: string; day_to: string; text: string; preview: boolean }>(c);
  if (!isDay(b.day_from) || !isDay(b.day_to) || b.day_from > b.day_to) return c.json({ error: "Add meg az időszakot (tól–ig)." }, 400);
  if (b.day_to > today(a)) return c.json({ error: "Az időszak nem érhet a jövőbe." }, 400);
  const text = (b.text ?? "").toString();
  if (text.length > 2_000_000) return c.json({ error: "Túl nagy beillesztés." }, 400);
  const { rows, header } = parseSalesPaste(text);
  if (!rows.length) return c.json({ error: "Nem találtam eladási sort. Másold be a táblázatot fejléccel együtt (termék, mennyiség)." }, 400);
  const saleItems = (await c.env.DB.prepare("SELECT id, name, external_code FROM sale_items WHERE unit_id = ?").bind(a.unit.id).all<{ id: string; name: string; external_code: string | null }>()).results;
  const matched = rows.map((r) => ({ ...r, sale_item_id: matchSale(r, saleItems) }));
  // A cikktörzsben még nem szereplő tételeket (koktél, étel, új ital) felvesszük, hogy receptet lehessen hozzájuk rendelni.
  const missing = new Map<string, { name: string; category: string }>();
  for (const r of matched) if (!r.sale_item_id && !missing.has(saleKey(r.name))) missing.set(saleKey(r.name), { name: r.name, category: saleCategoryFromFruit(r.category, r.name) });
  const overlap = await c.env.DB.prepare("SELECT id, day_from, day_to FROM sales_imports WHERE unit_id = ? AND status = 'aktiv' AND day_from <= ? AND day_to >= ? LIMIT 1")
    .bind(a.unit.id, b.day_to, b.day_from)
    .first<{ id: string; day_from: string; day_to: string }>();
  if (b.preview)
    return c.json({ header, rows: matched.slice(0, 500), total: matched.length, matched: matched.filter((r) => r.sale_item_id).length, newItems: [...missing.values()], overlap });
  if (overlap) return c.json({ error: `Erre az időszakra már van betöltött eladás (${overlap.day_from} – ${overlap.day_to}); előbb azt töröld.` }, 409);
  const id = newId("sl");
  const stmts: D1PreparedStatement[] = [];
  const newIds = new Map<string, string>();
  for (const [k, m] of missing) {
    const sid = newId("si");
    newIds.set(k, sid);
    stmts.push(
      c.env.DB.prepare("INSERT INTO sale_items (id, unit_id, category, name, sale_unit, source, updated_by) VALUES (?, ?, ?, ?, ?, 'fruit', ?)").bind(sid, a.unit.id, m.category, m.name.slice(0, 120), saleUnitFromName(m.name), a.user.id),
    );
  }
  for (const r of matched) if (!r.sale_item_id) r.sale_item_id = newIds.get(saleKey(r.name)) ?? null;
  const nMatched = matched.filter((r) => r.sale_item_id).length;
  stmts.push(
    c.env.DB.prepare("INSERT INTO sales_imports (id, unit_id, day_from, day_to, source, rows_total, rows_matched, created_by) VALUES (?, ?, ?, ?, 'fruit', ?, ?, ?)").bind(
      id,
      a.unit.id,
      b.day_from,
      b.day_to,
      matched.length,
      nMatched,
      a.user.id,
    ),
    ...matched.map((r) =>
      c.env.DB.prepare("INSERT INTO sales_lines (import_id, sale_item_id, name, code, qty, amount) VALUES (?, ?, ?, ?, ?, ?)").bind(id, r.sale_item_id, r.name.slice(0, 200), r.code, r.qty, r.amount),
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "sales_import", entityId: id, newValue: { from: b.day_from, to: b.day_to, rows: matched.length, newItems: missing.size } }),
  );
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, id, total: matched.length, matched: nMatched, created: missing.size });
});

stock.delete("/sales/:id", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const r = await c.env.DB.prepare("UPDATE sales_imports SET status = 'torolt' WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).run();
  if (!r.meta.changes) return c.json({ error: "Nincs ilyen betöltés." }, 404);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "sales_import", entityId: c.req.param("id") }).run();
  return c.json({ ok: true });
});

/** Nem párosított eladási sor kézi párosítása: az összes ilyen nevű sorhoz beírja a tételt. */
stock.post("/sales/match", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ name: string; sale_item_id: string }>(c);
  const si = await c.env.DB.prepare("SELECT id FROM sale_items WHERE id = ? AND unit_id = ?").bind(b.sale_item_id ?? "", a.unit.id).first();
  if (!si) return c.json({ error: "Nincs ilyen eladási tétel." }, 404);
  const r = await c.env.DB.prepare(
    `UPDATE sales_lines SET sale_item_id = ? WHERE sale_item_id IS NULL AND name = ? AND import_id IN (SELECT id FROM sales_imports WHERE unit_id = ?)`,
  )
    .bind(b.sale_item_id, b.name ?? "", a.unit.id)
    .run();
  return c.json({ ok: true, updated: r.meta.changes });
});

// ---------------- Admin: raktárhelyek, beállítás ----------------

stock.get("/locations", async (c) => c.json({ locations: await locations(c.env, c.get("actor").unit.id, true) }));

stock.post("/locations", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ id: string; name: string; kind: string; sort: number; active: boolean }>(c);
  const name = (b.name ?? "").toString().trim().slice(0, 60);
  const kind = ["pult", "raktar", "konyha"].includes(b.kind ?? "") ? b.kind! : "raktar";
  if (!name) return c.json({ error: "Add meg a nevét." }, 400);
  if (b.id) {
    const r = await c.env.DB.prepare("UPDATE stock_locations SET name = ?, kind = ?, sort = ?, active = ? WHERE id = ? AND unit_id = ?")
      .bind(name, kind, Number(b.sort) || 0, b.active === false ? 0 : 1, b.id, a.unit.id)
      .run();
    if (!r.meta.changes) return c.json({ error: "Nincs ilyen hely." }, 404);
    return c.json({ ok: true, id: b.id });
  }
  const id = `${a.unit.id}~loc-${crypto.randomUUID().slice(0, 6)}`;
  await c.env.DB.prepare("INSERT INTO stock_locations (id, unit_id, name, kind, sort) VALUES (?, ?, ?, ?, ?)").bind(id, a.unit.id, name, kind, Number(b.sort) || 10).run();
  return c.json({ ok: true, id });
});

stock.get("/settings", async (c) => {
  const a = c.get("actor");
  return c.json({ threshold: await setting<VarianceThreshold>(c.env, a.unit.id, "keszlet_elteres_kuszob", { pct: 3, ft: 2000 }) });
});

stock.put("/settings", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const b = await readJson<{ pct: number; ft: number }>(c);
  const pct = Number(b.pct);
  const ft = Number(b.ft);
  if (!(pct >= 0 && pct <= 100) || !(ft >= 0)) return c.json({ error: "Hibás küszöb." }, 400);
  await c.env.DB.prepare("INSERT INTO settings (unit_id, key, value) VALUES (?, 'keszlet_elteres_kuszob', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
    .bind(a.unit.id, JSON.stringify({ pct, ft: Math.round(ft) }))
    .run();
  return c.json({ ok: true });
});

/** A Fruitban rögzített koktélreceptúrák felvétele; a hiányzó összetevőt és menütételt felveszi, meglévő receptet nem ír felül. */
stock.post("/recipes/fruit-cocktails", async (c) => {
  const deny = adminOnly(c);
  if (deny) return deny;
  const a = c.get("actor");
  const its = await items(c.env, a.unit.id);
  const sales = (await c.env.DB.prepare("SELECT id, name FROM sale_items WHERE unit_id = ? AND active = 1").bind(a.unit.id).all<{ id: string; name: string }>()).results;
  const report: { name: string; status: string; created: string[] }[] = [];
  for (const r of FRUIT_COCKTAILS) {
    const stmts: D1PreparedStatement[] = [];
    let sale = sales.find((s) => saleKey(s.name).startsWith(r.key));
    if (!sale) {
      sale = { id: newId("si"), name: r.name };
      stmts.push(c.env.DB.prepare("INSERT INTO sale_items (id, unit_id, category, name, sale_unit, source, updated_by) VALUES (?, ?, 'koktel', ?, 'db', 'fruit', ?)").bind(sale.id, a.unit.id, r.name, a.user.id));
      sales.push(sale);
    }
    const has = await c.env.DB.prepare("SELECT 1 FROM recipe_lines WHERE sale_item_id = ? LIMIT 1").bind(sale.id).first();
    if (has) {
      report.push({ name: sale.name, status: "már van receptje", created: [] });
      continue;
    }
    const created: string[] = [];
    const lines = new Map<string, number>();
    for (const ing of r.ingredients) {
      let it = findSeedItem(ing, its);
      if (!it) {
        const id = newId("sk");
        it = { id, name: ing.name, category: ing.category, base_unit: ing.base_unit, pack_size: ing.pack_size, pack_label: ing.pack_label, count_open: ing.count_open } as StockItemRow;
        its.push(it);
        created.push(ing.name);
        stmts.push(
          c.env.DB.prepare("INSERT INTO stock_items (id, unit_id, name, category, base_unit, pack_size, pack_label, count_open, note, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
            id, a.unit.id, ing.name, ing.category, ing.base_unit, ing.pack_size, ing.pack_label, ing.count_open, "Fruit-receptúrából felvéve; a kiszerelést ellenőrizd.", a.user.id,
          ),
        );
      }
      lines.set(it.id, (lines.get(it.id) ?? 0) + ing.qty);
    }
    for (const [sid, q] of lines) stmts.push(c.env.DB.prepare("INSERT INTO recipe_lines (sale_item_id, stock_item_id, qty, note, created_by) VALUES (?, ?, ?, 'Fruit-receptúra', ?)").bind(sale.id, sid, q, a.user.id));
    stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "recipe", entityId: sale.id, field: sale.name, newValue: [...lines.entries()] }));
    await c.env.DB.batch(stmts);
    report.push({ name: sale.name, status: "felvéve", created });
  }
  return c.json({ ok: true, report });
});
