// 10. ütem: vezetői eszközök – műszak végi átnézés, havi belső ellenőrzőlista, oktatás és megismerési nyilatkozat.
import { Hono } from "hono";
import type { Actor, AppEnv, Env, UnitRow } from "../types";
import { ROLE_AREA, WORK_ROLES, isAdmin, isLeader, parseJsonArray } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { computeTasks, type Area } from "../lists";
import { localParts, addDays } from "../time";
import { members, notify, type NewNotif } from "../notify";
import { MONTHLY_QUESTIONS, STATEMENT_TEXT, STATEMENT_VERSION, TRAINING_KINDS, cleanAnswers, periodOf, trainingGaps, type Answer, type TrainingKind } from "../leader";

export const leader = new Hono<AppEnv>();

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const AREA_LABEL: Record<Area, string> = { pult: "Pult", konyha: "Konyha" };
const json = <T>(s: string | null, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};
const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;

// ---------------- Műszak végi átnézés ----------------

/** Mely területeket nézheti át: admin mindkettőt, a műszakfelelős a saját munkaszerepei területét. */
export function reviewAreas(a: Pick<Actor, "isSuperadmin" | "leaderRole" | "perms" | "workRoles">): Area[] {
  if (a.isSuperadmin || a.leaderRole === "admin") return ["pult", "konyha"];
  if (!a.perms.includes("muszakfelelos")) return [];
  return [...new Set(a.workRoles.map((r) => ROLE_AREA[r]))];
}

/** A nap állapota egy területen: feladatok, eltérések, HACCP-bejegyzések, műszakok (az átnézéshez). */
async function daySummary(env: Env, unit: UnitRow, area: Area, now: Date) {
  const board = await computeTasks(env, unit, now, [area]);
  const day = board.day;
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 3 * 3600_000).toISOString();
  const to = new Date(Date.parse(`${day}T00:00:00Z`) + 30 * 3600_000).toISOString();
  const role = area === "pult" ? "pultos" : "szakacs";
  const [dev, haccp, shifts] = await Promise.all([
    env.DB.prepare("SELECT id, title, status FROM deviations WHERE unit_id = ? AND occurred_at BETWEEN ? AND ? ORDER BY occurred_at").bind(unit.id, from, to).all<{ id: string; title: string; status: string }>(),
    env.DB.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN deviation_id IS NOT NULL THEN 1 ELSE 0 END) AS bad FROM haccp_logs WHERE unit_id = ? AND occurred_at BETWEEN ? AND ?")
      .bind(unit.id, from, to)
      .first<{ n: number; bad: number | null }>(),
    env.DB.prepare(
      `SELECT s.status, s.started_at, s.closed_at, s.close_note, s.roles, u.display_name AS name FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE s.unit_id = ? AND s.started_at BETWEEN ? AND ? AND s.roles LIKE ? ORDER BY s.started_at`,
    )
      .bind(unit.id, from, to, `%${role}%`)
      .all<{ status: string; started_at: string; closed_at: string | null; close_note: string | null; roles: string; name: string }>(),
  ]);
  const tasks = board.tasks.filter((t) => t.type !== "ellenorzes" && (t.daily || t.state === "kesik"));
  return {
    day,
    open: board.open,
    done: tasks.filter((t) => t.state === "kesz").map((t) => t.title),
    undone: tasks.filter((t) => t.state !== "kesz").map((t) => ({ title: `${t.title}${t.detail ? ` (${t.detail})` : ""}`, late: t.state === "kesik" })),
    deviations: dev.results,
    haccp: { count: haccp?.n ?? 0, deviations: haccp?.bad ?? 0 },
    shifts: shifts.results.map((s) => ({ name: s.name, status: s.status, startedAt: s.started_at, closedAt: s.closed_at, note: s.close_note, roles: parseJsonArray(s.roles, WORK_ROLES) })),
  };
}

