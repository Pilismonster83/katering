// Rendezvény és kitelepülés (8. ütem, specifikáció 4.10–4.11). A rendezvény sablonból indul; a szakaszok a nap közeledtével nyílnak meg;
// minden tételnek felelőse és határideje van; a kitelepülés leltárívvel; az ételekből HACCP-teendők; lezárás tapasztalatokkal.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin } from "../types";
import { readJson, requireAdmin } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { members } from "../notify";
import { attachStmts, attachmentsOf } from "./files";
import { summarize } from "../cash";
import { setting } from "../settings";
import {
  EVENT_KINDS, EVENT_PHASES, ITEM_KINDS, LESSON_LABELS, OUTDOOR_PHASES, SERVICE,
  cleanLessons, defaultDue, haccpItems, inventory, phaseDef, phaseOpen, phasesOf, type EventKind, type Lessons, type Service,
} from "../events";

export const events = new Hono<AppEnv>();

interface EventRow {
  id: string;
  unit_id: string;
  kind: EventKind;
  parent_id: string | null;
  template_id: string | null;
  name: string;
  day: string;
  end_day: string | null;
  start_time: string | null;
  end_time: string | null;
  location_type: "haz" | "kitelepules";
  location: string | null;
  client_name: string | null;
  client_contact: string | null;
  headcount: number | null;
  jelleg: string | null;
  offer: string | null;
  special_requests: string | null;
  price: number | null;
  deposit: number | null;
  deposit_paid: number;
  owner_id: string | null;
  staff: string;
  with_food: number;
  status: "tervezes" | "lezart" | "lemondva";
  lessons: string | null;
  closed_by: string | null;
  closed_at: string | null;
  created_by: string;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
}

interface ItemRow {
  id: string;
  event_id: string;
  template_item_id: string | null;
  phase: string;
  kind: "teendo" | "termek" | "eszkoz" | "haccp";
  text: string;
  owner_id: string | null;
  due_day: string | null;
  done_at: string | null;
  done_by: string | null;
  note: string | null;
  qty_out: number | null;
  qty_back: number | null;
  unit: string | null;
  price: number | null;
  link: string | null;
  auto_key: string | null;
  custom: number;
  active: number;
  sort: number;
  notified_at: string | null;
  food_only?: number | null;
  tpl_source?: string | null;
  tpl_notes?: string | null;
}

interface TplItemRow {
  id: string;
  template_id: string;
  phase: string;
  kind: "teendo" | "termek" | "eszkoz";
  text: string;
  qty: number | null;
  unit: string | null;
  price: number | null;
  food_only: number;
  source: string | null;
  notes: string;
  active: number;
  sort: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const now = () => new Date().toISOString();
const json = <T>(s: string | null | undefined, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v: unknown, max: number): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[\s.]/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : NaN;
};
const qty = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : NaN;
};
const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;

/** Rendezvényt kezelhet: admin vagy Rendezvényfelelős jogú. A sablont csak admin szerkeszti. */
export const canManage = (a: Actor) => isAdmin(a) || a.perms.includes("rendezveny");

