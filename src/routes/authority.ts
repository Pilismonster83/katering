// 9. ütem (specifikáció 4.8): hatósági ellenőrzések és dokumentumtár.
// Céges irat: a vezetők látják; a „műszakban bemutatható” iratot a műszakban lévő dolgozó is.
// Dolgozói irat: kizárólag a dolgozó maga, az ügyvezető (szuperadmin) és a könyvelő-bérszámfejtő. Az admin sem.
// Minden megnyitás, letöltés, nyomtatás és bemutatás naplózódik. A fájlok csak ezen az útvonalon, belépés után érhetők el.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { addDays, localParts } from "../time";
import { members, notify, type NewNotif } from "../notify";
import { attachStmts, attachmentsOf } from "./files";
import { ACCESS_ACTIONS, COMPANY_KINDS, EMPLOYEE_KINDS, GENERAL_STEPS, cleanDoc, cleanInspection, kindLabel, reminderStage, validity, type AccessAction } from "../authority";

export const authority = new Hono<AppEnv>();
export const docs = new Hono<AppEnv>();

// ---------------- Jogok ----------------

/** Dolgozói iratokat kezel: ügyvezető (szuperadmin) és könyvelő-bérszámfejtő. */
export const canManageEmployeeDocs = (a: Actor) => a.isSuperadmin || a.leaderRole === "konyvelo";
/** Céges iratokat kezel: a vezetők. */
export const canManageCompanyDocs = (a: Actor) => isLeader(a);

interface DocRow {
  id: string;
  unit_id: string;
  scope: "ceges" | "dolgozoi";
  owner_user_id: string | null;
  kind: string;
  title: string;
  valid_until: string | null;
  retain_until: string | null;
  authorities: string;
  shift_visible: number;
  note: string | null;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string | null;
}

async function inShift(env: Env, a: Actor): Promise<boolean> {
  const s = await env.DB.prepare("SELECT 1 FROM shifts WHERE user_id = ? AND unit_id = ? AND status = 'nyitott' AND started_at > ?")
    .bind(a.user.id, a.unit.id, new Date(Date.now() - 20 * 3600_000).toISOString())
    .first();
  return !!s;
}

/** Láthatja-e az iratot. shift: a kérő most műszakban van-e. */
export function canSeeDoc(a: Actor, d: Pick<DocRow, "scope" | "owner_user_id" | "shift_visible" | "active">, shift: boolean): boolean {
  if (d.scope === "dolgozoi") return d.owner_user_id === a.user.id || canManageEmployeeDocs(a);
  if (canManageCompanyDocs(a)) return true;
  return !!d.active && !!d.shift_visible && shift;
}
export const canManageDoc = (a: Actor, d: Pick<DocRow, "scope">) => (d.scope === "dolgozoi" ? canManageEmployeeDocs(a) : canManageCompanyDocs(a));

