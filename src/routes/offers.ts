// Műszakvállalás (Ákos kérése, 2026-12-03): a dolgozó a havi naptárban jelöli, melyik nap milyen idősávban vállal munkát;
// az admin visszaigazolja (beosztja: üres műszakhelyre vagy új helyre), vagy jelzi, hogy nem kell. Az admin magát is beoszthatja.
import { Hono } from "hono";
import type { Actor, AppEnv, Env, WorkRole } from "../types";
import { EMPLOYMENT_LABELS, WORK_ROLES, isAdmin, type Employment } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { members, notify } from "../notify";
import { DAY, DAY_NAMES, HHMM, parseSnap, toSnap, weekRow, weekStartOf, type SlotRow } from "../roster";
import { dayInfo } from "./roster";

export const offers = new Hono<AppEnv>();

interface OfferRow {
  id: string;
  unit_id: string;
  user_id: string;
  day: string;
  from_time: string;
  to_time: string;
  role: WorkRole | null;
  note: string | null;
  status: "ajanlott" | "visszaigazolva" | "elutasitva" | "visszavonva";
  slot_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;
const MONTH = /^\d{4}-\d{2}$/;
function monthRange(m: string): [string, string] {
  const [y, mo] = m.split("-").map(Number);
  return [`${m}-01`, new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)];
}
const roleWord = (r: string) => (r === "pultos" ? "pultos" : "szakács");
const slotText = (s: { day: string; start_time: string; end_time: string; role: string }) =>
  `${DAY_NAMES[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]} ${s.day.slice(5).replace("-", ".")}. ${s.start_time}–${s.end_time}, ${roleWord(s.role)}`;

/**
 * Ha a műszakhely hete már közzé van téve, a pillanatkép is frissül (új változat), hogy a dolgozó a telefonján rögtön lássa.
 * Akinek a vállalását igazoltuk vissza, annak ezt nem kell külön nyugtáznia (ha addig minden korábbit nyugtázott).
 */
export async function publishStmts(env: Env, unitId: string, rows: SlotRow[], users: string[], now: string): Promise<D1PreparedStatement[]> {
  const out: D1PreparedStatement[] = [];
  const weeks = new Map<string, SlotRow[]>();
  for (const r of rows) weeks.set(weekStartOf(r.day), [...(weeks.get(weekStartOf(r.day)) ?? []), r]);
  for (const [ws, list] of weeks) {
    const w = await weekRow(env, unitId, ws);
    const snap = parseSnap(w);
    if (!w || !snap) continue;
    for (const r of list) {
      const i = snap.findIndex((s) => s.id === r.id);
      if (i >= 0) snap[i] = toSnap(r);
      else snap.push(toSnap(r));
    }
    snap.sort((x, y) => (x.day + x.role + x.start).localeCompare(y.day + y.role + y.start));
    const version = w.version + 1;
    out.push(env.DB.prepare("UPDATE roster_weeks SET snapshot = ?, version = ? WHERE unit_id = ? AND week_start = ?").bind(JSON.stringify(snap), version, unitId, ws));
    for (const u of new Set(users))
      out.push(
        env.DB.prepare(
          `INSERT INTO roster_week_users (unit_id, week_start, user_id, changed_version, acked_version, acked_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (unit_id, week_start, user_id) DO UPDATE SET
             acked_version = CASE WHEN COALESCE(acked_version, 0) >= changed_version THEN excluded.changed_version ELSE acked_version END,
             acked_at = CASE WHEN COALESCE(acked_version, 0) >= changed_version THEN excluded.acked_at ELSE acked_at END,
             changed_version = excluded.changed_version`,
        ).bind(unitId, ws, u, version, version, now),
      );
  }
  return out;
}

// ---------------- Dolgozó: havi naptár ----------------