async function loadEvent(env: Env, a: Actor, id: string) {
  return env.DB.prepare("SELECT * FROM events WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<EventRow>();
}

/** Látja: a kezelő, a felelős, a beosztott személyzet és akinek tétele van benne. */
async function canSee(env: Env, a: Actor, e: EventRow): Promise<boolean> {
  if (canManage(a) || e.owner_id === a.user.id || json<string[]>(e.staff, []).includes(a.user.id)) return true;
  return !!(await env.DB.prepare("SELECT 1 FROM event_items WHERE event_id = ? AND owner_id = ? AND active = 1 LIMIT 1").bind(e.id, a.user.id).first());
}
export async function eventAttachmentVisible(env: Env, a: Actor, eventId: string): Promise<boolean> {
  const e = await loadEvent(env, a, eventId);
  return !!e && canSee(env, a, e);
}
/** Tételt kipipálhat, mennyiséget írhat: a kezelő, a tétel felelőse, a rendezvény felelőse és a személyzet. */
const canWork = (a: Actor, e: EventRow, i: ItemRow) =>
  canManage(a) || i.owner_id === a.user.id || e.owner_id === a.user.id || json<string[]>(e.staff, []).includes(a.user.id);

function eventDto(e: EventRow, a: Actor, names: Map<string, string>) {
  const manage = canManage(a);
  return {
    id: e.id,
    kind: e.kind,
    kindLabel: EVENT_KINDS[e.kind],
    parentId: e.parent_id,
    templateId: e.template_id,
    name: e.name,
    day: e.day,
    endDay: e.end_day,
    startTime: e.start_time,
    endTime: e.end_time,
    locationType: e.location_type,
    location: e.location,
    clientName: e.client_name,
    clientContact: manage ? e.client_contact : null,
    headcount: e.headcount,
    jelleg: e.jelleg,
    offer: e.offer,
    specialRequests: e.special_requests,
    price: manage ? e.price : null,
    deposit: manage ? e.deposit : null,
    depositPaid: manage ? !!e.deposit_paid : null,
    ownerId: e.owner_id,
    ownerName: e.owner_id ? (names.get(e.owner_id) ?? null) : null,
    staff: json<string[]>(e.staff, []),
    staffNames: json<string[]>(e.staff, []).map((u) => names.get(u) ?? "?"),
    withFood: !!e.with_food,
    status: e.status,
    lessons: e.lessons ? json<Lessons | null>(e.lessons, null) : null,
    closedAt: e.closed_at,
    closedByName: e.closed_by ? (names.get(e.closed_by) ?? null) : null,
    canManage: manage,
  };
}

async function nameMap(env: Env, unitId: string) {
  return new Map((await members(env, unitId)).map((m) => [m.id, m.name]));
}

events.get("/meta", async (c) => {
  const a = c.get("actor");
  const people = (await members(c.env, a.unit.id)).map((m) => ({ id: m.id, name: m.name })).sort((x, y) => x.name.localeCompare(y.name, "hu"));
  const templates = (
    await c.env.DB.prepare("SELECT id, kind, name, jelleg FROM event_templates WHERE unit_id = ? AND active = 1 ORDER BY kind, sort, name").bind(a.unit.id).all()
  ).results;
  return c.json({
    kinds: EVENT_KINDS,
    phases: { rendezveny: EVENT_PHASES, kitelepules: OUTDOOR_PHASES },
    itemKinds: ITEM_KINDS,
    service: SERVICE,
    lessonLabels: LESSON_LABELS,
    templates,
    people,
    canManage: canManage(a),
    canTemplates: isAdmin(a),
    today: today(a),
  });
});

/** Lista. A kezelő mindet látja, más a sajátjait (felelős, személyzet, tételfelelős). ?past=1: a lezártak és régiek is. */
events.get("/", async (c) => {
  const a = c.get("actor");
  const past = c.req.query("past") === "1";
  const t = today(a);
  const where = ["e.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (!past) {
    where.push("e.status = 'tervezes' OR (e.unit_id = ? AND COALESCE(e.end_day, e.day) >= ?)");
    args.push(a.unit.id, addDays(t, -3));
  }
  if (!canManage(a)) {
    where.push("(e.owner_id = ? OR e.staff LIKE ? OR EXISTS (SELECT 1 FROM event_items i WHERE i.event_id = e.id AND i.owner_id = ? AND i.active = 1))");
    args.push(a.user.id, `%"${a.user.id}"%`, a.user.id);
  }
  const rows = (
    await c.env.DB.prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM event_items i WHERE i.event_id = e.id AND i.active = 1 AND i.kind IN ('teendo','haccp')) AS n_all,
              (SELECT COUNT(*) FROM event_items i WHERE i.event_id = e.id AND i.active = 1 AND i.kind IN ('teendo','haccp') AND i.done_at IS NOT NULL) AS n_done,
              (SELECT COUNT(*) FROM event_items i WHERE i.event_id = e.id AND i.active = 1 AND i.kind IN ('teendo','haccp') AND i.done_at IS NULL AND i.due_day < ?) AS n_late
       FROM events e WHERE ${where.map((w) => `(${w})`).join(" AND ")} ORDER BY e.day ${past ? "DESC" : "ASC"} LIMIT 200`,
    )
      .bind(t, ...args)
      .all<EventRow & { n_all: number; n_done: number; n_late: number }>()
  ).results;
  const names = await nameMap(c.env, a.unit.id);
  return c.json({ items: rows.map((r) => ({ ...eventDto(r, a, names), progress: { all: r.n_all, done: r.n_done, late: r.n_late } })) });
});

/** Mai teendőim: a nekem szóló (vagy a felelősként rám eső), megnyílt, 3 napon belül lejáró, nyitott tételek. */
events.get("/mine", async (c) => {
  const a = c.get("actor");
  const t = today(a);
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, e.name AS event_name, e.day AS event_day, e.kind AS event_kind FROM event_items i JOIN events e ON e.id = i.event_id
       WHERE e.unit_id = ? AND e.status = 'tervezes' AND i.active = 1 AND i.done_at IS NULL AND i.kind IN ('teendo','haccp')
         AND (i.owner_id = ? OR (i.owner_id IS NULL AND e.owner_id = ?)) AND (i.due_day IS NULL OR i.due_day <= ?)
       ORDER BY i.due_day, e.day, i.sort LIMIT 50`,
    )
      .bind(a.unit.id, a.user.id, a.user.id, addDays(t, 3))
      .all<ItemRow & { event_name: string; event_day: string; event_kind: EventKind }>()
  ).results;
  const items = rows
    .filter((r) => {
      const p = phaseDef(r.event_kind, r.phase);
      return !p || phaseOpen(p, r.event_day, t).open;
    })
    .map((r) => ({ id: r.id, eventId: r.event_id, eventName: r.event_name, eventDay: r.event_day, text: r.text, dueDay: r.due_day, late: !!r.due_day && r.due_day < t, link: r.link }));
  return c.json({ items });
});

