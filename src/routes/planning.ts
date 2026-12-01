// 11. ütem: elérhetőség, szabadságkérés és cserekérés a beosztásban (4.6 „Későbbre”).
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { addDays, localParts } from "../time";
import { members, notify, type NewNotif } from "../notify";
import { DAY, DAY_NAMES, parseSnap, weekLabel, weekRow, weekStartOf, type SlotRow, type SnapSlot } from "../roster";
import { availText, availabilityWarnings, cleanAvailability, swapActions, type AvailRow, type LeaveRow, type SwapStatus } from "../availability";

export const planning = new Hono<AppEnv>();

const today = (a: Actor) => localParts(new Date(), a.unit.timezone).day;
const roleText = (r: string) => (r === "pultos" ? "pultos" : "szakács");
const slotText = (s: { day: string; start_time: string; end_time: string; role: string }) =>
  `${DAY_NAMES[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]} ${s.day.slice(5).replace("-", ".")}. ${s.start_time}–${s.end_time}, ${roleText(s.role)}`;

// ---------------- Elérhetőség ----------------

planning.get("/mine", async (c) => {
  const a = c.get("actor");
  const t = today(a);
  const [av, lv] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM availability WHERE unit_id = ? AND user_id = ? AND active = 1 AND (day IS NULL OR day >= ?) ORDER BY weekday, day, from_time")
      .bind(a.unit.id, a.user.id, t)
      .all<AvailRow>(),
    c.env.DB.prepare("SELECT * FROM leave_requests WHERE unit_id = ? AND user_id = ? AND to_day >= ? ORDER BY from_day").bind(a.unit.id, a.user.id, addDays(t, -30)).all<LeaveRow & { note: string | null; decision_note: string | null }>(),
  ]);
  return c.json({
    availability: av.results.map((r) => ({ id: r.id, day: r.day, weekday: r.weekday, from: r.from_time, to: r.to_time, note: r.note, text: availText(r) })),
    leaves: lv.results.map((r) => ({ id: r.id, from: r.from_day, to: r.to_day, note: r.note, status: r.status, decisionNote: r.decision_note })),
  });
});

planning.post("/", async (c) => {
  const a = c.get("actor");
  if (!a.workRoles.length) return c.json({ error: "Elérhetőséget a beosztható dolgozók adnak meg." }, 403);
  const v = cleanAvailability(await readJson(c), today(a));
  if ("error" in v) return c.json(v, 400);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO availability (id, unit_id, user_id, day, weekday, from_time, to_time, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, a.unit.id, a.user.id, v.day, v.weekday, v.from, v.to, v.note),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "availability", entityId: id, newValue: v }),
  ]);
  return c.json({ id }, 201);
});

planning.delete("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("UPDATE availability SET active = 0 WHERE id = ? AND unit_id = ? AND user_id = ? AND active = 1").bind(c.req.param("id"), a.unit.id, a.user.id).run();
  if (!r.meta.changes) return c.json({ error: "Nincs ilyen bejegyzés." }, 404);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "availability", entityId: c.req.param("id") }).run();
  return c.json({ ok: true });
});

/** Vezető: a dolgozók elérhetősége egy időszakra (a beosztás szerkesztéséhez). */
planning.get("/all", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const t = today(a);
  const nm = new Map((await members(c.env, a.unit.id)).map((m) => [m.id, m.name]));
  const av = (await c.env.DB.prepare("SELECT * FROM availability WHERE unit_id = ? AND active = 1 AND (day IS NULL OR day >= ?) ORDER BY user_id, weekday, day").bind(a.unit.id, t).all<AvailRow>()).results;
  return c.json({ items: av.filter((r) => nm.has(r.user_id)).map((r) => ({ id: r.id, userId: r.user_id, name: nm.get(r.user_id), text: availText(r), note: r.note })) });
});

/** Kollégák egy szerepre (cserekéréshez). */
planning.get("/colleagues", async (c) => {
  const a = c.get("actor");
  const role = c.req.query("role");
  const ms = await members(c.env, a.unit.id);
  return c.json({ items: ms.filter((m) => m.id !== a.user.id && (role === "pultos" || role === "szakacs" ? m.workRoles.includes(role) : m.workRoles.length)).map((m) => ({ id: m.id, name: m.name })) });
});

// ---------------- Szabadság ----------------