/** A saját havi naptár: napok (nyitvatartás), vállalásaim, a beosztott műszakjaim, a jóváhagyott szabadság. */
offers.get("/calendar", async (c) => {
  const a = c.get("actor");
  const m = MONTH.test(c.req.query("month") ?? "") ? c.req.query("month")! : today(a).slice(0, 7);
  const [from, to] = monthRange(m);
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const [info, mine, slots, leaves] = await Promise.all([
    dayInfo(c.env, a, days),
    c.env.DB.prepare("SELECT * FROM shift_offers WHERE unit_id = ? AND user_id = ? AND day BETWEEN ? AND ? AND status != 'visszavonva'").bind(a.unit.id, a.user.id, from, to).all<OfferRow>(),
    c.env.DB.prepare("SELECT * FROM roster_slots WHERE unit_id = ? AND user_id = ? AND day BETWEEN ? AND ?").bind(a.unit.id, a.user.id, from, to).all<SlotRow>(),
    c.env.DB.prepare("SELECT from_day, to_day FROM leave_requests WHERE unit_id = ? AND user_id = ? AND status = 'jovahagyva' AND from_day <= ? AND to_day >= ?").bind(a.unit.id, a.user.id, to, from).all<{ from_day: string; to_day: string }>(),
  ]);
  // Műszak: ami a közzétett beosztásban az enyém, vagy amit a vállalásomra visszaigazoltak.
  const confirmed = new Set(mine.results.filter((o) => o.status === "visszaigazolva" && o.slot_id).map((o) => o.slot_id));
  const published = new Map<string, Set<string>>();
  for (const ws of new Set(days.map(weekStartOf))) published.set(ws, new Set((parseSnap(await weekRow(c.env, a.unit.id, ws)) ?? []).filter((s) => s.userId === a.user.id).map((s) => s.id)));
  const shifts = slots.results
    .filter((s) => confirmed.has(s.id) || published.get(weekStartOf(s.day))?.has(s.id))
    .map((s) => ({ id: s.id, day: s.day, role: s.role, start: s.start_time, end: s.end_time }));
  return c.json({
    month: m,
    today: today(a),
    roles: a.workRoles,
    days: info.map((d) => ({ day: d.day, weekday: d.weekday, closed: d.closed, open: d.defaults.pultos ?? d.defaults.szakacs ?? null })),
    offers: mine.results.map((o) => ({ id: o.id, day: o.day, from: o.from_time, to: o.to_time, role: o.role, note: o.note, status: o.status, decisionNote: o.decision_note, slotGone: o.status === "visszaigazolva" && !slots.results.some((s) => s.id === o.slot_id) })),
    shifts,
    leaves: leaves.results.map((l) => ({ from: l.from_day, to: l.to_day })),
  });
});

/** Vállalás felvétele vagy módosítása (naponta egy; visszaigazolt vállalás már csak cserével módosítható). */
offers.post("/", async (c) => {
  const a = c.get("actor");
  if (!a.workRoles.length) return c.json({ error: "Munkát az vállalhat, akinek van munkaszerepe (pultos vagy szakács). Adminként a Jogosultságok lapon add meg magadnak." }, 403);
  const b = await readJson<{ day: string; from: string; to: string; role: string | null; note: string }>(c);
  if (!b.day || !DAY.test(b.day) || b.day < today(a)) return c.json({ error: "Mai vagy későbbi napot válassz." }, 400);
  if (b.day > addDays(today(a), 92)) return c.json({ error: "Legfeljebb három hónapra előre vállalhatsz." }, 400);
  if (!HHMM.test(b.from ?? "") || !HHMM.test(b.to ?? "") || b.from === b.to) return c.json({ error: "Add meg, mettől meddig vállalsz munkát (ÓÓ:PP)." }, 400);
  const role = b.role === "pultos" || b.role === "szakacs" ? b.role : null;
  if (role && !a.workRoles.includes(role)) return c.json({ error: "Ebben a szerepben nem dolgozhatsz." }, 400);
  const note = (b.note ?? "").trim().slice(0, 300) || null;
  const cur = await c.env.DB.prepare("SELECT * FROM shift_offers WHERE unit_id = ? AND user_id = ? AND day = ? AND status IN ('ajanlott', 'visszaigazolva')").bind(a.unit.id, a.user.id, b.day).first<OfferRow>();
  if (cur?.status === "visszaigazolva") return c.json({ error: "Erre a napra már be vagy osztva. Ha változtatnál, kérj cserét." }, 409);
  const now = new Date().toISOString();
  const id = cur?.id ?? crypto.randomUUID();
  await c.env.DB.batch([
    cur
      ? c.env.DB.prepare("UPDATE shift_offers SET from_time = ?, to_time = ?, role = ?, note = ?, updated_at = ? WHERE id = ?").bind(b.from, b.to, role, note, now, id)
      : c.env.DB.prepare("INSERT INTO shift_offers (id, unit_id, user_id, day, from_time, to_time, role, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, a.unit.id, a.user.id, b.day, b.from, b.to, role, note),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: cur ? "update" : "create", entity: "shift_offer", entityId: id, newValue: { day: b.day, from: b.from, to: b.to, role } }),
  ]);
  return c.json({ id }, cur ? 200 : 201);
});

offers.delete("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("UPDATE shift_offers SET status = 'visszavonva', updated_at = ? WHERE id = ? AND unit_id = ? AND user_id = ? AND status = 'ajanlott'")
    .bind(new Date().toISOString(), c.req.param("id"), a.unit.id, a.user.id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Ez a vállalás már nem vonható vissza (ha be vagy osztva, kérj cserét)." }, 409);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "withdraw", entity: "shift_offer", entityId: c.req.param("id") }).run();
  return c.json({ ok: true });
});

// ---------------- Admin: visszaigazolás ----------------

/** A hónap vállalásai (admin), személyenként a szerepekkel és a foglalkoztatási formával. */
offers.get("/", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const m = MONTH.test(c.req.query("month") ?? "") ? c.req.query("month")! : today(a).slice(0, 7);
  const [from, to] = monthRange(m);
  const ms = await members(c.env, a.unit.id);
  const emp = new Map(
    (await c.env.DB.prepare("SELECT u.id, u.employment FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.unit_id = ?").bind(a.unit.id).all<{ id: string; employment: Employment | null }>()).results.map((r) => [
      r.id,
      r.employment,
    ]),
  );
  const rows = (
    await c.env.DB.prepare("SELECT * FROM shift_offers WHERE unit_id = ? AND day BETWEEN ? AND ? AND status != 'visszavonva' ORDER BY day, from_time").bind(a.unit.id, from, to).all<OfferRow>()
  ).results;
  const byId = new Map(ms.map((m) => [m.id, m]));
  return c.json({
    month: m,
    me: { id: a.user.id, roles: a.workRoles },
    items: rows
      .filter((r) => byId.has(r.user_id))
      .map((r) => ({
        id: r.id,
        userId: r.user_id,
        name: byId.get(r.user_id)!.name,
        roles: byId.get(r.user_id)!.workRoles,
        employment: emp.get(r.user_id) ? EMPLOYMENT_LABELS[emp.get(r.user_id)!] : null,
        day: r.day,
        from: r.from_time,
        to: r.to_time,
        role: r.role,
        note: r.note,
        status: r.status,
        slotId: r.slot_id,
        decisionNote: r.decision_note,
      })),
  });
});