const json = <T>(s: string | null, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;

async function docDto(env: Env, a: Actor, d: DocRow, files?: { id: string; contentType: string; name: string | null }[], names?: Map<string, string>) {
  const lead = await setting<number>(env, a.unit.id, "irat_lejarat_nap", 30);
  return {
    id: d.id,
    scope: d.scope,
    ownerUserId: d.owner_user_id,
    ownerName: d.owner_user_id ? (names?.get(d.owner_user_id) ?? null) : null,
    kind: d.kind,
    kindLabel: kindLabel(d.kind),
    title: d.title,
    validUntil: d.valid_until,
    validity: validity(d.valid_until, today(a), lead),
    authorities: json<string[]>(d.authorities, []),
    shiftVisible: !!d.shift_visible,
    note: d.note,
    active: !!d.active,
    updatedAt: d.updated_at ?? d.created_at,
    files: files ?? [],
    canManage: canManageDoc(a, d),
  };
}

const nameMap = async (env: Env, unitId: string) => new Map((await members(env, unitId)).map((m) => [m.id, m.name]));

/** Naplózás; a gyors egymás utáni azonos műveletet (pl. a PDF-néző részletes letöltései) 2 percen belül egyszer írjuk. */
async function logAccess(env: Env, a: Actor, docId: string, action: AccessAction, fileId: string | null) {
  const recent = await env.DB.prepare("SELECT 1 FROM document_access_log WHERE document_id = ? AND user_id = ? AND action = ? AND COALESCE(file_id, '') = ? AND at > ?")
    .bind(docId, a.user.id, action, fileId ?? "", new Date(Date.now() - 120_000).toISOString())
    .first();
  if (recent) return;
  await env.DB.prepare("INSERT INTO document_access_log (document_id, user_id, action, file_id) VALUES (?, ?, ?, ?)").bind(docId, a.user.id, action, fileId).run();
}

// ---------------- Hatósági ellenőrzés érkezik ----------------

interface AuthRow {
  id: string;
  name: string;
  sort: number;
  active: number;
}
interface ItemRow {
  id: string;
  authority_id: string;
  text: string;
  link: string | null;
  doc_kind: string | null;
  sort: number;
  active: number;
}

/** A teendőlap: általános lépések, hatóságok listái, a látható céges iratok és a saját dolgozói iratok. */
authority.get("/", async (c) => {
  const a = c.get("actor");
  const all = c.req.query("all") === "1" && isAdmin(a);
  const auths = (await c.env.DB.prepare(`SELECT * FROM authorities WHERE unit_id = ? ${all ? "" : "AND active = 1"} ORDER BY sort, name`).bind(a.unit.id).all<AuthRow>()).results;
  const items = auths.length
    ? (
        await c.env.DB.prepare(`SELECT * FROM authority_items WHERE authority_id IN (${auths.map(() => "?").join(",")}) ${all ? "" : "AND active = 1"} ORDER BY sort`)
          .bind(...auths.map((x) => x.id))
          .all<ItemRow>()
      ).results
    : [];
  const shift = await inShift(c.env, a);
  const docRows = (
    await c.env.DB.prepare("SELECT * FROM documents WHERE unit_id = ? AND active = 1 AND (scope = 'ceges' OR owner_user_id = ?) ORDER BY title").bind(a.unit.id, a.user.id).all<DocRow>()
  ).results.filter((d) => canSeeDoc(a, d, shift));
  const lead = await setting<number>(c.env, a.unit.id, "irat_lejarat_nap", 30);
  const brief = (d: DocRow) => ({ id: d.id, title: d.title, kind: d.kind, kindLabel: kindLabel(d.kind), scope: d.scope, validUntil: d.valid_until, validity: validity(d.valid_until, today(a), lead) });
  const company = docRows.filter((d) => d.scope === "ceges");
  const mine = docRows.filter((d) => d.scope === "dolgozoi" && d.owner_user_id === a.user.id);
  return c.json({
    steps: GENERAL_STEPS,
    inShift: shift,
    isLeader: isLeader(a),
    canEdit: isAdmin(a),
    authorities: auths.map((x) => {
      const its = items.filter((i) => i.authority_id === x.id);
      return {
        id: x.id,
        name: x.name,
        active: !!x.active,
        items: its.map((i) => ({
          id: i.id,
          text: i.text,
          link: i.link,
          docKind: i.doc_kind,
          active: !!i.active,
          docs: i.doc_kind ? [...company, ...mine].filter((d) => d.kind === i.doc_kind).map(brief) : [],
        })),
        // A hatósághoz rendelt további céges iratok, amelyek nem egy listatételhez tartoznak.
        docs: company.filter((d) => json<string[]>(d.authorities, []).includes(x.id) && !its.some((i) => i.doc_kind === d.kind)).map(brief),
      };
    }),
    myDocs: mine.map(brief),
    kinds: { ceges: COMPANY_KINDS, dolgozoi: EMPLOYEE_KINDS },
  });
});

/** „Azonnal értesítsd a vezetőt”: üzenet az üzletvezetőnek (admin) és az ügyvezetőnek (szuperadmin). */
authority.post("/alert", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ authorityId: string | null }>(c);
  const auth = b.authorityId ? await c.env.DB.prepare("SELECT name FROM authorities WHERE id = ? AND unit_id = ?").bind(b.authorityId, a.unit.id).first<{ name: string }>() : null;
  const t = localParts(new Date(), a.unit.timezone);
  const to = (await members(c.env, a.unit.id)).filter((m) => m.isAdmin && m.id !== a.user.id).map((m) => m.id);
  if (!to.length) return c.json({ error: "Nincs kit értesíteni (nincs admin az egységben)." }, 400);
  const slot = Math.floor(Date.now() / 600_000); // 10 percen belül egyszer
  const ids = await notify(
    c.env,
    a.unit.id,
    to.map((u) => ({
      userId: u,
      kind: "riasztas" as const,
      title: `Hatósági ellenőrzés érkezett${auth ? `: ${auth.name}` : ""}`,
      body: `${a.user.display_name} jelzi, ${t.time}. Az ellenőrzést az alkalmazásban rögzíti.`,
      link: "#/hatosag",
      dedupeKey: `hatosag-jelzes:${a.user.id}:${u}:${slot}`,
      escalate: true,
    })),
  );
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "authority_alert", entity: "inspection", entityId: null, newValue: { authority: auth?.name ?? null } }).run();
  return c.json({ ok: true, sent: ids.length, already: ids.length === 0 });
});

// ---------------- Ellenőrzések ----------------

interface InspRow {
  id: string;
  unit_id: string;
  authority_id: string | null;
  authority_name: string;
  inspector: string;
  inspector_doc: string | null;
  started_at: string;
  requested: string | null;
  findings: string | null;
  note: string | null;
  status: "nyitott" | "lezart";
  created_by: string;
  created_at: string;
  updated_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
}
interface TaskRow {
  id: string;
  inspection_id: string;
  text: string;
  due_day: string;
  owner_id: string | null;
  done_at: string | null;
  done_by: string | null;
  done_note: string | null;
  active: number;
}

/** Az ellenőrzést a vezetők és a rögzítő látják. */
const canSeeInsp = (a: Actor, r: Pick<InspRow, "created_by">) => isLeader(a) || r.created_by === a.user.id;
const canEditInsp = (a: Actor, r: Pick<InspRow, "created_by" | "status">) => isAdmin(a) || (r.created_by === a.user.id && r.status === "nyitott");