interface EventInput {
  name: string;
  day: string;
  end_day: string | null;
  start_time: string | null;
  end_time: string | null;
  location_type: "haz" | "kitelepules";
  location: string | null;
  client_name: string | null;
  client_contact: string | null;
  headcount: number | null;
  jelleg: string | null;
  offer: string | null;
  special_requests: string | null;
  price: number | null;
  deposit: number | null;
  deposit_paid: number;
  owner_id: string | null;
  staff: string;
  with_food: number;
}
const FIELD_LABELS: Record<keyof EventInput, string> = {
  name: "Név",
  day: "Nap",
  end_day: "Utolsó nap",
  start_time: "Kezdés",
  end_time: "Vége",
  location_type: "Helyszín fajtája",
  location: "Helyszín",
  client_name: "Megrendelő",
  client_contact: "Megrendelő elérhetősége",
  headcount: "Létszám",
  jelleg: "Jelleg",
  offer: "Étel- és italkínálat",
  special_requests: "Különleges kérések",
  price: "Ár",
  deposit: "Előleg",
  deposit_paid: "Előleg befizetve",
  owner_id: "Felelős",
  staff: "Személyzet",
  with_food: "Ételt is viszünk",
};

async function cleanEvent(env: Env, a: Actor, raw: Record<string, unknown>): Promise<{ v: EventInput } | { error: string }> {
  const name = str(raw.name, 120);
  if (!name) return { error: "A név kötelező." };
  const day = typeof raw.day === "string" && DAY.test(raw.day) ? raw.day : null;
  if (!day) return { error: "Add meg a napot." };
  const endDay = typeof raw.endDay === "string" && DAY.test(raw.endDay) && raw.endDay > day ? raw.endDay : null;
  const ids = new Set((await members(env, a.unit.id)).map((m) => m.id));
  const owner = typeof raw.ownerId === "string" && ids.has(raw.ownerId) ? raw.ownerId : null;
  const staff = [...new Set((Array.isArray(raw.staff) ? raw.staff : []).filter((x): x is string => typeof x === "string" && ids.has(x)))].slice(0, 40);
  const headcount = int(raw.headcount, 100_000);
  const price = int(raw.price, 1_000_000_000);
  const deposit = int(raw.deposit, 1_000_000_000);
  if ([headcount, price, deposit].some((x) => Number.isNaN(x))) return { error: "Érvénytelen szám (létszám, ár vagy előleg)." };
  return {
    v: {
      name,
      day,
      end_day: endDay,
      start_time: typeof raw.startTime === "string" && TIME.test(raw.startTime) ? raw.startTime : null,
      end_time: typeof raw.endTime === "string" && TIME.test(raw.endTime) ? raw.endTime : null,
      location_type: raw.locationType === "kitelepules" ? "kitelepules" : "haz",
      location: str(raw.location, 200),
      client_name: str(raw.clientName, 120),
      client_contact: str(raw.clientContact, 200),
      headcount,
      jelleg: str(raw.jelleg, 80),
      offer: str(raw.offer, 4000),
      special_requests: str(raw.specialRequests, 2000),
      price,
      deposit,
      deposit_paid: raw.depositPaid === true ? 1 : 0,
      owner_id: owner,
      staff: JSON.stringify(staff),
      with_food: raw.withFood === true ? 1 : 0,
    },
  };
}