/** Beosztás egy napra: üres műszakhelyre (ha van az adott szerepben), különben új helyre. Közös a visszaigazolásban és az önbeosztásban. */
async function assign(env: Env, a: Actor, userId: string, day: string, role: WorkRole, start: string, end: string, now: string) {
  const busy = await env.DB.prepare("SELECT 1 FROM roster_slots WHERE unit_id = ? AND user_id = ? AND day = ?").bind(a.unit.id, userId, day).first();
  if (busy) return { error: "Erre a napra már be van osztva." } as const;
  const empty = await env.DB.prepare("SELECT * FROM roster_slots WHERE unit_id = ? AND day = ? AND role = ? AND user_id IS NULL ORDER BY start_time LIMIT 1").bind(a.unit.id, day, role).first<SlotRow>();
  const row: SlotRow = empty
    ? { ...empty, user_id: userId, start_time: start, end_time: end }
    : { id: crypto.randomUUID(), unit_id: a.unit.id, day, role, start_time: start, end_time: end, user_id: userId, note: null, missed_alert_at: null };
  const stmts: D1PreparedStatement[] = [
    empty
      ? env.DB.prepare("UPDATE roster_slots SET user_id = ?, start_time = ?, end_time = ?, missed_alert_at = NULL, updated_at = ? WHERE id = ?").bind(userId, start, end, now, row.id)
      : env.DB.prepare("INSERT INTO roster_slots (id, unit_id, day, role, start_time, end_time, user_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(row.id, a.unit.id, day, role, start, end, userId, a.user.id),
    changeStmt(env, { unitId: a.unit.id, userId: a.user.id, action: empty ? "update" : "create", entity: "roster_slot", entityId: row.id, oldValue: empty ? toSnap(empty) : null, newValue: toSnap(row), reason: "vállalás visszaigazolása" }),
    ...(await publishStmts(env, a.unit.id, [row], [userId], now)),
  ];
  return { row, stmts } as const;
}

offers.post("/:id/confirm", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const o = await c.env.DB.prepare("SELECT * FROM shift_offers WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<OfferRow>();
  if (!o) return c.json({ error: "Nincs ilyen vállalás." }, 404);
  if (o.status !== "ajanlott") return c.json({ error: "Erről a vállalásról már döntöttek." }, 409);
  if (o.day < today(a)) return c.json({ error: "Elmúlt napra nem lehet beosztani." }, 400);
  const b = await readJson<{ role: string; start: string; end: string }>(c);
  const m = (await members(c.env, a.unit.id)).find((x) => x.id === o.user_id);
  if (!m) return c.json({ error: "A dolgozó már nem aktív." }, 400);
  const role = (WORK_ROLES as readonly string[]).includes(b.role ?? "") ? (b.role as WorkRole) : (o.role ?? (m.workRoles.length === 1 ? m.workRoles[0] : null));
  if (!role) return c.json({ error: "Válaszd ki a szerepet." }, 400);
  if (!m.workRoles.includes(role)) return c.json({ error: `${m.name} nem dolgozhat ${role === "pultos" ? "pultosként" : "szakácsként"}.` }, 400);
  const start = b.start || o.from_time;
  const end = b.end || o.to_time;
  if (!HHMM.test(start) || !HHMM.test(end) || start === end) return c.json({ error: "Kezdés és vég: ÓÓ:PP." }, 400);
  const now = new Date().toISOString();
  const res = await assign(c.env, a, o.user_id, o.day, role, start, end, now);
  if ("error" in res) return c.json({ error: res.error }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE shift_offers SET status = 'visszaigazolva', slot_id = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'ajanlott'").bind(res.row.id, a.user.id, now, o.id),
    ...res.stmts,
  ]);
  if (o.user_id !== a.user.id)
    await notify(c.env, a.unit.id, [
      { userId: o.user_id, kind: "beosztas", title: "Visszaigazolt műszak", body: slotText(res.row), link: `#/m/beosztas/naptar?h=${o.day.slice(0, 7)}`, dedupeKey: `vallalas:${o.id}` },
    ]);
  return c.json({ ok: true, slotId: res.row.id });
});

