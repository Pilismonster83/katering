// Selejtezési jegyzőkönyv: rögzítés (pultos, szakács), hitelesítés (admin), PDF, e-mail a könyvelésnek.
// Árat nem rögzítünk: a tételek értékét a könyvelés adja (MTB One).
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { localParts } from "../time";
import { SCRAP_METHODS, loadFonts, loadScrap, mailConfigured, scrapMailBody, scrapPdf, sendMail, type ScrapRow, type ScrapView } from "../scrap";

export const scrap = new Hono<AppEnv>();

interface ItemIn {
  product?: string;
  quantity?: number | string;
  unit?: string;
}

function parseItems(items: unknown): { product: string; quantity: number; unit: string }[] {
  if (!Array.isArray(items) || !items.length) throw new Error("Adj meg legalább egy terméket.");
  if (items.length > 60) throw new Error("Legfeljebb 60 tétel lehet egy jegyzőkönyvben.");
  return (items as ItemIn[]).map((i, n) => {
    const product = String(i.product ?? "").trim();
    const quantity = typeof i.quantity === "string" ? Number(i.quantity.replace(",", ".")) : Number(i.quantity);
    const unit = String(i.unit ?? "").trim();
    if (!product) throw new Error(`${n + 1}. tétel: add meg a terméket.`);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) throw new Error(`${n + 1}. tétel (${product}): hibás mennyiség.`);
    if (!unit) throw new Error(`${n + 1}. tétel (${product}): add meg a mértékegységet.`);
    return { product: product.slice(0, 200), quantity: Math.round(quantity * 1000) / 1000, unit: unit.slice(0, 20) };
  });
}

function itemStmts(env: Env, reportId: string, items: ReturnType<typeof parseItems>) {
  return items.map((i, n) =>
    env.DB.prepare("INSERT INTO scrap_items (id, report_id, sort, product, quantity, unit) VALUES (?, ?, ?, ?, ?, ?)").bind(
      crypto.randomUUID(),
      reportId,
      (n + 1) * 10,
      i.product,
      i.quantity,
      i.unit,
    ),
  );
}

/** Ki láthatja: vezető vagy a rögzítő. */
function canSee(a: Actor, r: ScrapRow) {
  return isLeader(a) || r.created_by === a.user.id;
}

async function setting<T>(env: Env, unitId: string, key: string, fallback: T): Promise<T> {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE unit_id = ? AND key = ?").bind(unitId, key).first<{ value: string }>();
  try {
    return r ? (JSON.parse(r.value) as T) : fallback;
  } catch {
    return fallback;
  }
}

scrap.get("/meta", (c) => c.json({ methods: SCRAP_METHODS, units: ["kg", "dkg", "g", "l", "dl", "db", "adag", "csomag", "üveg", "hordó"] }));

scrap.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["s.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (q.status === "nyitott" || q.status === "lezart") {
    where.push("s.status = ?");
    args.push(q.status);
  }
  if (q.from) {
    where.push("s.occurred_at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("s.occurred_at < ?");
    args.push(q.to);
  }
  if (!isLeader(a)) {
    where.push("s.created_by = ?");
    args.push(a.user.id);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.number, s.status, s.occurred_at, s.reason, s.location, s.mail_status, s.created_by, s.closed_at,
            u.display_name AS created_by_name, k.display_name AS closed_by_name,
            (SELECT COUNT(*) FROM scrap_items i WHERE i.report_id = s.id) AS item_count
     FROM scrap_reports s JOIN users u ON u.id = s.created_by LEFT JOIN users k ON k.id = s.closed_by
     WHERE ${where.join(" AND ")} ORDER BY s.status = 'lezart', s.occurred_at DESC LIMIT 300`,
  )
    .bind(...args)
    .all();
  return c.json(results);
});

/** Hitelesítésre váró jegyzőkönyvek (csak adminnak, a Mai teendőim oldalra). */
scrap.get("/pending", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json([]);
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.occurred_at, s.reason, u.display_name AS created_by_name
     FROM scrap_reports s JOIN users u ON u.id = s.created_by
     WHERE s.unit_id = ? AND s.status = 'nyitott' ORDER BY s.created_at`,
  )
    .bind(a.unit.id)
    .all();
  return c.json(results);
});

