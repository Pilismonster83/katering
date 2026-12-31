// Nem megfelelőségi és incidensjelentés (4.12): rögzítés a telefonon fényképpel, vezetői kivizsgálás, lezárás,
// kiegészítés, PDF. A rögzítő a saját jelentéseit látja, a teljes listát a vezetők.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { attachStmts, attachmentsOf } from "./files";
import { eventPostStmt } from "./journal";
import { FIELDS, KINDS, SENSITIVE, SUBTYPES, cleanFields, fieldText, type Kind } from "../incident-types";
import { PdfDoc } from "../pdfdoc";
import { fmtLocal, loadFonts, mailConfigured, sendMail } from "../scrap";

export const incidents = new Hono<AppEnv>();

interface ReportRow {
  id: string;
  unit_id: string;
  kind: Kind;
  subtype: string;
  occurred_at: string;
  backdated: number;
  location: string | null;
  description: string;
  witnesses: string | null;
  immediate_action: string | null;
  damage_estimate: number | null;
  fields: string;
  created_by: string;
  created_at: string;
  status: "nyitott" | "lezart";
  cause: string | null;
  measure: string | null;
  responsible_id: string | null;
  due_date: string | null;
  closed_by: string | null;
  closed_at: string | null;
  notify_status: string | null;
}

export async function canSeeReport(env: Env, a: Actor, id: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT created_by FROM incident_reports WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<{ created_by: string }>();
  return !!r && (isLeader(a) || r.created_by === a.user.id);
}

const label = (kind: string, subtype: string) => `${KINDS[kind as Kind] ?? kind} – ${SUBTYPES[kind as Kind]?.[subtype] ?? subtype}`;

async function setting<T>(env: Env, unitId: string, key: string, fallback: T): Promise<T> {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE unit_id = ? AND key = ?").bind(unitId, key).first<{ value: string }>();
  try {
    return r ? (JSON.parse(r.value) as T) : fallback;
  } catch {
    return fallback;
  }
}

incidents.get("/meta", (c) => c.json({ kinds: KINDS, subtypes: SUBTYPES, fields: FIELDS }));

incidents.get("/summary", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ open: 0, overdue: 0, recent: 0 });
  return c.json(await incidentSummary(c.env, a));
});

incidents.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["r.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (!isLeader(a)) {
    where.push("r.created_by = ?");
    args.push(a.user.id);
  }
  for (const k of ["kind", "subtype", "status"] as const)
    if (q[k]) {
      where.push(`r.${k} = ?`);
      args.push(q[k]);
    }
  if (q.from) {
    where.push("r.occurred_at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("r.occurred_at < ?");
    args.push(q.to);
  }
  const rows = (
    await c.env.DB.prepare(
      `SELECT r.id, r.kind, r.subtype, r.occurred_at, r.location, r.description, r.status, r.due_date, r.created_by, r.backdated,
              u.display_name AS created_by_name, rp.display_name AS responsible_name,
              (SELECT COUNT(*) FROM attachments f WHERE f.owner_type = 'jelentes' AND f.owner_id = r.id) AS photos,
              (SELECT COUNT(*) FROM incident_reports o WHERE o.unit_id = r.unit_id AND o.kind = r.kind AND o.subtype = r.subtype
                 AND IFNULL(lower(o.location), '') = IFNULL(lower(r.location), '') AND o.occurred_at <= r.occurred_at
                 AND o.occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', r.occurred_at, '-90 days')) AS repeat_count
       FROM incident_reports r JOIN users u ON u.id = r.created_by LEFT JOIN users rp ON rp.id = r.responsible_id
       WHERE ${where.join(" AND ")} ORDER BY r.status = 'lezart', r.occurred_at DESC LIMIT 300`,
    )
      .bind(...args)
      .all()
  ).results;
  return c.json(rows.map((r) => ({ ...r, label: label(r.kind as string, r.subtype as string) })));
});