planning.post("/leave", async (c) => {
  const a = c.get("actor");
  if (!a.workRoles.length) return c.json({ error: "Szabadságot a beosztható dolgozók kérnek." }, 403);
  const b = await readJson<{ from: string; to: string; note: string }>(c);
  const t = today(a);
  if (!b.from || !DAY.test(b.from) || !b.to || !DAY.test(b.to) || b.to < b.from) return c.json({ error: "Add meg az első és az utolsó napot." }, 400);
  if (b.from < t) return c.json({ error: "Múltbeli napra nem kérhetsz szabadságot." }, 400);
  if (b.to > addDays(b.from, 60)) return c.json({ error: "Egyszerre legfeljebb 60 napot kérhetsz." }, 400);
  const id = crypto.randomUUID();
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO leave_requests (id, unit_id, user_id, from_day, to_day, note) VALUES (?, ?, ?, ?, ?, ?)").bind(id, a.unit.id, a.user.id, b.from, b.to, note),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "leave_request", entityId: id, newValue: { from: b.from, to: b.to } }),
  ]);
  const ms = await members(c.env, a.unit.id);
  await notify(
    c.env,
    a.unit.id,
    ms.filter((m) => m.isAdmin && m.id !== a.user.id).map((m) => ({ userId: m.id, kind: "beosztas" as const, title: `Szabadságkérés: ${a.user.display_name}`, body: `${b.from} – ${b.to}${note ? `\n${note}` : ""}`, link: "#/bo/kerelmek", dedupeKey: `szabadsag:${id}:${m.id}` })),
  );
  return c.json({ id }, 201);
});

planning.post("/leave/:id/withdraw", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("UPDATE leave_requests SET status = 'visszavonva' WHERE id = ? AND unit_id = ? AND user_id = ? AND status IN ('kert', 'jovahagyva') AND to_day >= ?")
    .bind(c.req.param("id"), a.unit.id, a.user.id, today(a))
    .run();
  if (!r.meta.changes) return c.json({ error: "Ez a kérés már nem vonható vissza." }, 409);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "withdraw", entity: "leave_request", entityId: c.req.param("id") }).run();
  return c.json({ ok: true });
});

planning.post("/leave/:id/decide", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ approve: boolean; note: string }>(c);
  const l = await c.env.DB.prepare("SELECT * FROM leave_requests WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<LeaveRow>();
  if (!l) return c.json({ error: "Nincs ilyen kérés." }, 404);
  if (l.status !== "kert") return c.json({ error: "Erről a kérésről már döntöttek." }, 409);
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  if (!b.approve && !note) return c.json({ error: "Elutasításnál írd meg az okát." }, 400);
  const status = b.approve ? "jovahagyva" : "elutasitva";
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").bind(status, a.user.id, new Date().toISOString(), note, l.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: status, entity: "leave_request", entityId: l.id, reason: note }),
  ]);
  await notify(c.env, a.unit.id, [
    { userId: l.user_id, kind: "beosztas", title: b.approve ? "Szabadság jóváhagyva" : "Szabadságkérés elutasítva", body: `${l.from_day} – ${l.to_day}${note ? `\n${note}` : ""}`, link: "#/m/beosztas/elerhetoseg", dedupeKey: `szabadsag-dontes:${l.id}` },
  ]);
  return c.json({ ok: true, status });
});

// ---------------- Cserekérés ----------------