leader.get("/review", async (c) => {
  const a = c.get("actor");
  const areas = reviewAreas(a);
  if (!areas.length && !isLeader(a)) return c.json({ error: "A műszak végi átnézés a műszakfelelős joga." }, 403);
  const t = today(a);
  const rows = (
    await c.env.DB.prepare("SELECT r.*, u.display_name AS name FROM day_reviews r JOIN users u ON u.id = r.user_id WHERE r.unit_id = ? AND r.day = ?").bind(a.unit.id, t).all<{
      area: Area;
      name: string;
      at: string;
      note: string | null;
    }>()
  ).results;
  const now = new Date();
  const out = [];
  for (const area of areas.length ? areas : (["pult", "konyha"] as Area[])) {
    const r = rows.find((x) => x.area === area);
    out.push({ area, areaLabel: AREA_LABEL[area], reviewed: r ? { by: r.name, at: r.at, note: r.note } : null, canReview: areas.includes(area), summary: await daySummary(c.env, a.unit, area, now) });
  }
  return c.json({ day: t, areas: out });
});

/** Kártya a Mai teendőim képernyőre: van-e átnézendő terület ma. */
leader.get("/review/status", async (c) => {
  const a = c.get("actor");
  const areas = reviewAreas(a);
  if (!areas.length) return c.json({ areas: [] });
  const done = new Set(
    (await c.env.DB.prepare("SELECT area FROM day_reviews WHERE unit_id = ? AND day = ?").bind(a.unit.id, today(a)).all<{ area: string }>()).results.map((r) => r.area),
  );
  return c.json({ areas: areas.map((x) => ({ area: x, areaLabel: AREA_LABEL[x], done: done.has(x) })) });
});

leader.post("/review", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ area: string; note: string }>(c);
  const area = b.area === "pult" || b.area === "konyha" ? b.area : null;
  if (!area) return c.json({ error: "Válaszd ki a területet." }, 400);
  if (!reviewAreas(a).includes(area)) return c.json({ error: "Ezt a területet nem nézheted át." }, 403);
  const summary = await daySummary(c.env, a.unit, area, new Date());
  const note = (b.note ?? "").trim().slice(0, 2000) || null;
  if (summary.undone.length && !note) return c.json({ error: "Maradt el nem végzett feladat: írd le, mit tapasztaltál.", needsNote: true }, 400);
  const id = crypto.randomUUID();
  const r = await c.env.DB.prepare("INSERT OR IGNORE INTO day_reviews (id, unit_id, day, area, user_id, note, summary) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, a.unit.id, summary.day, area, a.user.id, note, JSON.stringify(summary))
    .run();
  if (!r.meta.changes) return c.json({ error: "Ezt a napot ezen a területen már átnézték." }, 409);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "day_review", entity: "day_review", entityId: id, newValue: { day: summary.day, area, undone: summary.undone.length }, reason: note }).run();
  return c.json({ id, day: summary.day }, 201);
});

/** Korábbi átnézések (vezetők). */
leader.get("/reviews", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const t = today(a);
  const from = DAY.test(c.req.query("from") ?? "") ? c.req.query("from")! : addDays(t, -30);
  const rows = (
    await c.env.DB.prepare("SELECT r.*, u.display_name AS name FROM day_reviews r JOIN users u ON u.id = r.user_id WHERE r.unit_id = ? AND r.day >= ? ORDER BY r.day DESC, r.area").bind(a.unit.id, from).all<{
      id: string;
      day: string;
      area: Area;
      name: string;
      at: string;
      note: string | null;
      summary: string;
    }>()
  ).results;
  return c.json({ from, items: rows.map((r) => ({ id: r.id, day: r.day, area: r.area, areaLabel: AREA_LABEL[r.area], by: r.name, at: r.at, note: r.note, summary: json(r.summary, {}) })) });
});

// ---------------- Havi belső ellenőrzőlista ----------------

interface MonthlyRow {
  id: string;
  period: string;
  answers: string;
  note: string | null;
  status: "piszkozat" | "lezart";
  created_by: string;
  created_at: string;
  updated_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
}

