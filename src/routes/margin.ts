// Árrés-figyelő (Ákos kérése, 2026-12-04): termékenként az utolsó beszerzési egységár a ONE-ba rögzített beszállítói
// számlákból, összevetve a menüárral; nominális és %-os árrés, színkódolás, ármozgás az előző beszerzéshez képest.
// Csak admin (és szuperadmin) látja. A cikktörzs (sale_items, sale_item_prices) a későbbi kassza alapja.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { readJson, requireAdmin } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { localParts } from "../time";
import {
  CATEGORIES,
  CATEGORY_KEYS,
  effectiveUnitPrice,
  isGlassServing,
  level,
  lineId,
  grossCost,
  grossMargin,
  parseFruitPaste,
  productKey,
  round2,
  saleUnitFromName,
  suggest,
  thresholdsFor,
  usableLine,
  validLine,
  validThresholds,
  type Category,
  type PurchaseLine,
  type ThresholdSetting,
} from "../margin";

export const marginApi = new Hono<AppEnv>();
marginApi.use("*", requireAdmin);

interface ItemRow {
  id: string;
  unit_id: string;
  category: string;
  menu_group: string | null;
  name: string;
  sale_unit: string | null;
  price: number | null;
  vat_rate: number;
  external_code: string | null;
  dish_id: string | null;
  source: string;
  active: number;
  updated_at: string | null;
}

interface LineRow {
  id: string;
  supplier: string;
  invoice_number: string;
  issue_date: string;
  line_no: number;
  product: string;
  product_key: string;
  quantity: number;
  unit: string | null;
  net_unit_price: number;
  net_amount: number | null;
  vat_rate: number | null;
  is_deposit: number;
  is_discount: number;
  is_credit_note: number;
}

interface LinkRow {
  product_key: string;
  sale_item_id: string | null;
  pack_qty: number;
  ignored: number;
}

// A cikktörzsben a készletmodul ételeket, koktélokat is felvehet (eladásból, receptúrához); az árrés-figyelő csak az italokat, rágcsákat nézi.
const MARGIN_CATS = `category IN (${CATEGORY_KEYS.map((k) => `'${k}'`).join(",")})`;

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;
const newId = () => "si-" + crypto.randomUUID().slice(0, 8);

async function thresholdSetting(env: Env, unitId: string) {
  return setting<ThresholdSetting>(env, unitId, "arres_kuszob", { piros: 45, sarga: 55 });
}

// ---------------- Áttekintés ----------------

interface Purchase {
  date: string;
  supplier: string;
  invoice: string;
  product: string;
  unitCost: number; // nettó Ft / eladási egység
  vat: number | null; // a számlasor ÁFA-kulcsa
  grossCost: number; // bruttó Ft / eladási egység
  packQty: number;
  key: string;
}

/** A párosított kulcsok árhoz használható sorai, eladási egységre vetítve, a legfrissebb elöl. */
async function purchasesByItem(env: Env, unitId: string): Promise<Map<string, Purchase[]>> {
  const rows = (
    await env.DB.prepare(
      `SELECT p.*, l.sale_item_id, l.pack_qty FROM purchase_lines p
       JOIN purchase_links l ON l.unit_id = p.unit_id AND l.product_key = p.product_key AND l.sale_item_id IS NOT NULL
       WHERE p.unit_id = ? ORDER BY p.issue_date DESC, p.invoice_number DESC, p.line_no`,
    )
      .bind(unitId)
      .all<LineRow & { sale_item_id: string; pack_qty: number }>()
  ).results;
  const map = new Map<string, Purchase[]>();
  for (const r of rows) {
    if (!usableLine(r as unknown as PurchaseLine)) continue;
    const pack = r.pack_qty > 0 ? r.pack_qty : 1;
    const list = map.get(r.sale_item_id) ?? [];
    list.push({ date: r.issue_date, supplier: r.supplier, invoice: r.invoice_number, product: r.product, unitCost: round2(effectiveUnitPrice(r) / pack), vat: r.vat_rate ?? null, grossCost: grossCost(effectiveUnitPrice(r) / pack, r.vat_rate), packQty: pack, key: r.product_key });
    map.set(r.sale_item_id, list);
  }
  return map;
}