interface SwapRow {
  id: string;
  slot_id: string;
  from_user: string;
  to_user: string | null;
  to_slot_id: string | null;
  note: string | null;
  status: SwapStatus;
  accepted_by: string | null;
  accepted_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

/** A közzétett beosztás szerinti műszakhely (a pillanatképből), ha ma vagy később van. */
async function publishedSlot(env: Env, unitId: string, slotId: string): Promise<SnapSlot | null> {
  const s = await env.DB.prepare("SELECT day FROM roster_slots WHERE id = ? AND unit_id = ?").bind(slotId, unitId).first<{ day: string }>();
  if (!s) return null;
  return parseSnap(await weekRow(env, unitId, weekStartOf(s.day)))?.find((x) => x.id === slotId) ?? null;
}

const snapToRow = (s: SnapSlot) => ({ day: s.day, start_time: s.start, end_time: s.end, role: s.role });

planning.post("/swaps", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ slotId: string; toUser: string | null; toSlotId: string | null; note: string }>(c);
  const t = today(a);
  const s = b.slotId ? await publishedSlot(c.env, a.unit.id, b.slotId) : null;
  if (!s || s.userId !== a.user.id) return c.json({ error: "Csak a saját, közzétett műszakodat adhatod át." }, 404);
  if (s.day < t) return c.json({ error: "Elmúlt műszakot nem lehet átadni." }, 400);
  const live = await c.env.DB.prepare("SELECT 1 FROM swap_requests WHERE slot_id = ? AND status IN ('nyitott', 'elfogadva')").bind(s.id).first();
  if (live) return c.json({ error: "Erre a műszakra már van folyamatban lévő kérés." }, 409);
  const ms = await members(c.env, a.unit.id);
  let toUser: string | null = null;
  let toSlot: SnapSlot | null = null;
  if (b.toUser) {
    const m = ms.find((x) => x.id === b.toUser);
    if (!m || m.id === a.user.id) return c.json({ error: "Válassz kollégát." }, 400);
    toUser = m.id;
  }
  if (b.toSlotId) {
    toSlot = await publishedSlot(c.env, a.unit.id, b.toSlotId);
    if (!toSlot || !toSlot.userId || toSlot.userId === a.user.id || toSlot.day < t) return c.json({ error: "A kolléga műszakja nem cserélhető." }, 400);
    if (toUser && toSlot.userId !== toUser) return c.json({ error: "A választott műszak nem a választott kollégáé." }, 400);
    toUser = toSlot.userId;
    if (!a.workRoles.includes(toSlot.role)) return c.json({ error: `Nem dolgozhatsz ${toSlot.role === "pultos" ? "pultosként" : "szakácsként"}.` }, 400);
  }
  if (toUser && !ms.find((x) => x.id === toUser)!.workRoles.includes(s.role)) return c.json({ error: "A kolléga nem dolgozhat ebben a szerepben." }, 400);
  const id = crypto.randomUUID();
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO swap_requests (id, unit_id, slot_id, from_user, to_user, to_slot_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, a.unit.id, s.id, a.user.id, toUser, toSlot?.id ?? null, note),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "swap_request", entityId: id, newValue: { slot: s.id, toUser, toSlot: toSlot?.id ?? null } }),
  ]);
  const recipients = toUser ? [toUser] : ms.filter((m) => m.id !== a.user.id && m.workRoles.includes(s.role)).map((m) => m.id);
  const what = slotText(snapToRow(s));
  await notify(
    c.env,
    a.unit.id,
    recipients.map((u) => ({
      userId: u,
      kind: "beosztas" as const,
      title: toSlot ? `Cserekérés: ${a.user.display_name}` : `Átvennéd ${a.user.display_name} műszakját?`,
      body: toSlot ? `Az ő műszakja: ${what}\nA tiéd: ${slotText(snapToRow(toSlot))}${note ? `\n${note}` : ""}` : `${what}${note ? `\n${note}` : ""}`,
      link: "#/m/beosztas/csere",
      dedupeKey: `csere:${id}:${u}`,
    })),
  );
  return c.json({ id, notified: recipients.length }, 201);
});