scrap.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ deviationId: string; occurredAt: string; location: string; reason: string; method: string; note: string; items: ItemIn[] }>(c);
  const reason = (b.reason ?? "").trim();
  const method = (b.method ?? "").trim();
  if (!reason) return c.json({ error: "Add meg a selejtezés okát." }, 400);
  if (!method) return c.json({ error: "Add meg a megsemmisítés módját." }, 400);
  let items;
  try {
    items = parseItems(b.items);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  let deviationId: string | null = null;
  if (b.deviationId) {
    const d = await c.env.DB.prepare("SELECT id FROM deviations WHERE id = ? AND unit_id = ?").bind(b.deviationId, a.unit.id).first();
    if (!d) return c.json({ error: "Nincs ilyen eltérés." }, 404);
    deviationId = b.deviationId;
  }
  let occurred = new Date();
  if (b.occurredAt) {
    const t = new Date(b.occurredAt);
    if (!Number.isNaN(t.getTime()) && t <= new Date() && Date.now() - t.getTime() < 7 * 864e5) occurred = t;
  }
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO scrap_reports (id, unit_id, deviation_id, occurred_at, location, reason, method, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, deviationId, occurred.toISOString(), b.location?.trim() || null, reason.slice(0, 500), method.slice(0, 200), b.note?.trim() || null, a.user.id),
    ...itemStmts(c.env, id, items),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "scrap_report", entityId: id, newValue: { reason, items } }),
  ]);
  return c.json((await loadScrap(c.env, a.unit.id, id))!.view, 201);
});

scrap.get("/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r || !canSee(a, r.row)) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  return c.json({ ...r.view, mailConfigured: mailConfigured(c.env) });
});

/** Tartalom módosítása a hitelesítés előtt (a rögzítő vagy admin). */
scrap.patch("/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r || !canSee(a, r.row)) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  if (r.row.created_by !== a.user.id && !isAdmin(a)) return c.json({ error: "Csak a rögzítő vagy admin módosíthatja." }, 403);
  if (r.row.status !== "nyitott") return c.json({ error: "Hitelesített jegyzőkönyv nem módosítható." }, 409);
  const b = await readJson<{ location: string; reason: string; method: string; note: string; items: ItemIn[] }>(c);
  const reason = (b.reason ?? r.row.reason).trim();
  const method = (b.method ?? r.row.method).trim();
  if (!reason || !method) return c.json({ error: "Az ok és a megsemmisítés módja kötelező." }, 400);
  let items;
  try {
    items = b.items !== undefined ? parseItems(b.items) : null;
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE scrap_reports SET location = ?, reason = ?, method = ?, note = ? WHERE id = ?").bind(
      b.location !== undefined ? b.location.trim() || null : r.row.location,
      reason,
      method,
      b.note !== undefined ? b.note.trim() || null : r.row.note,
      r.row.id,
    ),
    ...(items ? [c.env.DB.prepare("DELETE FROM scrap_items WHERE report_id = ?").bind(r.row.id), ...itemStmts(c.env, r.row.id, items)] : []),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "update",
      entity: "scrap_report",
      entityId: r.row.id,
      oldValue: { reason: r.row.reason, method: r.row.method, items: r.view.items.map(({ product, quantity, unit }) => ({ product, quantity, unit })) },
      newValue: { reason, method, items },
    }),
  ]);
  return c.json((await loadScrap(c.env, a.unit.id, r.row.id))!.view);
});

async function deliver(env: Env, a: Actor, view: ScrapView): Promise<{ status: ScrapRow["mail_status"]; to: string[]; error: string | null }> {
  const to = await setting<string[]>(env, a.unit.id, "selejt_jkv_cimzettek", []);
  const from = await setting<string>(env, a.unit.id, "selejt_jkv_felado", "");
  let status: ScrapRow["mail_status"] = "elkuldve";
  let error: string | null = null;
  if (!mailConfigured(env) || !from || !to.length) {
    status = "nincs_beallitva";
    error = !to.length ? "Nincs címzett a Beállításokban." : "Az e-mail küldés nincs beállítva ezen a példányon.";
  } else {
    try {
      const pdf = await scrapPdf(view, a.unit, await loadFonts(env));
      await sendMail(env, {
        from,
        to,
        subject: `Selejtezési jegyzőkönyv ${view.number} – ${a.unit.name}`,
        html: scrapMailBody(view, a.unit),
        attachment: { name: `selejtezesi-jegyzokonyv-${view.number}.pdf`, bytes: pdf },
      });
    } catch (e) {
      status = "hiba";
      error = (e as Error).message.slice(0, 500);
    }
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE scrap_reports SET mail_status = ?, mail_at = ?, mail_to = ?, mail_error = ? WHERE id = ?").bind(status, now, JSON.stringify(to), error, view.id),
    changeStmt(env, { unitId: a.unit.id, userId: a.user.id, action: "mail", entity: "scrap_report", entityId: view.id, newValue: { status, to, error } }),
  ]);
  return { status, to, error };
}