export async function inspectionAttachmentVisible(env: Env, a: Actor, id: string) {
  const r = await env.DB.prepare("SELECT created_by FROM inspections WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<{ created_by: string }>();
  return !!r && canSeeInsp(a, r);
}

async function taskTargets(env: Env, unitId: string, ownerId: string | null) {
  return ownerId ? [ownerId] : (await members(env, unitId)).filter((m) => m.isAdmin).map((m) => m.id);
}

authority.get("/inspections", async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM inspection_tasks t WHERE t.inspection_id = i.id AND t.active = 1 AND t.done_at IS NULL) AS open_tasks,
              (SELECT MIN(due_day) FROM inspection_tasks t WHERE t.inspection_id = i.id AND t.active = 1 AND t.done_at IS NULL) AS next_due
       FROM inspections i WHERE i.unit_id = ? ${isLeader(a) ? "" : "AND i.created_by = ?"} ORDER BY i.started_at DESC LIMIT 200`,
    )
      .bind(a.unit.id, ...(isLeader(a) ? [] : [a.user.id]))
      .all<InspRow & { open_tasks: number; next_due: string | null }>()
  ).results;
  const nm = await nameMap(c.env, a.unit.id);
  return c.json({
    today: today(a),
    items: rows.map((r) => ({
      id: r.id,
      authorityName: r.authority_name,
      inspector: r.inspector,
      startedAt: r.started_at,
      status: r.status,
      createdByName: nm.get(r.created_by) ?? null,
      openTasks: r.open_tasks,
      nextDue: r.next_due,
    })),
  });
});

/** A vezető nyitott határidős teendői (Mai teendőim és a backoffice). */
authority.get("/tasks/open", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ items: [] });
  const rows = (
    await c.env.DB.prepare(
      `SELECT t.*, i.authority_name FROM inspection_tasks t JOIN inspections i ON i.id = t.inspection_id
       WHERE i.unit_id = ? AND t.active = 1 AND t.done_at IS NULL AND (t.owner_id IS NULL OR t.owner_id = ? OR ?) ORDER BY t.due_day LIMIT 50`,
    )
      .bind(a.unit.id, a.user.id, isAdmin(a) ? 1 : 0)
      .all<TaskRow & { authority_name: string }>()
  ).results;
  const t = today(a);
  return c.json({ items: rows.map((r) => ({ id: r.id, inspectionId: r.inspection_id, text: r.text, dueDay: r.due_day, authorityName: r.authority_name, late: r.due_day < t, dueToday: r.due_day === t })) });
});

authority.post("/inspections", async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown> & { attachments: string[] }>(c);
  const r = cleanInspection(b);
  if ("error" in r) return c.json({ error: r.error }, 400);
  const x = r.insp;
  let authName = typeof b.authorityName === "string" ? b.authorityName.trim().slice(0, 160) : "";
  if (x.authorityId) {
    const au = await c.env.DB.prepare("SELECT name FROM authorities WHERE id = ? AND unit_id = ?").bind(x.authorityId, a.unit.id).first<{ name: string }>();
    if (!au) return c.json({ error: "Nincs ilyen hatóság." }, 400);
    authName = au.name;
  }
  if (!authName) return c.json({ error: "Válaszd ki a hatóságot." }, 400);
  if (x.tasks.length && !isLeader(a)) {
    // A dolgozó is felírhatja a határidőt; felelőst a vezető jelöl ki.
    for (const t of x.tasks) t.ownerId = null;
  }
  const id = crypto.randomUUID();
  const stmts = [
    c.env.DB.prepare(
      "INSERT INTO inspections (id, unit_id, authority_id, authority_name, inspector, inspector_doc, started_at, requested, findings, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, x.authorityId, authName, x.inspector, x.inspectorDoc, x.startedAt, x.requested, x.findings, x.note, a.user.id),
    ...x.tasks.map((t) => c.env.DB.prepare("INSERT INTO inspection_tasks (id, inspection_id, text, due_day, owner_id) VALUES (?, ?, ?, ?, ?)").bind(crypto.randomUUID(), id, t.text, t.dueDay, t.ownerId)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "inspection", entityId: id, newValue: { authority: authName, inspector: x.inspector, tasks: x.tasks.length } }),
    ...(await attachStmts(c.env, a, b.attachments, "ellenorzes", id)),
  ];
  await c.env.DB.batch(stmts);
  // A vezetők megtudják, hogy rögzítették; a határidős teendők feladatként jelennek meg náluk.
  const to = (await members(c.env, a.unit.id)).filter((m) => m.isAdmin && m.id !== a.user.id).map((m) => m.id);
  await notify(
    c.env,
    a.unit.id,
    to.map((u) => ({
      userId: u,
      kind: x.tasks.length ? ("feladat" as const) : ("uzenet" as const),
      title: `Hatósági ellenőrzés rögzítve: ${authName}`,
      body: `${a.user.display_name} rögzítette.${x.tasks.length ? ` Határidős teendő: ${x.tasks.length}.` : ""}${x.findings ? ` Megállapítás: ${x.findings.slice(0, 300)}` : ""}`,
      link: `#/hatosag/e/${id}`,
      dedupeKey: `ellenorzes:${id}:${u}`,
      hasTask: x.tasks.length > 0,
    })),
  );
  return c.json({ id }, 201);
});

