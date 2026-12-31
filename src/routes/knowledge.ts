// Tudástár (7. ütem, specifikáció 4.3 és 4.7): szabálykártyák, helyzetkártyák, allergénmátrix, készítési mód, termékismeret.
// A dolgozó csak a jóváhagyott, aktív kártyákat látja; szerkeszteni és jóváhagyni a backoffice-ban lehet (admin).
import { Hono } from "hono";
import type { Actor, AppEnv } from "../types";
import { isAdmin } from "../types";
import { readJson, requireAdmin } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { admins, members, notify, permHolders } from "../notify";
import { KINDS, SUBTYPES } from "../incident-types";
import { ALLERGENS, CARD_KINDS, LOG_KINDS, PREP_MODES, cardContent, cleanCard, cleanDish, isSpecial } from "../knowledge";

export const knowledge = new Hono<AppEnv>();

interface CardRow {
  id: string;
  unit_id: string;
  kind: "szabaly" | "helyzet";
  title: string;
  body: string;
  steps: string;
  donts: string;
  notify: string | null;
  phones: string;
  incident: string | null;
  tags: string;
  log_kinds: string;
  source: string | null;
  status: "tervezet" | "jovahagyva";
  approved_by: string | null;
  approved_at: string | null;
  active: number;
  sort: number;
  updated_by: string | null;
  updated_at: string | null;
  approved_by_name?: string | null;
}

interface DishRow {
  id: string;
  unit_id: string;
  kind: "etel" | "ital";
  menu_group: string | null;
  name: string;
  price: number | null;
  allergens: string;
  allergen_note: string | null;
  allergen_checked_by: string | null;
  allergen_checked_at: string | null;
  prep_mode: string | null;
  prep_note: string | null;
  special: number | null;
  description: string | null;
  origin: string | null;
  taste: string | null;
  serving: string | null;
  faq: string;
  photo_id: string | null;
  is_new: number;
  ack_required: number;
  card_version: number;
  active: number;
  sort: number;
  updated_by: string | null;
  updated_at: string | null;
  checked_by_name?: string | null;
}

const json = <T>(s: string | null | undefined, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};
const now = () => new Date().toISOString();
const INCIDENT_KEYS = new Set(Object.entries(SUBTYPES).flatMap(([k, subs]) => Object.keys(subs).map((s) => `${k}:${s}`)));
const incidentLabel = (key: string | null) => {
  if (!key) return null;
  const [k, s] = key.split(":");
  return `${KINDS[k as keyof typeof KINDS] ?? k}: ${SUBTYPES[k as keyof typeof SUBTYPES]?.[s] ?? s}`;
};

function cardDto(r: CardRow) {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    steps: json<string[]>(r.steps, []),
    donts: json<string[]>(r.donts, []),
    notify: r.notify,
    phones: json<{ label: string; number: string }[]>(r.phones, []),
    incident: r.incident,
    incidentLabel: incidentLabel(r.incident),
    tags: json<string[]>(r.tags, []),
    logKinds: json<string[]>(r.log_kinds, []),
    source: r.source,
    status: r.status,
    approvedAt: r.approved_at,
    approvedByName: r.approved_by_name ?? null,
    active: !!r.active,
    sort: r.sort,
    updatedAt: r.updated_at,
  };
}

const CARD_SELECT = `SELECT k.*, u.display_name AS approved_by_name FROM knowledge_cards k LEFT JOIN users u ON u.id = k.approved_by`;
/** A dolgozó a jóváhagyott, aktív kártyát látja; az admin mindet. */
const cardVisible = (a: Actor, r: CardRow) => isAdmin(a) || (r.status === "jovahagyva" && !!r.active);

knowledge.get("/meta", async (c) => {
  const a = c.get("actor");
  return c.json({
    allergens: ALLERGENS,
    prepModes: PREP_MODES,
    cardKinds: CARD_KINDS,
    logKinds: LOG_KINDS,
    incidents: Object.fromEntries([...INCIDENT_KEYS].map((k) => [k, incidentLabel(k)])),
    specialThreshold: await setting<number>(c.env, a.unit.id, "kulonleges_ital_arkuszob", 2500),
    canEdit: isAdmin(a),
  });
});