incidents.post("/", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{
    kind: Kind;
    subtype: string;
    occurredAt: string;
    location: string;
    description: string;
    witnesses: string;
    immediateAction: string;
    damageEstimate: string | number;
    fields: Record<string, unknown>;
    attachmentIds: string[];
  }>(c);
  if (!b.kind || !(b.kind in KINDS)) return c.json({ error: "Válaszd ki a jelentés fajtáját." }, 400);
  if (!b.subtype || !(b.subtype in SUBTYPES[b.kind])) return c.json({ error: "Válaszd ki, mi történt." }, 400);
  const description = (b.description ?? "").trim();
  if (!description) return c.json({ error: "Írd le röviden, mi történt." }, 400);
  const { fields, missing } = cleanFields(b.kind, b.subtype, b.fields);
  if (missing.length) return c.json({ error: `Hiányzik: ${missing.join(", ")}.`, missing }, 400);
  const now = new Date();
  let occurred = now;
  let backdated = 0;
  if (b.occurredAt) {
    const t = new Date(b.occurredAt);
    if (Number.isNaN(t.getTime()) || t > new Date(now.getTime() + 60_000)) return c.json({ error: "Hibás időpont." }, 400);
    if (now.getTime() - t.getTime() > 30 * 864e5) return c.json({ error: "30 napnál régebbi esemény nem rögzíthető." }, 400);
    occurred = t;
    backdated = now.getTime() - t.getTime() > 15 * 60_000 ? 1 : 0;
  }
  let damage: number | null = null;
  if (b.damageEstimate !== undefined && b.damageEstimate !== null && String(b.damageEstimate).trim() !== "") {
    damage = Number(String(b.damageEstimate).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(damage) || damage < 0) return c.json({ error: "Hibás kárösszeg." }, 400);
  }
  const id = crypto.randomUUID();
  const key = `${b.kind}:${b.subtype}`;
  const eventText = SENSITIVE.has(key)
    ? `${label(b.kind, b.subtype)} történt. A részletek a vezetőknél.`
    : `${label(b.kind, b.subtype)}${b.location?.trim() ? ` – ${b.location.trim()}` : ""}: ${description.slice(0, 160)}`;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO incident_reports (id, unit_id, kind, subtype, occurred_at, backdated, location, description, witnesses, immediate_action, damage_estimate, fields, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      a.unit.id,
      b.kind,
      b.subtype,
      occurred.toISOString(),
      backdated,
      b.location?.trim() || null,
      description.slice(0, 4000),
      b.witnesses?.trim() || null,
      b.immediateAction?.trim() || null,
      damage,
      JSON.stringify(fields),
      a.user.id,
    ),
    ...(await attachStmts(c.env, a, b.attachmentIds, "jelentes", id)),
    eventPostStmt(c.env, a, id, eventText),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "incident_report", entityId: id, newValue: { kind: b.kind, subtype: b.subtype } }),
  ]);

  // Dolgozó sérülésénél azonnal szólunk az ügyvezetőnek (munkabaleset). A levélben nincs részlet.
  let notify: string | null = null;
  if (key === "incidens:baleset" && fields.injured === "dolgozo") {
    const to = (
      await c.env.DB.prepare(
        "SELECT u.email FROM users u WHERE u.is_superadmin = 1 AND u.active = 1 AND u.email IS NOT NULL",
      ).all<{ email: string }>()
    ).results.map((r) => r.email);
    const from = await setting<string>(c.env, a.unit.id, "selejt_jkv_felado", "");
    if (!mailConfigured(c.env) || !from || !to.length) notify = "nincs_beallitva";
    else
      try {
        await sendMail(c.env, {
          from,
          to,
          subject: `Katering: dolgozói baleset – ${a.unit.name}`,
          html: `<p>Dolgozói balesetet rögzítettek: ${fmtLocal(occurred.toISOString(), a.unit.timezone)}.</p><p>A részleteket az alkalmazásban nézd meg: <a href="${c.env.APP_URL}/#/bo/jelentesek?id=${id}">${c.env.APP_URL}</a></p><p>Munkabalesetnél a munkáltatónak külön kötelezettségei vannak.</p>`,
        });
        notify = "elkuldve";
      } catch (e) {
        notify = `hiba: ${(e as Error).message.slice(0, 200)}`;
      }
    await c.env.DB.prepare("UPDATE incident_reports SET notify_status = ? WHERE id = ?").bind(notify, id).run();
  }
  return c.json({ id, notify }, 201);
});

