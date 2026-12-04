// Fejlesztési kérések: bárki beadhat kérést a Katering fejlesztésére (dolgozó, vezető), csatolt képernyőfotóval;
// az egység minden tagja látja és hozzászólhat; státuszt és prioritást az admin állít. Az MTB ONE kérés-kártyáinak mintája.
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { attachStmts, attachmentsOf } from "./files";
import { admins, notify, type NewNotif } from "../notify";
import { MODULES, PRIORITIES, STATUSES, canEdit, commentRecipients, htmlToText, isModule, isOpen, isStatus, sanitizeHtml, type Status } from "../devreq";

export const devreqApi = new Hono<AppEnv>();

interface ReqRow {
  id: string;
  unit_id: string;
  number: number;
  title: string;
  description: string | null;
  description_format: "text" | "html";
  link_ref: string | null;
  files: number;
  module: string;
  priority: 1 | 2 | 3;
  status: Status;
  author_id: string;
  author_name: string;
  created_at: string;
  updated_at: string | null;
  closed_at: string | null;
  comments: number;
  last_activity: string | null;
}

const SELECT = `SELECT r.*, u.display_name AS author_name,
  (SELECT COUNT(*) FROM dev_request_comments c WHERE c.request_id = r.id AND c.kind = 'hozzaszolas') AS comments,
  (SELECT MAX(c.created_at) FROM dev_request_comments c WHERE c.request_id = r.id) AS last_activity,
  (SELECT COUNT(*) FROM attachments f WHERE f.owner_type = 'fejlesztes' AND f.owner_id = r.id) AS files
  FROM dev_requests r JOIN users u ON u.id = r.author_id`;

function view(r: ReqRow, me: string) {
  return {
    id: r.id,
    number: r.number,
    title: r.title,
    description: r.description_format === "html" ? null : r.description,
    descriptionHtml: r.description_format === "html" ? r.description : null,
    excerpt: (r.description_format === "html" ? htmlToText(r.description ?? "") : (r.description ?? "")).slice(0, 400),
    linkRef: r.link_ref,
    files: r.files,
    module: r.module,
    moduleLabel: MODULES[r.module as keyof typeof MODULES] ?? r.module,
    priority: r.priority,
    priorityLabel: PRIORITIES[r.priority],
    status: r.status,
    statusLabel: STATUSES[r.status],
    open: isOpen(r.status),
    author: { id: r.author_id, name: r.author_name },
    mine: r.author_id === me,
    createdAt: r.created_at,
    updatedAt: r.last_activity && (!r.updated_at || r.last_activity > r.updated_at) ? r.last_activity : r.updated_at ?? r.created_at,
    closedAt: r.closed_at,
    comments: r.comments,
  };
}

const meta = { statuses: STATUSES, modules: MODULES, priorities: PRIORITIES };

devreqApi.get("/", async (c) => {
  const a = c.get("actor");
  const rows = (await c.env.DB.prepare(`${SELECT} WHERE r.unit_id = ? ORDER BY r.number DESC LIMIT 500`).bind(a.unit.id).all<ReqRow>()).results;
  const list = rows.map((r) => view(r, a.user.id));
  const counts = Object.fromEntries(Object.keys(STATUSES).map((s) => [s, list.filter((x) => x.status === s).length]));
  return c.json({ rows: list, counts, open: list.filter((x) => x.open).length, mine: list.filter((x) => x.mine).length, isAdmin: isAdmin(a), ...meta });
});

devreqApi.get("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${SELECT} WHERE r.id = ? AND r.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<ReqRow>();
  if (!r) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const comments = (
    await c.env.DB.prepare(
      `SELECT c.id, c.body, c.kind, c.created_at, c.user_id, u.display_name AS user_name FROM dev_request_comments c JOIN users u ON u.id = c.user_id
       WHERE c.request_id = ? ORDER BY c.created_at`,
    )
      .bind(r.id)
      .all<{ id: string; body: string; kind: string; created_at: string; user_id: string; user_name: string }>()
  ).results;
  const files = await attachmentsOf(c.env, "fejlesztes", [r.id, ...comments.map((x) => x.id)]);
  const admin = isAdmin(a);
  return c.json({
    request: { ...view(r, a.user.id), attachments: files[r.id] ?? [] },
    comments: comments.map((x) => ({ id: x.id, body: x.body, kind: x.kind, createdAt: x.created_at, user: { id: x.user_id, name: x.user_name }, attachments: files[x.id] ?? [] })),
    canEdit: canEdit({ isAdmin: admin, isAuthor: r.author_id === a.user.id, status: r.status }),
    isAdmin: admin,
    ...meta,
  });
});