leader.get("/monthly", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const period = /^\d{4}-\d{2}$/.test(c.req.query("p") ?? "") ? c.req.query("p")! : periodOf(today(a));
  const r = await c.env.DB.prepare("SELECT * FROM monthly_checks WHERE unit_id = ? AND period = ?").bind(a.unit.id, period).first<MonthlyRow>();
  const prev = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM deviations WHERE unit_id = ? AND status = 'nyitott' AND occurred_at < ?").bind(a.unit.id, `${period}-01`).first<{ n: number }>();
  const nm = new Map((await members(c.env, a.unit.id)).map((m) => [m.id, m.name]));
  const history = (await c.env.DB.prepare("SELECT period, status, answers FROM monthly_checks WHERE unit_id = ? ORDER BY period DESC LIMIT 24").bind(a.unit.id).all<{ period: string; status: string; answers: string }>()).results;
  const answers = r ? json<Answer[]>(r.answers, []) : MONTHLY_QUESTIONS.map((q) => ({ q, ok: null, note: null }));
  return c.json({
    period,
    id: r?.id ?? null,
    status: r?.status ?? "uj",
    answers,
    note: r?.note ?? null,
    createdByName: r ? (nm.get(r.created_by) ?? null) : null,
    closedByName: r?.closed_by ? (nm.get(r.closed_by) ?? null) : null,
    closedAt: r?.closed_at ?? null,
    openOlderDeviations: prev?.n ?? 0,
    history: history.map((h) => ({ period: h.period, status: h.status, deviations: json<Answer[]>(h.answers, []).filter((x) => x.ok === false).length })),
  });
});

