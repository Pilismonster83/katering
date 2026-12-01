// 11. ütem: további egységek (1. fejezet: „további egység felvétele ne igényeljen átírást”).
// Új egység felvétele a szuperadminnak, a törzsadatok átmásolásával egy meglévő egységből; meglévő dolgozó hozzáadása egységhez.
import { Hono } from "hono";
import type { AppEnv, Env } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";

export const units = new Hono<AppEnv>();

/** Mit lehet átmásolni. A berendezések (fizikai eszközök) és az étlap egységenként mások, az étlap csak kérésre jön. */
export const COPY_PARTS = {
  listak: "Ellenőrző listák (nyitás, zárás, takarítás…)",
  beallitasok: "Beállítások (időzítések, emlékeztetők)",
  tudastar: "Tudástár: szabály- és helyzetkártyák (tervezetként, a vezetőség hagyja jóvá)",
  hatosagok: "Hatósági listák",
  sablonok: "Rendezvény-sablonok",
  etlap: "Étlap és allergének",
} as const;
export type CopyPart = keyof typeof COPY_PARTS;

/** Az egység azonosítója a névből: ékezet nélkül, kisbetűvel, kötőjellel. */
export function unitSlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** Törzsadatok másolása: az új azonosító `<új egység>~<régi azonosító>`, így a hivatkozások (lista → tétel) egyszerűen követhetők. */
export function copyStatements(env: Env, from: string, to: string, parts: CopyPart[]): D1PreparedStatement[] {
  const p = `${to}~`;
  const q = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args);
  const out: D1PreparedStatement[] = [];
  if (parts.includes("beallitasok"))
    out.push(q("INSERT INTO settings (unit_id, key, value) SELECT ?, key, value FROM settings WHERE unit_id = ? AND key NOT LIKE 'selejt_jkv_%'", to, from));
  if (parts.includes("listak"))
    out.push(
      q(
        `INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort, active)
         SELECT ? || id, ?, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort, active FROM checklists WHERE unit_id = ?`,
        p,
        to,
        from,
      ),
      q(
        `INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link, active)
         SELECT ? || i.id, ? || i.checklist_id, i.text, i.sort, i.weekdays, i.link, i.active FROM checklist_items i JOIN checklists l ON l.id = i.checklist_id WHERE l.unit_id = ?`,
        p,
        p,
        from,
      ),
    );
  if (parts.includes("tudastar"))
    out.push(
      q(
        `INSERT INTO knowledge_cards (id, unit_id, kind, title, body, steps, donts, notify, phones, incident, tags, log_kinds, source, status, active, sort)
         SELECT ? || id, ?, kind, title, body, steps, donts, notify, phones, incident, tags, log_kinds, source, 'tervezet', active, sort FROM knowledge_cards WHERE unit_id = ? AND active = 1`,
        p,
        to,
        from,
      ),
    );
  if (parts.includes("hatosagok"))
    out.push(
      q("INSERT INTO authorities (id, unit_id, name, sort, active) SELECT ? || id, ?, name, sort, active FROM authorities WHERE unit_id = ?", p, to, from),
      q(
        `INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort, active)
         SELECT ? || i.id, ? || i.authority_id, i.text, i.link, i.doc_kind, i.sort, i.active FROM authority_items i JOIN authorities a ON a.id = i.authority_id WHERE a.unit_id = ?`,
        p,
        p,
        from,
      ),
    );
  if (parts.includes("sablonok"))
    out.push(
      q("INSERT INTO event_templates (id, unit_id, kind, name, jelleg, active, sort) SELECT ? || id, ?, kind, name, jelleg, active, sort FROM event_templates WHERE unit_id = ?", p, to, from),
      q(
        `INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, notes, active, sort)
         SELECT ? || i.id, ? || i.template_id, i.phase, i.kind, i.text, i.qty, i.unit, i.price, i.food_only, i.source, i.notes, i.active, i.sort
         FROM event_template_items i JOIN event_templates t ON t.id = i.template_id WHERE t.unit_id = ?`,
        p,
        p,
        from,
      ),
    );
  if (parts.includes("etlap"))
    out.push(
      q(
        `INSERT INTO dishes (id, unit_id, kind, menu_group, name, price, allergens, allergen_note, prep_mode, prep_note, special, description, origin, taste, serving, faq, is_new, ack_required, active, sort)
         SELECT ? || id, ?, kind, menu_group, name, price, allergens, allergen_note, prep_mode, prep_note, special, description, origin, taste, serving, faq, 0, 0, active, sort FROM dishes WHERE unit_id = ? AND active = 1`,
        p,
        to,
        from,
      ),
    );
  return out;
}