marginApi.get("/overview", async (c) => {
  const a = c.get("actor");
  const ts = await thresholdSetting(c.env, a.unit.id);
  const items = (await c.env.DB.prepare(`SELECT * FROM sale_items WHERE unit_id = ? AND active = 1 AND ${MARGIN_CATS} ORDER BY category, name`).bind(a.unit.id).all<ItemRow>()).results;
  const purchases = await purchasesByItem(c.env, a.unit.id);
  const meta = await c.env.DB.prepare(
    `SELECT MAX(issue_date) AS last_invoice, MAX(imported_at) AS imported_at, COUNT(*) AS n FROM purchase_lines WHERE unit_id = ?`,
  )
    .bind(a.unit.id)
    .first<{ last_invoice: string | null; imported_at: string | null; n: number }>();
  const unpaired = await unpairedCount(c.env, a.unit.id);
  const rows = items.map((it) => {
    const p = purchases.get(it.id) ?? [];
    const last = p[0] ?? null;
    // Utolsó előtti beszerzés: ugyanannak a számlatételnek (azonos kiszerelés) az előző számlán szereplő ára.
    const prev = last ? (p.find((x) => x.key === last.key && x.invoice !== last.invoice && x.date <= last.date) ?? null) : null;
    const t = thresholdsFor(ts, it.category);
    const m = last && it.price ? grossMargin(it.price, it.vat_rate, last.unitCost, last.vat) : null;
    const prevM = prev && it.price ? grossMargin(it.price, it.vat_rate, prev.unitCost, prev.vat) : null;
    return {
      id: it.id,
      category: it.category,
      categoryLabel: CATEGORIES[it.category as Category] ?? it.category,
      name: it.name,
      saleUnit: it.sale_unit,
      price: it.price,
      vat: it.vat_rate,
      last,
      prev: prev ? { date: prev.date, supplier: prev.supplier, unitCost: prev.unitCost, grossCost: prev.grossCost } : null,
      change: last && prev ? { ft: round2(last.grossCost - prev.grossCost), pct: prev.grossCost > 0 ? Math.round(((last.grossCost - prev.grossCost) / prev.grossCost) * 1000) / 10 : null } : null,
      margin: m ? { ...m, level: level(m.pct, t) } : null,
      marginChange: m && prevM ? round2(m.pct - prevM.pct) : null,
      thresholds: t,
      paired: p.length > 0,
    };
  });
  return c.json({
    categories: CATEGORIES,
    thresholds: ts,
    rows,
    meta: { lastInvoice: meta?.last_invoice ?? null, importedAt: meta?.imported_at ?? null, lines: meta?.n ?? 0, unpaired },
  });
});

// ---------------- ONE-import ----------------

/** ONE (NAV beszállítói számlatételek) export betöltése. Ugyanaz a sor újra betöltve felülíródik. */
marginApi.post("/purchases/import", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ lines: unknown[] }>(c);
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Nincs betölthető sor (ONE-export: lines tömb)." }, 400);
  if (body.lines.length > 20000) return c.json({ error: "Egyszerre legfeljebb 20 000 sor tölthető be." }, 400);
  const company = await setting<string>(c.env, a.unit.id, "one_ceg", "PIL");
  let bad = 0;
  let other = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const x of body.lines) {
    if (!validLine(x)) {
      bad++;
      continue;
    }
    if (x.company !== company) {
      other++;
      continue;
    }
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO purchase_lines (id, unit_id, company, supplier, invoice_number, issue_date, line_no, product, product_key, ean, quantity, unit,
           net_unit_price, net_amount, vat_rate, is_deposit, is_discount, is_credit_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET supplier = excluded.supplier, issue_date = excluded.issue_date, product = excluded.product,
           product_key = excluded.product_key, ean = excluded.ean, quantity = excluded.quantity, unit = excluded.unit,
           net_unit_price = excluded.net_unit_price, net_amount = excluded.net_amount, vat_rate = excluded.vat_rate,
           is_deposit = excluded.is_deposit, is_discount = excluded.is_discount, is_credit_note = excluded.is_credit_note,
           imported_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      ).bind(
        lineId(x),
        a.unit.id,
        x.company,
        x.supplier.trim(),
        x.invoice_number,
        x.issue_date,
        x.line_no,
        x.product.trim(),
        productKey(x.product),
        x.ean ?? null,
        x.quantity,
        x.unit ?? null,
        x.net_unit_price,
        x.net_amount ?? null,
        x.vat_rate ?? null,
        x.is_deposit ? 1 : 0,
        x.is_discount ? 1 : 0,
        x.is_credit_note ? 1 : 0,
      ),
    );
  }
  for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "import", entity: "purchase_lines", newValue: { sorok: stmts.length, hibas: bad, masCeg: other } }).run();
  return c.json({ ok: true, imported: stmts.length, bad, otherCompany: other, unpaired: await unpairedCount(c.env, a.unit.id) });
});

// ---------------- Menüárak (cikktörzs) ----------------