/** Mentés (piszkozat) vagy lezárás. Lezáráskor minden eltérésből eltérésnapló-bejegyzés (M11) lesz. */
leader.post("/monthly", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ period: string; answers: unknown; note: string; close: boolean }>(c);
  const t = today(a);
  const period = b.period && /^\d{4}-\d{2}$/.test(b.period) ? b.period : periodOf(t);
  if (period > periodOf(t)) return c.json({ error: "Jövőbeli hónapra nem tölthető ki." }, 400);
  const r = await c.env.DB.prepare("SELECT * FROM monthly_checks WHERE unit_id = ? AND period = ?").bind(a.unit.id, period).first<MonthlyRow>();
  if (r?.status === "lezart") return c.json({ error: "Ez a havi ellenőrzés már le van zárva." }, 409);
  const questions = r ? json<Answer[]>(r.answers, []).map((x) => x.q) : MONTHLY_QUESTIONS;
  const res = cleanAnswers(b.answers, questions.length ? questions : MONTHLY_QUESTIONS, r ? json<Answer[]>(r.answers, []) : []);
  const note = (b.note ?? "").trim().slice(0, 2000) || null;
  const close = b.close === true;
  if (close && res.missing) return c.json({ error: `Még ${res.missing} kérdésre nincs válasz.` }, 400);
  if (close && res.noNote.length) return c.json({ error: `Eltérésnél írd le, mit tapasztaltál: ${res.noNote[0]}` }, 400);
  const now = new Date().toISOString();
  const id = r?.id ?? crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [];
  if (close) {
    for (const x of res.answers)
      if (x.ok === false && !x.deviationId) {
        x.deviationId = crypto.randomUUID();
        stmts.push(
          c.env.DB.prepare(
            "INSERT INTO deviations (id, unit_id, source_type, source_id, occurred_at, title, description, location, reported_by) VALUES (?, ?, 'kezi', ?, ?, ?, ?, ?, ?)",
          ).bind(x.deviationId, a.unit.id, id, now, `Havi belső ellenőrzés: ${x.q}`.slice(0, 300), x.note, `Havi belső ellenőrzés ${period}`, a.user.id),
        );
      }
  }
  stmts.unshift(
    r
      ? c.env.DB.prepare(`UPDATE monthly_checks SET answers = ?, note = ?, updated_at = ?${close ? ", status = 'lezart', closed_by = ?, closed_at = ?" : ""} WHERE id = ?`).bind(
          JSON.stringify(res.answers),
          note,
          now,
          ...(close ? [a.user.id, now] : []),
          id,
        )
      : c.env.DB.prepare(`INSERT INTO monthly_checks (id, unit_id, period, answers, note, created_by, status, closed_by, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
          id,
          a.unit.id,
          period,
          JSON.stringify(res.answers),
          note,
          a.user.id,
          close ? "lezart" : "piszkozat",
          close ? a.user.id : null,
          close ? now : null,
        ),
  );
  stmts.push(
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: close ? "close" : r ? "update" : "create",
      entity: "monthly_check",
      entityId: id,
      newValue: { period, rendben: res.answers.filter((x) => x.ok === true).length, elteres: res.answers.filter((x) => x.ok === false).length },
    }),
  );
  await c.env.DB.batch(stmts);
  return c.json({ id, status: close ? "lezart" : "piszkozat", deviations: res.answers.filter((x) => x.deviationId).length });
});

// ---------------- Oktatás ----------------

interface TrainingRow {
  id: string;
  kind: TrainingKind;
  day: string;
  topic: string;
  trainer: string;
  note: string | null;
  active: number;
  created_by: string;
  created_at: string;
}

/** Áttekintés (admin): alkalmak és személyenkénti állapot (hiányok). */
leader.get("/trainings", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const t = today(a);
  const trainings = (await c.env.DB.prepare("SELECT * FROM trainings WHERE unit_id = ? AND active = 1 ORDER BY day DESC").bind(a.unit.id).all<TrainingRow>()).results;
  const parts = trainings.length
    ? (
        await c.env.DB.prepare(`SELECT * FROM training_participants WHERE training_id IN (${trainings.map(() => "?").join(",")})`)
          .bind(...trainings.map((x) => x.id))
          .all<{ training_id: string; user_id: string; accepted_at: string | null }>()
      ).results
    : [];
  const ms = (await members(c.env, a.unit.id)).filter((m) => m.workRoles.length);
  const byId = new Map(trainings.map((x) => [x.id, x]));
  const nm = new Map(ms.map((m) => [m.id, m.name]));
  const people = ms
    .map((m) => {
      const mine = parts.filter((p) => p.user_id === m.id).map((p) => ({ ...byId.get(p.training_id)!, accepted: !!p.accepted_at }));
      const last = (k: TrainingKind) => mine.filter((x) => x.kind === k).map((x) => x.day).sort().pop() ?? null;
      return {
        id: m.id,
        name: m.name,
        roles: m.workRoles,
        sushi: m.perms.includes("sushi"),
        last: Object.fromEntries((Object.keys(TRAINING_KINDS) as TrainingKind[]).map((k) => [k, last(k)])),
        gaps: trainingGaps(mine, { sushi: m.perms.includes("sushi") }, t),
      };
    })
    .sort((x, y) => x.name.localeCompare(y.name, "hu"));
  return c.json({
    kinds: TRAINING_KINDS,
    statement: STATEMENT_TEXT,
    canEdit: isAdmin(a),
    people,
    trainings: trainings.map((x) => {
      const p = parts.filter((y) => y.training_id === x.id);
      return {
        id: x.id,
        kind: x.kind,
        kindLabel: TRAINING_KINDS[x.kind] ?? x.kind,
        day: x.day,
        topic: x.topic,
        trainer: x.trainer,
        note: x.note,
        participants: p.map((y) => ({ id: y.user_id, name: nm.get(y.user_id) ?? "(kilépett)", acceptedAt: y.accepted_at })),
      };
    }),
  });
});

leader.post("/trainings", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ kind: string; day: string; topic: string; trainer: string; note: string; participants: string[] }>(c);
  const kind = (b.kind ?? "") in TRAINING_KINDS ? (b.kind as TrainingKind) : null;
  if (!kind) return c.json({ error: "Válaszd ki az oktatás fajtáját." }, 400);
  if (!b.day || !DAY.test(b.day) || b.day > today(a)) return c.json({ error: "Add meg az oktatás napját (ma vagy korábbi nap)." }, 400);
  const topic = (b.topic ?? "").trim().slice(0, 300) || TRAINING_KINDS[kind];
  const trainer = (b.trainer ?? "").trim().slice(0, 160);
  if (!trainer) return c.json({ error: "Add meg az oktatót." }, 400);
  const ms = new Set((await members(c.env, a.unit.id)).map((m) => m.id));
  const parts = [...new Set(Array.isArray(b.participants) ? b.participants.filter((x) => typeof x === "string" && ms.has(x)) : [])];
  if (!parts.length) return c.json({ error: "Jelöld be a résztvevőket." }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO trainings (id, unit_id, kind, day, topic, trainer, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      kind,
      b.day,
      topic,
      trainer,
      (b.note ?? "").trim().slice(0, 2000) || null,
      a.user.id,
    ),
    ...parts.map((u) => c.env.DB.prepare("INSERT INTO training_participants (training_id, user_id) VALUES (?, ?)").bind(id, u)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "training", entityId: id, newValue: { kind, day: b.day, topic, trainer, participants: parts.length } }),
  ]);
  // A résztvevők a saját telefonjukon fogadják el a megismerési nyilatkozatot.
  await notify(
    c.env,
    a.unit.id,
    parts.map((u) => ({
      userId: u,
      kind: "feladat" as const,
      title: `Oktatás: fogadd el a nyilatkozatot (${TRAINING_KINDS[kind]})`,
      body: `${b.day}, ${topic}, oktató: ${trainer}`,
      link: `#/oktatas/${id}`,
      dedupeKey: `oktatas:${id}:${u}`,
    })),
  );
  return c.json({ id }, 201);
});