offers.post("/:id/decline", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ note: string }>(c);
  const o = await c.env.DB.prepare("SELECT * FROM shift_offers WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<OfferRow>();
  if (!o) return c.json({ error: "Nincs ilyen vállalás." }, 404);
  if (o.status !== "ajanlott") return c.json({ error: "Erről a vállalásról már döntöttek." }, 409);
  const note = (b.note ?? "").trim().slice(0, 300) || null;
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE shift_offers SET status = 'elutasitva', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").bind(a.user.id, now, note, o.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "decline", entity: "shift_offer", entityId: o.id, reason: note }),
  ]);
  if (o.user_id !== a.user.id)
    await notify(c.env, a.unit.id, [
      {
        userId: o.user_id,
        kind: "beosztas",
        title: "Erre a napra most nem kell",
        body: `${o.day} ${o.from_time}–${o.to_time}${note ? `\n${note}` : ""}\nKöszönjük, hogy vállaltad.`,
        link: `#/m/beosztas/naptar?h=${o.day.slice(0, 7)}`,
        dedupeKey: `vallalas:${o.id}`,
      },
    ]);
  return c.json({ ok: true });
});

/** Az admin beosztja magát egy napra (a saját munkaszerepei szerint). */
offers.post("/self", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ day: string; role: string; start: string; end: string }>(c);
  if (!b.day || !DAY.test(b.day) || b.day < today(a)) return c.json({ error: "Mai vagy későbbi napot válassz." }, 400);
  const role = b.role === "pultos" || b.role === "szakacs" ? b.role : null;
  if (!role) return c.json({ error: "Válaszd ki a szerepet." }, 400);
  if (!a.workRoles.includes(role)) return c.json({ error: `Nincs ${role === "pultos" ? "pultos" : "szakács"} munkaszereped: a Jogosultságok lapon add meg magadnak.` }, 400);
  if (!HHMM.test(b.start ?? "") || !HHMM.test(b.end ?? "") || b.start === b.end) return c.json({ error: "Kezdés és vég: ÓÓ:PP." }, 400);
  const now = new Date().toISOString();
  const res = await assign(c.env, a, a.user.id, b.day, role, b.start!, b.end!, now);
  if ("error" in res) return c.json({ error: "Erre a napra már be vagy osztva." }, 409);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    // Nyoma marad vállalásként is, így a saját naptárban ugyanúgy látszik.
    c.env.DB.prepare(
      "INSERT INTO shift_offers (id, unit_id, user_id, day, from_time, to_time, role, status, slot_id, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'visszaigazolva', ?, ?, ?)",
    ).bind(id, a.unit.id, a.user.id, b.day, b.start, b.end, role, res.row.id, a.user.id, now),
    c.env.DB.prepare("UPDATE shift_offers SET status = 'visszavonva', updated_at = ? WHERE unit_id = ? AND user_id = ? AND day = ? AND status = 'ajanlott'").bind(now, a.unit.id, a.user.id, b.day),
    ...res.stmts,
  ]);
  return c.json({ ok: true, slotId: res.row.id }, 201);
});