marginApi.get("/items", async (c) => {
  const a = c.get("actor");
  const items = (await c.env.DB.prepare(`SELECT * FROM sale_items WHERE unit_id = ? AND ${MARGIN_CATS} ORDER BY category, name`).bind(a.unit.id).all<ItemRow>()).results;
  const links = (await c.env.DB.prepare("SELECT * FROM purchase_links WHERE unit_id = ? AND sale_item_id IS NOT NULL").bind(a.unit.id).all<LinkRow>()).results;
  return c.json({
    categories: CATEGORIES,
    items: items.map((it) => ({
      id: it.id,
      category: it.category,
      name: it.name,
      saleUnit: it.sale_unit,
      price: it.price,
      vat: it.vat_rate,
      code: it.external_code,
      source: it.source,
      active: !!it.active,
      links: links.filter((l) => l.sale_item_id === it.id).map((l) => ({ key: l.product_key, packQty: l.pack_qty })),
    })),
  });
});

/** Fruit „Termék árak” táblázat beillesztve. Új tétel felvétele, árváltozás rögzítése (a régi ár a történetben marad). */
marginApi.post("/items/import", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ text: string; dryRun?: boolean }>(c);
  if (typeof body.text !== "string" || body.text.length > 2_000_000) return c.json({ error: "Másold be a Fruit „Termék árak” táblázatát." }, 400);
  const rows = parseFruitPaste(body.text);
  if (!rows.length) return c.json({ error: "Nem találtam terméksort. A Fruit Törzsadatok → Termék árak oldalán jelöld ki a táblázatot (Ctrl+A), másold (Ctrl+C), és illeszd be ide." }, 400);
  if (rows.every((r) => !r.fruitCategory))
    return c.json(
      {
        error:
          "A beillesztett táblázatban nincs Kategória oszlop, így nem tudom, melyik sor ital, szörp vagy rágcsa. A Fruit „Termék árak” oldalán a táblázat fölött jobbra kapcsold be a Kiszerelés ID, a Kategória és az ÁFA gombot, utána másold újra (Ctrl+A, Ctrl+C).",
      },
      400,
    );
  const existing = (await c.env.DB.prepare("SELECT * FROM sale_items WHERE unit_id = ?").bind(a.unit.id).all<ItemRow>()).results;
  const byCode = new Map(existing.filter((e) => e.external_code).map((e) => [e.external_code!, e]));
  const byName = new Map(existing.map((e) => [e.name.toLowerCase(), e]));
  const day = today(a);
  const stmts: D1PreparedStatement[] = [];
  const created: string[] = [];
  const priceChanges: { name: string; from: number | null; to: number }[] = [];
  let skipped = 0;
  for (const r of rows) {
    if (!r.category || isGlassServing(r.name, r.category) || r.price === null || r.price <= 0) {
      skipped++;
      continue;
    }
    const price = Math.round(r.price);
    const ex = (r.code && byCode.get(r.code)) || byName.get(r.name.toLowerCase());
    if (!ex) {
      const id = newId();
      created.push(r.name);
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO sale_items (id, unit_id, category, menu_group, name, sale_unit, price, vat_rate, external_code, source, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'fruit', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
        ).bind(id, a.unit.id, r.category, r.fruitCategory || null, r.name, saleUnitFromName(r.name), price, r.vat, r.code, a.user.id),
        c.env.DB.prepare("INSERT INTO sale_item_prices (item_id, price, valid_from, source, created_by) VALUES (?, ?, ?, 'fruit', ?)").bind(id, price, day, a.user.id),
      );
      byName.set(r.name.toLowerCase(), { id } as ItemRow);
      continue;
    }
    if (!ex.unit_id) continue; // ugyanabban a beillesztésben kétszer szereplő új tétel
    if (ex.price !== price) {
      priceChanges.push({ name: r.name, from: ex.price, to: price });
      stmts.push(
        c.env.DB.prepare("UPDATE sale_items SET price = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(price, a.user.id, ex.id),
        c.env.DB.prepare("INSERT INTO sale_item_prices (item_id, price, valid_from, source, created_by) VALUES (?, ?, ?, 'fruit', ?)").bind(ex.id, price, day, a.user.id),
        changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "sale_items", entityId: ex.id, field: "price", oldValue: ex.price, newValue: price, reason: "Fruit-import" }),
      );
    }
    if (ex.vat_rate !== r.vat || (r.code && ex.external_code !== r.code)) {
      stmts.push(c.env.DB.prepare("UPDATE sale_items SET vat_rate = ?, external_code = COALESCE(?, external_code) WHERE id = ?").bind(r.vat, r.code, ex.id));
    }
  }
  if (!body.dryRun) for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, dryRun: !!body.dryRun, rows: rows.length, created, priceChanges, skipped });
});