/** Hitelesítés (admin: üzletvezető vagy ügyvezető): sorszámot kap, majd e-mailben megy a könyvelésnek. */
scrap.post("/:id/close", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Selejtezési jegyzőkönyvet csak admin hitelesíthet." }, 403);
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  if (r.row.status !== "nyitott") return c.json({ error: "Már hitelesítve van." }, 409);
  const year = localParts(new Date(), a.unit.timezone).day.slice(0, 4);
  const last = await c.env.DB.prepare("SELECT number FROM scrap_reports WHERE unit_id = ? AND number LIKE ? ORDER BY number DESC LIMIT 1")
    .bind(a.unit.id, `SJ-${year}-%`)
    .first<{ number: string }>();
  const number = `SJ-${year}-${String((last ? Number(last.number.slice(8)) : 0) + 1).padStart(3, "0")}`;
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE scrap_reports SET status = 'lezart', number = ?, closed_by = ?, closed_at = ? WHERE id = ? AND status = 'nyitott'").bind(
      number,
      a.user.id,
      now,
      r.row.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "approve", entity: "scrap_report", entityId: r.row.id, newValue: { number } }),
  ]);
  const closed = (await loadScrap(c.env, a.unit.id, r.row.id))!;
  const mail = await deliver(c.env, a, closed.view);
  return c.json({ ...(await loadScrap(c.env, a.unit.id, r.row.id))!.view, mailResult: mail, mailConfigured: mailConfigured(c.env) });
});

/** Újraküldés (admin), hitelesített jegyzőkönyvnél. */
scrap.post("/:id/send", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  if (r.row.status !== "lezart") return c.json({ error: "Csak hitelesített jegyzőkönyv küldhető." }, 409);
  const mail = await deliver(c.env, a, r.view);
  return c.json({ ...(await loadScrap(c.env, a.unit.id, r.row.id))!.view, mailResult: mail, mailConfigured: mailConfigured(c.env) });
});

/** Törlés a hitelesítés előtt (a rögzítő vagy admin), például téves rögzítésnél. */
scrap.delete("/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r || !canSee(a, r.row)) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  if (r.row.created_by !== a.user.id && !isAdmin(a)) return c.json({ error: "Csak a rögzítő vagy admin törölheti." }, 403);
  if (r.row.status !== "nyitott") return c.json({ error: "Hitelesített jegyzőkönyv nem törölhető." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM scrap_items WHERE report_id = ?").bind(r.row.id),
    c.env.DB.prepare("DELETE FROM scrap_reports WHERE id = ?").bind(r.row.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "scrap_report", entityId: r.row.id, oldValue: { reason: r.row.reason, items: r.view.items } }),
  ]);
  return c.json({ ok: true });
});

/** PDF: hitelesített jegyzőkönyvnél a végleges, előtte „TERVEZET” felirattal. */
scrap.get("/:id/pdf", async (c) => {
  const a = c.get("actor");
  const r = await loadScrap(c.env, a.unit.id, c.req.param("id"));
  if (!r || !canSee(a, r.row)) return c.json({ error: "Nincs ilyen jegyzőkönyv." }, 404);
  const pdf = await scrapPdf(r.view, a.unit, await loadFonts(c.env));
  const name = r.view.number ? `selejtezesi-jegyzokonyv-${r.view.number}.pdf` : "selejtezesi-jegyzokonyv-tervezet.pdf";
  return new Response(pdf as unknown as BodyInit, {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, no-store" },
  });
});