/** Új rendezvény vagy kitelepülés sablonból. A sablon tételei a rendezvény saját listájává válnak (a sablon későbbi változása nem írja át). */
events.post("/", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Rendezvényt az admin vagy a rendezvényfelelős vehet fel." }, 403);
  const body = await readJson<Record<string, unknown>>(c);
  const kind: EventKind = body.kind === "kitelepules" ? "kitelepules" : "rendezveny";
  const res = await cleanEvent(c.env, a, body as Record<string, unknown>);
  if ("error" in res) return c.json({ error: res.error }, 400);
  const v = res.v;
  if (kind === "kitelepules") v.location_type = "kitelepules";
  const tpl = typeof body.templateId === "string"
    ? await c.env.DB.prepare("SELECT id, kind FROM event_templates WHERE id = ? AND unit_id = ?").bind(body.templateId, a.unit.id).first<{ id: string; kind: string }>()
    : null;
  if (body.templateId && (!tpl || tpl.kind !== kind)) return c.json({ error: "A sablon nem ehhez a fajtához tartozik." }, 400);
  let parent: string | null = null;
  if (typeof body.parentId === "string") {
    const p = await loadEvent(c.env, a, body.parentId);
    if (!p || p.kind !== "rendezveny") return c.json({ error: "Nincs ilyen rendezvény." }, 400);
    parent = p.id;
  }
  const id = crypto.randomUUID();
  const t = today(a);
  const titems = tpl
    ? (await c.env.DB.prepare("SELECT * FROM event_template_items WHERE template_id = ? AND active = 1 ORDER BY sort").bind(tpl.id).all<TplItemRow>()).results
    : [];
  const ts = now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO events (id, unit_id, kind, parent_id, template_id, name, day, end_day, start_time, end_time, location_type, location, client_name, client_contact, headcount, jelleg,
         offer, special_requests, price, deposit, deposit_paid, owner_id, staff, with_food, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, a.unit.id, kind, parent, tpl?.id ?? null, v.name, v.day, v.end_day, v.start_time, v.end_time, v.location_type, v.location, v.client_name, v.client_contact, v.headcount, v.jelleg,
      v.offer, v.special_requests, v.price, v.deposit, v.deposit_paid, v.owner_id, v.staff, v.with_food, a.user.id, ts,
    ),
    ...titems.map((ti) => {
      const p = phaseDef(kind, ti.phase);
      return c.env.DB.prepare(
        `INSERT INTO event_items (id, event_id, template_item_id, phase, kind, text, due_day, qty_out, unit, price, active, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), id, ti.id, ti.phase, ti.kind, ti.text, p ? defaultDue(p, v.day, t) : null, ti.qty, ti.unit, ti.price, ti.food_only && !v.with_food ? 0 : 1, ti.sort);
    }),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "event", entityId: id, newValue: { kind, name: v.name, day: v.day, template: tpl?.id ?? null } }),
  ]);
  return c.json({ id }, 201);
});

/** Részletek: adatlap, szakaszok (megnyílt-e), tételek, ételek, helyszínrajz, leltárív és (kitelepülésnél) a kasszazárás. */
events.get("/:id", async (c) => {
  const a = c.get("actor");
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e || !(await canSee(c.env, a, e))) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  const t = today(a);
  const names = await nameMap(c.env, a.unit.id);
  const items = (
    await c.env.DB.prepare(
      `SELECT i.*, ti.food_only, ti.source AS tpl_source, ti.notes AS tpl_notes FROM event_items i LEFT JOIN event_template_items ti ON ti.id = i.template_item_id
       WHERE i.event_id = ? AND i.active = 1 ORDER BY i.sort, i.rowid`,
    )
      .bind(e.id)
      .all<ItemRow>()
  ).results;
  const meals = (await c.env.DB.prepare("SELECT id, name, portions, service FROM event_meals WHERE event_id = ? ORDER BY sort").bind(e.id).all()).results;
  const att = await attachmentsOf(c.env, "rendezveny", [e.id]);
  const phases = phasesOf(e.kind)
    .filter((p) => p.key !== "elelmiszer" || e.with_food)
    .map((p) => ({ ...p, ...phaseOpen(p, e.day, t) }));
  const inv = e.kind === "kitelepules" ? inventory(items) : null;
  let cash = null;
  if (e.kind === "kitelepules" && canManage(a)) {
    const rows = (
      await c.env.DB.prepare("SELECT id, day, place_name, status, vals, denoms FROM cash_closings WHERE unit_id = ? AND place = 'kitelepules' AND day BETWEEN ? AND ? ORDER BY day")
        .bind(a.unit.id, e.day, e.end_day ?? e.day)
        .all<{ id: string; day: string; place_name: string; status: string; vals: string; denoms: string }>()
    ).results;
    const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
    cash = rows.map((r) => {
      const vals = json<Record<string, number>>(r.vals, {});
      return { id: r.id, day: r.day, placeName: r.place_name, status: r.status, forgalom: vals.forgalom ?? null, counted: summarize(vals, json(r.denoms, {}), float).counted };
    });
  }
  const children = (await c.env.DB.prepare("SELECT id, name, day, status FROM events WHERE parent_id = ? ORDER BY day").bind(e.id).all()).results;
  const parent = e.parent_id ? await c.env.DB.prepare("SELECT id, name, day FROM events WHERE id = ?").bind(e.parent_id).first() : null;
  return c.json({
    ...eventDto(e, a, names),
    today: t,
    phases,
    items: items.map((i) => ({
      id: i.id,
      phase: i.phase,
      kind: i.kind,
      text: i.text,
      ownerId: i.owner_id,
      ownerName: i.owner_id ? (names.get(i.owner_id) ?? null) : null,
      dueDay: i.due_day,
      late: !i.done_at && !!i.due_day && i.due_day < t,
      doneAt: i.done_at,
      doneByName: i.done_by ? (names.get(i.done_by) ?? null) : null,
      note: i.note,
      qtyOut: i.qty_out,
      qtyBack: i.qty_back,
      unit: i.unit,
      price: i.price,
      link: i.link,
      auto: !!i.auto_key,
      custom: !!i.custom,
      templateItemId: i.template_item_id,
      source: i.tpl_source ?? null,
      lessons: json<{ text: string; source: string }[]>(i.tpl_notes, []),
      canWork: e.status === "tervezes" && canWork(a, e, i),
    })),
    meals,
    attachments: att[e.id] ?? [],
    inventory: inv,
    cash,
    children,
    parent,
  });
});

/** Adatlap módosítása (kezelő). A nap változásakor a nyitott tételek határideje ugyanannyival tolódik. */
events.put("/:id", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  if (e.status !== "tervezes") return c.json({ error: "Lezárt rendezvény nem módosítható." }, 409);
  const res = await cleanEvent(c.env, a, await readJson<Record<string, unknown>>(c));
  if ("error" in res) return c.json({ error: res.error }, 400);
  const v = res.v;
  if (e.kind === "kitelepules") v.location_type = "kitelepules";
  const o = e as unknown as Record<string, unknown>;
  const changed = (Object.keys(FIELD_LABELS) as (keyof EventInput)[]).filter((k) => (o[k] ?? null) !== (v[k] ?? null));
  if (!changed.length) return c.json({ ok: true });
  const stmts = [
    c.env.DB.prepare(
      `UPDATE events SET ${changed.map((k) => `${k} = ?`).join(", ")}, updated_by = ?, updated_at = ? WHERE id = ?`,
    ).bind(...changed.map((k) => v[k]), a.user.id, now(), e.id),
    ...changed.map((k) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "event", entityId: e.id, field: FIELD_LABELS[k], oldValue: o[k], newValue: v[k] })),
  ];
  if (changed.includes("day")) {
    const delta = Math.round((Date.parse(v.day) - Date.parse(e.day)) / 86_400_000);
    stmts.push(
      c.env.DB.prepare(`UPDATE event_items SET due_day = date(due_day, ?), notified_at = NULL WHERE event_id = ? AND done_at IS NULL AND due_day IS NOT NULL`).bind(`${delta >= 0 ? "+" : ""}${delta} day`, e.id),
    );
  }
  if (changed.includes("with_food"))
    stmts.push(
      c.env.DB.prepare("UPDATE event_items SET active = ? WHERE event_id = ? AND template_item_id IN (SELECT id FROM event_template_items WHERE food_only = 1)").bind(v.with_food, e.id),
    );
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

/** Egyedi tétel felvétele a rendezvény listájára (kezelő). */
events.post("/:id/items", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  if (e.status !== "tervezes") return c.json({ error: "Lezárt rendezvény nem módosítható." }, 409);
  const b = await readJson<Record<string, unknown>>(c);
  const p = typeof b.phase === "string" ? phaseDef(e.kind, b.phase) : null;
  if (!p) return c.json({ error: "Válassz szakaszt." }, 400);
  const text = str(b.text, 500);
  if (!text) return c.json({ error: "Írd be a tételt." }, 400);
  const kind = b.kind === "termek" || b.kind === "eszkoz" ? b.kind : "teendo";
  const ids = new Set((await members(c.env, a.unit.id)).map((m) => m.id));
  const owner = typeof b.ownerId === "string" && ids.has(b.ownerId) ? b.ownerId : null;
  const due = typeof b.dueDay === "string" && DAY.test(b.dueDay) ? b.dueDay : defaultDue(p, e.day, today(a));
  const q = qty(b.qtyOut);
  const price = int(b.price, 10_000_000);
  if (Number.isNaN(q) || Number.isNaN(price)) return c.json({ error: "Érvénytelen mennyiség vagy ár." }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO event_items (id, event_id, phase, kind, text, owner_id, due_day, qty_out, unit, price, custom, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 10000, ?, ?)",
    ).bind(id, e.id, p.key, kind, text, owner, due, q, str(b.unit, 20), price, a.user.id, now()),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "event_item", entityId: id, newValue: { event: e.id, phase: p.key, text } }),
  ]);
  return c.json({ id }, 201);
});

/** Tétel módosítása. Kipipálás, megjegyzés, kivitt/visszahozott mennyiség: aki dolgozik rajta; felelős, határidő, szöveg, törlés: a kezelő. */
events.patch("/items/:itemId", async (c) => {
  const a = c.get("actor");
  const i = await c.env.DB.prepare(
    "SELECT i.* FROM event_items i JOIN events e ON e.id = i.event_id WHERE i.id = ? AND e.unit_id = ? AND i.active = 1",
  )
    .bind(c.req.param("itemId"), a.unit.id)
    .first<ItemRow>();
  if (!i) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const e = (await loadEvent(c.env, a, i.event_id))!;
  if (e.status !== "tervezes") return c.json({ error: "Lezárt rendezvény nem módosítható." }, 409);
  if (!canWork(a, e, i)) return c.json({ error: "Ezt a tételt nem te kezeled." }, 403);
  const b = await readJson<Record<string, unknown>>(c);
  const manage = canManage(a);
  const set: Record<string, unknown> = {};
  if (typeof b.done === "boolean") {
    set.done_at = b.done ? (i.done_at ?? now()) : null;
    set.done_by = b.done ? (i.done_by ?? a.user.id) : null;
  }
  if ("note" in b) set.note = str(b.note, 1000);
  for (const [k, col] of [["qtyOut", "qty_out"], ["qtyBack", "qty_back"]] as const)
    if (k in b) {
      const n = qty(b[k]);
      if (Number.isNaN(n)) return c.json({ error: "Érvénytelen mennyiség." }, 400);
      set[col] = n;
    }
  const managed = ["ownerId", "dueDay", "text", "price", "unit", "remove"].filter((k) => k in b);
  if (managed.length && !manage) return c.json({ error: "Felelőst, határidőt és szöveget a rendezvény kezelője állít." }, 403);
  if ("ownerId" in b) {
    const ids = new Set((await members(c.env, a.unit.id)).map((m) => m.id));
    set.owner_id = typeof b.ownerId === "string" && ids.has(b.ownerId) ? b.ownerId : null;
  }
  if ("dueDay" in b) {
    set.due_day = typeof b.dueDay === "string" && DAY.test(b.dueDay) ? b.dueDay : null;
    set.notified_at = null;
  }
  if ("text" in b) {
    const t = str(b.text, 500);
    if (!t) return c.json({ error: "A tétel szövege nem lehet üres." }, 400);
    set.text = t;
  }
  if ("price" in b) {
    const p = int(b.price, 10_000_000);
    if (Number.isNaN(p)) return c.json({ error: "Érvénytelen ár." }, 400);
    set.price = p;
  }
  if ("unit" in b) set.unit = str(b.unit, 20);
  if (b.remove === true) {
    if (i.auto_key) return c.json({ error: "Az ételekből felvett HACCP-teendő az ételek módosításával változik." }, 400);
    set.active = 0;
  }
  const o = i as unknown as Record<string, unknown>;
  const keys = Object.keys(set).filter((k) => (o[k] ?? null) !== (set[k] ?? null));
  if (!keys.length) return c.json({ ok: true });
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE event_items SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_by = ?, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => set[k]), a.user.id, now(), i.id),
    ...keys
      .filter((k) => k !== "done_by" && k !== "notified_at")
      .map((k) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "event_item", entityId: i.id, field: k, oldValue: o[k], newValue: set[k] })),
  ]);
  return c.json({ ok: true });
});

/** Ételek (étkezési adatok) – ezekből a HACCP-teendők maguktól frissülnek; a már kipipáltak megmaradnak. */
events.put("/:id/meals", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  if (e.status !== "tervezes") return c.json({ error: "Lezárt rendezvény nem módosítható." }, 409);
  const b = await readJson<{ meals: unknown }>(c);
  const raw = Array.isArray(b.meals) ? b.meals.slice(0, 60) : [];
  const meals = [];
  for (const [n, x] of raw.entries()) {
    const m = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const name = str(m.name, 120);
    if (!name) continue;
    const portions = int(m.portions, 100_000);
    if (Number.isNaN(portions)) return c.json({ error: `Érvénytelen adagszám: ${name}` }, 400);
    const service: Service = m.service === "hideg" || m.service === "lehutott" ? m.service : "meleg";
    meals.push({ id: typeof m.id === "string" && /^[\w-]{8,64}$/.test(m.id) ? m.id : crypto.randomUUID(), name, portions, service, sort: n });
  }
  const want = haccpItems(e.kind, e.name, meals);
  const existing = (await c.env.DB.prepare("SELECT * FROM event_items WHERE event_id = ? AND auto_key IS NOT NULL").bind(e.id).all<ItemRow>()).results;
  const byKey = new Map(existing.map((x) => [x.auto_key!, x]));
  const t = today(a);
  const stmts: D1PreparedStatement[] = [c.env.DB.prepare("DELETE FROM event_meals WHERE event_id = ?").bind(e.id)];
  for (const m of meals) stmts.push(c.env.DB.prepare("INSERT INTO event_meals (id, event_id, name, portions, service, sort) VALUES (?, ?, ?, ?, ?, ?)").bind(m.id, e.id, m.name, m.portions, m.service, m.sort));
  for (const w of want) {
    const old = byKey.get(w.autoKey);
    if (old) stmts.push(c.env.DB.prepare("UPDATE event_items SET text = ?, link = ?, phase = ?, active = 1 WHERE id = ?").bind(w.text, w.link, w.phase, old.id));
    else {
      const p = phaseDef(e.kind, w.phase);
      stmts.push(
        c.env.DB.prepare("INSERT INTO event_items (id, event_id, phase, kind, text, link, auto_key, due_day, sort) VALUES (?, ?, ?, 'haccp', ?, ?, ?, ?, 5000)").bind(
          crypto.randomUUID(), e.id, w.phase, w.text, w.link, w.autoKey, p ? defaultDue(p, e.day, t) : e.day,
        ),
      );
    }
  }
  const keep = new Set(want.map((w) => w.autoKey));
  for (const x of existing) if (!keep.has(x.auto_key!) && !x.done_at && x.active) stmts.push(c.env.DB.prepare("UPDATE event_items SET active = 0 WHERE id = ?").bind(x.id));
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "event", entityId: e.id, field: "Ételek", newValue: meals.map((m) => `${m.name} (${m.portions ?? "?"} adag, ${m.service})`) }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, haccp: want.length });
});

/** Helyszínrajz, fényképek (a felelős vagy a kezelő csatolja). */
events.post("/:id/attachments", async (c) => {
  const a = c.get("actor");
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e || !(canManage(a) || e.owner_id === a.user.id)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const b = await readJson<{ ids: unknown }>(c);
  const stmts = await attachStmts(c.env, a, b.ids, "rendezveny", e.id);
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, attached: stmts.length });
});

/** Lezárás: a tapasztalatok kitöltése kötelező (mi ment jól, mi hiányzott, mit kell legközelebb másképp). */
events.post("/:id/close", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  if (e.status !== "tervezes") return c.json({ error: "Már le van zárva." }, 409);
  const l = cleanLessons(await readJson(c));
  if (!l) return c.json({ error: "A lezáráshoz mindhárom kérdésre válaszolj (ha nincs mit, írd be: nincs)." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE events SET status = 'lezart', lessons = ?, closed_by = ?, closed_at = ? WHERE id = ?").bind(JSON.stringify(l), a.user.id, now(), e.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "close", entity: "event", entityId: e.id, newValue: l }),
  ]);
  return c.json({ ok: true });
});

/** Lemondás (indoklással) és újranyitás (admin, indoklással). */
events.post("/:id/cancel", async (c) => {
  const a = c.get("actor");
  if (!canManage(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e || e.status !== "tervezes") return c.json({ error: "Nincs ilyen nyitott rendezvény." }, 404);
  const reason = str((await readJson<{ reason: string }>(c)).reason, 500);
  if (!reason) return c.json({ error: "Írd be, miért marad el." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE events SET status = 'lemondva', closed_by = ?, closed_at = ? WHERE id = ?").bind(a.user.id, now(), e.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "cancel", entity: "event", entityId: e.id, reason }),
  ]);
  return c.json({ ok: true });
});

events.post("/:id/reopen", requireAdmin, async (c) => {
  const a = c.get("actor");
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e || e.status === "tervezes") return c.json({ error: "Nincs ilyen lezárt rendezvény." }, 404);
  const reason = str((await readJson<{ reason: string }>(c)).reason, 500);
  if (!reason) return c.json({ error: "Írd be, miért nyitod újra." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE events SET status = 'tervezes', closed_by = NULL, closed_at = NULL WHERE id = ?").bind(e.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "reopen", entity: "event", entityId: e.id, oldValue: e.status, reason }),
  ]);
  return c.json({ ok: true });
});

/** Tanulság a sablonba (admin, egy gombbal): új tétel a szakaszban, vagy megjegyzés egy meglévő sablontételhez. A forrás: év · rendezvény. */
events.post("/:id/lift", requireAdmin, async (c) => {
  const a = c.get("actor");
  const e = await loadEvent(c.env, a, c.req.param("id"));
  if (!e) return c.json({ error: "Nincs ilyen rendezvény." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const text = str(b.text, 500);
  if (!text) return c.json({ error: "Írd be a tanulságot." }, 400);
  const source = `${e.day.slice(0, 4)} · ${e.name}`;
  if (typeof b.templateItemId === "string") {
    const ti = await c.env.DB.prepare(
      "SELECT ti.* FROM event_template_items ti JOIN event_templates t ON t.id = ti.template_id WHERE ti.id = ? AND t.unit_id = ?",
    )
      .bind(b.templateItemId, a.unit.id)
      .first<TplItemRow>();
    if (!ti) return c.json({ error: "Nincs ilyen sablontétel." }, 404);
    const notes = [...json<{ text: string; source: string; at: string }[]>(ti.notes, []), { text, source, at: now() }].slice(-20);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE event_template_items SET notes = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(notes), a.user.id, now(), ti.id),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "lift", entity: "event_template_item", entityId: ti.id, field: "Tanulság", newValue: { text, source } }),
    ]);
    return c.json({ ok: true, templateItemId: ti.id });
  }
  const tplId = typeof b.templateId === "string" ? b.templateId : e.template_id;
  const tpl = tplId ? await c.env.DB.prepare("SELECT id, kind FROM event_templates WHERE id = ? AND unit_id = ?").bind(tplId, a.unit.id).first<{ id: string; kind: EventKind }>() : null;
  if (!tpl) return c.json({ error: "Válassz sablont." }, 400);
  const p = typeof b.phase === "string" ? phaseDef(tpl.kind, b.phase) : null;
  if (!p) return c.json({ error: "Válassz szakaszt." }, 400);
  const kind = b.kind === "termek" || b.kind === "eszkoz" ? b.kind : "teendo";
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO event_template_items (id, template_id, phase, kind, text, source, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM event_template_items WHERE template_id = ?), ?, ?)",
    ).bind(id, tpl.id, p.key, kind, text, source, tpl.id, a.user.id, now()),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "lift", entity: "event_template_item", entityId: id, newValue: { template: tpl.id, phase: p.key, text, source } }),
  ]);
  return c.json({ ok: true, templateItemId: id }, 201);
});

// --- Sablonok (admin) ---

events.get("/templates/all", requireAdmin, async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM event_template_items i WHERE i.template_id = t.id AND i.active = 1) AS n FROM event_templates t WHERE t.unit_id = ? ORDER BY t.kind, t.sort, t.name`,
    )
      .bind(a.unit.id)
      .all()
  ).results;
  return c.json({ items: rows });
});