function cleanItem(b: Record<string, unknown>) {
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 160) : "";
  const category = CATEGORY_KEYS.includes(b.category as Category) ? (b.category as Category) : null;
  const price = b.price === null || b.price === "" || b.price === undefined ? null : Math.round(Number(b.price));
  const vat = Number(b.vat ?? 27);
  if (!name || !category) return { error: "Név és kategória kell." } as const;
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 10_000_000)) return { error: "Hibás ár." } as const;
  if (![0, 5, 18, 27].includes(vat)) return { error: "Az ÁFA 0, 5, 18 vagy 27 %." } as const;
  const saleUnit = typeof b.saleUnit === "string" && b.saleUnit.trim() ? b.saleUnit.trim().slice(0, 40) : null;
  return { name, category, price, vat, saleUnit, active: b.active === undefined ? true : !!b.active } as const;
}

marginApi.post("/items", async (c) => {
  const a = c.get("actor");
  const v = cleanItem(await readJson<Record<string, unknown>>(c));
  if ("error" in v) return c.json({ error: v.error }, 400);
  const id = newId();
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO sale_items (id, unit_id, category, name, sale_unit, price, vat_rate, source, active, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'kezi', ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    ).bind(id, a.unit.id, v.category, v.name, v.saleUnit, v.price, v.vat, v.active ? 1 : 0, a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "sale_items", entityId: id, newValue: v }),
  ];
  if (v.price !== null) stmts.push(c.env.DB.prepare("INSERT INTO sale_item_prices (item_id, price, valid_from, source, created_by) VALUES (?, ?, ?, 'kezi', ?)").bind(id, v.price, today(a), a.user.id));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, id });
});