async function view(env: Env, a: Actor, id: string) {
  const r = await env.DB.prepare(
    `SELECT r.*, u.display_name AS created_by_name, rp.display_name AS responsible_name, cl.display_name AS closed_by_name
     FROM incident_reports r JOIN users u ON u.id = r.created_by LEFT JOIN users rp ON rp.id = r.responsible_id LEFT JOIN users cl ON cl.id = r.closed_by
     WHERE r.id = ? AND r.unit_id = ?`,
  )
    .bind(id, a.unit.id)
    .first<ReportRow & { created_by_name: string; responsible_name: string | null; closed_by_name: string | null }>();
  if (!r || !(isLeader(a) || r.created_by === a.user.id)) return null;
  const additions = (
    await env.DB.prepare(
      "SELECT x.id, x.text, x.created_at, u.display_name AS author FROM incident_additions x JOIN users u ON u.id = x.author_id WHERE x.report_id = ? ORDER BY x.created_at",
    )
      .bind(id)
      .all<{ id: string; text: string; created_at: string; author: string }>()
  ).results;
  const [photos, addPhotos] = await Promise.all([attachmentsOf(env, "jelentes", [id]), attachmentsOf(env, "jelentes_kieg", additions.map((x) => x.id))]);
  const fields = JSON.parse(r.fields || "{}");
  return {
    row: r,
    view: {
      id: r.id,
      kind: r.kind,
      subtype: r.subtype,
      label: label(r.kind, r.subtype),
      occurredAt: r.occurred_at,
      backdated: !!r.backdated,
      createdAt: r.created_at,
      createdBy: { id: r.created_by, name: r.created_by_name },
      location: r.location,
      description: r.description,
      witnesses: r.witnesses,
      immediateAction: r.immediate_action,
      damageEstimate: r.damage_estimate,
      fields,
      fieldList: fieldText(r.kind, r.subtype, fields),
      photos: photos[r.id] ?? [],
      status: r.status,
      cause: r.cause,
      measure: r.measure,
      responsible: r.responsible_id ? { id: r.responsible_id, name: r.responsible_name } : null,
      dueDate: r.due_date,
      closed: r.closed_by ? { name: r.closed_by_name, at: r.closed_at } : null,
      notifyStatus: r.notify_status,
      additions: additions.map((x) => ({ ...x, photos: addPhotos[x.id] ?? [] })),
    },
  };
}

incidents.get("/:id", async (c) => {
  const a = c.get("actor");
  const v = await view(c.env, a, c.req.param("id"));
  if (!v) return c.json({ error: "Nincs ilyen jelentés." }, 404);
  return c.json(v.view);
});

/** Kivizsgálás (admin): ok, intézkedés, felelős, határidő. Lezárásig módosítható. */
incidents.patch("/:id", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "A kivizsgálást a vezető (admin) rögzíti." }, 403);
  const v = await view(c.env, a, c.req.param("id"));
  if (!v) return c.json({ error: "Nincs ilyen jelentés." }, 404);
  if (v.row.status === "lezart") return c.json({ error: "Lezárt jelentés nem módosítható, csak kiegészíthető." }, 409);
  const b = await readJson<{ cause: string; measure: string; responsibleId: string | null; dueDate: string | null }>(c);
  const after = {
    cause: b.cause !== undefined ? b.cause.trim() || null : v.row.cause,
    measure: b.measure !== undefined ? b.measure.trim() || null : v.row.measure,
    responsible_id: b.responsibleId !== undefined ? b.responsibleId || null : v.row.responsible_id,
    due_date: b.dueDate !== undefined ? b.dueDate || null : v.row.due_date,
  };
  if (after.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(after.due_date)) return c.json({ error: "Hibás határidő." }, 400);
  if (after.responsible_id) {
    const m = await c.env.DB.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND unit_id = ?").bind(after.responsible_id, a.unit.id).first();
    if (!m) return c.json({ error: "A felelős nem tagja az egységnek." }, 400);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE incident_reports SET cause = ?, measure = ?, responsible_id = ?, due_date = ? WHERE id = ?").bind(
      after.cause,
      after.measure,
      after.responsible_id,
      after.due_date,
      v.row.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "incident_report", entityId: v.row.id, newValue: after }),
  ]);
  return c.json((await view(c.env, a, v.row.id))!.view);
});

incidents.post("/:id/close", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Jelentést a vezető (admin) zárhat le." }, 403);
  const v = await view(c.env, a, c.req.param("id"));
  if (!v) return c.json({ error: "Nincs ilyen jelentés." }, 404);
  if (v.row.status === "lezart") return c.json({ error: "Már le van zárva." }, 409);
  if (!v.row.cause || !v.row.measure) return c.json({ error: "Lezárás előtt rögzítsd az okot és az intézkedést." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE incident_reports SET status = 'lezart', closed_by = ?, closed_at = ? WHERE id = ?").bind(a.user.id, new Date().toISOString(), v.row.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "close", entity: "incident_report", entityId: v.row.id }),
  ]);
  return c.json((await view(c.env, a, v.row.id))!.view);
});

/** Kiegészítés: a rögzítő vagy a vezető, lezárás után is (a jelentés maga nem változik). */
incidents.post("/:id/additions", async (c) => {
  const a = c.get("actor");
  const v = await view(c.env, a, c.req.param("id"));
  if (!v) return c.json({ error: "Nincs ilyen jelentés." }, 404);
  const b = await readJson<{ text: string; attachmentIds: string[] }>(c);
  const text = (b.text ?? "").trim();
  if (!text) return c.json({ error: "Írd le a kiegészítést." }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO incident_additions (id, report_id, author_id, text) VALUES (?, ?, ?, ?)").bind(id, v.row.id, a.user.id, text.slice(0, 4000)),
    ...(await attachStmts(c.env, a, b.attachmentIds, "jelentes_kieg", id)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "add", entity: "incident_report", entityId: v.row.id, newValue: text }),
  ]);
  return c.json((await view(c.env, a, v.row.id))!.view, 201);
});

