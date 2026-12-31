// A többi HACCP-napló (5. ütem): hőkezelés, lehűtés, halátvétel és -felbontás, sushi-rizs, saját fagyasztás,
// sütőolaj-csere, ételminta, hőmérő-ellenőrzés, áruátvétel. Határérték-túllépésnél kötelező intézkedés és eltérés.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { notify, permHolders } from "../notify";
import { attachStmts, attachmentsOf } from "./files";
import { myAreas } from "./fridge";
import {
  LOG_DEFS,
  LOG_KINDS,
  cleanData,
  dataText,
  evaluateFollowup,
  evaluateLog,
  logTitle,
  thermometerDue,
  type LogDef,
  type LogKind,
} from "../haccp";

export const haccp = new Hono<AppEnv>();

const LATE_AFTER_MS = 15 * 60_000;
const MAX_BACKDATE_MS = 48 * 3600_000;

export interface LogRow {
  id: string;
  unit_id: string;
  kind: LogKind;
  occurred_at: string;
  recorded_at: string;
  late: number;
  user_id: string | null;
  shift_id: string | null;
  title: string;
  data: string;
  status: "megfelelo" | "elteres" | "selejt";
  problems: string | null;
  action_taken: string | null;
  raw_ok: number | null;
  use_by: string | null;
  pending: number;
  due_at: string | null;
  due_kind: string | null;
  due_notified_at: string | null;
  followup: string | null;
  followup_at: string | null;
  followup_by: string | null;
  parent_id: string | null;
  deviation_id: string | null;
  corrects_id: string | null;
  correction_reason: string | null;
  client_id: string | null;
}