marginApi.put("/items/:id", async (c) => {
  const a = c.get("actor");
  const ex = await c.env.DB.prepare("SELECT * FROM sale_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ItemRow>();
  if (!ex) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const v = cleanItem(await readJson<Record<string, unknown>>(c));
  if ("error" in v) return c.json({ error: v.error }, 400);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      "UPDATE sale_items SET name = ?, category = ?, sale_unit = ?, price = ?, vat_rate = ?, active = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
    ).bind(v.name, v.category, v.saleUnit, v.price, v.vat, v.active ? 1 : 0, a.user.id, ex.id),
  ];
  const old: Record<string, unknown> = { name: ex.name, category: ex.category, saleUnit: ex.sale_unit, price: ex.price, vat: ex.vat_rate, active: !!ex.active };
  for (const k of Object.keys(old)) {
    const nv = (v as Record<string, unknown>)[k];
    if (old[k] !== nv) stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "sale_items", entityId: ex.id, field: k, oldValue: old[k], newValue: nv }));
  }
  if (v.price !== null && v.price !== ex.price) {
    stmts.push(c.env.DB.prepare("INSERT INTO sale_item_prices (item_id, price, valid_from, source, created_by) VALUES (?, ?, ?, 'kezi', ?)").bind(ex.id, v.price, today(a), a.user.id));
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

/** Egy tétel részletei: ártörténet (menü), beszerzések, párosított számlatételek. */
marginApi.get("/items/:id", async (c) => {
  const a = c.get("actor");
  const it = await c.env.DB.prepare("SELECT * FROM sale_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ItemRow>();
  if (!it) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const prices = (
    await c.env.DB.prepare(
      "SELECT p.price, p.valid_from, p.source, u.display_name AS by_name FROM sale_item_prices p LEFT JOIN users u ON u.id = p.created_by WHERE p.item_id = ? ORDER BY p.valid_from DESC, p.id DESC",
    )
      .bind(it.id)
      .all<{ price: number; valid_from: string; source: string; by_name: string | null }>()
  ).results;
  const links = (await c.env.DB.prepare("SELECT * FROM purchase_links WHERE unit_id = ? AND sale_item_id = ?").bind(a.unit.id, it.id).all<LinkRow>()).results;
  const purchases = (await purchasesByItem(c.env, a.unit.id)).get(it.id) ?? [];
  return c.json({
    item: { id: it.id, category: it.category, name: it.name, saleUnit: it.sale_unit, price: it.price, vat: it.vat_rate, code: it.external_code, source: it.source, active: !!it.active },
    categories: CATEGORIES,
    prices: prices.map((p) => ({ price: p.price, validFrom: p.valid_from, source: p.source, by: p.by_name })),
    links: links.map((l) => ({ key: l.product_key, packQty: l.pack_qty })),
    purchases: purchases.slice(0, 50),
  });
});

// ---------------- Párosítás ----------------

async function unpairedCount(env: Env, unitId: string): Promise<number> {
  const keys = (
    await env.DB.prepare(
      `SELECT p.product_key, MAX(p.product) AS product, MAX(p.is_deposit) AS dep, MAX(p.quantity) AS q, MAX(p.net_unit_price) AS price, MAX(p.net_amount) AS amt
       FROM purchase_lines p LEFT JOIN purchase_links l ON l.unit_id = p.unit_id AND l.product_key = p.product_key
       WHERE p.unit_id = ? AND l.product_key IS NULL AND p.is_deposit = 0 AND p.is_credit_note = 0 AND p.quantity > 0
       GROUP BY p.product_key`,
    )
      .bind(unitId)
      .all<{ product_key: string; product: string; dep: number; q: number; price: number; amt: number }>()
  ).results;
  return keys.filter((k) => usableLine({ product: k.product, quantity: k.q, net_unit_price: k.price, net_amount: k.amt } as PurchaseLine)).length;
}

/** Párosítatlan számlatételek (normalizált név szerint), javaslattal: melyik menütétel, hány eladási egység. */
marginApi.get("/pairing", async (c) => {
  const a = c.get("actor");
  const items = (await c.env.DB.prepare(`SELECT id, name, category, sale_unit FROM sale_items WHERE unit_id = ? AND active = 1 AND ${MARGIN_CATS} ORDER BY name`).bind(a.unit.id).all<ItemRow>()).results;
  const lines = (
    await c.env.DB.prepare(
      `SELECT p.* FROM purchase_lines p LEFT JOIN purchase_links l ON l.unit_id = p.unit_id AND l.product_key = p.product_key
       WHERE p.unit_id = ? AND l.product_key IS NULL ORDER BY p.issue_date DESC`,
    )
      .bind(a.unit.id)
      .all<LineRow>()
  ).results;
  const groups = new Map<string, { key: string; product: string; supplier: string; unit: string | null; lastDate: string; lastPrice: number; count: number }>();
  for (const l of lines) {
    if (!usableLine(l as unknown as PurchaseLine)) continue;
    const g = groups.get(l.product_key);
    if (g) g.count++;
    else groups.set(l.product_key, { key: l.product_key, product: l.product, supplier: l.supplier, unit: l.unit, lastDate: l.issue_date, lastPrice: round2(effectiveUnitPrice(l)), count: 1 });
  }
  const linked = (await c.env.DB.prepare("SELECT sale_item_id FROM purchase_links WHERE unit_id = ? AND sale_item_id IS NOT NULL").bind(a.unit.id).all<{ sale_item_id: string }>()).results;
  const linkedSet = new Set(linked.map((l) => l.sale_item_id));
  const out = [...groups.values()].map((g) => {
    const sug = suggest(g.product, g.unit, items, 3);
    return { ...g, suggestions: sug, best: sug[0] && sug[0].score >= 0.8 ? sug[0] : null };
  });
  out.sort((x, y) => (y.suggestions[0]?.score ?? 0) - (x.suggestions[0]?.score ?? 0) || y.lastDate.localeCompare(x.lastDate));
  return c.json({
    groups: out,
    items: items.map((i) => ({ id: i.id, name: i.name, category: i.category, saleUnit: i.sale_unit, paired: linkedSet.has(i.id) })),
    unpairedItems: items.filter((i) => !linkedSet.has(i.id)).length,
    categories: CATEGORIES,
  });
});

/**
 * Párosítás mentése: egy számlatétel (kulcs) menütételei, kiszereléssel. A kulcs korábbi párosítása lecserélődik.
 * { key, targets: [{ saleItemId, packQty }] } vagy { key, ignored: true } (nem menütétel). Többet is lehet egyszerre (links tömb).
 */
marginApi.post("/links", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ links: { key: string; targets?: { saleItemId: string; packQty?: number }[]; ignored?: boolean }[] }>(c);
  const list = Array.isArray(body.links) ? body.links.slice(0, 1000) : [];
  if (!list.length) return c.json({ error: "Nincs mentendő párosítás." }, 400);
  const ids = new Set((await c.env.DB.prepare("SELECT id FROM sale_items WHERE unit_id = ?").bind(a.unit.id).all<{ id: string }>()).results.map((r) => r.id));
  const stmts: D1PreparedStatement[] = [];
  for (const l of list) {
    if (typeof l.key !== "string" || !l.key.trim()) return c.json({ error: "Hiányzó számlatétel." }, 400);
    const key = productKey(l.key);
    const ignored = !!l.ignored;
    const targets = ignored ? [] : Array.isArray(l.targets) ? l.targets.slice(0, 10) : [];
    if (!ignored && !targets.length) return c.json({ error: "Válassz menütételt, vagy jelöld: nem menütétel." }, 400);
    for (const t of targets) {
      if (!t || !ids.has(t.saleItemId)) return c.json({ error: "Ismeretlen menütétel." }, 400);
      const pack = Number(t.packQty ?? 1);
      if (!Number.isFinite(pack) || pack <= 0 || pack > 10000) return c.json({ error: "A kiszerelés (hány eladási egység) 0-nál nagyobb szám legyen." }, 400);
    }
    stmts.push(c.env.DB.prepare("DELETE FROM purchase_links WHERE unit_id = ? AND product_key = ?").bind(a.unit.id, key));
    if (ignored) {
      stmts.push(c.env.DB.prepare("INSERT INTO purchase_links (unit_id, product_key, sale_item_id, pack_qty, ignored, created_by) VALUES (?, ?, NULL, 1, 1, ?)").bind(a.unit.id, key, a.user.id));
    }
    const seen = new Set<string>();
    for (const t of targets) {
      if (seen.has(t.saleItemId)) continue;
      seen.add(t.saleItemId);
      const pack = Math.round(Number(t.packQty ?? 1) * 10000) / 10000;
      stmts.push(
        c.env.DB.prepare("INSERT INTO purchase_links (unit_id, product_key, sale_item_id, pack_qty, ignored, created_by) VALUES (?, ?, ?, ?, 0, ?)").bind(a.unit.id, key, t.saleItemId, pack, a.user.id),
      );
    }
    stmts.push(
      changeStmt(c.env, {
        unitId: a.unit.id,
        userId: a.user.id,
        action: ignored ? "ignore" : "link",
        entity: "purchase_links",
        entityId: key,
        newValue: ignored ? "nem menütétel" : targets.map((t) => ({ tetel: t.saleItemId, kiszereles: t.packQty ?? 1 })),
      }),
    );
  }
  for (let i = 0; i < stmts.length; i += 90) await c.env.DB.batch(stmts.slice(i, i + 90));
  return c.json({ ok: true, saved: list.length });
});

