// Beosztás (4.6): heti szerkesztés (admin), közzététel és nyugtázás, saját műszakok, kimutatás.
import { Hono } from "hono";
import type { Actor, AppEnv, Env, WorkRole } from "../types";
import { WORK_ROLES, isAdmin, isLeader } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts, weekdayOf } from "../time";
import { availabilityWarnings, type AvailRow, type LeaveRow } from "../availability";
import { dayOverridesFor, openingHours } from "../status";
import { startOffsets } from "../lists";
import { members, notify } from "../notify";
import {
  DAY,
  DAY_NAMES,
  HHMM,
  affectedUsers,
  checkWeek,
  defaultTimes,
  parseSnap,
  slotChange,
  slotHours,
  slotsBetween,
  toSnap,
  weekDays,
  weekLabel,
  weekRow,
  weekStartOf,
  type SlotRow,
  type SnapSlot,
} from "../roster";

export const roster = new Hono<AppEnv>();

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;
const roleLabel = (r: WorkRole) => (r === "pultos" ? "Pultos" : "Szakács");

async function peopleMap(env: Env, unitId: string) {
  const list = await members(env, unitId);
  return new Map(list.map((m) => [m.id, { name: m.name, workRoles: m.workRoles }]));
}

export async function dayInfo(env: Env, a: Actor, days: string[]) {
  const ov = await dayOverridesFor(env, a.unit.id, days[0], days[days.length - 1]);
  const hours = openingHours(a.unit);
  const offsets = await startOffsets(env, a.unit.id);
  return days.map((d) => ({
    day: d,
    weekday: DAY_NAMES[new Date(d + "T12:00:00Z").getUTCDay() || 7],
    closed: !defaultTimes(d, "pultos", hours, a.unit.timezone, ov, offsets),
    defaults: Object.fromEntries(WORK_ROLES.map((r) => [r, defaultTimes(d, r, hours, a.unit.timezone, ov, offsets)])),
  }));
}

/** Heti nézet. Admin a szerkesztés alatti állapotot látja, a dolgozó csak a közzétettet. */
roster.get("/week", async (c) => {
  const a = c.get("actor");
  const q = c.req.query("start");
  const ws = weekStartOf(q && DAY.test(q) ? q : today(a));
  const days = weekDays(ws);
  const w = await weekRow(c.env, a.unit.id, ws);
  const snap = parseSnap(w);
  const people = await peopleMap(c.env, a.unit.id);
  const name = (id: string | null) => (id ? (people.get(id)?.name ?? "?") : null);
  const base = { weekStart: ws, label: weekLabel(ws), prev: addDays(ws, -7), next: addDays(ws, 7), days: await dayInfo(c.env, a, days) };
  const pub = w?.published_at ? { version: w.version, at: w.published_at, by: name(w.published_by) } : null;

  if (!isAdmin(a)) {
    const my = (
      await c.env.DB.prepare("SELECT changed_version, acked_version, acked_at FROM roster_week_users WHERE unit_id = ? AND week_start = ? AND user_id = ?")
        .bind(a.unit.id, ws, a.user.id)
        .first<{ changed_version: number; acked_version: number | null; acked_at: string | null }>()
    );
    return c.json({
      ...base,
      published: pub,
      slots: (snap ?? []).map((s) => ({ ...s, userName: name(s.userId), mine: s.userId === a.user.id })),
      needsAck: !!my && (my.acked_version ?? 0) < my.changed_version,
      ackedAt: my?.acked_at ?? null,
    });
  }

  const slots = await slotsBetween(c.env, a.unit.id, ws, days[6]);
  const context = await slotsBetween(c.env, a.unit.id, addDays(ws, -1), addDays(ws, 7));
  const [av, lv] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM availability WHERE unit_id = ? AND active = 1 AND (day IS NULL OR day BETWEEN ? AND ?)").bind(a.unit.id, ws, days[6]).all<AvailRow>(),
    c.env.DB.prepare("SELECT * FROM leave_requests WHERE unit_id = ? AND status IN ('kert', 'jovahagyva') AND from_day <= ? AND to_day >= ?").bind(a.unit.id, days[6], ws).all<LeaveRow>(),
  ]);
  const warnings = [
    ...checkWeek(slots, context, a.unit.timezone, people),
    ...availabilityWarnings(slots, av.results, lv.results, (id) => people.get(id)?.name ?? "?"),
  ];
  // Naponként, ki nem ér rá (a szerkesztéshez): elérhetőség és szabadság.
  const away = Object.fromEntries(
    days.map((d) => [
      d,
      [
        ...lv.results.filter((l) => l.from_day <= d && d <= l.to_day && people.has(l.user_id)).map((l) => ({ userId: l.user_id, name: people.get(l.user_id)!.name, text: l.status === "jovahagyva" ? "szabadság" : "szabadságot kért" })),
        ...av.results
          .filter((x) => people.has(x.user_id) && (x.day ? x.day === d : x.weekday === weekdayOf(d)))
          .map((x) => ({ userId: x.user_id, name: people.get(x.user_id)!.name, text: x.from_time ? `nem ér rá ${x.from_time}–${x.to_time}` : "nem ér rá" })),
      ],
    ]),
  );
  const removed = snap ? snap.filter((s) => !slots.some((x) => x.id === s.id)).map((s) => ({ ...s, userName: name(s.userId) })) : [];
  const acks = (
    await c.env.DB.prepare("SELECT user_id, changed_version, acked_version, acked_at FROM roster_week_users WHERE unit_id = ? AND week_start = ?")
      .bind(a.unit.id, ws)
      .all<{ user_id: string; changed_version: number; acked_version: number | null; acked_at: string | null }>()
  ).results.map((r) => ({ userId: r.user_id, name: name(r.user_id), ok: (r.acked_version ?? 0) >= r.changed_version, ackedAt: r.acked_at }));
  const changes = slots.map((s) => slotChange(s, snap));
  return c.json({
    ...base,
    published: pub,
    dirty: !snap ? slots.length > 0 : changes.some(Boolean) || removed.length > 0,
    slots: slots.map((s, i) => ({ ...toSnap(s), userName: name(s.user_id), change: changes[i], hours: slotHours(s, a.unit.timezone) })),
    removed,
    warnings,
    away,
    acks,
    people: [...people].map(([id, p]) => ({ id, name: p.name, workRoles: p.workRoles })).filter((p) => p.workRoles.length),
  });
});