async function loadInsp(env: Env, a: Actor, id: string) {
  return env.DB.prepare("SELECT * FROM inspections WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<InspRow>();
}

authority.get("/inspections/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadInsp(c.env, a, c.req.param("id"));
  if (!r || !canSeeInsp(a, r)) return c.json({ error: "Nincs ilyen ellenőrzés." }, 404);
  const tasks = (await c.env.DB.prepare("SELECT * FROM inspection_tasks WHERE inspection_id = ? AND active = 1 ORDER BY due_day").bind(r.id).all<TaskRow>()).results;
  const nm = await nameMap(c.env, a.unit.id);
  const files = await attachmentsOf(c.env, "ellenorzes", [r.id]);
  const t = today(a);
  return c.json({
    id: r.id,
    authorityId: r.authority_id,
    authorityName: r.authority_name,
    inspector: r.inspector,
    inspectorDoc: r.inspector_doc,
    startedAt: r.started_at,
    requested: r.requested,
    findings: r.findings,
    note: r.note,
    status: r.status,
    createdByName: nm.get(r.created_by) ?? null,
    createdAt: r.created_at,
    closedByName: r.closed_by ? (nm.get(r.closed_by) ?? null) : null,
    closedAt: r.closed_at,
    attachments: files[r.id] ?? [],
    tasks: tasks.map((x) => ({
      id: x.id,
      text: x.text,
      dueDay: x.due_day,
      ownerId: x.owner_id,
      ownerName: x.owner_id ? (nm.get(x.owner_id) ?? null) : null,
      doneAt: x.done_at,
      doneByName: x.done_by ? (nm.get(x.done_by) ?? null) : null,
      doneNote: x.done_note,
      late: !x.done_at && x.due_day < t,
    })),
    canEdit: canEditInsp(a, r),
    canManage: isAdmin(a),
    people: isAdmin(a) ? (await members(c.env, a.unit.id)).filter((m) => m.isAdmin || m.leaderRole).map((m) => ({ id: m.id, name: m.name })) : [],
  });
});

authority.put("/inspections/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadInsp(c.env, a, c.req.param("id"));
  if (!r || !canSeeInsp(a, r)) return c.json({ error: "Nincs ilyen ellenőrzés." }, 404);
  if (!canEditInsp(a, r)) return c.json({ error: "Ezt az ellenőrzést nem módosíthatod." }, 403);
  const b = await readJson<Record<string, unknown> & { attachments: string[] }>(c);
  const res = cleanInspection({ ...b, authorityId: r.authority_id, tasks: [] });
  if ("error" in res) return c.json({ error: res.error }, 400);
  const x = res.insp;
  const fields: [string, string | null, string | null][] = [
    ["Ellenőr", r.inspector, x.inspector],
    ["Igazolvány, megbízólevél", r.inspector_doc, x.inspectorDoc],
    ["Időpont", r.started_at, x.startedAt],
    ["Mit kértek", r.requested, x.requested],
    ["Megállapítások", r.findings, x.findings],
    ["Megjegyzés", r.note, x.note],
  ];
  const changed = fields.filter(([, o, n]) => (o ?? null) !== (n ?? null));
  const att = await attachStmts(c.env, a, b.attachments, "ellenorzes", r.id);
  if (!changed.length && !att.length) return c.json({ ok: true, changes: 0 });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE inspections SET inspector = ?, inspector_doc = ?, started_at = ?, requested = ?, findings = ?, note = ?, updated_at = ? WHERE id = ?").bind(
      x.inspector,
      x.inspectorDoc,
      x.startedAt,
      x.requested,
      x.findings,
      x.note,
      new Date().toISOString(),
      r.id,
    ),
    ...changed.map(([f, o, n]) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "inspection", entityId: r.id, field: f, oldValue: o, newValue: n })),
    ...att,
  ]);
  return c.json({ ok: true, changes: changed.length });
});

/** Új határidős teendő (admin). */
authority.post("/inspections/:id/tasks", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await loadInsp(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen ellenőrzés." }, 404);
  const res = cleanInspection({ inspector: "x", startedAt: r.started_at, tasks: [await readJson(c)] });
  if ("error" in res) return c.json({ error: res.error }, 400);
  const t = res.insp.tasks[0];
  if (!t) return c.json({ error: "Írd le a teendőt és a határidőt." }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO inspection_tasks (id, inspection_id, text, due_day, owner_id) VALUES (?, ?, ?, ?, ?)").bind(id, r.id, t.text, t.dueDay, t.ownerId),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "task_add", entity: "inspection", entityId: r.id, newValue: t }),
  ]);
  if (t.ownerId && t.ownerId !== a.user.id)
    await notify(c.env, a.unit.id, [
      { userId: t.ownerId, kind: "feladat", title: `Hatósági határidő: ${t.text}`.slice(0, 200), body: `${r.authority_name}, határidő: ${t.dueDay}`, link: `#/hatosag/e/${r.id}`, dedupeKey: `ellenorzes-feladat:${id}:kiosztva`, hasTask: true },
    ]);
  return c.json({ id }, 201);
});