interface NewBody {
  title: string;
  description: string;
  descriptionHtml: string;
  linkRef: string;
  module: string;
  priority: number;
  attachmentIds: string[];
}

const txt = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** Leírás: formázott (szűrt HTML) vagy sima szöveg. Üres formázott leírás = nincs leírás. */
function descOf(b: Partial<{ description: string; descriptionHtml: string }>): { description: string | null; format: "text" | "html" } {
  if (typeof b.descriptionHtml === "string") {
    const html = sanitizeHtml(b.descriptionHtml);
    return htmlToText(html) ? { description: html, format: "html" } : { description: null, format: "text" };
  }
  return { description: txt(b.description, 8000) || null, format: "text" };
}
const prio = (v: unknown): 1 | 2 | 3 => (v === 1 || v === 3 ? v : 2);

devreqApi.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<NewBody>(c);
  const title = txt(b.title, 200);
  if (!title) return c.json({ error: "Adj címet a kérésnek (egy mondatban, mit szeretnél)." }, 400);
  const { description, format } = descOf(b);
  const linkRef = txt(b.linkRef, 500) || null;
  const module = isModule(b.module) ? b.module : "egyeb";
  const priority = prio(b.priority);
  const id = crypto.randomUUID();
  const next = await c.env.DB.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM dev_requests WHERE unit_id = ?").bind(a.unit.id).first<{ n: number }>();
  const number = next?.n ?? 1;
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO dev_requests (id, unit_id, number, title, description, description_format, link_ref, module, priority, author_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, number, title, description, format, linkRef, module, priority, a.user.id),
    ...(await attachStmts(c.env, a, b.attachmentIds, "fejlesztes", id)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "letrehozas", entity: "fejlesztesi_keres", entityId: id, newValue: { number, title, module, priority } }),
  ]);
  const to = (await admins(c.env, a.unit.id)).filter((u) => u !== a.user.id);
  await notify(
    c.env,
    a.unit.id,
    to.map((userId) => ({
      userId,
      kind: "uzenet",
      title: `Új fejlesztési kérés #${number}: ${title}`,
      body: `${a.user.display_name} · ${MODULES[module]}${priority === 1 ? " · sürgős" : ""}`,
      link: `#/fejlesztes/${id}`,
      dedupeKey: `fejlesztes:${id}:uj`,
    })),
  );
  return c.json({ id, number }, 201);
});