function adminOnly(a: Actor) {
  return isAdmin(a) ? null : { error: "Beosztást admin joggal lehet szerkeszteni." };
}

async function validUser(env: Env, a: Actor, userId: unknown, role: WorkRole): Promise<string | null | { error: string }> {
  if (userId === null || userId === "" || userId === undefined) return null;
  if (typeof userId !== "string") return { error: "Érvénytelen személy." };
  const p = (await peopleMap(env, a.unit.id)).get(userId);
  if (!p) return { error: "Nincs ilyen aktív dolgozó." };
  if (!p.workRoles.includes(role)) return { error: `${p.name} nem dolgozhat ${role === "pultos" ? "pultosként" : "szakácsként"}.` };
  return userId;
}

roster.post("/slots", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const b = await readJson<{ day: string; role: WorkRole; start: string; end: string; userId: string | null; note: string }>(c);
  if (!b.day || !DAY.test(b.day)) return c.json({ error: "Érvénytelen nap." }, 400);
  if (!b.role || !WORK_ROLES.includes(b.role)) return c.json({ error: "Válassz szerepet." }, 400);
  let start = b.start;
  let end = b.end;
  if (!start || !end) {
    const [info] = await dayInfo(c.env, a, [b.day]);
    const d = info.defaults[b.role];
    start ||= d?.start ?? "";
    end ||= d?.end ?? "";
  }
  if (!HHMM.test(start ?? "") || !HHMM.test(end ?? "")) return c.json({ error: "Zárva tartó napon add meg a kezdést és a véget." }, 400);
  const user = await validUser(c.env, a, b.userId, b.role);
  if (user && typeof user === "object") return c.json(user, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO roster_slots (id, unit_id, day, role, start_time, end_time, user_id, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      b.day,
      b.role,
      start,
      end,
      user,
      (b.note ?? "").trim() || null,
      a.user.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "roster_slot", entityId: id, newValue: { day: b.day, role: b.role, start, end, userId: user } }),
  ]);
  return c.json({ id }, 201);
});