incidents.get("/:id/pdf", async (c) => {
  const a = c.get("actor");
  const r = await view(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen jelentés." }, 404);
  const v = r.view;
  const tz = a.unit.timezone;
  const p = await PdfDoc.create(await loadFonts(c.env), v.label, a.unit.company || a.unit.name);
  p.header(
    a.unit.company || a.unit.name,
    [a.unit.name !== a.unit.company ? a.unit.name : null, a.unit.address].filter(Boolean).join(" · "),
    v.status === "lezart" ? "Lezárva" : "Nyitott",
    v.label.toUpperCase(),
  );
  p.field("Az esemény ideje", fmtLocal(v.occurredAt, tz) + (v.backdated ? ` (utólag rögzítve: ${fmtLocal(v.createdAt, tz)})` : ""));
  p.field("Rögzítette", `${v.createdBy.name}, ${fmtLocal(v.createdAt, tz)}`);
  p.field("Hol", v.location || "");
  p.field("Mi történt", v.description);
  for (const f of v.fieldList) p.field(f.label, f.value);
  if (v.witnesses) p.field("Tanúk, érintettek", v.witnesses);
  if (v.immediateAction) p.field("Azonnali intézkedés", v.immediateAction);
  if (v.damageEstimate !== null) p.field("Becsült kár", `${new Intl.NumberFormat("hu-HU").format(v.damageEstimate)} Ft`);
  p.section("Kivizsgálás");
  p.field("Ok", v.cause || "");
  p.field("Intézkedés", v.measure || "");
  p.field("Felelős, határidő", [v.responsible?.name, v.dueDate].filter(Boolean).join(", "));
  p.field("Lezárta", v.closed ? `${v.closed.name}, ${fmtLocal(v.closed.at!, tz)}` : "");
  if (v.additions.length) {
    p.section("Kiegészítések");
    for (const x of v.additions) p.field(`${x.author}, ${fmtLocal(x.created_at, tz)}`, x.text);
  }
  const all = [...v.photos.map((ph) => ({ ...ph, cap: "" })), ...v.additions.flatMap((x) => x.photos.map((ph) => ({ ...ph, cap: `Kiegészítés, ${x.author}` })))];
  const docs = all.filter((ph) => !ph.contentType.startsWith("image/"));
  if (docs.length) {
    p.section("Csatolt dokumentumok");
    for (const d of docs) p.paragraph(`${d.name || "dokumentum.pdf"}${d.cap ? ` (${d.cap})` : ""}`);
  }
  const allPhotos = all.filter((ph) => ph.contentType.startsWith("image/")).map((ph, i) => ({ ...ph, cap: ph.cap || `${i + 1}. fénykép` }));
  if (allPhotos.length && c.env.FILES) {
    p.section("Fényképek");
    for (const ph of allPhotos) {
      const f = await c.env.DB.prepare("SELECT r2_key FROM attachments WHERE id = ?").bind(ph.id).first<{ r2_key: string }>();
      const obj = f ? await c.env.FILES.get(f.r2_key) : null;
      if (obj) await p.image(new Uint8Array(await obj.arrayBuffer()), ph.contentType, ph.cap);
    }
  }
  p.y -= 10;
  p.note("A jelentés a Katering HACCP rendszerben készült; a rögzítő és a lezáró a saját személyes azonosítójával lépett be. A rendszer minden módosítást naplóz.");
  const pdf = await p.save(`${v.label} · készült: ${fmtLocal(new Date().toISOString(), tz)}`);
  return new Response(pdf as unknown as BodyInit, {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="jelentes-${localParts(new Date(v.occurredAt), tz).day}.pdf"`, "cache-control": "private, no-store" },
  });
});

/** A vezetőnek szóló összesítés (Mai állapot): nyitott jelentések és lejárt határidők. */
export async function incidentSummary(env: Env, a: Actor) {
  const today = localParts(new Date(), a.unit.timezone).day;
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS open, SUM(CASE WHEN due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END) AS overdue,
            SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS recent
     FROM incident_reports WHERE unit_id = ? AND status = 'nyitott'`,
  )
    .bind(today, addDays(today, -1), a.unit.id)
    .first<{ open: number; overdue: number | null; recent: number | null }>();
  return { open: r?.open ?? 0, overdue: r?.overdue ?? 0, recent: r?.recent ?? 0 };
}