/** Kártyák. ?log=huto: a „Mi a teendő, ha…” gombhoz – az adott naplóhoz tartozók, az eltérés-kártyák elöl. ?all=1: az admin a tervezeteket és a kikapcsoltakat is látja. */
knowledge.get("/cards", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const rows = (await c.env.DB.prepare(`${CARD_SELECT} WHERE k.unit_id = ? ORDER BY k.kind, k.sort, k.title`).bind(a.unit.id).all<CardRow>()).results;
  let items = rows.filter((r) => (q.all === "1" && isAdmin(a) ? true : r.status === "jovahagyva" && r.active)).map(cardDto);
  if (q.log) {
    items = items.filter((k) => k.logKinds.includes(q.log!));
    const dev = (k: { tags: string[] }) => (k.tags.includes("eltérés") ? 0 : 1);
    items.sort((x, y) => dev(x) - dev(y) || x.sort - y.sort);
  }
  return c.json({ items });
});

knowledge.get("/cards/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${CARD_SELECT} WHERE k.id = ? AND k.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<CardRow>();
  if (!r || !cardVisible(a, r)) return c.json({ error: "Nincs ilyen kártya." }, 404);
  return c.json(cardDto(r));
});

const CARD_COLS: [keyof ReturnType<typeof cardCols>, string][] = [
  ["kind", "Fajta"],
  ["title", "Cím"],
  ["body", "Szöveg"],
  ["steps", "Teendők"],
  ["donts", "Mit ne tegyél"],
  ["notify", "Kit értesíts"],
  ["phones", "Telefonszámok"],
  ["incident", "Jelentés"],
  ["tags", "Címkék"],
  ["log_kinds", "Naplók"],
  ["source", "Forrás"],
  ["active", "Aktív"],
  ["sort", "Sorrend"],
];
function cardCols(k: ReturnType<typeof cleanCard> extends infer R ? (R extends { card: infer C } ? C : never) : never) {
  return {
    kind: k.kind,
    title: k.title,
    body: k.body,
    steps: JSON.stringify(k.steps),
    donts: JSON.stringify(k.donts),
    notify: k.notify,
    phones: JSON.stringify(k.phones),
    incident: k.incident,
    tags: JSON.stringify(k.tags),
    log_kinds: JSON.stringify(k.logKinds),
    source: k.source,
    active: k.active ? 1 : 0,
    sort: k.sort,
  };
}

/** Új kártya (admin). Jóváhagyás nélkül tervezet; a dolgozó csak a jóváhagyás után látja. */
knowledge.post("/cards", requireAdmin, async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ approve: boolean }>(c);
  const res = cleanCard(body, INCIDENT_KEYS);
  if ("error" in res) return c.json({ error: res.error }, 400);
  const id = crypto.randomUUID();
  const v = cardCols(res.card);
  const approve = body.approve === true;
  const t = now();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO knowledge_cards (id, unit_id, kind, title, body, steps, donts, notify, phones, incident, tags, log_kinds, source, active, sort, status, approved_by, approved_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, a.unit.id, v.kind, v.title, v.body, v.steps, v.donts, v.notify, v.phones, v.incident, v.tags, v.log_kinds, v.source, v.active, v.sort, approve ? "jovahagyva" : "tervezet", approve ? a.user.id : null, approve ? t : null, a.user.id, t),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "knowledge_card", entityId: id, newValue: { title: v.title, kind: v.kind, status: approve ? "jovahagyva" : "tervezet" } }),
  ]);
  return c.json({ id }, 201);
});