/** Kérések: a sajátjaim, amiket elfogadhatok, és (admin) a jóváhagyásra várók. */
planning.get("/swaps", async (c) => {
  const a = c.get("actor");
  const t = today(a);
  const admin = isAdmin(a);
  const rows = (
    await c.env.DB.prepare(
      `SELECT r.*, s.day AS slot_day FROM swap_requests r JOIN roster_slots s ON s.id = r.slot_id
       WHERE r.unit_id = ? AND (r.status IN ('nyitott', 'elfogadva') OR r.created_at >= ?) ORDER BY s.day, r.created_at`,
    )
      .bind(a.unit.id, new Date(Date.now() - 14 * 86400_000).toISOString())
      .all<SwapRow & { slot_day: string }>()
  ).results;
  const ms = await members(c.env, a.unit.id);
  const nm = new Map(ms.map((m) => [m.id, m.name]));
  const me = { id: a.user.id, admin, workRoles: a.workRoles as string[] };
  const out = [];
  const lazyExpire: string[] = [];
  for (const r of rows) {
    const s = await publishedSlot(c.env, a.unit.id, r.slot_id);
    if (!s) continue;
    const live = r.status === "nyitott" || r.status === "elfogadva";
    const status: SwapStatus = live && s.day < t ? "lejart" : r.status;
    if (status === "lejart" && live) lazyExpire.push(r.id);
    const act = swapActions({ status, from_user: r.from_user, to_user: r.to_user, slotDay: s.day, slotRole: s.role }, me, t);
    const involved = r.from_user === a.user.id || r.to_user === a.user.id || r.accepted_by === a.user.id;
    if (!involved && !act.accept && !(admin && (live || status !== "nyitott"))) continue;
    const toSlot = r.to_slot_id ? await publishedSlot(c.env, a.unit.id, r.to_slot_id) : null;
    let warnings: string[] = [];
    if (admin && status === "elfogadva" && r.to_user) warnings = await takerWarnings(c.env, a, r.to_user, s, toSlot, r.from_user, nm);
    out.push({
      id: r.id,
      status,
      fromUser: r.from_user,
      fromName: nm.get(r.from_user) ?? "?",
      toUser: r.to_user,
      toName: r.to_user ? (nm.get(r.to_user) ?? "?") : null,
      slot: { ...s, text: slotText(snapToRow(s)) },
      toSlot: toSlot ? { ...toSlot, text: slotText(snapToRow(toSlot)) } : null,
      note: r.note,
      acceptedAt: r.accepted_at,
      decidedByName: r.decided_by ? (nm.get(r.decided_by) ?? null) : null,
      decidedAt: r.decided_at,
      decisionNote: r.decision_note,
      mine: r.from_user === a.user.id,
      actions: act,
      warnings,
    });
  }
  if (lazyExpire.length)
    await c.env.DB.batch(lazyExpire.map((id) => c.env.DB.prepare("UPDATE swap_requests SET status = 'lejart' WHERE id = ? AND status IN ('nyitott', 'elfogadva')").bind(id)));
  return c.json({ items: out, admin });
});

/** Mire figyeljen a vezető a jóváhagyásnál: az átvevő elérhetősége, szabadsága, és hogy aznap már dolgozik-e. */
async function takerWarnings(env: Env, a: Actor, taker: string, s: SnapSlot, toSlot: SnapSlot | null, giver: string, nm: Map<string, string>): Promise<string[]> {
  const checks: { who: string; slot: SnapSlot }[] = [{ who: taker, slot: s }];
  if (toSlot) checks.push({ who: giver, slot: toSlot });
  const out: string[] = [];
  for (const { who, slot } of checks) {
    const [av, lv, other] = await Promise.all([
      env.DB.prepare("SELECT * FROM availability WHERE unit_id = ? AND user_id = ? AND active = 1").bind(a.unit.id, who).all<AvailRow>(),
      env.DB.prepare("SELECT * FROM leave_requests WHERE unit_id = ? AND user_id = ? AND status IN ('kert', 'jovahagyva') AND from_day <= ? AND to_day >= ?").bind(a.unit.id, who, slot.day, slot.day).all<LeaveRow>(),
      env.DB.prepare("SELECT 1 FROM roster_slots WHERE unit_id = ? AND user_id = ? AND day = ? AND id NOT IN (?, ?)").bind(a.unit.id, who, slot.day, s.id, toSlot?.id ?? "").first(),
    ]);
    const w = availabilityWarnings([{ id: slot.id, day: slot.day, start_time: slot.start, end_time: slot.end, user_id: who }], av.results, lv.results, (id) => nm.get(id) ?? "?");
    out.push(...w.map((x) => x.text));
    if (other) out.push(`${nm.get(who) ?? "?"} aznap (${slot.day}) már be van osztva.`);
  }
  return out;
}