events.get("/templates/:tid", requireAdmin, async (c) => {
  const a = c.get("actor");
  const t = await c.env.DB.prepare("SELECT * FROM event_templates WHERE id = ? AND unit_id = ?").bind(c.req.param("tid"), a.unit.id).first<{ id: string; kind: EventKind }>();
  if (!t) return c.json({ error: "Nincs ilyen sablon." }, 404);
  const items = (await c.env.DB.prepare("SELECT * FROM event_template_items WHERE template_id = ? ORDER BY sort").bind(t.id).all<TplItemRow>()).results;
  return c.json({ ...t, phases: phasesOf(t.kind), items: items.map((i) => ({ ...i, notes: json(i.notes, []) })) });
});

/** Új sablon (üresen vagy egy meglévő másolataként, pl. születésnap, céges vacsora, koncertest). */
events.post("/templates", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown>>(c);
  const name = str(b.name, 120);
  if (!name) return c.json({ error: "A sablon neve kötelező." }, 400);
  const src = typeof b.copyFrom === "string" ? await c.env.DB.prepare("SELECT id, kind FROM event_templates WHERE id = ? AND unit_id = ?").bind(b.copyFrom, a.unit.id).first<{ id: string; kind: EventKind }>() : null;
  const kind: EventKind = src ? src.kind : b.kind === "kitelepules" ? "kitelepules" : "rendezveny";
  const id = crypto.randomUUID();
  const stmts = [
    c.env.DB.prepare("INSERT INTO event_templates (id, unit_id, kind, name, jelleg, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, 100, ?, ?)").bind(id, a.unit.id, kind, name, str(b.jelleg, 80), a.user.id, now()),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "event_template", entityId: id, newValue: { name, kind, copyFrom: src?.id ?? null } }),
  ];
  if (src) {
    const items = (await c.env.DB.prepare("SELECT * FROM event_template_items WHERE template_id = ? AND active = 1 ORDER BY sort").bind(src.id).all<TplItemRow>()).results;
    for (const i of items)
      stmts.push(
        c.env.DB.prepare("INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, notes, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
          crypto.randomUUID(), id, i.phase, i.kind, i.text, i.qty, i.unit, i.price, i.food_only, i.source, i.notes, i.sort,
        ),
      );
  }
  await c.env.DB.batch(stmts);
  return c.json({ id }, 201);
});

