// E-napló (4.9): üzenőfal és eseménynapló. Bejegyzés nem törölhető, csak visszavonható; láttamozás; teendővé alakítás.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { ROLE_AREA, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { attachStmts, attachmentsOf } from "./files";

export const journal = new Hono<AppEnv>();

export const TAGS = { atadas: "Műszakátadás", keszlet: "Készlet, hiány", karbantartas: "Karbantartás, hiba", vendeg: "Vendég, foglalás", esemeny: "Esemény", egyeb: "Egyéb" } as const;
export const AUDIENCES = { mindenki: "Mindenkinek", pult: "Pultnak", konyha: "Konyhának", vezeto: "Vezetőnek" } as const;
type Tag = keyof typeof TAGS;
type Audience = keyof typeof AUDIENCES;

interface PostRow {
  id: string;
  unit_id: string;
  author_id: string;
  text: string;
  tag: Tag;
  audience: Audience;
  source_type: string | null;
  source_id: string | null;
  pinned_by: string | null;
  pinned_until: string | null;
  retracted_at: string | null;
  task_assignee: string | null;
  task_due: string | null;
  task_by: string | null;
  task_done_at: string | null;
  task_done_by: string | null;
  created_at: string;
}

const myAreasOf = (a: Actor) => [...new Set(a.workRoles.map((r) => ROLE_AREA[r]))];

/** A láthatósági feltétel SQL-ben (a `p` aliasú journal_posts táblára). */
function visibleSql(a: Actor): { sql: string; args: unknown[] } {
  if (isLeader(a)) return { sql: "1 = 1", args: [] };
  const areas = myAreasOf(a);
  return {
    sql: `(p.author_id = ? OR p.task_assignee = ? OR (p.retracted_at IS NULL AND (p.audience = 'mindenki'${areas.length ? ` OR p.audience IN (${areas.map(() => "?").join(",")})` : ""})))`,
    args: [a.user.id, a.user.id, ...areas],
  };
}

export async function canSeePost(env: Env, a: Actor, id: string): Promise<boolean> {
  const v = visibleSql(a);
  const r = await env.DB.prepare(`SELECT 1 AS ok FROM journal_posts p WHERE p.id = ? AND p.unit_id = ? AND ${v.sql}`)
    .bind(id, a.unit.id, ...v.args)
    .first();
  return !!r;
}

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;

async function decorate(env: Env, a: Actor, rows: (PostRow & Record<string, unknown>)[]) {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return [];
  const ph = ids.map(() => "?").join(",");
  const [seen, comments, files] = await Promise.all([
    env.DB.prepare(`SELECT s.post_id, s.user_id, s.seen_at, u.display_name FROM journal_seen s JOIN users u ON u.id = s.user_id WHERE s.post_id IN (${ph}) ORDER BY s.seen_at`)
      .bind(...ids)
      .all<{ post_id: string; user_id: string; seen_at: string; display_name: string }>(),
    env.DB.prepare(`SELECT post_id, COUNT(*) AS n FROM journal_comments WHERE post_id IN (${ph}) GROUP BY post_id`)
      .bind(...ids)
      .all<{ post_id: string; n: number }>(),
    attachmentsOf(env, "naplo", ids),
  ]);
  const t = today(a);
  return rows.map((r) => {
    const s = seen.results.filter((x) => x.post_id === r.id);
    return {
      id: r.id,
      text: r.retracted_at && r.author_id !== a.user.id && !isLeader(a) ? "" : r.text,
      tag: r.tag,
      audience: r.audience,
      author: { id: r.author_id, name: r.author_name as string },
      createdAt: r.created_at,
      source: r.source_type ? { type: r.source_type, id: r.source_id } : null,
      pinned: !!r.pinned_until && r.pinned_until >= t,
      pinnedUntil: r.pinned_until,
      retracted: !!r.retracted_at,
      retractedAt: r.retracted_at,
      task: r.task_assignee
        ? {
            assignee: { id: r.task_assignee, name: r.task_assignee_name as string },
            due: r.task_due,
            doneAt: r.task_done_at,
            doneBy: r.task_done_by_name ?? null,
            late: !r.task_done_at && !!r.task_due && r.task_due < t,
          }
        : null,
      seenByMe: s.some((x) => x.user_id === a.user.id) || r.author_id === a.user.id,
      seenBy: s.map((x) => ({ name: x.display_name, at: x.seen_at })),
      comments: comments.results.find((x) => x.post_id === r.id)?.n ?? 0,
      attachments: files[r.id] ?? [],
    };
  });
}

const SELECT = `SELECT p.*, au.display_name AS author_name, ta.display_name AS task_assignee_name, td.display_name AS task_done_by_name
  FROM journal_posts p JOIN users au ON au.id = p.author_id
  LEFT JOIN users ta ON ta.id = p.task_assignee LEFT JOIN users td ON td.id = p.task_done_by`;