/** Teendő elvégzése, felelős vagy határidő módosítása. */
authority.patch("/tasks/:tid", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Ehhez vezetői jog kell." }, 403);
  const t = await c.env.DB.prepare(
    "SELECT t.*, i.unit_id, i.authority_name FROM inspection_tasks t JOIN inspections i ON i.id = t.inspection_id WHERE t.id = ?",
  )
    .bind(c.req.param("tid"))
    .first<TaskRow & { unit_id: string; authority_name: string }>();
  if (!t || t.unit_id !== a.unit.id) return c.json({ error: "Nincs ilyen teendő." }, 404);
  const b = await readJson<{ done: boolean; note: string; ownerId: string | null; dueDay: string; remove: boolean }>(c);
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  if (b.remove === true) {
    if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
    stmts.push(c.env.DB.prepare("UPDATE inspection_tasks SET active = 0 WHERE id = ?").bind(t.id));
  }
  if (typeof b.done === "boolean" && b.done !== !!t.done_at) {
    stmts.push(
      b.done
        ? c.env.DB.prepare("UPDATE inspection_tasks SET done_at = ?, done_by = ?, done_note = ? WHERE id = ?").bind(now, a.user.id, (b.note ?? "").trim().slice(0, 1000) || null, t.id)
        : c.env.DB.prepare("UPDATE inspection_tasks SET done_at = NULL, done_by = NULL, done_note = NULL WHERE id = ?").bind(t.id),
    );
  }
  if (b.ownerId !== undefined && (b.ownerId || null) !== t.owner_id) {
    if (!isAdmin(a)) return c.json({ error: "Felelőst admin jelöl ki." }, 403);
    stmts.push(c.env.DB.prepare("UPDATE inspection_tasks SET owner_id = ? WHERE id = ?").bind(b.ownerId || null, t.id));
  }
  if (typeof b.dueDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.dueDay) && b.dueDay !== t.due_day) {
    if (!isAdmin(a)) return c.json({ error: "Határidőt admin módosít." }, 403);
    stmts.push(c.env.DB.prepare("UPDATE inspection_tasks SET due_day = ? WHERE id = ?").bind(b.dueDay, t.id));
  }
  if (!stmts.length) return c.json({ ok: true });
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "task_update", entity: "inspection", entityId: t.inspection_id, field: t.text, newValue: b }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

authority.post("/inspections/:id/close", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await loadInsp(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen ellenőrzés." }, 404);
  const reopen = (await readJson<{ reopen: boolean }>(c)).reopen === true;
  if (!reopen) {
    const open = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM inspection_tasks WHERE inspection_id = ? AND active = 1 AND done_at IS NULL").bind(r.id).first<{ n: number }>();
    if (open?.n) return c.json({ error: `Még ${open.n} határidős teendő nyitott.` }, 409);
  }
  await c.env.DB.batch([
    reopen
      ? c.env.DB.prepare("UPDATE inspections SET status = 'nyitott', closed_by = NULL, closed_at = NULL WHERE id = ?").bind(r.id)
      : c.env.DB.prepare("UPDATE inspections SET status = 'lezart', closed_by = ?, closed_at = ? WHERE id = ?").bind(a.user.id, new Date().toISOString(), r.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: reopen ? "reopen" : "close", entity: "inspection", entityId: r.id }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Hatóságok és listák szerkesztése (admin) ----------------

authority.post("/authorities", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const name = ((await readJson<{ name: string }>(c)).name ?? "").trim().slice(0, 160);
  if (!name) return c.json({ error: "Add meg a hatóság nevét." }, 400);
  const id = crypto.randomUUID();
  const max = await c.env.DB.prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM authorities WHERE unit_id = ?").bind(a.unit.id).first<{ m: number }>();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO authorities (id, unit_id, name, sort) VALUES (?, ?, ?, ?)").bind(id, a.unit.id, name, (max?.m ?? 0) + 1),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "authority", entityId: id, newValue: name }),
  ]);
  return c.json({ id }, 201);
});

authority.put("/authorities/:id", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await c.env.DB.prepare("SELECT * FROM authorities WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<AuthRow>();
  if (!r) return c.json({ error: "Nincs ilyen hatóság." }, 404);
  const b = await readJson<{ name: string; active: boolean; sort: number }>(c);
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 160) : r.name;
  const active = typeof b.active === "boolean" ? (b.active ? 1 : 0) : r.active;
  const sort = Number.isInteger(b.sort) ? b.sort : r.sort;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE authorities SET name = ?, active = ?, sort = ? WHERE id = ?").bind(name, active, sort, r.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "authority", entityId: r.id, oldValue: { name: r.name, active: r.active }, newValue: { name, active } }),
  ]);
  return c.json({ ok: true });
});

function cleanItem(b: Record<string, unknown>) {
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 300) : "";
  const link = typeof b.link === "string" && /^#\/[\w\-/?=&.%]*$/.test(b.link.trim()) ? b.link.trim().slice(0, 200) : null;
  const kind = typeof b.docKind === "string" && (b.docKind in COMPANY_KINDS || b.docKind in EMPLOYEE_KINDS) ? b.docKind : null;
  return { text, link, kind };
}