/** Kártya módosítása (admin). A tartalom változása tervezetbe teszi, hacsak a mentéssel együtt jóvá nem hagyja. */
knowledge.put("/cards/:id", requireAdmin, async (c) => {
  const a = c.get("actor");
  const id = c.req.param("id");
  const old = await c.env.DB.prepare("SELECT * FROM knowledge_cards WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<CardRow>();
  if (!old) return c.json({ error: "Nincs ilyen kártya." }, 404);
  const body = await readJson<{ approve: boolean }>(c);
  const res = cleanCard(body, INCIDENT_KEYS);
  if ("error" in res) return c.json({ error: res.error }, 400);
  const v = cardCols(res.card);
  const changed = CARD_COLS.filter(([k]) => (old as unknown as Record<string, unknown>)[k] !== v[k]);
  const contentChanged = changed.some(([k]) => k !== "active" && k !== "sort");
  const approve = body.approve === true;
  const status = approve ? "jovahagyva" : contentChanged ? "tervezet" : old.status;
  if (!changed.length && status === old.status) return c.json({ ok: true, status });
  const t = now();
  const stmts = [
    c.env.DB.prepare(
      `UPDATE knowledge_cards SET kind = ?, title = ?, body = ?, steps = ?, donts = ?, notify = ?, phones = ?, incident = ?, tags = ?, log_kinds = ?, source = ?, active = ?, sort = ?,
         status = ?, approved_by = ?, approved_at = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
    ).bind(
      v.kind, v.title, v.body, v.steps, v.donts, v.notify, v.phones, v.incident, v.tags, v.log_kinds, v.source, v.active, v.sort,
      status, approve ? a.user.id : old.approved_by, approve ? t : old.approved_at, a.user.id, t, id,
    ),
    ...changed.map(([k, label]) =>
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "knowledge_card", entityId: id, field: label, oldValue: (old as unknown as Record<string, unknown>)[k], newValue: v[k] }),
    ),
  ];
  if (status !== old.status) stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: approve ? "approve" : "update", entity: "knowledge_card", entityId: id, field: "Állapot", oldValue: old.status, newValue: status }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, status });
});

/** Jóváhagyás (vezetőség): ettől kezdve a dolgozók is látják. */
knowledge.post("/cards/:id/approve", requireAdmin, async (c) => {
  const a = c.get("actor");
  const id = c.req.param("id");
  const old = await c.env.DB.prepare("SELECT status FROM knowledge_cards WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<CardRow>();
  if (!old) return c.json({ error: "Nincs ilyen kártya." }, 404);
  if (old.status === "jovahagyva") return c.json({ ok: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE knowledge_cards SET status = 'jovahagyva', approved_by = ?, approved_at = ? WHERE id = ?").bind(a.user.id, now(), id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "approve", entity: "knowledge_card", entityId: id, field: "Állapot", oldValue: old.status, newValue: "jovahagyva" }),
  ]);
  return c.json({ ok: true });
});

/** Helyzetkártya: egy gombbal üzenet a vezetőnek (adminok és az eltérés-riasztás címzettjei). Öt percen belül ugyanarra a kártyára egyszer megy ki. */
knowledge.post("/cards/:id/alert", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${CARD_SELECT} WHERE k.id = ? AND k.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<CardRow>();
  if (!r || r.kind !== "helyzet" || !cardVisible(a, r)) return c.json({ error: "Nincs ilyen helyzetkártya." }, 404);
  const body = await readJson<{ note: string }>(c);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  const to = [...new Set([...(await admins(c.env, a.unit.id)), ...(await permHolders(c.env, a.unit.id, "riasztas"))])].filter((u) => u !== a.user.id);
  if (!to.length) return c.json({ error: "Nincs kinek szólni: nincs beállított vezető vagy riasztási címzett." }, 409);
  const slot = Math.floor(Date.now() / 300_000);
  const created = await notify(
    c.env,
    a.unit.id,
    to.map((u) => ({
      userId: u,
      kind: "riasztas" as const,
      title: `Segítség kell: ${r.title}`,
      body: `${a.user.display_name} a „${r.title}” helyzetkártyáról jelez.${note ? ` Megjegyzés: ${note}` : ""}`,
      link: `#/m/tudas/k/${r.id}`,
      dedupeKey: `helyzet:${r.id}:${a.user.id}:${slot}`,
      escalate: true,
    })),
  );
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "alert", entity: "knowledge_card", entityId: r.id, newValue: { recipients: to.length, note: note || null } }).run();
  return c.json({ ok: true, sent: created.length, already: created.length === 0 });
});

// --- Ételek, italok: allergénmátrix, készítési mód, termékkártya ---

const DISH_SELECT = `SELECT d.*, u.display_name AS checked_by_name FROM dishes d LEFT JOIN users u ON u.id = d.allergen_checked_by`;