roster.patch("/slots/:id", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const s = await c.env.DB.prepare("SELECT * FROM roster_slots WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<SlotRow>();
  if (!s) return c.json({ error: "Nincs ilyen műszakhely." }, 404);
  const b = await readJson<{ start: string; end: string; userId: string | null; note: string; role: WorkRole }>(c);
  const next = { ...s };
  if (b.role !== undefined) {
    if (!WORK_ROLES.includes(b.role)) return c.json({ error: "Érvénytelen szerep." }, 400);
    next.role = b.role;
  }
  if (b.start !== undefined) {
    if (!HHMM.test(b.start)) return c.json({ error: "Kezdés: ÓÓ:PP." }, 400);
    next.start_time = b.start;
  }
  if (b.end !== undefined) {
    if (!HHMM.test(b.end)) return c.json({ error: "Vég: ÓÓ:PP." }, 400);
    next.end_time = b.end;
  }
  if (b.note !== undefined) next.note = String(b.note).trim() || null;
  if (b.userId !== undefined || b.role !== undefined) {
    const user = await validUser(c.env, a, b.userId !== undefined ? b.userId : s.user_id, next.role);
    if (user && typeof user === "object") return c.json(user, 400);
    next.user_id = user;
  }
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE roster_slots SET role = ?, start_time = ?, end_time = ?, user_id = ?, note = ?, missed_alert_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
    ).bind(next.role, next.start_time, next.end_time, next.user_id, next.note, s.id),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "update",
      entity: "roster_slot",
      entityId: s.id,
      oldValue: toSnap(s),
      newValue: toSnap(next),
    }),
  ]);
  return c.json({ ok: true });
});

roster.delete("/slots/:id", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const s = await c.env.DB.prepare("SELECT * FROM roster_slots WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<SlotRow>();
  if (!s) return c.json({ error: "Nincs ilyen műszakhely." }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM roster_slots WHERE id = ?").bind(s.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "roster_slot", entityId: s.id, oldValue: toSnap(s) }),
  ]);
  return c.json({ ok: true });
});

/** Ismétlődő minta: minden nyitvatartási napra egy pultos és egy szakács hely az alapidőkkel (ahol még nincs). */
roster.post("/week/fill", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const b = await readJson<{ start: string }>(c);
  if (!b.start || !DAY.test(b.start)) return c.json({ error: "Érvénytelen hét." }, 400);
  const ws = weekStartOf(b.start);
  const days = weekDays(ws);
  const info = await dayInfo(c.env, a, days);
  const existing = await slotsBetween(c.env, a.unit.id, ws, days[6]);
  const stmts: D1PreparedStatement[] = [];
  for (const d of info) {
    for (const r of WORK_ROLES) {
      const t = d.defaults[r];
      if (!t || existing.some((s) => s.day === d.day && s.role === r)) continue;
      stmts.push(
        c.env.DB.prepare("INSERT INTO roster_slots (id, unit_id, day, role, start_time, end_time, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
          crypto.randomUUID(),
          a.unit.id,
          d.day,
          r,
          t.start,
          t.end,
          a.user.id,
        ),
      );
    }
  }
  if (stmts.length) {
    stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "fill", entity: "roster_week", entityId: ws, newValue: { added: stmts.length } }));
    await c.env.DB.batch(stmts);
  }
  return c.json({ added: Math.max(0, stmts.length - 1) });
});

/** Előző hét másolása (személyekkel együtt). Csak üres hétre. */
roster.post("/week/copy", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const b = await readJson<{ start: string }>(c);
  if (!b.start || !DAY.test(b.start)) return c.json({ error: "Érvénytelen hét." }, 400);
  const ws = weekStartOf(b.start);
  if ((await slotsBetween(c.env, a.unit.id, ws, addDays(ws, 6))).length)
    return c.json({ error: "Ezen a héten már van beosztás. Másolni üres hétre lehet." }, 409);
  const prev = await slotsBetween(c.env, a.unit.id, addDays(ws, -7), addDays(ws, -1));
  if (!prev.length) return c.json({ error: "Az előző héten nincs beosztás." }, 400);
  const people = await peopleMap(c.env, a.unit.id);
  const stmts = prev.map((s) =>
    c.env.DB.prepare("INSERT INTO roster_slots (id, unit_id, day, role, start_time, end_time, user_id, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
      crypto.randomUUID(),
      a.unit.id,
      addDays(s.day, 7),
      s.role,
      s.start_time,
      s.end_time,
      s.user_id && people.get(s.user_id)?.workRoles.includes(s.role) ? s.user_id : null,
      s.note,
      a.user.id,
    ),
  );
  stmts.push(changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "copy", entity: "roster_week", entityId: ws, newValue: { from: addDays(ws, -7), count: prev.length } }));
  await c.env.DB.batch(stmts);
  return c.json({ added: prev.length });
});