journal.get("/meta", (c) => c.json({ tags: TAGS, audiences: AUDIENCES }));

/** Lista: kitűzöttek elöl, aztán időrendben visszafelé. Szűrés címkére, időszakra, személyre, szövegre. */
journal.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const v = visibleSql(a);
  const where = ["p.unit_id = ?", v.sql];
  const args: unknown[] = [a.unit.id, ...v.args];
  if (q.tag && q.tag in TAGS) {
    where.push("p.tag = ?");
    args.push(q.tag);
  }
  if (q.from) {
    where.push("p.created_at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("p.created_at < ?");
    args.push(q.to);
  }
  if (q.author) {
    where.push("p.author_id = ?");
    args.push(q.author);
  }
  if (q.q) {
    where.push("p.text LIKE ? ESCAPE '\\'");
    args.push(`%${q.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`);
  }
  if (q.tasks === "1") where.push("p.task_assignee IS NOT NULL");
  const limit = Math.min(Number(q.limit) || 50, 200);
  const rows = (
    await c.env.DB.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY (p.pinned_until >= ?) DESC, p.created_at DESC LIMIT ?`)
      .bind(...args, today(a), limit)
      .all<PostRow & Record<string, unknown>>()
  ).results;
  return c.json(await decorate(c.env, a, rows));
});

/** A nekem szóló, még nem látott bejegyzések (műszakkezdéskor ezeket látja először). */
journal.get("/unseen", async (c) => {
  const a = c.get("actor");
  const v = visibleSql(a);
  const rows = (
    await c.env.DB.prepare(
      `${SELECT} WHERE p.unit_id = ? AND ${v.sql} AND p.author_id <> ? AND p.retracted_at IS NULL AND p.created_at >= ?
       AND NOT EXISTS (SELECT 1 FROM journal_seen s WHERE s.post_id = p.id AND s.user_id = ?)
       ORDER BY p.created_at LIMIT 50`,
    )
      .bind(a.unit.id, ...v.args, a.user.id, new Date(Date.now() - 14 * 864e5).toISOString(), a.user.id)
      .all<PostRow & Record<string, unknown>>()
  ).results;
  return c.json(await decorate(c.env, a, rows));
});

journal.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ text: string; tag: Tag; audience: Audience; attachmentIds: string[] }>(c);
  const text = (b.text ?? "").trim();
  if (!text && !b.attachmentIds?.length) return c.json({ error: "Írj valamit, vagy csatolj fényképet." }, 400);
  if (!b.tag || !(b.tag in TAGS) || b.tag === "esemeny") return c.json({ error: "Válassz címkét." }, 400);
  if (!b.audience || !(b.audience in AUDIENCES)) return c.json({ error: "Válaszd ki, kinek szól." }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO journal_posts (id, unit_id, author_id, text, tag, audience) VALUES (?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      a.user.id,
      text.slice(0, 4000),
      b.tag,
      b.audience,
    ),
    ...(await attachStmts(c.env, a, b.attachmentIds, "naplo", id)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "journal_post", entityId: id, newValue: { tag: b.tag, audience: b.audience } }),
  ]);
  return c.json({ id }, 201);
});

async function loadPost(env: Env, a: Actor, id: string) {
  const v = visibleSql(a);
  return env.DB.prepare(`${SELECT} WHERE p.id = ? AND p.unit_id = ? AND ${v.sql}`)
    .bind(id, a.unit.id, ...v.args)
    .first<PostRow & Record<string, unknown>>();
}

journal.get("/:id", async (c) => {
  const a = c.get("actor");
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  const [post] = await decorate(c.env, a, [p]);
  const comments = (
    await c.env.DB.prepare(
      "SELECT c.id, c.text, c.created_at, u.display_name AS author FROM journal_comments c JOIN users u ON u.id = c.author_id WHERE c.post_id = ? ORDER BY c.created_at",
    )
      .bind(p.id)
      .all()
  ).results;
  return c.json({ ...post, commentList: comments });
});

journal.post("/:id/seen", async (c) => {
  const a = c.get("actor");
  if (!(await canSeePost(c.env, a, c.req.param("id")))) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO journal_seen (post_id, user_id) VALUES (?, ?)").bind(c.req.param("id"), a.user.id).run();
  return c.json({ ok: true });
});

journal.post("/seen-all", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ ids: string[] }>(c);
  const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === "string").slice(0, 100) : [];
  const ok: string[] = [];
  for (const id of ids) if (await canSeePost(c.env, a, id)) ok.push(id);
  if (ok.length) await c.env.DB.batch(ok.map((id) => c.env.DB.prepare("INSERT OR IGNORE INTO journal_seen (post_id, user_id) VALUES (?, ?)").bind(id, a.user.id)));
  return c.json({ ok: true, seen: ok.length });
});

journal.post("/:id/comments", async (c) => {
  const a = c.get("actor");
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  if (p.retracted_at) return c.json({ error: "Visszavont bejegyzéshez nem lehet hozzászólni." }, 409);
  const text = ((await readJson<{ text: string }>(c)).text ?? "").trim();
  if (!text) return c.json({ error: "Írj valamit." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO journal_comments (id, post_id, author_id, text) VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), p.id, a.user.id, text.slice(0, 2000)),
    c.env.DB.prepare("INSERT OR IGNORE INTO journal_seen (post_id, user_id) VALUES (?, ?)").bind(p.id, a.user.id),
  ]);
  return c.json({ ok: true }, 201);
});

/** Visszavonás: csak a szerző; a vezető továbbra is látja. */
journal.post("/:id/retract", async (c) => {
  const a = c.get("actor");
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  if (p.author_id !== a.user.id) return c.json({ error: "Csak a saját bejegyzésedet vonhatod vissza." }, 403);
  if (p.retracted_at) return c.json({ ok: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE journal_posts SET retracted_at = ? WHERE id = ?").bind(new Date().toISOString(), p.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "retract", entity: "journal_post", entityId: p.id, oldValue: p.text }),
  ]);
  return c.json({ ok: true });
});

/** Kitűzés (vezető): napokig felül marad. days = 0: levétel. */
journal.post("/:id/pin", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Kitűzni a vezető tud." }, 403);
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  const days = Number((await readJson<{ days: number }>(c)).days ?? 3);
  if (!Number.isInteger(days) || days < 0 || days > 60) return c.json({ error: "0 és 60 nap között adhatod meg." }, 400);
  const until = days ? addDays(today(a), days - 1) : null;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE journal_posts SET pinned_until = ?, pinned_by = ? WHERE id = ?").bind(until, days ? a.user.id : null, p.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: days ? "pin" : "unpin", entity: "journal_post", entityId: p.id, newValue: until }),
  ]);
  return c.json({ ok: true, pinnedUntil: until });
});

/** Teendővé alakítás (vezető): felelős és határidő. */
journal.post("/:id/task", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Teendőt a vezető készíthet." }, 403);
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  const b = await readJson<{ assigneeId: string; due: string }>(c);
  if (!b.due || !/^\d{4}-\d{2}-\d{2}$/.test(b.due)) return c.json({ error: "Adj meg határidőt." }, 400);
  const m = await c.env.DB.prepare("SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.id = ? AND m.unit_id = ? AND u.active = 1")
    .bind(b.assigneeId ?? "", a.unit.id)
    .first();
  if (!m) return c.json({ error: "Válassz felelőst az egység dolgozói közül." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE journal_posts SET task_assignee = ?, task_due = ?, task_by = ?, task_done_at = NULL, task_done_by = NULL WHERE id = ?").bind(
      b.assigneeId,
      b.due,
      a.user.id,
      p.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "task", entity: "journal_post", entityId: p.id, newValue: { assignee: b.assigneeId, due: b.due } }),
  ]);
  return c.json({ ok: true });
});

journal.post("/:id/task/done", async (c) => {
  const a = c.get("actor");
  const p = await loadPost(c.env, a, c.req.param("id"));
  if (!p || !p.task_assignee) return c.json({ error: "Nincs ilyen teendő." }, 404);
  if (p.task_assignee !== a.user.id && !isLeader(a)) return c.json({ error: "A teendőt a felelőse vagy a vezető jelölheti késznek." }, 403);
  if (p.task_done_at) return c.json({ ok: true });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE journal_posts SET task_done_at = ?, task_done_by = ? WHERE id = ?").bind(new Date().toISOString(), a.user.id, p.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "task_done", entity: "journal_post", entityId: p.id }),
  ]);
  return c.json({ ok: true });
});

/** A nekem kiosztott, nyitott teendők (a Mai teendőim feladatai közé). */
export async function myJournalTasks(env: Env, a: Actor) {
  const t = today(a);
  const rows = (
    await env.DB.prepare(
      "SELECT id, text, task_due FROM journal_posts WHERE unit_id = ? AND task_assignee = ? AND task_done_at IS NULL AND retracted_at IS NULL ORDER BY task_due",
    )
      .bind(a.unit.id, a.user.id)
      .all<{ id: string; text: string; task_due: string }>()
  ).results;
  return rows.map((r) => ({ postId: r.id, text: r.text.slice(0, 140), due: r.task_due, late: r.task_due < t, dueToday: r.task_due === t }));
}

/** Eseményjelzés az e-naplóba egy jelentésről (a részletek a jelentésben vannak). */
export function eventPostStmt(env: Env, a: Actor, sourceId: string, text: string) {
  return env.DB.prepare("INSERT INTO journal_posts (id, unit_id, author_id, text, tag, audience, source_type, source_id) VALUES (?, ?, ?, ?, 'esemeny', 'mindenki', 'jelentes', ?)").bind(
    crypto.randomUUID(),
    a.unit.id,
    a.user.id,
    text,
    sourceId,
  );
}