/** Párosítás törlése (egy menütételtől, vagy a kulcs összes párosítása): a számlatétel újra a párosítandók közé kerülhet. */
marginApi.post("/links/remove", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ key: string; saleItemId?: string }>(c);
  if (typeof body.key !== "string") return c.json({ error: "Hiányzó számlatétel." }, 400);
  const key = productKey(body.key);
  await c.env.DB.batch([
    body.saleItemId
      ? c.env.DB.prepare("DELETE FROM purchase_links WHERE unit_id = ? AND product_key = ? AND sale_item_id = ?").bind(a.unit.id, key, body.saleItemId)
      : c.env.DB.prepare("DELETE FROM purchase_links WHERE unit_id = ? AND product_key = ?").bind(a.unit.id, key),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "unlink", entity: "purchase_links", entityId: key, oldValue: body.saleItemId ?? "mind" }),
  ]);
  return c.json({ ok: true });
});

/** Elrejtett („nem menütétel”) számlatételek, visszaállításhoz. */
marginApi.get("/ignored", async (c) => {
  const a = c.get("actor");
  const r = (
    await c.env.DB.prepare(
      `SELECT l.product_key, MAX(p.product) AS product, MAX(p.supplier) AS supplier, MAX(p.issue_date) AS last FROM purchase_links l
       LEFT JOIN purchase_lines p ON p.unit_id = l.unit_id AND p.product_key = l.product_key
       WHERE l.unit_id = ? AND l.ignored = 1 GROUP BY l.product_key ORDER BY l.product_key`,
    )
      .bind(a.unit.id)
      .all<{ product_key: string; product: string | null; supplier: string | null; last: string | null }>()
  ).results;
  return c.json({ items: r.map((x) => ({ key: x.product_key, product: x.product ?? x.product_key, supplier: x.supplier, last: x.last })) });
});

// ---------------- Párosítás utólagos javítása ----------------

interface KeyGroup {
  key: string;
  product: string;
  supplier: string;
  suppliers: string[];
  unit: string | null;
  lastDate: string;
  lastPrice: number;
  vat: number | null;
  count: number;
}

/** Számlatételek (normalizált név) összesítve: utolsó számla, ára, beszállítók; csak árhoz használható sorokból. */
async function keyGroups(env: Env, unitId: string): Promise<Map<string, KeyGroup>> {
  const lines = (
    await env.DB.prepare("SELECT * FROM purchase_lines WHERE unit_id = ? ORDER BY issue_date DESC, invoice_number DESC, line_no").bind(unitId).all<LineRow>()
  ).results;
  const groups = new Map<string, KeyGroup>();
  for (const l of lines) {
    if (!usableLine(l as unknown as PurchaseLine)) continue;
    const g = groups.get(l.product_key);
    if (g) {
      g.count++;
      if (!g.suppliers.includes(l.supplier)) g.suppliers.push(l.supplier);
    } else
      groups.set(l.product_key, {
        key: l.product_key,
        product: l.product,
        supplier: l.supplier,
        suppliers: [l.supplier],
        unit: l.unit,
        lastDate: l.issue_date,
        lastPrice: round2(effectiveUnitPrice(l)),
        vat: l.vat_rate ?? null,
        count: 1,
      });
  }
  return groups;
}

/**
 * Egy menütétel lehetséges beszerzési forrásai az összes beszállító számláiból: a már párosítottak és a hasonló nevűek,
 * egységárral és az abból adódó árréssel. Ebből lehet utólag pontosítani, másik beszállítót hozzáadni vagy leválasztani.
 */