const parse = (s: string | null): Record<string, unknown> => {
  try {
    return s ? (JSON.parse(s) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const parseList = (s: string | null): string[] => {
  try {
    const v = s ? JSON.parse(s) : [];
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

/** Rögzítheti-e: admin mindig; a konyhai naplókat a szakács műszakban; az áruátvételt bárki műszakban. */
async function canRecord(c: { env: Env }, a: Actor, def: LogDef): Promise<string | null> {
  if (isAdmin(a)) return null;
  const { areas, shift } = await myAreas(c, a);
  if (!shift) return "Előbb kezdd el a műszakot.";
  if (def.area === "konyha" && !areas.includes("konyha")) return "Ezt a naplót a konyhai műszak vezeti.";
  return null;
}

async function kindsFor(c: { env: Env }, a: Actor): Promise<LogKind[]> {
  if (isAdmin(a)) return [...LOG_KINDS];
  const { areas, shift } = await myAreas(c, a);
  if (!shift) return [];
  return LOG_KINDS.filter((k) => LOG_DEFS[k].area === "barki" || areas.includes("konyha"));
}

function dto(r: LogRow & { user_name?: string | null; followup_by_name?: string | null; corrected_by_id?: string | null }, tz: string, files?: Record<string, unknown[]>) {
  const def = LOG_DEFS[r.kind];
  const data = parse(r.data);
  const fu = r.followup ? parse(r.followup) : null;
  return {
    id: r.id,
    kind: r.kind,
    kindTitle: def.title,
    form: def.form,
    occurredAt: r.occurred_at,
    recordedAt: r.recorded_at,
    late: !!r.late,
    userName: r.user_name ?? null,
    title: r.title,
    data,
    fields: dataText(def.fields, data, tz),
    status: r.status,
    problems: parseList(r.problems),
    actionTaken: r.action_taken,
    rawOk: r.raw_ok === null ? null : !!r.raw_ok,
    useBy: r.use_by,
    pending: !!r.pending,
    dueAt: r.due_at,
    dueKind: r.due_kind,
    followup: fu,
    followupFields: fu && def.followup ? dataText(def.followup.fields, fu, tz) : [],
    followupAt: r.followup_at,
    followupByName: r.followup_by_name ?? null,
    parentId: r.parent_id,
    deviationId: r.deviation_id,
    correctsId: r.corrects_id,
    correctionReason: r.correction_reason,
    correctedById: r.corrected_by_id ?? null,
    attachments: files?.[r.id] ?? [],
  };
}

const SELECT = `SELECT h.*, u.display_name AS user_name, fu.display_name AS followup_by_name,
  (SELECT c2.id FROM haccp_logs c2 WHERE c2.corrects_id = h.id) AS corrected_by_id
  FROM haccp_logs h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN users fu ON fu.id = h.followup_by`;

/** Naplótípusok és mezőik a felületnek, és hogy a felhasználó melyiket rögzítheti most. */
haccp.get("/meta", async (c) => {
  const a = c.get("actor");
  return c.json({ defs: LOG_KINDS.map((k) => LOG_DEFS[k]), canRecord: await kindsFor(c, a) });
});

/** Választható értékek: fagyasztók és az elmúlt két hét halátvételei. */
haccp.get("/options", async (c) => {
  const a = c.get("actor");
  const freezers = (
    await c.env.DB.prepare("SELECT id, code, name, location FROM equipment WHERE unit_id = ? AND kind = 'fagyaszto' AND active = 1 ORDER BY sort, code")
      .bind(a.unit.id)
      .all<{ id: string; code: string; name: string | null; location: string | null }>()
  ).results;
  const fish = (
    await c.env.DB.prepare(
      `SELECT id, title, occurred_at, raw_ok, use_by, data FROM haccp_logs
       WHERE unit_id = ? AND kind = 'halatvetel' AND occurred_at > ? AND id NOT IN (SELECT corrects_id FROM haccp_logs WHERE corrects_id IS NOT NULL)
       ORDER BY occurred_at DESC LIMIT 30`,
    )
      .bind(a.unit.id, new Date(Date.now() - 14 * 24 * 3600_000).toISOString())
      .all<{ id: string; title: string; occurred_at: string; raw_ok: number | null; use_by: string | null; data: string }>()
  ).results;
  return c.json({
    freezers: freezers.map((f) => ({ id: f.id, label: [f.code, f.name, f.location].filter(Boolean).join(" · ") })),
    fish: fish.map((f) => {
      const d = parse(f.data);
      return { id: f.id, title: f.title, occurredAt: f.occurred_at, rawOk: f.raw_ok === null ? null : !!f.raw_ok, useBy: f.use_by, allapot: d.allapot ?? null, beszallito: d.beszallito ?? null };
    }),
  });
});

/** Folyamatban lévő tételek (időzítők) és a havi hőmérő-ellenőrzés állapota. */
haccp.get("/open", async (c) => {
  const a = c.get("actor");
  const kinds = await kindsFor(c, a);
  const rows = kinds.length
    ? (
        await c.env.DB.prepare(`${SELECT} WHERE h.unit_id = ? AND h.pending = 1 AND h.kind IN (${kinds.map(() => "?").join(",")}) ORDER BY h.due_at LIMIT 100`)
          .bind(a.unit.id, ...kinds)
          .all<LogRow>()
      ).results
    : [];
  const last = await c.env.DB.prepare("SELECT MAX(occurred_at) AS t FROM haccp_logs WHERE unit_id = ? AND kind = 'homero' AND status = 'megfelelo'")
    .bind(a.unit.id)
    .first<{ t: string | null }>();
  return c.json({ items: rows.map((r) => dto(r, a.unit.timezone)), thermometer: { lastAt: last?.t ?? null, ...thermometerDue(last?.t ?? null, new Date()) }, canRecord: kinds });
});

/** Lista: vezető mindent lát; a dolgozó az elmúlt 7 nap bejegyzéseit. */
haccp.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["h.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (q.kind && (LOG_KINDS as readonly string[]).includes(q.kind)) {
    where.push("h.kind = ?");
    args.push(q.kind);
  }
  if (q.status === "nem_megfelelo") where.push("h.status <> 'megfelelo'");
  const minFrom = isLeader(a) ? null : new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const from = [q.from, minFrom].filter(Boolean).sort().pop();
  if (from) {
    where.push("h.occurred_at >= ?");
    args.push(from);
  }
  if (q.to) {
    where.push("h.occurred_at < ?");
    args.push(q.to);
  }
  const rows = (await c.env.DB.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY h.occurred_at DESC LIMIT 1000`).bind(...args).all<LogRow>()).results;
  const files = await attachmentsOf(c.env, "haccp", rows.map((r) => r.id));
  return c.json(rows.map((r) => dto(r, a.unit.timezone, files)));
});

haccp.get("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${SELECT} WHERE h.id = ? AND h.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<LogRow>();
  if (!r) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  const files = await attachmentsOf(c.env, "haccp", [r.id]);
  const out = dto(r, a.unit.timezone, files);
  const parent = r.parent_id ? await c.env.DB.prepare("SELECT id, kind, title, occurred_at FROM haccp_logs WHERE id = ?").bind(r.parent_id).first() : null;
  const children = (await c.env.DB.prepare("SELECT id, kind, title, occurred_at, status FROM haccp_logs WHERE parent_id = ? ORDER BY occurred_at").bind(r.id).all()).results;
  return c.json({ ...out, parent, children, canFollowup: !!(r.pending && LOG_DEFS[r.kind].followup && !(await canRecord(c, a, LOG_DEFS[r.kind]))) });
});

interface NewLog {
  kind: LogKind;
  data: Record<string, unknown>;
  occurredAt: string;
  actionTaken: string;
  attachmentIds: string[];
  parentId: string;
  clientId: string;
}

type Prepared =
  | { error: string; status: 400 | 403 | 404 | 422; extra?: Record<string, unknown> }
  | { ok: true; def: LogDef; data: Record<string, unknown>; at: Date; late: boolean; ev: ReturnType<typeof evaluateLog>; actionTaken: string; title: string; parentId: string | null; hasPhoto: boolean };

/** Közös ellenőrzés új bejegyzéshez és javításhoz. */
async function prepare(env: Env, a: Actor, b: Partial<NewLog>, opts: { at?: Date } = {}): Promise<Prepared> {
  if (!b.kind || !(LOG_KINDS as readonly string[]).includes(b.kind)) return { error: "Ismeretlen napló.", status: 400 };
  const def = LOG_DEFS[b.kind];
  const now = new Date();
  let at = opts.at ?? now;
  if (!opts.at && b.occurredAt) {
    const t = new Date(b.occurredAt);
    if (Number.isNaN(t.getTime())) return { error: "Hibás időpont.", status: 400 };
    if (now.getTime() - t.getTime() > MAX_BACKDATE_MS) return { error: "48 óránál régebbi esemény nem rögzíthető utólag.", status: 400 };
    at = t.getTime() > now.getTime() ? now : t;
  }
  const { data, missing, invalid } = cleanData(def.fields, b.data);
  if (invalid.length) return { error: `Hibás érték: ${invalid.join(", ")}.`, status: 400 };
  // A fénykép külön mező: a csatolt fájlok száma alapján kötelező.
  const photoField = def.fields.find((f) => f.type === "photos" && f.required);
  const hasPhoto = Array.isArray(b.attachmentIds) && b.attachmentIds.length > 0;
  if (photoField && !hasPhoto) {
    const si = photoField.showIf;
    const visible = !si || (si.not ? data[si.key] !== si.value : data[si.key] === si.value);
    if (visible) missing.push(photoField.label);
  }
  if (missing.length) return { error: `Hiányzik: ${missing.join(", ")}.`, status: 400 };
  if (b.kind === "lehutes") {
    const end = Date.parse(String(data.fozes_vege));
    if (end > now.getTime() + 5 * 60_000) return { error: "A főzés vége nem lehet a jövőben.", status: 400 };
  }

  let fish: { rawOk: boolean | null; useBy: string | null; title: string } | null = null;
  let parentId: string | null = null;
  if (b.kind === "halbontas" && typeof (b.data as Record<string, unknown>)?.tetel === "string" && (b.data as Record<string, unknown>).tetel) {
    const f = await env.DB.prepare("SELECT id, title, raw_ok, use_by FROM haccp_logs WHERE id = ? AND unit_id = ? AND kind = 'halatvetel'")
      .bind((b.data as Record<string, unknown>).tetel, a.unit.id)
      .first<{ id: string; title: string; raw_ok: number | null; use_by: string | null }>();
    if (!f) return { error: "Nincs ilyen halátvétel.", status: 404 };
    fish = { rawOk: f.raw_ok === null ? null : !!f.raw_ok, useBy: f.use_by, title: f.title };
    parentId = f.id;
  }
  if (b.parentId && b.kind === "hokezeles") {
    const p = await env.DB.prepare("SELECT id FROM haccp_logs WHERE id = ? AND unit_id = ? AND kind = 'hokezeles'").bind(b.parentId, a.unit.id).first<{ id: string }>();
    if (!p) return { error: "Nincs ilyen előző mérés.", status: 404 };
    parentId = p.id;
  }

  const ev = evaluateLog(def.kind, data, at, { tz: a.unit.timezone, fish });
  const actionTaken = (b.actionTaken ?? "").trim().slice(0, 2000);
  if (ev.status !== "megfelelo" && !actionTaken) {
    return { error: "Határérték-túllépés: írd be, mit tettél.", status: 422, extra: { needsAction: true, problems: ev.problems, guidance: ev.guidance } };
  }
  return { ok: true, def, data, at, late: now.getTime() - at.getTime() > LATE_AFTER_MS, ev, actionTaken, title: logTitle(def.kind, data), parentId, hasPhoto };
}

function deviationStmts(env: Env, a: Actor, logId: string, def: LogDef, title: string, at: Date, problems: string[], action: string, deviationId: string) {
  return [
    env.DB.prepare(
      `INSERT INTO deviations (id, unit_id, source_type, source_id, occurred_at, title, description, location, product, immediate_action, reported_by)
       VALUES (?, ?, 'kezi', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      deviationId,
      a.unit.id,
      logId,
      at.toISOString(),
      `${def.title}: ${title} – ${problems[0] ?? "nem megfelelő"}`.slice(0, 300),
      `${problems.join(". ")}. (${def.form})`,
      null,
      title,
      action,
      a.user.id,
    ),
    changeStmt(env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "deviation", entityId: deviationId, newValue: { haccpLogId: logId } }),
  ];
}

function alertLeaders(c: { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } }, a: Actor, def: LogDef, title: string, problems: string[], action: string, deviationId: string) {
  const job = permHolders(c.env, a.unit.id, "riasztas").then((to) =>
    notify(
      c.env,
      a.unit.id,
      to.map((u) => ({
        userId: u,
        kind: "riasztas" as const,
        title: `Eltérés: ${def.title.split(",")[0]} – ${title}`,
        body: `${problems.join(". ")}. Rögzítette: ${a.user.display_name}. Intézkedés: ${action}`,
        link: "#/m/elteresek",
        dedupeKey: `riasztas:${deviationId}`,
        escalate: true,
      })),
    ),
  );
  try {
    c.executionCtx.waitUntil(job.catch((e) => console.error("riasztas", e)));
  } catch {
    return job.catch(() => {});
  }
}

haccp.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<NewLog>(c);
  const db = c.env.DB;
  if (b.clientId) {
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(b.clientId)) return c.json({ error: "Hibás azonosító." }, 400);
    const dup = await db.prepare("SELECT id, status FROM haccp_logs WHERE client_id = ?").bind(b.clientId).first<{ id: string; status: string }>();
    if (dup) return c.json({ id: dup.id, status: dup.status, duplicate: true });
  }
  if (b.kind && LOG_DEFS[b.kind]) {
    const deny = await canRecord(c, a, LOG_DEFS[b.kind]);
    if (deny) return c.json({ error: deny }, 403);
  }
  const p = await prepare(c.env, a, b);
  if (!("ok" in p)) return c.json({ error: p.error, ...p.extra }, p.status);
  const { def, data, at, ev, actionTaken, title, parentId } = p;
  const { shift } = await myAreas(c, a);
  const id = crypto.randomUUID();
  const deviationId = ev.status !== "megfelelo" ? crypto.randomUUID() : null;
  const stmts: D1PreparedStatement[] = [];
  // Ha a deviations sor előbb jön, a haccp_logs hivatkozhat rá.
  if (deviationId) stmts.push(...deviationStmts(c.env, a, id, def, title, at, ev.problems, actionTaken, deviationId));
  stmts.push(
    db
      .prepare(
        `INSERT INTO haccp_logs (id, unit_id, kind, occurred_at, recorded_at, late, user_id, shift_id, title, data, status, problems, action_taken,
           raw_ok, use_by, pending, due_at, due_kind, parent_id, deviation_id, client_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        a.unit.id,
        def.kind,
        at.toISOString(),
        new Date().toISOString(),
        p.late ? 1 : 0,
        a.user.id,
        shift?.id ?? null,
        title,
        JSON.stringify(data),
        ev.status,
        ev.problems.length ? JSON.stringify(ev.problems) : null,
        actionTaken || null,
        ev.rawOk === null ? null : ev.rawOk ? 1 : 0,
        ev.useBy,
        ev.pending ? 1 : 0,
        ev.dueAt,
        ev.dueKind,
        parentId,
        deviationId,
        b.clientId ?? null,
      ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "haccp_log", entityId: id, newValue: { kind: def.kind, title } }),
    ...(await attachStmts(c.env, a, b.attachmentIds, "haccp", id)),
  );
  // Melegen tartás újramérése: az előző mérés időzítője lezárul.
  if (parentId && def.kind === "hokezeles") {
    stmts.push(
      db
        .prepare("UPDATE haccp_logs SET pending = 0, followup = ?, followup_at = ?, followup_by = ? WHERE id = ? AND pending = 1")
        .bind(JSON.stringify({ ujrameres: id }), new Date().toISOString(), a.user.id, parentId),
    );
  }
  await db.batch(stmts);
  if (deviationId) await alertLeaders(c, a, def, title, ev.problems, actionTaken, deviationId);
  return c.json({ id, status: ev.status, problems: ev.problems, guidance: ev.guidance, notice: ev.notice, useBy: ev.useBy, dueAt: ev.dueAt, rawOk: ev.rawOk, deviationId, late: p.late }, 201);
});

/** Utólagos lépés: lehűtés 2 órás mérése, melegen tartás vége, maradék sorsa, minta megsemmisítése. Egyszer rögzíthető. */
haccp.post("/:id/followup", async (c) => {
  const a = c.get("actor");
  const db = c.env.DB;
  const r = await db.prepare("SELECT * FROM haccp_logs WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<LogRow>();
  if (!r) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  const def = LOG_DEFS[r.kind];
  if (!def.followup) return c.json({ error: "Ehhez a naplóhoz nincs utólagos lépés." }, 400);
  if (!r.pending || r.followup_at) return c.json({ error: "Ezt már rögzítették." }, 409);
  const deny = await canRecord(c, a, def);
  if (deny) return c.json({ error: deny }, 403);
  const b = await readJson<{ data: Record<string, unknown>; actionTaken: string }>(c);
  const { data: f, missing, invalid } = cleanData(def.followup.fields, b.data);
  if (invalid.length) return c.json({ error: `Hibás érték: ${invalid.join(", ")}.` }, 400);
  if (missing.length) return c.json({ error: `Hiányzik: ${missing.join(", ")}.` }, 400);
  if (typeof f.ido === "string" && Date.parse(f.ido) > Date.now() + 5 * 60_000) return c.json({ error: "A mérés ideje nem lehet a jövőben." }, 400);
  const d = parse(r.data);
  const ev = evaluateFollowup(r.kind, d, f);
  const actionTaken = (b.actionTaken ?? "").trim().slice(0, 2000);
  if (ev.status !== "megfelelo" && !actionTaken) return c.json({ error: "Határérték-túllépés: írd be, mit tettél.", needsAction: true, problems: ev.problems, guidance: ev.guidance }, 422);
  const status = ev.status === "selejt" || r.status === "selejt" ? "selejt" : ev.status === "elteres" || r.status === "elteres" ? "elteres" : "megfelelo";
  const problems = [...parseList(r.problems), ...ev.problems];
  const now = new Date();
  const stmts: D1PreparedStatement[] = [];
  let deviationId: string | null = null;
  if (ev.status !== "megfelelo") {
    deviationId = crypto.randomUUID();
    stmts.push(...deviationStmts(c.env, a, r.id, def, r.title, now, ev.problems, actionTaken, deviationId));
  }
  const fu = { ...f, ...(actionTaken ? { intezkedes: actionTaken } : {}) };
  stmts.push(
    db
      .prepare(
        `UPDATE haccp_logs SET pending = 0, followup = ?, followup_at = ?, followup_by = ?, status = ?, problems = ?,
           use_by = COALESCE(?, use_by), deviation_id = COALESCE(deviation_id, ?) WHERE id = ? AND pending = 1 AND followup_at IS NULL`,
      )
      .bind(JSON.stringify(fu), now.toISOString(), a.user.id, status, problems.length ? JSON.stringify(problems) : null, ev.useBy ?? null, deviationId, r.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "followup", entity: "haccp_log", entityId: r.id, newValue: fu }),
  );
  await db.batch(stmts);
  if (deviationId) await alertLeaders(c, a, def, r.title, ev.problems, actionTaken, deviationId);
  return c.json({ ok: true, status, problems: ev.problems, guidance: ev.guidance, useBy: ev.useBy ?? r.use_by });
});

/** Javítás: új bejegyzés kötelező indoklással, az eredeti látható marad (5. fejezet 1. szabály). Saját, 24 órán belüli, vagy admin. */
haccp.post("/:id/correct", async (c) => {
  const a = c.get("actor");
  const db = c.env.DB;
  const orig = await db.prepare("SELECT * FROM haccp_logs WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<LogRow>();
  if (!orig) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  if (await db.prepare("SELECT id FROM haccp_logs WHERE corrects_id = ?").bind(orig.id).first()) return c.json({ error: "Ezt a bejegyzést már javították; a javítást javítsd." }, 409);
  const own = orig.user_id === a.user.id && Date.now() - Date.parse(orig.recorded_at) < 24 * 3600_000;
  if (!own && !isAdmin(a)) return c.json({ error: "Csak a saját, 24 órán belüli bejegyzésedet javíthatod." }, 403);
  const b = await readJson<NewLog & { reason: string }>(c);
  const reason = (b.reason ?? "").trim();
  if (!reason) return c.json({ error: "A javításhoz indoklás kell." }, 400);
  const p = await prepare(c.env, a, { ...b, kind: orig.kind, parentId: orig.parent_id ?? undefined }, { at: new Date(orig.occurred_at) });
  if (!("ok" in p)) return c.json({ error: p.error, ...p.extra }, p.status);
  const { def, data, at, ev, actionTaken, title } = p;
  const id = crypto.randomUUID();
  const deviationId = ev.status !== "megfelelo" && !orig.deviation_id ? crypto.randomUUID() : null;
  // Az utólagos lépés (ha már megtörtént) az eredetin marad; a javítás csak akkor vár rá, ha az eredeti is várt.
  const pending = orig.pending && ev.pending ? 1 : 0;
  const stmts: D1PreparedStatement[] = [];
  if (deviationId) stmts.push(...deviationStmts(c.env, a, id, def, title, at, ev.problems, actionTaken, deviationId));
  stmts.push(
    db
      .prepare(
        `INSERT INTO haccp_logs (id, unit_id, kind, occurred_at, recorded_at, late, user_id, shift_id, title, data, status, problems, action_taken,
           raw_ok, use_by, pending, due_at, due_kind, due_notified_at, followup, followup_at, followup_by, parent_id, deviation_id, corrects_id, correction_reason)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        a.unit.id,
        orig.kind,
        orig.occurred_at,
        new Date().toISOString(),
        a.user.id,
        orig.shift_id,
        title,
        JSON.stringify(data),
        ev.status,
        ev.problems.length ? JSON.stringify(ev.problems) : null,
        actionTaken || null,
        ev.rawOk === null ? null : ev.rawOk ? 1 : 0,
        orig.followup_at && orig.use_by && orig.kind === "lehutes" ? orig.use_by : ev.useBy,
        pending,
        ev.dueAt,
        ev.dueKind,
        orig.due_notified_at,
        orig.followup,
        orig.followup_at,
        orig.followup_by,
        orig.parent_id,
        deviationId ?? orig.deviation_id,
        orig.id,
        reason.slice(0, 500),
      ),
    db.prepare("UPDATE haccp_logs SET pending = 0 WHERE id = ?").bind(orig.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "correct", entity: "haccp_log", entityId: orig.id, newValue: data, reason }),
    ...(await attachStmts(c.env, a, b.attachmentIds, "haccp", id)),
  );
  await db.batch(stmts);
  if (deviationId) await alertLeaders(c, a, def, title, ev.problems, actionTaken, deviationId);
  return c.json({ id, status: ev.status, problems: ev.problems, guidance: ev.guidance }, 201);
});