authority.post("/authorities/:id/items", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await c.env.DB.prepare("SELECT id FROM authorities WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first();
  if (!r) return c.json({ error: "Nincs ilyen hatóság." }, 404);
  const it = cleanItem(await readJson(c));
  if (!it.text) return c.json({ error: "Írd le, mit szoktak kérni." }, 400);
  const id = crypto.randomUUID();
  const max = await c.env.DB.prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM authority_items WHERE authority_id = ?").bind(c.req.param("id")).first<{ m: number }>();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES (?, ?, ?, ?, ?, ?)").bind(id, c.req.param("id"), it.text, it.link, it.kind, (max?.m ?? 0) + 1),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "authority_item", entityId: id, newValue: it }),
  ]);
  return c.json({ id }, 201);
});

authority.put("/items/:iid", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const r = await c.env.DB.prepare("SELECT i.* FROM authority_items i JOIN authorities x ON x.id = i.authority_id WHERE i.id = ? AND x.unit_id = ?")
    .bind(c.req.param("iid"), a.unit.id)
    .first<ItemRow>();
  if (!r) return c.json({ error: "Nincs ilyen tétel." }, 404);
  const b = await readJson<Record<string, unknown>>(c);
  const it = cleanItem({ text: r.text, link: r.link, docKind: r.doc_kind, ...b });
  if (!it.text) return c.json({ error: "A tétel szövege nem lehet üres." }, 400);
  const active = typeof b.active === "boolean" ? (b.active ? 1 : 0) : r.active;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE authority_items SET text = ?, link = ?, doc_kind = ?, active = ? WHERE id = ?").bind(it.text, it.link, it.kind, active, r.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "authority_item", entityId: r.id, oldValue: { text: r.text, link: r.link, docKind: r.doc_kind, active: r.active }, newValue: { ...it, active } }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Iratok ----------------

/** Lista a kezeléshez: céges iratok (vezetők), dolgozói iratok (ügyvezető, könyvelő). */
docs.get("/", async (c) => {
  const a = c.get("actor");
  const scope = c.req.query("scope") === "dolgozoi" ? "dolgozoi" : "ceges";
  if (scope === "ceges" ? !canManageCompanyDocs(a) : !canManageEmployeeDocs(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const archived = c.req.query("archiv") === "1";
  const rows = (
    await c.env.DB.prepare(`SELECT * FROM documents WHERE unit_id = ? AND scope = ? AND active = ? ORDER BY ${scope === "dolgozoi" ? "owner_user_id, " : ""}title`)
      .bind(a.unit.id, scope, archived ? 0 : 1)
      .all<DocRow>()
  ).results;
  const files = await attachmentsOf(c.env, "irat", rows.map((r) => r.id));
  const nm = await nameMap(c.env, a.unit.id);
  const people =
    scope === "dolgozoi"
      ? (await members(c.env, a.unit.id)).filter((m) => m.workRoles.length || m.leaderRole).map((m) => ({ id: m.id, name: m.name })).sort((x, y) => x.name.localeCompare(y.name, "hu"))
      : [];
  const auths = (await c.env.DB.prepare("SELECT id, name FROM authorities WHERE unit_id = ? AND active = 1 ORDER BY sort").bind(a.unit.id).all<{ id: string; name: string }>()).results;
  return c.json({
    scope,
    items: await Promise.all(rows.map((r) => docDto(c.env, a, r, files[r.id], nm))),
    people,
    authorities: auths,
    kinds: scope === "dolgozoi" ? EMPLOYEE_KINDS : COMPANY_KINDS,
    leadDays: await setting<number>(c.env, a.unit.id, "irat_lejarat_nap", 30),
  });
});

/** A dolgozó saját iratai (Fiókom, ellenőrzéskor). */
docs.get("/mine", async (c) => {
  const a = c.get("actor");
  const rows = (await c.env.DB.prepare("SELECT * FROM documents WHERE unit_id = ? AND scope = 'dolgozoi' AND owner_user_id = ? AND active = 1 ORDER BY title").bind(a.unit.id, a.user.id).all<DocRow>()).results;
  return c.json({ items: await Promise.all(rows.map((r) => docDto(c.env, a, r))) });
});

docs.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown> & { attachments: string[] }>(c);
  const r = cleanDoc(b);
  if ("error" in r) return c.json({ error: r.error }, 400);
  const d = r.doc;
  if (!canManageDoc(a, d)) return c.json({ error: d.scope === "dolgozoi" ? "Dolgozói iratot csak az ügyvezető vagy a könyvelő-bérszámfejtő tölthet fel." : "Céges iratot vezető tölthet fel." }, 403);
  if (d.ownerUserId && !(await c.env.DB.prepare("SELECT 1 FROM memberships WHERE unit_id = ? AND user_id = ?").bind(a.unit.id, d.ownerUserId).first()))
    return c.json({ error: "Nincs ilyen dolgozó." }, 400);
  const id = crypto.randomUUID();
  const att = await attachStmts(c.env, a, b.attachments, "irat", id);
  if (!att.length) return c.json({ error: "Töltsd fel az iratot (kép vagy PDF)." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO documents (id, unit_id, scope, owner_user_id, kind, title, valid_until, authorities, shift_visible, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, d.scope, d.ownerUserId, d.kind, d.title, d.validUntil, JSON.stringify(d.authorities), d.shiftVisible ? 1 : 0, d.note, a.user.id),
    ...att,
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "document", entityId: id, newValue: { scope: d.scope, kind: d.kind, title: d.title, owner: d.ownerUserId, validUntil: d.validUntil } }),
  ]);
  return c.json({ id }, 201);
});

