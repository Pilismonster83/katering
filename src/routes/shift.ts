// Műszak (2.3 pont): a belépéstől független, csak szándékosan zárul.
import { Hono } from "hono";
import type { Actor, AppEnv, ShiftRow, WorkRole } from "../types";
import { ROLE_AREA, WORK_ROLES, isAdmin, parseJsonArray } from "../types";
import { readJson } from "../context";
import { changeStmt, logChange } from "../changelog";
import { isUnclosed } from "../status";
import { computeTasks, unfinishedForShift } from "../lists";
import { myScheduledSlot, weekPublished } from "../roster";
import { localParts } from "../time";

export const shift = new Hono<AppEnv>();

/** Mely szerepkombinációkat választhatja (2.1 pont szabályai). */
export function allowedRoleSets(a: Actor): WorkRole[][] {
  const sets: WorkRole[][] = a.workRoles.map((r) => [r]);
  if (a.workRoles.length === 2 && a.perms.includes("kombinalt")) sets.push(["pultos", "szakacs"]);
  return sets;
}

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((x) => b.includes(x));
}

async function openShiftOf(c: { env: AppEnv["Bindings"] }, userId: string, unitId: string) {
  return c.env.DB.prepare("SELECT * FROM shifts WHERE user_id = ? AND unit_id = ? AND status = 'nyitott' ORDER BY started_at DESC LIMIT 1")
    .bind(userId, unitId)
    .first<ShiftRow>();
}

/** Az aktuális műszak és a műszak indításához szükséges adatok. */
shift.get("/", async (c) => {
  const a = c.get("actor");
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  return c.json({
    shift: s
      ? {
          id: s.id,
          roles: parseJsonArray(s.roles, WORK_ROLES),
          startedAt: s.started_at,
          unclosed: await isUnclosed(c.env, a.unit, s),
        }
      : null,
    roleOptions: allowedRoleSets(a),
    // A beosztás szerinti mai műszakhely: ezt a szerepet ajánljuk fel (4.6).
    scheduled: s ? null : await myScheduledSlot(c.env, a.unit, a.user.id),
    rosterActive: await weekPublished(c.env, a.unit.id, localParts(new Date(), a.unit.timezone).day),
    canSwitch: a.workRoles.length === 2 && a.perms.includes("kombinalt"),
  });
});

shift.post("/start", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ roles: string[] }>(c);
  const options = allowedRoleSets(a);
  if (!options.length) return c.json({ error: "Nincs munkaszereped. Szólj a vezetőnek." }, 400);
  const roles = body.roles ?? (options.length === 1 ? options[0] : null);
  if (!roles || !options.some((o) => sameSet(o, roles))) return c.json({ error: "Válassz szerepet." }, 400);

  const existing = await openShiftOf(c, a.user.id, a.unit.id);
  if (existing) {
    const unclosed = await isUnclosed(c.env, a.unit, existing);
    return c.json(
      {
        error: unclosed
          ? "Az előző műszakod nincs lezárva. Zárd le utólag megjegyzéssel, vagy kérd a vezetőt."
          : "Már van nyitott műszakod.",
        shiftId: existing.id,
        unclosed,
      },
      409,
    );
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // Beosztás nélküli kezdés (beugrás) megengedett, de jelölést kap (4.6).
  const slot = await myScheduledSlot(c.env, a.unit, a.user.id);
  const rosterActive = await weekPublished(c.env, a.unit.id, localParts(new Date(), a.unit.timezone).day);
  const unscheduled = rosterActive && (!slot || !roles.includes(slot.role));
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO shifts (id, unit_id, user_id, roles, started_at, roster_slot_id, unscheduled) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      a.user.id,
      JSON.stringify(roles),
      now,
      slot?.id ?? null,
      unscheduled ? 1 : 0,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "shift_start", entity: "shift", entityId: id, newValue: { roles, unscheduled } }),
  ]);
  return c.json({ id, roles, startedAt: now, unscheduled }, 201);
});