async function loadSwap(env: Env, a: Actor, id: string) {
  const r = await env.DB.prepare("SELECT * FROM swap_requests WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<SwapRow>();
  if (!r) return null;
  const s = await publishedSlot(env, a.unit.id, r.slot_id);
  return s ? { r, s } : null;
}

planning.post("/swaps/:id/accept", async (c) => {
  const a = c.get("actor");
  const x = await loadSwap(c.env, a, c.req.param("id"));
  if (!x) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const act = swapActions({ status: x.r.status, from_user: x.r.from_user, to_user: x.r.to_user, slotDay: x.s.day, slotRole: x.s.role }, { id: a.user.id, admin: isAdmin(a), workRoles: a.workRoles }, today(a));
  if (!act.accept) return c.json({ error: "Ezt a kérést nem fogadhatod el." }, 409);
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare("UPDATE swap_requests SET status = 'elfogadva', to_user = ?, accepted_by = ?, accepted_at = ? WHERE id = ? AND status = 'nyitott'").bind(a.user.id, a.user.id, now, x.r.id).run();
  if (!r.meta.changes) return c.json({ error: "Valaki közben elfogadta." }, 409);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "accept", entity: "swap_request", entityId: x.r.id }).run();
  const ms = await members(c.env, a.unit.id);
  const what = slotText(snapToRow(x.s));
  const items: NewNotif[] = [
    { userId: x.r.from_user, kind: "beosztas", title: `${a.user.display_name} elfogadta a kérésedet`, body: `${what}\nA vezető jóváhagyására vár.`, link: "#/m/beosztas/csere", dedupeKey: `csere-elfogadva:${x.r.id}` },
    ...ms
      .filter((m) => m.isAdmin && m.id !== a.user.id)
      .map((m) => ({ userId: m.id, kind: "beosztas" as const, title: "Csere jóváhagyásra vár", body: `${ms.find((y) => y.id === x.r.from_user)?.name ?? "?"} → ${a.user.display_name}: ${what}`, link: "#/bo/kerelmek", dedupeKey: `csere-jovahagyas:${x.r.id}:${m.id}` })),
  ];
  // A többi címzettnél (bárkinek szóló kérés) az értesítés ezzel elintéződik.
  await c.env.DB.prepare("UPDATE notifications SET opened_at = COALESCE(opened_at, ?) WHERE unit_id = ? AND dedupe_key LIKE ?").bind(now, a.unit.id, `csere:${x.r.id}:%`).run();
  await notify(c.env, a.unit.id, items);
  return c.json({ ok: true });
});

planning.post("/swaps/:id/withdraw", async (c) => {
  const a = c.get("actor");
  const x = await loadSwap(c.env, a, c.req.param("id"));
  if (!x) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const act = swapActions({ status: x.r.status, from_user: x.r.from_user, to_user: x.r.to_user, slotDay: x.s.day, slotRole: x.s.role }, { id: a.user.id, admin: isAdmin(a), workRoles: a.workRoles }, today(a));
  if (!act.withdraw) return c.json({ error: "Ezt a kérést nem vonhatod vissza." }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE swap_requests SET status = 'visszavonva' WHERE id = ?").bind(x.r.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "withdraw", entity: "swap_request", entityId: x.r.id }),
    c.env.DB.prepare("UPDATE notifications SET opened_at = COALESCE(opened_at, ?) WHERE unit_id = ? AND dedupe_key LIKE ?").bind(new Date().toISOString(), a.unit.id, `csere:${x.r.id}:%`),
  ]);
  return c.json({ ok: true });
});

/**
 * Vezetői döntés. Jóváhagyáskor a műszakhely(ek) gazdát cserélnek a szerkesztett beosztásban és a közzétett pillanatképben is
 * (a hét verziója nő); a két érintett már tud róla, ezért nem kell újra nyugtáznia.
 */