/** Közzététel: pillanatkép, az érintettek értesítést kapnak és nyugtázniuk kell. Újraközzétételnél csak akiket a változás érint. */
roster.post("/week/publish", async (c) => {
  const a = c.get("actor");
  const deny = adminOnly(a);
  if (deny) return c.json(deny, 403);
  const b = await readJson<{ start: string }>(c);
  if (!b.start || !DAY.test(b.start)) return c.json({ error: "Érvénytelen hét." }, 400);
  const ws = weekStartOf(b.start);
  const slots = await slotsBetween(c.env, a.unit.id, ws, addDays(ws, 6));
  const w = await weekRow(c.env, a.unit.id, ws);
  const oldSnap = parseSnap(w);
  const snap: SnapSlot[] = slots.map(toSnap);
  if (!snap.length && !oldSnap) return c.json({ error: "A hét üres, nincs mit közzétenni." }, 400);
  const affected = affectedUsers(oldSnap, snap);
  if (oldSnap && !affected.length && JSON.stringify(oldSnap) === JSON.stringify(snap)) return c.json({ error: "Nincs közzé nem tett változás." }, 400);
  const version = (w?.version ?? 0) + 1;
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO roster_weeks (unit_id, week_start, version, published_at, published_by, snapshot) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (unit_id, week_start) DO UPDATE SET version = excluded.version, published_at = excluded.published_at, published_by = excluded.published_by, snapshot = excluded.snapshot`,
    ).bind(a.unit.id, ws, version, now, a.user.id, JSON.stringify(snap)),
    ...affected.map((u) =>
      c.env.DB.prepare(
        `INSERT INTO roster_week_users (unit_id, week_start, user_id, changed_version) VALUES (?, ?, ?, ?)
         ON CONFLICT (unit_id, week_start, user_id) DO UPDATE SET changed_version = excluded.changed_version`,
      ).bind(a.unit.id, ws, u, version),
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "publish", entity: "roster_week", entityId: ws, newValue: { version, affected } }),
  ];
  await c.env.DB.batch(stmts);
  const label = weekLabel(ws);
  const ids = await notify(
    c.env,
    a.unit.id,
    affected.map((u) => ({
      userId: u,
      kind: "beosztas" as const,
      title: oldSnap ? `Változott a beosztásod (${label})` : `Megjelent a beosztás (${label})`,
      body: describeUser(snap, u) || "Ezen a héten nem vagy beosztva.",
      link: `#/m/beosztas?het=${ws}`,
      dedupeKey: `beosztas:${ws}:${version}`,
      needsAck: true,
    })),
  );
  return c.json({ version, affected: affected.length, notified: ids.length });
});

function describeUser(snap: SnapSlot[], userId: string): string {
  return snap
    .filter((s) => s.userId === userId)
    .sort((x, y) => (x.day + x.start).localeCompare(y.day + y.start))
    .map((s) => `${DAY_NAMES[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]} (${s.day.slice(5).replace("-", ".")}.) ${s.start}–${s.end}, ${roleLabel(s.role).toLowerCase()}`)
    .join("\n");
}

/** A dolgozó nyugtázza, hogy látta a (módosított) beosztást. */
roster.post("/week/ack", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ start: string }>(c);
  if (!b.start || !DAY.test(b.start)) return c.json({ error: "Érvénytelen hét." }, 400);
  const ws = weekStartOf(b.start);
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare(
    "UPDATE roster_week_users SET acked_version = changed_version, acked_at = ? WHERE unit_id = ? AND week_start = ? AND user_id = ?",
  )
    .bind(now, a.unit.id, ws, a.user.id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Ezen a héten nincs nyugtázandó beosztásod." }, 400);
  // A beosztásról szóló értesítés is nyugtázottá válik.
  await c.env.DB.prepare("UPDATE notifications SET acked_at = COALESCE(acked_at, ?), opened_at = COALESCE(opened_at, ?) WHERE user_id = ? AND kind = 'beosztas' AND dedupe_key LIKE ?")
    .bind(now, now, a.user.id, `beosztas:${ws}:%`)
    .run();
  return c.json({ ok: true });
});