marginApi.get("/items/:id/candidates", async (c) => {
  const a = c.get("actor");
  const it = await c.env.DB.prepare("SELECT * FROM sale_items WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ItemRow>();
  if (!it) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const groups = await keyGroups(c.env, a.unit.id);
  const links = (
    await c.env.DB.prepare(
      "SELECT l.product_key, l.sale_item_id, l.pack_qty, l.ignored, i.name FROM purchase_links l LEFT JOIN sale_items i ON i.id = l.sale_item_id WHERE l.unit_id = ?",
    )
      .bind(a.unit.id)
      .all<LinkRow & { name: string | null }>()
  ).results;
  const byKey = new Map<string, (LinkRow & { name: string | null })[]>();
  for (const l of links) byKey.set(l.product_key, [...(byKey.get(l.product_key) ?? []), l]);
  const ts = await thresholdSetting(c.env, a.unit.id);
  const t = thresholdsFor(ts, it.category);
  const lite = [{ id: it.id, name: it.name, category: it.category, sale_unit: it.sale_unit }];
  const out = [];
  for (const g of groups.values()) {
    const ls = byKey.get(g.key) ?? [];
    const here = ls.find((l) => l.sale_item_id === it.id);
    const sug = suggest(g.product, g.unit, lite, 1)[0];
    const score = sug?.score ?? 0;
    if (!here && score < 0.3) continue;
    const pack = here ? here.pack_qty : (sug?.packQty ?? 1);
    const unitCost = pack > 0 ? round2(g.lastPrice / pack) : g.lastPrice;
    const m = it.price ? grossMargin(it.price, it.vat_rate, unitCost, g.vat) : null;
    out.push({
      key: g.key,
      product: g.product,
      supplier: g.supplier,
      suppliers: g.suppliers,
      unit: g.unit,
      lastDate: g.lastDate,
      lastPrice: g.lastPrice,
      vat: g.vat,
      grossLastPrice: grossCost(g.lastPrice, g.vat),
      count: g.count,
      score,
      linked: !!here,
      packQty: pack,
      suggestedPack: sug?.packQty ?? 1,
      unitCost,
      grossCost: grossCost(unitCost, g.vat),
      margin: m ? { ...m, level: level(m.pct, t) } : null,
      ignored: ls.some((l) => l.ignored),
      otherItems: ls.filter((l) => l.sale_item_id && l.sale_item_id !== it.id).map((l) => ({ id: l.sale_item_id, name: l.name })),
    });
  }
  out.sort((x, y) => Number(y.linked) - Number(x.linked) || y.score - x.score || y.lastDate.localeCompare(x.lastDate));
  return c.json({ item: { id: it.id, name: it.name, price: it.price, vat: it.vat_rate, saleUnit: it.sale_unit }, candidates: out.slice(0, 60) });
});

/** Egy számlatétel egy menütételhez kötése vagy a szorzó javítása, a számlatétel többi párosítását meghagyva. */
marginApi.post("/links/set", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ key: string; saleItemId: string; packQty?: number }>(c);
  if (typeof b.key !== "string" || !b.key.trim()) return c.json({ error: "Hiányzó számlatétel." }, 400);
  const it = await c.env.DB.prepare("SELECT id FROM sale_items WHERE id = ? AND unit_id = ?").bind(b.saleItemId, a.unit.id).first<{ id: string }>();
  if (!it) return c.json({ error: "Ismeretlen menütétel." }, 400);
  const pack = Number(b.packQty ?? 1);
  if (!Number.isFinite(pack) || pack <= 0 || pack > 10000) return c.json({ error: "A kiszerelés (hány eladási egység) 0-nál nagyobb szám legyen." }, 400);
  const key = productKey(b.key);
  const old = await c.env.DB.prepare("SELECT pack_qty FROM purchase_links WHERE unit_id = ? AND product_key = ? AND sale_item_id = ?")
    .bind(a.unit.id, key, it.id)
    .first<{ pack_qty: number }>();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM purchase_links WHERE unit_id = ? AND product_key = ? AND (ignored = 1 OR sale_item_id = ?)").bind(a.unit.id, key, it.id),
    c.env.DB.prepare("INSERT INTO purchase_links (unit_id, product_key, sale_item_id, pack_qty, ignored, created_by) VALUES (?, ?, ?, ?, 0, ?)").bind(
      a.unit.id,
      key,
      it.id,
      Math.round(pack * 10000) / 10000,
      a.user.id,
    ),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: old ? "update" : "link",
      entity: "purchase_links",
      entityId: key,
      field: it.id,
      oldValue: old ? old.pack_qty : null,
      newValue: pack,
    }),
  ]);
  return c.json({ ok: true });
});