events.put("/templates/:tid", requireAdmin, async (c) => {
  const a = c.get("actor");
  const t = await c.env.DB.prepare("SELECT * FROM event_templates WHERE id = ? AND unit_id = ?").bind(c.req.param("tid"), a.unit.id).first<{ id: string; name: string; jelleg: string | null; active: number }>();
  if (!t) return c.json({ error: "Nincs ilyen sablon." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const name = str(b.name, 120) ?? t.name;
  const jelleg = "jelleg" in b ? str(b.jelleg, 80) : t.jelleg;
  const active = b.active === false ? 0 : 1;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE event_templates SET name = ?, jelleg = ?, active = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(name, jelleg, active, a.user.id, now(), t.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "event_template", entityId: t.id, oldValue: { name: t.name, jelleg: t.jelleg, active: t.active }, newValue: { name, jelleg, active } }),
  ]);
  return c.json({ ok: true });
});

function cleanTplItem(kind: EventKind, b: Record<string, unknown>) {
  const p = typeof b.phase === "string" ? phaseDef(kind, b.phase) : null;
  if (!p) return { error: "Válassz szakaszt." } as const;
  const text = str(b.text, 500);
  if (!text) return { error: "Írd be a tételt." } as const;
  const q = qty(b.qty);
  const price = int(b.price, 10_000_000);
  if (Number.isNaN(q) || Number.isNaN(price)) return { error: "Érvénytelen mennyiség vagy ár." } as const;
  return {
    v: { phase: p.key, kind: b.kind === "termek" || b.kind === "eszkoz" ? (b.kind as string) : "teendo", text, qty: q, unit: str(b.unit, 20), price, food_only: b.foodOnly === true ? 1 : 0, active: b.active === false ? 0 : 1 },
  } as const;
}