/** Archiválás (pl. tévesen felvett alkalom). */
leader.post("/trainings/:id/archive", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await c.env.DB.prepare("UPDATE trainings SET active = 0 WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).run();
  if (!r.meta.changes) return c.json({ error: "Nincs ilyen oktatás." }, 404);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "archive", entity: "training", entityId: c.req.param("id") }).run();
  return c.json({ ok: true });
});

/** Saját oktatásaim (Fiókom, Mai teendőim kártya). */
leader.get("/trainings/mine", async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      "SELECT t.*, p.accepted_at FROM training_participants p JOIN trainings t ON t.id = p.training_id WHERE p.user_id = ? AND t.unit_id = ? AND t.active = 1 ORDER BY t.day DESC",
    )
      .bind(a.user.id, a.unit.id)
      .all<TrainingRow & { accepted_at: string | null }>()
  ).results;
  return c.json({ items: rows.map((r) => ({ id: r.id, kind: r.kind, kindLabel: TRAINING_KINDS[r.kind] ?? r.kind, day: r.day, topic: r.topic, trainer: r.trainer, acceptedAt: r.accepted_at })) });
});

leader.get("/trainings/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM trainings WHERE id = ? AND unit_id = ? AND active = 1").bind(c.req.param("id"), a.unit.id).first<TrainingRow>();
  const p = r ? await c.env.DB.prepare("SELECT accepted_at, statement FROM training_participants WHERE training_id = ? AND user_id = ?").bind(r.id, a.user.id).first<{ accepted_at: string | null; statement: string | null }>() : null;
  if (!r || (!p && !isLeader(a))) return c.json({ error: "Nincs ilyen oktatás." }, 404);
  return c.json({
    id: r.id,
    kindLabel: TRAINING_KINDS[r.kind] ?? r.kind,
    day: r.day,
    topic: r.topic,
    trainer: r.trainer,
    note: r.note,
    statement: STATEMENT_TEXT,
    participant: !!p,
    acceptedAt: p?.accepted_at ?? null,
  });
});