/** Már párosított számlatételek a menütételeikkel, alternatív javaslatokkal: utólagos javításhoz. */
marginApi.get("/paired", async (c) => {
  const a = c.get("actor");
  const items = (await c.env.DB.prepare(`SELECT id, name, category, sale_unit FROM sale_items WHERE unit_id = ? AND active = 1 AND ${MARGIN_CATS} ORDER BY name`).bind(a.unit.id).all<ItemRow>()).results;
  const names = new Map(items.map((i) => [i.id, i.name]));
  const links = (
    await c.env.DB.prepare("SELECT product_key, sale_item_id, pack_qty FROM purchase_links WHERE unit_id = ? AND sale_item_id IS NOT NULL").bind(a.unit.id).all<LinkRow>()
  ).results;
  const groups = await keyGroups(c.env, a.unit.id);
  const byKey = new Map<string, { saleItemId: string; name: string; packQty: number }[]>();
  for (const l of links) byKey.set(l.product_key, [...(byKey.get(l.product_key) ?? []), { saleItemId: l.sale_item_id!, name: names.get(l.sale_item_id!) ?? "(inaktív tétel)", packQty: l.pack_qty }]);
  const out = [...byKey.entries()].map(([key, targets]) => {
    const g = groups.get(key);
    const product = g?.product ?? key;
    const sug = suggest(product, g?.unit ?? null, items, 4).filter((s) => !targets.some((t) => t.saleItemId === s.itemId));
    return {
      key,
      product,
      supplier: g?.supplier ?? "",
      suppliers: g?.suppliers ?? [],
      unit: g?.unit ?? null,
      lastDate: g?.lastDate ?? null,
      lastPrice: g?.lastPrice ?? null,
      count: g?.count ?? 0,
      targets,
      suggestions: sug.slice(0, 3),
    };
  });
  out.sort((x, y) => x.product.localeCompare(y.product, "hu"));
  return c.json({ groups: out, items: items.map((i) => ({ id: i.id, name: i.name, category: i.category })), categories: CATEGORIES });
});

// ---------------- Beállítás ----------------

marginApi.put("/settings", async (c) => {
  const a = c.get("actor");
  const b = (await readJson<ThresholdSetting>(c)) as ThresholdSetting;
  const cats = b.kategoriak;
  if (!validThresholds({ piros: b.piros, sarga: b.sarga })) return c.json({ error: "A piros küszöb legyen kisebb vagy egyenlő a sárgánál (0–100 %)." }, 400);
  const kat: ThresholdSetting["kategoriak"] = {};
  for (const k of CATEGORY_KEYS) {
    const t = cats?.[k];
    if (t === undefined || t === null) continue;
    if (!validThresholds(t)) return c.json({ error: `Hibás küszöb: ${CATEGORIES[k]}.` }, 400);
    kat[k] = { piros: Number(t.piros), sarga: Number(t.sarga) };
  }
  const value: ThresholdSetting = { piros: Number(b.piros), sarga: Number(b.sarga), kategoriak: kat };
  const old = await thresholdSetting(c.env, a.unit.id);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO settings (unit_id, key, value) VALUES (?, 'arres_kuszob', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value",
    ).bind(a.unit.id, JSON.stringify(value)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "settings", entityId: "arres_kuszob", oldValue: old, newValue: value }),
  ]);
  return c.json({ ok: true });
});

// ---------------- A kasszának: változások követése ----------------

/** Menütételek és árváltozások egy időpont óta (a későbbi kasszamodul ebből frissíti a saját törzsét). */
marginApi.get("/changes", async (c) => {
  const a = c.get("actor");
  const since = c.req.query("since") ?? "1970-01-01T00:00:00Z";
  const items = (
    await c.env.DB.prepare("SELECT * FROM sale_items WHERE unit_id = ? AND COALESCE(updated_at, created_at) > ? ORDER BY name").bind(a.unit.id, since).all<ItemRow>()
  ).results;
  const prices = (
    await c.env.DB.prepare(
      "SELECT p.* FROM sale_item_prices p JOIN sale_items i ON i.id = p.item_id WHERE i.unit_id = ? AND p.created_at > ? ORDER BY p.created_at",
    )
      .bind(a.unit.id, since)
      .all<{ item_id: string; price: number; valid_from: string; source: string; created_at: string }>()
  ).results;
  return c.json({
    now: new Date().toISOString(),
    items: items.map((i) => ({ id: i.id, category: i.category, name: i.name, saleUnit: i.sale_unit, price: i.price, vat: i.vat_rate, code: i.external_code, active: !!i.active })),
    prices: prices.map((p) => ({ itemId: p.item_id, price: p.price, validFrom: p.valid_from, source: p.source, at: p.created_at })),
  });
});