events.post("/templates/:tid/items", requireAdmin, async (c) => {
  const a = c.get("actor");
  const t = await c.env.DB.prepare("SELECT id, kind FROM event_templates WHERE id = ? AND unit_id = ?").bind(c.req.param("tid"), a.unit.id).first<{ id: string; kind: EventKind }>();
  if (!t) return c.json({ error: "Nincs ilyen sablon." }, 404);
  const r = cleanTplItem(t.kind, await readJson<Record<string, unknown>>(c));
  if ("error" in r) return c.json({ error: r.error }, 400);
  const v = r.v;
  const id = crypto.randomUUID();
  const source = `${today(a).slice(0, 4)} · ${a.user.display_name}`;
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM event_template_items WHERE template_id = ?), ?, ?)",
    ).bind(id, t.id, v.phase, v.kind, v.text, v.qty, v.unit, v.price, v.food_only, source, t.id, a.user.id, now()),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "event_template_item", entityId: id, newValue: v }),
  ]);
  return c.json({ id }, 201);
});

events.put("/template-items/:iid", requireAdmin, async (c) => {
  const a = c.get("actor");
  const i = await c.env.DB.prepare(
    "SELECT ti.*, t.kind AS tkind FROM event_template_items ti JOIN event_templates t ON t.id = ti.template_id WHERE ti.id = ? AND t.unit_id = ?",
  )
    .bind(c.req.param("iid"), a.unit.id)
    .first<TplItemRow & { tkind: EventKind }>();
  if (!i) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const r = cleanTplItem(i.tkind, b);
  if ("error" in r) return c.json({ error: r.error }, 400);
  const v = r.v;
  const notes = Array.isArray(b.notes) ? JSON.stringify(json<unknown[]>(i.notes, []).filter((_, n) => (b.notes as unknown[]).includes(n))) : i.notes;
  const o = i as unknown as Record<string, unknown>;
  const changed = (Object.keys(v) as (keyof typeof v)[]).filter((k) => (o[k] ?? null) !== (v[k] ?? null));
  if (!changed.length && notes === i.notes) return c.json({ ok: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE event_template_items SET phase = ?, kind = ?, text = ?, qty = ?, unit = ?, price = ?, food_only = ?, active = ?, notes = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(
      v.phase, v.kind, v.text, v.qty, v.unit, v.price, v.food_only, v.active, notes, a.user.id, now(), i.id,
    ),
    ...changed.map((k) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "event_template_item", entityId: i.id, field: k, oldValue: o[k], newValue: v[k] })),
  ]);
  return c.json({ ok: true });
});