function dishDto(r: DishRow, threshold: number, acked: Map<string, string>) {
  const special = isSpecial(r, threshold);
  const ackAt = acked.get(`${r.id}:${r.card_version}`) ?? null;
  return {
    id: r.id,
    kind: r.kind,
    menuGroup: r.menu_group,
    name: r.name,
    price: r.price,
    allergens: json<string[]>(r.allergens, []),
    allergenNote: r.allergen_note,
    allergenChecked: !!r.allergen_checked_at,
    allergenCheckedAt: r.allergen_checked_at,
    allergenCheckedByName: r.checked_by_name ?? null,
    prepMode: r.prep_mode,
    prepNote: r.prep_note,
    special,
    specialManual: r.special,
    description: r.description,
    origin: r.origin,
    taste: r.taste,
    serving: r.serving,
    faq: json<{ q: string; a: string }[]>(r.faq, []),
    photoId: r.photo_id,
    hasCard: !!(r.description || r.origin || r.taste || r.serving || r.photo_id || r.faq !== "[]"),
    /** Különleges ital, amelynek még nincs kártyája: a backoffice jelzi. */
    needsCard: special && !(r.description || r.taste || r.serving),
    isNew: !!r.is_new,
    ackRequired: !!r.ack_required,
    cardVersion: r.card_version,
    ackedAt: ackAt,
    needsAck: !!r.ack_required && r.card_version > 0 && !ackAt,
    active: !!r.active,
    sort: r.sort,
    updatedAt: r.updated_at,
  };
}

async function myAcks(c: { env: AppEnv["Bindings"] }, a: Actor): Promise<Map<string, string>> {
  const rows = (await c.env.DB.prepare("SELECT item_id, version, at FROM knowledge_acks WHERE item_type = 'termek' AND user_id = ?").bind(a.user.id).all<{ item_id: string; version: number; at: string }>())
    .results;
  return new Map(rows.map((r) => [`${r.item_id}:${r.version}`, r.at]));
}

/** Az étel- és itallista (allergénmátrix és termékkártyák egyben). ?all=1: az admin a kikapcsoltakat is látja. */
knowledge.get("/dishes", async (c) => {
  const a = c.get("actor");
  const all = c.req.query("all") === "1" && isAdmin(a);
  const rows = (await c.env.DB.prepare(`${DISH_SELECT} WHERE d.unit_id = ? ${all ? "" : "AND d.active = 1"} ORDER BY d.kind, d.sort, d.name`).bind(a.unit.id).all<DishRow>()).results;
  const threshold = await setting<number>(c.env, a.unit.id, "kulonleges_ital_arkuszob", 2500);
  const acked = await myAcks(c, a);
  return c.json({ threshold, items: rows.map((r) => dishDto(r, threshold, acked)) });
});

knowledge.get("/dishes/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${DISH_SELECT} WHERE d.id = ? AND d.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<DishRow>();
  if (!r || (!r.active && !isAdmin(a))) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const threshold = await setting<number>(c.env, a.unit.id, "kulonleges_ital_arkuszob", 2500);
  return c.json(dishDto(r, threshold, await myAcks(c, a)));
});

/** A Mai teendőim képernyőhöz: hány termékkártya vár nyugtázásra tőlem. */
knowledge.get("/pending", async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      `SELECT d.id, d.name FROM dishes d WHERE d.unit_id = ? AND d.active = 1 AND d.ack_required = 1 AND d.card_version > 0
         AND NOT EXISTS (SELECT 1 FROM knowledge_acks k WHERE k.item_type = 'termek' AND k.item_id = d.id AND k.version = d.card_version AND k.user_id = ?)
       ORDER BY d.updated_at DESC LIMIT 20`,
    )
      .bind(a.unit.id, a.user.id)
      .all<{ id: string; name: string }>()
  ).results;
  return c.json({ items: rows });
});

/** Nyugtázás: elolvastam a termékkártya jelenlegi változatát. */
knowledge.post("/dishes/:id/ack", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT id, card_version, active FROM dishes WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<DishRow>();
  if (!r || !r.active) return c.json({ error: "Nincs ilyen tétel." }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO knowledge_acks (item_type, item_id, version, user_id, at) VALUES ('termek', ?, ?, ?, ?)").bind(r.id, r.card_version, a.user.id, now()).run();
  return c.json({ ok: true });
});

/** Ki nyugtázta a kártya jelenlegi változatát, és ki nem (a dolgozók közül). */
knowledge.get("/dishes/:id/acks", requireAdmin, async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT id, card_version FROM dishes WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<DishRow>();
  if (!r) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const acks = (await c.env.DB.prepare("SELECT user_id, at FROM knowledge_acks WHERE item_type = 'termek' AND item_id = ? AND version = ?").bind(r.id, r.card_version).all<{ user_id: string; at: string }>()).results;
  const at = new Map(acks.map((x) => [x.user_id, x.at]));
  const people = (await members(c.env, a.unit.id)).filter((m) => m.workRoles.length > 0 || at.has(m.id));
  return c.json({ version: r.card_version, people: people.map((m) => ({ id: m.id, name: m.name, at: at.get(m.id) ?? null })).sort((x, y) => (x.at ? 1 : 0) - (y.at ? 1 : 0) || x.name.localeCompare(y.name, "hu")) });
});