/** Szerepváltás műszak közben (csak „Kombinált műszak” joggal); az időpont naplózódik. */
shift.post("/roles", async (c) => {
  const a = c.get("actor");
  if (!(a.workRoles.length === 2 && a.perms.includes("kombinalt"))) return c.json({ error: "Nincs kombinált műszak jogod." }, 403);
  const body = await readJson<{ roles: string[] }>(c);
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s) return c.json({ error: "Nincs nyitott műszakod." }, 400);
  if (!body.roles || !allowedRoleSets(a).some((o) => sameSet(o, body.roles!))) return c.json({ error: "Érvénytelen szerep." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE shifts SET roles = ? WHERE id = ?").bind(JSON.stringify(body.roles), s.id),
    c.env.DB.prepare("INSERT INTO shift_role_changes (shift_id, roles) VALUES (?, ?)").bind(s.id, JSON.stringify(body.roles)),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "shift_role_change",
      entity: "shift",
      entityId: s.id,
      field: "roles",
      oldValue: s.roles,
      newValue: body.roles,
    }),
  ]);
  return c.json({ ok: true, roles: body.roles });
});

/** El nem végzett feladatok a műszak szerepeihez (hűtőmérések, újramérések, listák, késésben lévő takarítás). */
export async function openTasksForShift(c: { env: AppEnv["Bindings"] }, a: Actor, s: ShiftRow) {
  const areas = parseJsonArray(s.roles, WORK_ROLES).map((r) => ROLE_AREA[r]);
  return unfinishedForShift(await computeTasks(c.env, a.unit, new Date(), areas));
}

shift.get("/open-tasks", async (c) => {
  const a = c.get("actor");
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s) return c.json({ tasks: [] });
  return c.json({ tasks: await openTasksForShift(c, a, s) });
});

/** Saját műszak lezárása. Ha maradt feladat, csak indoklással. Lezáratlan műszaknál „utólag lezárva”. */
shift.post("/close", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ note: string }>(c);
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s) return c.json({ error: "Nincs nyitott műszakod." }, 400);
  const note = (body.note ?? "").trim();
  const unclosed = await isUnclosed(c.env, a.unit, s);
  const tasks = unclosed ? [] : await openTasksForShift(c, a, s);
  if (unclosed && !note) return c.json({ error: "Utólagos lezárásnál megjegyzés kötelező.", unclosed: true }, 400);
  if (tasks.length && !note) return c.json({ error: "Maradt el nem végzett feladat. Írd meg, miért.", tasks }, 400);
  const status = unclosed ? "utolag_lezart" : "lezart";
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE shifts SET status = ?, closed_at = ?, close_note = ?, closed_by = ? WHERE id = ? AND status = 'nyitott'").bind(
      status,
      now,
      note || null,
      a.user.id,
      s.id,
    ),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "shift_close",
      entity: "shift",
      entityId: s.id,
      newValue: { status, openTasks: tasks },
      reason: note || null,
    }),
  ]);
  return c.json({ ok: true, status });
});

/** Vezető lezárja más műszakját (ottfelejtett műszak). */
shift.post("/:id/close-by-leader", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const body = await readJson<{ note: string }>(c);
  const note = (body.note ?? "").trim();
  if (!note) return c.json({ error: "Megjegyzés kötelező." }, 400);
  const s = await c.env.DB.prepare("SELECT * FROM shifts WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<ShiftRow>();
  if (!s || s.status !== "nyitott") return c.json({ error: "Nincs ilyen nyitott műszak." }, 404);
  await c.env.DB.prepare("UPDATE shifts SET status = 'vezeto_zarta', closed_at = ?, close_note = ?, closed_by = ? WHERE id = ?")
    .bind(new Date().toISOString(), note, a.user.id, s.id)
    .run();
  await logChange(c.env, { unitId: a.unit.id, userId: a.user.id, action: "shift_close_by_leader", entity: "shift", entityId: s.id, reason: note });
  return c.json({ ok: true });
});