units.get("/", async (c) => {
  const a = c.get("actor");
  if (!a.isSuperadmin) return c.json({ error: "Egységet a szuperadmin kezel." }, 403);
  const rows = (
    await c.env.DB.prepare(
      `SELECT u.id, u.name, u.company, u.address, u.created_at, (SELECT COUNT(*) FROM memberships m JOIN users x ON x.id = m.user_id WHERE m.unit_id = u.id AND x.active = 1) AS people,
       (SELECT COUNT(*) FROM equipment e WHERE e.unit_id = u.id AND e.active = 1) AS equipment FROM units u ORDER BY u.created_at`,
    ).all<{ id: string; name: string; company: string | null; address: string | null; created_at: string; people: number; equipment: number }>()
  ).results;
  return c.json({ items: rows, parts: COPY_PARTS, current: a.unit.id });
});

units.post("/", async (c) => {
  const a = c.get("actor");
  if (!a.isSuperadmin) return c.json({ error: "Egységet a szuperadmin vehet fel." }, 403);
  const b = await readJson<{ name: string; company: string; address: string; copyFrom: string; parts: string[] }>(c);
  const name = (b.name ?? "").trim().slice(0, 120);
  if (!name) return c.json({ error: "Az egység neve kötelező." }, 400);
  const id = unitSlug(name);
  if (id.length < 2) return c.json({ error: "Adj meg hosszabb nevet." }, 400);
  if (await c.env.DB.prepare("SELECT 1 FROM units WHERE id = ?").bind(id).first()) return c.json({ error: "Ilyen nevű egység már van." }, 409);
  const from = b.copyFrom ? await c.env.DB.prepare("SELECT * FROM units WHERE id = ?").bind(b.copyFrom).first<{ id: string; opening_hours: string; timezone: string }>() : null;
  if (b.copyFrom && !from) return c.json({ error: "Nincs ilyen forrásegység." }, 400);
  const parts = (Array.isArray(b.parts) ? b.parts : []).filter((x): x is CopyPart => x in COPY_PARTS);
  const closedWeek = JSON.stringify(Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), null])));
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO units (id, name, company, address, timezone, opening_hours) VALUES (?, ?, ?, ?, ?, ?)").bind(
      id,
      name,
      (b.company ?? "").trim() || null,
      (b.address ?? "").trim() || null,
      from?.timezone ?? "Europe/Budapest",
      from?.opening_hours ?? closedWeek,
    ),
    // A felvevő szuperadmin az új egység adminja is (így látja a Mai teendőim és a beosztás szerinti értesítéseket).
    c.env.DB.prepare("INSERT INTO memberships (user_id, unit_id, leader_role) VALUES (?, ?, 'admin')").bind(a.user.id, id),
    ...(from ? copyStatements(c.env, from.id, id, parts) : []),
    changeStmt(c.env, { unitId: id, userId: a.user.id, action: "create", entity: "unit", entityId: id, newValue: { name, copyFrom: from?.id ?? null, parts } }),
  ]);
  return c.json({ id }, 201);
});

/** Meglévő dolgozók, akik nem tagjai az aktuális egységnek: szuperadminnál mindenki, adminnál az általa vezetett egységek dolgozói. */
units.get("/candidates", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const rows = (
    await c.env.DB.prepare(
      `SELECT DISTINCT u.id, u.display_name, (SELECT group_concat(n.name, ', ') FROM memberships mm JOIN units n ON n.id = mm.unit_id WHERE mm.user_id = u.id) AS unit_names
       FROM users u JOIN memberships m ON m.user_id = u.id
       WHERE u.active = 1 AND u.is_superadmin = 0 AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.user_id = u.id AND x.unit_id = ?)
         AND (? = 1 OR m.unit_id IN (SELECT unit_id FROM memberships WHERE user_id = ? AND leader_role = 'admin'))
       ORDER BY u.display_name`,
    )
      .bind(a.unit.id, a.isSuperadmin ? 1 : 0, a.user.id)
      .all<{ id: string; display_name: string; unit_names: string | null }>()
  ).results;
  return c.json({ items: rows.map((r) => ({ id: r.id, name: r.display_name, units: r.unit_names })) });
});

units.post("/members", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ userId: string }>(c);
  const ok = await c.env.DB.prepare(
    `SELECT 1 FROM users u WHERE u.id = ? AND u.active = 1 AND u.is_superadmin = 0
       AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.user_id = u.id AND x.unit_id = ?)
       AND (? = 1 OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.unit_id IN (SELECT unit_id FROM memberships WHERE user_id = ? AND leader_role = 'admin')))`,
  )
    .bind(b.userId ?? "", a.unit.id, a.isSuperadmin ? 1 : 0, a.user.id)
    .first();
  if (!ok) return c.json({ error: "Ez a személy nem adható hozzá." }, 404);
  // Szerepek és jogok egységenként külön: itt üresen indul, a Jogosultságok lapon állítható be.
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO memberships (user_id, unit_id) VALUES (?, ?)").bind(b.userId, a.unit.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "add_member", entity: "user", entityId: b.userId }),
  ]);
  return c.json({ ok: true }, 201);
});