async function loadDoc(env: Env, a: Actor, id: string) {
  return env.DB.prepare("SELECT * FROM documents WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<DocRow>();
}

/** Egy irat megnyitása (bemutatás nézet). A megnyitás naplózódik. */
docs.get("/:id", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canSeeDoc(a, d, await inShift(c.env, a))) return c.json({ error: "Nincs ilyen irat, vagy nem nyithatod meg." }, 404);
  const files = await attachmentsOf(c.env, "irat", [d.id]);
  await logAccess(c.env, a, d.id, "megnyitas", null);
  return c.json(await docDto(c.env, a, d, files[d.id], await nameMap(c.env, a.unit.id)));
});

/** Az irat fájlja: csak belépve, jogosultság-ellenőrzés után; a böngésző nem tárolja. ?dl=1: letöltés. */
docs.get("/:id/file/:fid", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canSeeDoc(a, d, await inShift(c.env, a))) return c.json({ error: "Nincs ilyen irat." }, 404);
  const f = await c.env.DB.prepare("SELECT * FROM attachments WHERE id = ? AND owner_type = 'irat' AND owner_id = ?").bind(c.req.param("fid"), d.id).first<{ id: string; r2_key: string; content_type: string; name: string | null }>();
  if (!f) return c.json({ error: "Nincs ilyen fájl." }, 404);
  if (!c.env.FILES) return c.json({ error: "A fájltárolás nincs beállítva." }, 503);
  const obj = await c.env.FILES.get(f.r2_key);
  if (!obj) return c.json({ error: "A fájl nem található." }, 404);
  const dl = c.req.query("dl") === "1";
  await logAccess(c.env, a, d.id, dl ? "letoltes" : "megnyitas", f.id);
  const fname = f.name || `${d.title}.${f.r2_key.split(".").pop()}`;
  return new Response(obj.body, {
    headers: {
      "content-type": f.content_type,
      "content-disposition": `${dl ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fname)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});

/** Nyomtatás és bemutatás naplózása (a böngészőből jelezve). */
docs.post("/:id/log", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canSeeDoc(a, d, await inShift(c.env, a))) return c.json({ error: "Nincs ilyen irat." }, 404);
  const b = await readJson<{ action: string; fileId: string }>(c);
  if (b.action !== "nyomtatas" && b.action !== "bemutatas") return c.json({ error: "Érvénytelen művelet." }, 400);
  await logAccess(c.env, a, d.id, b.action, typeof b.fileId === "string" ? b.fileId.slice(0, 80) : null);
  return c.json({ ok: true });
});

/** Hozzáférési napló: aki az iratot kezeli. */
docs.get("/:id/access", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canManageDoc(a, d)) return c.json({ error: "Nincs ilyen irat." }, 404);
  const rows = (
    await c.env.DB.prepare(
      "SELECT l.at, l.action, u.display_name AS user_name FROM document_access_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.document_id = ? ORDER BY l.at DESC LIMIT 500",
    )
      .bind(d.id)
      .all<{ at: string; action: AccessAction; user_name: string | null }>()
  ).results;
  return c.json({ items: rows.map((r) => ({ at: r.at, action: r.action, actionLabel: ACCESS_ACTIONS[r.action] ?? r.action, userName: r.user_name })) });
});

docs.put("/:id", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canManageDoc(a, d)) return c.json({ error: "Nincs ilyen irat." }, 404);
  const b = await readJson<Record<string, unknown> & { attachments: string[]; removeFiles: string[] }>(c);
  const r = cleanDoc({ ownerUserId: d.owner_user_id, ...b });
  if ("error" in r) return c.json({ error: r.error }, 400);
  const x = r.doc;
  if (x.scope !== d.scope) return c.json({ error: "Céges iratból nem lehet dolgozói (és fordítva): vegyél fel újat." }, 400);
  if (x.ownerUserId && x.ownerUserId !== d.owner_user_id && !(await c.env.DB.prepare("SELECT 1 FROM memberships WHERE unit_id = ? AND user_id = ?").bind(a.unit.id, x.ownerUserId).first()))
    return c.json({ error: "Nincs ilyen dolgozó." }, 400);
  const before = { kind: d.kind, title: d.title, validUntil: d.valid_until, authorities: json<string[]>(d.authorities, []), shiftVisible: !!d.shift_visible, note: d.note, owner: d.owner_user_id };
  const after = { kind: x.kind, title: x.title, validUntil: x.validUntil, authorities: x.authorities, shiftVisible: x.shiftVisible, note: x.note, owner: x.ownerUserId };
  const changed = (Object.keys(before) as (keyof typeof before)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  const att = await attachStmts(c.env, a, b.attachments, "irat", d.id);
  // Fájl levétele: a fájl megmarad a tárolóban, csak leválik az iratról (visszakereshető).
  const rm = Array.isArray(b.removeFiles) ? b.removeFiles.filter((x) => typeof x === "string").slice(0, 10) : [];
  const rmStmts = rm.map((fid) => c.env.DB.prepare("UPDATE attachments SET owner_type = 'irat_levett' WHERE id = ? AND owner_type = 'irat' AND owner_id = ?").bind(fid, d.id));
  if (!changed.length && !att.length && !rmStmts.length) return c.json({ ok: true, changes: 0 });
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE documents SET kind = ?, title = ?, valid_until = ?, authorities = ?, shift_visible = ?, note = ?, owner_user_id = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(
      x.kind,
      x.title,
      x.validUntil,
      JSON.stringify(x.authorities),
      x.shiftVisible ? 1 : 0,
      x.note,
      x.ownerUserId,
      a.user.id,
      new Date().toISOString(),
      d.id,
    ),
    ...changed.map((k) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "document", entityId: d.id, field: k, oldValue: before[k], newValue: after[k] })),
    ...att,
    ...rmStmts,
    ...(att.length || rm.length ? [changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "document", entityId: d.id, field: "Fájlok", newValue: { added: att.length, removed: rm.length } })] : []),
  ]);
  return c.json({ ok: true, changes: changed.length });
});

/** Archiválás (és visszaállítás): az irat nem törlődik, csak kikerül a listákból. */
docs.post("/:id/archive", async (c) => {
  const a = c.get("actor");
  const d = await loadDoc(c.env, a, c.req.param("id"));
  if (!d || !canManageDoc(a, d)) return c.json({ error: "Nincs ilyen irat." }, 404);
  const restore = (await readJson<{ restore: boolean }>(c)).restore === true;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE documents SET active = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(restore ? 1 : 0, a.user.id, new Date().toISOString(), d.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: restore ? "restore" : "archive", entity: "document", entityId: d.id }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Időzített: lejáró iratok, hatósági határidők ----------------

/** Reggel 8 után: lejáró iratok (30 nappal, 7 nappal előtte, lejáratkor) és esedékes hatósági határidők. */
export async function authorityReminders(env: Env, unit: { id: string; timezone: string }, now: Date): Promise<number> {
  const lp = localParts(now, unit.timezone);
  if (lp.time < "08:00") return 0;
  const lead = await setting<number>(env, unit.id, "irat_lejarat_nap", 30);
  const ms = await members(env, unit.id);
  const adminsIds = ms.filter((m) => m.isAdmin).map((m) => m.id);
  const empMgr = ms.filter((m) => m.isSuperadmin || m.leaderRole === "konyvelo").map((m) => m.id);
  const items: NewNotif[] = [];
  const docsRows = (await env.DB.prepare("SELECT * FROM documents WHERE unit_id = ? AND active = 1 AND valid_until IS NOT NULL").bind(unit.id).all<DocRow>()).results;
  for (const d of docsRows) {
    const st = reminderStage(d.valid_until, lp.day, lead);
    if (!st) continue;
    const owner = d.owner_user_id ? ms.find((m) => m.id === d.owner_user_id)?.name : null;
    const label = `${d.title}${owner ? ` (${owner})` : ""}`;
    for (const u of d.scope === "dolgozoi" ? empMgr : adminsIds)
      items.push({
        userId: u,
        kind: "emlekezteto",
        title: (st === "lejar" ? `Lejárt irat: ${label}` : `Lejáró irat: ${label}, ${d.valid_until}`).slice(0, 200),
        body: st === "lejar" ? "Az érvényesség lejárt: töltsd fel az újat." : `Az érvényesség ${d.valid_until}-én lejár.`,
        link: d.scope === "dolgozoi" ? "#/bo/dolgozoi-iratok" : "#/bo/iratok",
        dedupeKey: `irat-lejarat:${d.id}:${d.valid_until}:${st}:${u}`,
      });
  }
  const tasks = (
    await env.DB.prepare(
      `SELECT t.id, t.text, t.due_day, t.owner_id, i.id AS insp, i.authority_name FROM inspection_tasks t JOIN inspections i ON i.id = t.inspection_id
       WHERE i.unit_id = ? AND t.active = 1 AND t.done_at IS NULL AND t.due_day <= ?`,
    )
      .bind(unit.id, addDays(lp.day, 3))
      .all<{ id: string; text: string; due_day: string; owner_id: string | null; insp: string; authority_name: string }>()
  ).results;
  for (const t of tasks) {
    const st = t.due_day < lp.day ? "lejart" : t.due_day === lp.day ? "ma" : "harom";
    for (const u of await taskTargets(env, unit.id, t.owner_id))
      items.push({
        userId: u,
        kind: "feladat",
        title: `${st === "lejart" ? "Lejárt hatósági határidő" : st === "ma" ? "Ma lejár a hatósági határidő" : "Hatósági határidő"}: ${t.text}`.slice(0, 200),
        body: `${t.authority_name}, határidő: ${t.due_day}`,
        link: `#/hatosag/e/${t.insp}`,
        dedupeKey: `ellenorzes-hatarido:${t.id}:${st}:${u}`,
        hasTask: true,
        escalate: st !== "harom",
      });
  }
  return (await notify(env, unit.id, items)).length;
}
