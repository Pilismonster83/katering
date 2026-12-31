// Műszak (2.3 pont): a belépéstől független, csak szándékosan zárul.
import { Hono } from "hono";
import type { Actor, AppEnv, Env, ShiftRow, WorkRole } from "../types";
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

export async function openShiftOf(c: { env: AppEnv["Bindings"] }, userId: string, unitId: string) {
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
  const roles = (body.roles ?? (options.length === 1 ? options[0] : null)) as WorkRole[] | null;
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

  return c.json(await startShift(c.env, a, roles), 201);
});

/** Műszak indítása (a kasszaátvétel is ezt használja). Beosztás nélküli kezdés (beugrás) megengedett, de jelölést kap (4.6). */
export async function startShift(env: Env, a: Actor, roles: WorkRole[], extra: D1PreparedStatement[] = []) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const slot = await myScheduledSlot(env, a.unit, a.user.id);
  const rosterActive = await weekPublished(env, a.unit.id, localParts(new Date(), a.unit.timezone).day);
  const unscheduled = rosterActive && (!slot || !roles.includes(slot.role));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO shifts (id, unit_id, user_id, roles, started_at, roster_slot_id, unscheduled) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      a.user.id,
      JSON.stringify(roles),
      now,
      slot?.id ?? null,
      unscheduled ? 1 : 0,
    ),
    changeStmt(env, { unitId: a.unit.id, userId: a.user.id, action: "shift_start", entity: "shift", entityId: id, newValue: { roles, unscheduled } }),
    ...extra,
  ]);
  return { id, roles, startedAt: now, unscheduled };
}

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

/** El nem végzett feladatok a megadott szerepekhez (alapból a műszak összes szerepe): hűtőmérések, újramérések, listák, késésben lévő takarítás. */
export async function openTasksForShift(c: { env: AppEnv["Bindings"] }, a: Actor, s: ShiftRow, roles?: WorkRole[]) {
  const areas = (roles ?? parseJsonArray(s.roles, WORK_ROLES)).map((r) => ROLE_AREA[r]);
  return unfinishedForShift(await computeTasks(c.env, a.unit, new Date(), areas));
}

/** A műszak kezdőnapjának Bisztró-kasszazárása és a műszakból indított átadás. Pultos szerep zárásához az egyik kell. */
export async function cashStateForShift(env: Env, a: Actor, s: ShiftRow) {
  const day = localParts(new Date(s.started_at), a.unit.timezone).day;
  const cash = await env.DB.prepare("SELECT id, status FROM cash_closings WHERE unit_id = ? AND day = ? AND place = 'bisztro' AND place_name = ''")
    .bind(a.unit.id, day)
    .first<{ id: string; status: string }>();
  const handover = await env.DB.prepare("SELECT id, status, to_user_id FROM shift_handovers WHERE from_shift_id = ? AND status IN ('var','atvett') ORDER BY created_at DESC LIMIT 1")
    .bind(s.id)
    .first<{ id: string; status: string; to_user_id: string | null }>();
  return {
    day,
    cashId: cash?.id ?? null,
    cashStatus: (cash?.status ?? null) as "piszkozat" | "lezart" | null,
    handover: handover ? { id: handover.id, status: handover.status } : null,
    ok: cash?.status === "lezart" || !!handover,
  };
}

/** A zárandó szerepek: kettős szerepnél választható, hogy csak az egyiket zárja. */
export function rolesToClose(s: ShiftRow, raw: unknown): { close: WorkRole[]; keep: WorkRole[] } | null {
  const current = parseJsonArray(s.roles, WORK_ROLES);
  if (raw === undefined || raw === null) return { close: current, keep: [] };
  if (!Array.isArray(raw)) return null;
  const close = current.filter((r) => raw.includes(r));
  if (!close.length || raw.some((r) => !current.includes(r as WorkRole))) return null;
  return { close, keep: current.filter((r) => !close.includes(r)) };
}

shift.get("/open-tasks", async (c) => {
  const a = c.get("actor");
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s) return c.json({ tasks: [] });
  const q = c.req.query("roles");
  const sel = rolesToClose(s, q ? q.split(",") : undefined);
  if (!sel) return c.json({ error: "Érvénytelen szerep." }, 400);
  const needsCash = sel.close.includes("pultos") && !(await isUnclosed(c.env, a.unit, s));
  return c.json({ tasks: await openTasksForShift(c, a, s, sel.close), cash: needsCash ? await cashStateForShift(c.env, a, s) : null });
});

/**
 * Saját műszak lezárása. Ha maradt feladat, csak indoklással. Lezáratlan műszaknál „utólag lezárva”.
 * Kettős szerepnél a `roles` mezővel csak az egyik szerep zárható: a műszak a másikkal fut tovább.
 * Pultos szerep zárásához a napi kasszát le kell zárni, vagy át kell adni a következő pultosnak.
 */
shift.post("/close", async (c) => {
  const a = c.get("actor");
  const body = await readJson<{ note: string; roles: string[] }>(c);
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s) return c.json({ error: "Nincs nyitott műszakod." }, 400);
  const sel = rolesToClose(s, body.roles);
  if (!sel) return c.json({ error: "Válaszd ki, melyik szerepet zárod." }, 400);
  const note = (body.note ?? "").trim();
  const unclosed = await isUnclosed(c.env, a.unit, s);
  if (unclosed && sel.keep.length) return c.json({ error: "Az előző napról nyitva maradt műszakot egészben kell lezárni." }, 400);
  const tasks = unclosed ? [] : await openTasksForShift(c, a, s, sel.close);
  if (unclosed && !note) return c.json({ error: "Utólagos lezárásnál megjegyzés kötelező.", unclosed: true }, 400);
  if (tasks.length && !note) return c.json({ error: "Maradt el nem végzett feladat. Írd meg, miért.", tasks }, 400);
  if (sel.close.includes("pultos") && !unclosed) {
    const cs = await cashStateForShift(c.env, a, s);
    if (!cs.ok) return c.json({ error: "Pultos szerep zárása előtt zárd le a kasszát, vagy add át a következő pultosnak.", code: "kassza", cash: cs }, 409);
  }
  const now = new Date().toISOString();
  if (sel.keep.length) {
    // Csak az egyik szerep zárul: a műszak a másikkal fut tovább; az időpont a szerepváltások között is látszik.
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE shifts SET roles = ? WHERE id = ? AND status = 'nyitott'").bind(JSON.stringify(sel.keep), s.id),
      c.env.DB.prepare("INSERT INTO shift_role_changes (shift_id, roles) VALUES (?, ?)").bind(s.id, JSON.stringify(sel.keep)),
      changeStmt(c.env, {
        unitId: a.unit.id,
        userId: a.user.id,
        action: "shift_role_close",
        entity: "shift",
        entityId: s.id,
        field: "roles",
        oldValue: s.roles,
        newValue: { closed: sel.close, remaining: sel.keep, openTasks: tasks },
        reason: note || null,
      }),
    ]);
    return c.json({ ok: true, status: "nyitott", roles: sel.keep });
  }
  const status = unclosed ? "utolag_lezart" : "lezart";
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