type DishCols = ReturnType<typeof dishCols>;
function dishCols(d: Extract<ReturnType<typeof cleanDish>, { dish: unknown }>["dish"]) {
  return {
    kind: d.kind,
    menu_group: d.menuGroup,
    name: d.name,
    price: d.price,
    allergens: JSON.stringify(d.allergens),
    allergen_note: d.allergenNote,
    prep_mode: d.prepMode,
    prep_note: d.prepNote,
    special: d.special,
    description: d.description,
    origin: d.origin,
    taste: d.taste,
    serving: d.serving,
    faq: JSON.stringify(d.faq),
    photo_id: d.photoId,
    is_new: d.isNew ? 1 : 0,
    ack_required: d.ackRequired ? 1 : 0,
    active: d.active ? 1 : 0,
    sort: d.sort,
  };
}
const DISH_LABELS: Record<keyof DishCols, string> = {
  kind: "Fajta",
  menu_group: "Étlapcsoport",
  name: "Név",
  price: "Ár",
  allergens: "Allergének",
  allergen_note: "Allergén-megjegyzés",
  prep_mode: "Készítési mód",
  prep_note: "Készítés megjegyzés",
  special: "Különleges (kézi)",
  description: "Mi ez",
  origin: "Eredet",
  taste: "Ízvilág",
  serving: "Hogyan kínáld",
  faq: "Vendégkérdések",
  photo_id: "Fénykép",
  is_new: "Új a kínálatban",
  ack_required: "Nyugtázás kérése",
  active: "Aktív",
  sort: "Sorrend",
};

/** A fénykép csak a saját, még nem csatolt feltöltés vagy a tétel meglévő képe lehet. */
async function photoOk(c: { env: AppEnv["Bindings"] }, a: Actor, photoId: string | null, dishId: string | null): Promise<boolean> {
  if (!photoId) return true;
  const f = await c.env.DB.prepare("SELECT owner_type, owner_id, created_by, content_type FROM attachments WHERE id = ? AND unit_id = ?")
    .bind(photoId, a.unit.id)
    .first<{ owner_type: string | null; owner_id: string | null; created_by: string; content_type: string }>();
  if (!f || !f.content_type.startsWith("image/")) return false;
  return (f.owner_type === null && f.created_by === a.user.id) || (f.owner_type === "termek" && f.owner_id === dishId);
}

/** Ha a kártya nyugtázást kér, a dolgozók értesítést kapnak (változatonként egyszer). */
async function askAcks(c: { env: AppEnv["Bindings"] }, a: Actor, dishId: string, name: string, version: number) {
  const to = (await members(c.env, a.unit.id)).filter((m) => m.workRoles.length > 0 && m.id !== a.user.id).map((m) => m.id);
  await notify(
    c.env,
    a.unit.id,
    to.map((u) => ({
      userId: u,
      kind: "feladat" as const,
      title: `Új termékkártya: ${name}`,
      body: "Olvasd el, és nyugtázd, hogy megismerted.",
      link: `#/m/tudas/t/${dishId}`,
      dedupeKey: `termek:${dishId}:v${version}:${u}`,
    })),
  );
}

knowledge.post("/dishes", requireAdmin, async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ allergenChecked: boolean }>(c);
  const res = cleanDish(body);
  if ("error" in res) return c.json({ error: res.error }, 400);
  const id = crypto.randomUUID();
  if (!(await photoOk(c, a, res.dish.photoId, id))) return c.json({ error: "A fénykép nem csatolható." }, 400);
  const v = dishCols(res.dish);
  const t = now();
  const version = cardContent(v) === cardContent({ description: null, origin: null, taste: null, serving: null, faq: "[]", photo_id: null }) ? 0 : 1;
  const checked = body.allergenChecked === true;
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO dishes (id, unit_id, kind, menu_group, name, price, allergens, allergen_note, prep_mode, prep_note, special, description, origin, taste, serving, faq, photo_id,
         is_new, ack_required, active, sort, card_version, allergen_checked_by, allergen_checked_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, a.unit.id, v.kind, v.menu_group, v.name, v.price, v.allergens, v.allergen_note, v.prep_mode, v.prep_note, v.special, v.description, v.origin, v.taste, v.serving, v.faq, v.photo_id,
      v.is_new, v.ack_required, v.active, v.sort, version, checked ? a.user.id : null, checked ? t : null, a.user.id, t,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "dish", entityId: id, newValue: { name: v.name, kind: v.kind, allergens: res.dish.allergens } }),
  ];
  if (v.photo_id) stmts.push(c.env.DB.prepare("UPDATE attachments SET owner_type = 'termek', owner_id = ? WHERE id = ? AND owner_type IS NULL").bind(id, v.photo_id));
  await c.env.DB.batch(stmts);
  if (v.ack_required && v.active && version > 0) await askAcks(c, a, id, v.name, version);
  return c.json({ id }, 201);
});