planning.post("/swaps/:id/decide", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const b = await readJson<{ approve: boolean; note: string }>(c);
  const x = await loadSwap(c.env, a, c.req.param("id"));
  if (!x) return c.json({ error: "Nincs ilyen kérés." }, 404);
  const { r, s } = x;
  const act = swapActions({ status: r.status, from_user: r.from_user, to_user: r.to_user, slotDay: s.day, slotRole: s.role }, { id: a.user.id, admin: true, workRoles: a.workRoles }, today(a));
  if (!act.decide || !r.to_user) return c.json({ error: "Erről a kérésről már nem lehet dönteni." }, 409);
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  if (!b.approve && !note) return c.json({ error: "Elutasításnál írd meg az okát." }, 400);
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE swap_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'elfogadva'").bind(
      b.approve ? "jovahagyva" : "elutasitva",
      a.user.id,
      now,
      note,
      r.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: b.approve ? "approve" : "reject", entity: "swap_request", entityId: r.id, reason: note }),
  ];
  if (b.approve) {
    const toSlot = r.to_slot_id ? await publishedSlot(c.env, a.unit.id, r.to_slot_id) : null;
    if (r.to_slot_id && (!toSlot || toSlot.userId !== r.to_user)) return c.json({ error: "A kolléga műszakja közben megváltozott, a csere nem hajtható végre." }, 409);
    const cur = await c.env.DB.prepare("SELECT * FROM roster_slots WHERE id IN (?, ?)").bind(s.id, toSlot?.id ?? "").all<SlotRow>();
    const curS = cur.results.find((y) => y.id === s.id);
    const curT = toSlot ? cur.results.find((y) => y.id === toSlot.id) : null;
    if (!curS || curS.user_id !== r.from_user || (toSlot && (!curT || curT.user_id !== r.to_user)))
      return c.json({ error: "A beosztás közben módosult (szerkesztés alatt), előbb rendezd a műszakhelyet." }, 409);
    const moves: { slot: SnapSlot; user: string }[] = [{ slot: s, user: r.to_user }];
    if (toSlot) moves.push({ slot: toSlot, user: r.from_user });
    for (const m of moves)
      stmts.push(
        c.env.DB.prepare("UPDATE roster_slots SET user_id = ?, missed_alert_at = NULL, updated_at = ? WHERE id = ?").bind(m.user, now, m.slot.id),
        changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "roster_slot", entityId: m.slot.id, oldValue: { userId: m.slot.userId }, newValue: { userId: m.user }, reason: "cserekérés" }),
      );
    // Hetenként a pillanatkép frissítése és a verzió növelése.
    const weeks = new Map<string, { slot: SnapSlot; user: string }[]>();
    for (const m of moves) weeks.set(weekStartOf(m.slot.day), [...(weeks.get(weekStartOf(m.slot.day)) ?? []), m]);
    for (const [ws, list] of weeks) {
      const w = await weekRow(c.env, a.unit.id, ws);
      const snap = parseSnap(w) ?? [];
      for (const m of list) {
        const e = snap.find((y) => y.id === m.slot.id);
        if (e) e.userId = m.user;
      }
      const version = (w?.version ?? 0) + 1;
      stmts.push(c.env.DB.prepare("UPDATE roster_weeks SET snapshot = ?, version = ? WHERE unit_id = ? AND week_start = ?").bind(JSON.stringify(snap), version, a.unit.id, ws));
      for (const u of new Set([r.from_user, r.to_user]))
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO roster_week_users (unit_id, week_start, user_id, changed_version, acked_version, acked_at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (unit_id, week_start, user_id) DO UPDATE SET
               acked_version = CASE WHEN COALESCE(acked_version, 0) >= changed_version THEN excluded.changed_version ELSE acked_version END,
               acked_at = CASE WHEN COALESCE(acked_version, 0) >= changed_version THEN excluded.acked_at ELSE acked_at END,
               changed_version = excluded.changed_version`,
          ).bind(a.unit.id, ws, u, version, version, now),
        );
    }
  }
  await c.env.DB.batch(stmts);
  const what = slotText(snapToRow(s));
  await notify(
    c.env,
    a.unit.id,
    [r.from_user, r.to_user].map((u) => ({
      userId: u,
      kind: "beosztas" as const,
      title: b.approve ? "Csere jóváhagyva, a beosztás módosult" : "A vezető nem hagyta jóvá a cserét",
      body: `${what}${note ? `\n${note}` : ""}`,
      link: b.approve ? `#/m/beosztas?het=${weekStartOf(s.day)}` : "#/m/beosztas/csere",
      dedupeKey: `csere-dontes:${r.id}:${u}`,
    })),
  );
  return c.json({ ok: true, label: weekLabel(weekStartOf(s.day)) });
});

/** Vezető: szabadságkérések (függőben és a közelgő jóváhagyottak). */
planning.get("/leaves", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const t = today(a);
  const nm = new Map((await members(c.env, a.unit.id)).map((m) => [m.id, m.name]));
  const rows = (
    await c.env.DB.prepare("SELECT * FROM leave_requests WHERE unit_id = ? AND (status = 'kert' OR to_day >= ?) ORDER BY status = 'kert' DESC, from_day").bind(a.unit.id, addDays(t, -14)).all<
      LeaveRow & { note: string | null; decided_by: string | null; decided_at: string | null; decision_note: string | null; created_at: string }
    >()
  ).results;
  return c.json({
    items: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      name: nm.get(r.user_id) ?? "(kilépett)",
      from: r.from_day,
      to: r.to_day,
      note: r.note,
      status: r.status,
      decidedByName: r.decided_by ? (nm.get(r.decided_by) ?? null) : null,
      decidedAt: r.decided_at,
      decisionNote: r.decision_note,
      createdAt: r.created_at,
    })),
  });
});