/** A megismerési nyilatkozat elfogadása (csak a résztvevő maga). */
leader.post("/trainings/:id/accept", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT id, unit_id FROM trainings WHERE id = ? AND unit_id = ? AND active = 1").bind(c.req.param("id"), a.unit.id).first<{ id: string }>();
  if (!r) return c.json({ error: "Nincs ilyen oktatás." }, 404);
  const res = await c.env.DB.prepare("UPDATE training_participants SET accepted_at = ?, statement = ? WHERE training_id = ? AND user_id = ? AND accepted_at IS NULL")
    .bind(new Date().toISOString(), STATEMENT_VERSION, r.id, a.user.id)
    .run();
  if (!res.meta.changes) return c.json({ error: "Nem vagy résztvevő, vagy már elfogadtad." }, 409);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "training_accept", entity: "training", entityId: r.id, newValue: STATEMENT_VERSION }),
    // Az oktatásról szóló értesítés ezzel elintéződik.
    c.env.DB.prepare("UPDATE notifications SET opened_at = COALESCE(opened_at, ?) WHERE user_id = ? AND dedupe_key = ?").bind(now, a.user.id, `oktatas:${r.id}:${a.user.id}`),
  ]);
  return c.json({ ok: true });
});

// ---------------- Időzített ----------------

/**
 * Zárás előtt fél órával emlékeztető a műszakban lévő műszakfelelősnek (adminnak, ha nincs), ha a területét még nem nézték át;
 * a hónap 25. napjától reggel 8 után emlékeztető az adminoknak, ha a havi belső ellenőrzés még nincs lezárva.
 */
export async function leaderReminders(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const lp = localParts(now, unit.timezone);
  const items: NewNotif[] = [];
  const board = await computeTasks(env, unit, now, []);
  if (board.closeAt) {
    const close = Date.parse(board.closeAt);
    if (now.getTime() >= close - 30 * 60_000 && now.getTime() < close + 2 * 3600_000) {
      const reviewed = new Set((await env.DB.prepare("SELECT area FROM day_reviews WHERE unit_id = ? AND day = ?").bind(unit.id, board.day).all<{ area: string }>()).results.map((r) => r.area));
      const ms = await members(env, unit.id);
      const open = (
        await env.DB.prepare("SELECT user_id, roles FROM shifts WHERE unit_id = ? AND status = 'nyitott' AND started_at > ?")
          .bind(unit.id, new Date(now.getTime() - 20 * 3600_000).toISOString())
          .all<{ user_id: string; roles: string }>()
      ).results;
      for (const area of ["pult", "konyha"] as Area[]) {
        if (reviewed.has(area)) continue;
        const role = area === "pult" ? "pultos" : "szakacs";
        const resp = open.filter((s) => s.roles.includes(role) && ms.find((m) => m.id === s.user_id)?.perms.includes("muszakfelelos")).map((s) => s.user_id);
        for (const u of resp.length ? resp : ms.filter((m) => m.isAdmin && open.some((s) => s.user_id === m.id)).map((m) => m.id))
          items.push({ userId: u, kind: "emlekezteto", title: `Műszak végi átnézés: ${AREA_LABEL[area]}`, body: "Zárás előtt nézd át a napot, és igazold egy gombbal.", link: "#/atnezes", dedupeKey: `atnezes:${board.day}:${area}:${u}` });
      }
    }
  }
  if (Number(lp.day.slice(8)) >= 25 && lp.time >= "08:00") {
    const period = periodOf(lp.day);
    const done = await env.DB.prepare("SELECT 1 FROM monthly_checks WHERE unit_id = ? AND period = ? AND status = 'lezart'").bind(unit.id, period).first();
    if (!done)
      for (const m of (await members(env, unit.id)).filter((x) => x.isAdmin))
        items.push({ userId: m.id, kind: "emlekezteto", title: `Havi belső ellenőrzés: ${period}`, body: "Az eljárásrend 26.6 pontja szerinti havi ellenőrzőlista még nincs lezárva.", link: "#/bo/havi", dedupeKey: `havi:${period}:${m.id}` });
  }
  return (await notify(env, unit.id, items)).length;
}