/** Tétel módosítása (admin). Az allergén csak itt szerkeszthető; a kártya tartalmának változása új változatot (és új nyugtázást) jelent. */
knowledge.put("/dishes/:id", requireAdmin, async (c) => {
  const a = c.get("actor");
  const id = c.req.param("id");
  const old = await c.env.DB.prepare("SELECT * FROM dishes WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<DishRow>();
  if (!old) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const body = await readJson<{ allergenChecked: boolean }>(c);
  const res = cleanDish(body);
  if ("error" in res) return c.json({ error: res.error }, 400);
  if (!(await photoOk(c, a, res.dish.photoId, id))) return c.json({ error: "A fénykép nem csatolható." }, 400);
  const v = dishCols(res.dish);
  const o = old as unknown as Record<string, unknown>;
  const changed = (Object.keys(DISH_LABELS) as (keyof DishCols)[]).filter((k) => (o[k] ?? null) !== (v[k] ?? null));
  const contentChanged = cardContent(old) !== cardContent(v);
  const version = contentChanged ? old.card_version + 1 : old.card_version;
  const t = now();
  // Allergén-ellenőrzés: a pipa beállítja; az allergének változása pipa nélkül törli (újra ellenőrizni kell).
  const checked = body.allergenChecked === true;
  const allergensChanged = changed.includes("allergens");
  const checkedBy = checked ? (allergensChanged || !old.allergen_checked_by ? a.user.id : old.allergen_checked_by) : allergensChanged || body.allergenChecked === false ? null : old.allergen_checked_by;
  const checkedAt = checked ? (allergensChanged || !old.allergen_checked_at ? t : old.allergen_checked_at) : allergensChanged || body.allergenChecked === false ? null : old.allergen_checked_at;
  const checkChanged = (checkedAt ?? null) !== (old.allergen_checked_at ?? null);
  if (!changed.length && !checkChanged) return c.json({ ok: true, version });
  const stmts = [
    c.env.DB.prepare(
      `UPDATE dishes SET kind = ?, menu_group = ?, name = ?, price = ?, allergens = ?, allergen_note = ?, prep_mode = ?, prep_note = ?, special = ?, description = ?, origin = ?, taste = ?,
         serving = ?, faq = ?, photo_id = ?, is_new = ?, ack_required = ?, active = ?, sort = ?, card_version = ?, allergen_checked_by = ?, allergen_checked_at = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(
      v.kind, v.menu_group, v.name, v.price, v.allergens, v.allergen_note, v.prep_mode, v.prep_note, v.special, v.description, v.origin, v.taste,
      v.serving, v.faq, v.photo_id, v.is_new, v.ack_required, v.active, v.sort, version, checkedBy, checkedAt, a.user.id, t, id,
    ),
    ...changed.map((k) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "dish", entityId: id, field: DISH_LABELS[k], oldValue: o[k], newValue: v[k] })),
  ];
  if (checkChanged) stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "dish", entityId: id, field: "Allergén ellenőrizve", oldValue: old.allergen_checked_at, newValue: checkedAt }));
  if (v.photo_id && v.photo_id !== old.photo_id) stmts.push(c.env.DB.prepare("UPDATE attachments SET owner_type = 'termek', owner_id = ? WHERE id = ? AND owner_type IS NULL").bind(id, v.photo_id));
  await c.env.DB.batch(stmts);
  if (v.ack_required && v.active && version > 0 && (contentChanged || !old.ack_required)) await askAcks(c, a, id, v.name, version);
  return c.json({ ok: true, version });
});