/** Saját közelgő műszakok (közzétett) és a nyugtázásra váró hetek. */
roster.get("/my", async (c) => {
  const a = c.get("actor");
  const t = today(a);
  const weeks = [weekStartOf(t), addDays(weekStartOf(t), 7), addDays(weekStartOf(t), 14)];
  const out: (SnapSlot & { weekStart: string })[] = [];
  for (const ws of weeks) {
    const snap = parseSnap(await weekRow(c.env, a.unit.id, ws));
    for (const s of snap ?? []) if (s.userId === a.user.id && s.day >= t) out.push({ ...s, weekStart: ws });
  }
  const pending = (
    await c.env.DB.prepare(
      "SELECT week_start FROM roster_week_users WHERE unit_id = ? AND user_id = ? AND (acked_version IS NULL OR acked_version < changed_version) AND week_start >= ? ORDER BY week_start",
    )
      .bind(a.unit.id, a.user.id, addDays(weekStartOf(t), -7))
      .all<{ week_start: string }>()
  ).results.map((r) => ({ weekStart: r.week_start, label: weekLabel(r.week_start) }));
  out.sort((x, y) => (x.day + x.start).localeCompare(y.day + y.start));
  return c.json({ slots: out, pendingAck: pending });
});

/** Havi áttekintés (vezető): napok × műszakhelyek. */
roster.get("/month", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Ehhez vezetői jog kell." }, 403);
  const m = c.req.query("month") ?? today(a).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(m)) return c.json({ error: "Hónap: ÉÉÉÉ-HH." }, 400);
  const from = `${m}-01`;
  const [y, mo] = m.split("-").map(Number);
  const to = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  const people = await peopleMap(c.env, a.unit.id);
  const slots = await slotsBetween(c.env, a.unit.id, from, to);
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return c.json({
    month: m,
    days: await dayInfo(c.env, a, days),
    slots: slots.map((s) => ({ ...toSnap(s), userName: s.user_id ? (people.get(s.user_id)?.name ?? "?") : null })),
  });
});

/** Kimutatás: tervezett műszakok személyenként egy időszakra (admin és könyvelő-bérszámfejtő). */
roster.get("/report", async (c) => {
  const a = c.get("actor");
  if (!isLeader(a)) return c.json({ error: "Ehhez vezetői jog kell." }, 403);
  const t = today(a);
  const from = c.req.query("from") ?? `${t.slice(0, 7)}-01`;
  const to = c.req.query("to") ?? t;
  if (!DAY.test(from) || !DAY.test(to) || to < from) return c.json({ error: "Érvénytelen időszak." }, 400);
  const people = await peopleMap(c.env, a.unit.id);
  const slots = (await slotsBetween(c.env, a.unit.id, from, to)).filter((s) => s.user_id);
  const by = new Map<string, { userId: string; name: string; count: number; hours: number; roles: Record<string, number>; slots: SnapSlot[] }>();
  for (const s of slots) {
    const e = by.get(s.user_id!) ?? { userId: s.user_id!, name: people.get(s.user_id!)?.name ?? "?", count: 0, hours: 0, roles: {}, slots: [] };
    e.count++;
    e.hours += slotHours(s, a.unit.timezone);
    e.roles[s.role] = (e.roles[s.role] ?? 0) + 1;
    e.slots.push(toSnap(s));
    by.set(s.user_id!, e);
  }
  const unscheduled = (
    await c.env.DB.prepare(
      `SELECT s.id, s.started_at, s.roles, u.display_name FROM shifts s JOIN users u ON u.id = s.user_id
       WHERE s.unit_id = ? AND s.unscheduled = 1 AND s.started_at >= ? AND s.started_at < ? ORDER BY s.started_at`,
    )
      .bind(a.unit.id, new Date(from + "T00:00:00Z").toISOString(), new Date(addDays(to, 1) + "T00:00:00Z").toISOString())
      .all()
  ).results;
  return c.json({
    from,
    to,
    people: [...by.values()].sort((x, y) => x.name.localeCompare(y.name, "hu")).map((e) => ({ ...e, hours: Math.round(e.hours * 10) / 10 })),
    unscheduled,
  });
});