/** Cím, leírás, modul (szerző beküldött állapotban, vagy admin); státusz és prioritás (csak admin). */
devreqApi.put("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM dev_requests WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ReqRow>();
  if (!r) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const admin = isAdmin(a);
  const b = await readJson<NewBody & { status: string; note: string }>(c);
  const editing = b.title !== undefined || b.description !== undefined || b.descriptionHtml !== undefined || b.linkRef !== undefined || b.module !== undefined;
  if (editing && !canEdit({ isAdmin: admin, isAuthor: r.author_id === a.user.id, status: r.status }))
    return c.json({ error: "Elfogadott kérést már csak hozzászólással lehet pontosítani." }, 403);
  if ((b.status !== undefined || b.priority !== undefined) && !admin) {
    // A szerző a saját, még beküldött kérésének prioritását módosíthatja; státuszt csak az admin állít.
    if (b.status !== undefined || r.author_id !== a.user.id || r.status !== "bekuldve") return c.json({ error: "A státuszt és a prioritást az admin állítja." }, 403);
  }
  const next = {
    title: b.title !== undefined ? txt(b.title, 200) : r.title,
    ...(b.description !== undefined || b.descriptionHtml !== undefined ? descOf(b) : { description: r.description, format: r.description_format }),
    linkRef: b.linkRef !== undefined ? txt(b.linkRef, 500) || null : r.link_ref,
    module: b.module !== undefined && isModule(b.module) ? b.module : r.module,
    priority: b.priority !== undefined ? prio(b.priority) : r.priority,
    status: b.status !== undefined && isStatus(b.status) ? b.status : r.status,
  };
  if (!next.title) return c.json({ error: "A cím nem lehet üres." }, 400);
  const now = new Date().toISOString();
  const statusChanged = next.status !== r.status;
  const closedAt = statusChanged ? (isOpen(next.status) ? null : now) : r.closed_at;
  const note = txt(b.note, 4000);
  const stmts = [
    c.env.DB.prepare(
      "UPDATE dev_requests SET title = ?, description = ?, description_format = ?, link_ref = ?, module = ?, priority = ?, status = ?, closed_at = ?, updated_at = ? WHERE id = ?",
    ).bind(
      next.title,
      next.description,
      next.format,
      next.linkRef,
      next.module,
      next.priority,
      next.status,
      closedAt,
      now,
      r.id,
    ),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "modositas",
      entity: "fejlesztesi_keres",
      entityId: r.id,
      oldValue: { title: r.title, module: r.module, priority: r.priority, status: r.status },
      newValue: next,
    }),
  ];
  if (statusChanged)
    stmts.push(
      c.env.DB.prepare("INSERT INTO dev_request_comments (id, request_id, user_id, body, kind) VALUES (?, ?, ?, ?, 'statusz')").bind(
        crypto.randomUUID(),
        r.id,
        a.user.id,
        `${STATUSES[r.status]} → ${STATUSES[next.status]}${note ? `\n${note}` : ""}`,
      ),
    );
  await c.env.DB.batch(stmts);
  if (statusChanged && r.author_id !== a.user.id)
    await notify(c.env, a.unit.id, [
      {
        userId: r.author_id,
        kind: "uzenet",
        title: `Fejlesztési kérés #${r.number}: ${STATUSES[next.status].toLowerCase()}`,
        body: `${r.title}${note ? ` – ${note}` : ""}`,
        link: `#/fejlesztes/${r.id}`,
        dedupeKey: `fejlesztes:${r.id}:statusz:${next.status}:${now}`,
      },
    ]);
  return c.json({ ok: true });
});

devreqApi.post("/:id/comments", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM dev_requests WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ReqRow>();
  if (!r) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const b = await readJson<{ body: string; attachmentIds: string[] }>(c);
  const body = txt(b.body, 4000);
  if (!body && !b.attachmentIds?.length) return c.json({ error: "Írj valamit, vagy csatolj képet." }, 400);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO dev_request_comments (id, request_id, user_id, body) VALUES (?, ?, ?, ?)").bind(id, r.id, a.user.id, body || "(csatolmány)"),
    c.env.DB.prepare("UPDATE dev_requests SET updated_at = ? WHERE id = ?").bind(now, r.id),
    ...(await attachStmts(c.env, a, b.attachmentIds, "fejlesztes", id)),
  ]);
  const commenters = (
    await c.env.DB.prepare("SELECT DISTINCT user_id FROM dev_request_comments WHERE request_id = ? AND kind = 'hozzaszolas'").bind(r.id).all<{ user_id: string }>()
  ).results.map((x) => x.user_id);
  const to = commentRecipients({ authorId: r.author_id, commenterIds: commenters, adminIds: await admins(c.env, a.unit.id), actorId: a.user.id, actorIsAdmin: isAdmin(a) });
  const items: NewNotif[] = to.map((userId) => ({
    userId,
    kind: "uzenet",
    title: `Hozzászólás: #${r.number} ${r.title}`,
    body: `${a.user.display_name}: ${body.slice(0, 300)}`,
    link: `#/fejlesztes/${r.id}`,
    dedupeKey: `fejlesztes:${r.id}:hsz:${id}`,
  }));
  await notify(c.env, a.unit.id, items);
  return c.json({ id }, 201);
});

