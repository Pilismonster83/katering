// 2. ütem: feladatok és ellenőrző listák kitöltése a telefonon.
import { Hono } from "hono";
import type { Actor, AppEnv } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { dayStatus } from "../status";
import { localParts, periodKey, weekdayOf } from "../time";
import {
  computeTasks,
  fridgeSlotDone,
  linkedSlot,
  parseWeekdays,
  type Area,
  type ChecklistItemRow,
  type ChecklistRow,
  type RunItemRow,
  type RunRow,
} from "../lists";
import { myAreas } from "./fridge";
import { myJournalTasks } from "./journal";

export const lists = new Hono<AppEnv>();

/** A mai feladatok: a nyitott műszak szerepei szerint; admin műszak nélkül mindkét területet látja. */
lists.get("/tasks", async (c) => {
  const a = c.get("actor");
  const { areas, shift } = await myAreas(c, a);
  const board = await computeTasks(c.env, a.unit, new Date(), areas);
  const { fridge: _f, ...rest } = board;
  const catalogue = areas.length
    ? (
        await c.env.DB.prepare(
          `SELECT id, name, kind, area, schedule FROM checklists WHERE unit_id = ? AND active = 1 AND area IN (${areas.map(() => "?").join(",")}) ORDER BY sort, name`,
        )
          .bind(a.unit.id, ...areas)
          .all()
      ).results
    : [];
  return c.json({ ...rest, areas, hasShift: !!shift, me: a.user.id, lists: catalogue, journalTasks: await myJournalTasks(c.env, a) });
});

async function canUseArea(c: { env: AppEnv["Bindings"] }, a: Actor, area: Area) {
  const { areas } = await myAreas(c, a);
  return areas.includes(area);
}

async function loadRun(env: AppEnv["Bindings"], a: Actor, id: string) {
  const run = await env.DB.prepare("SELECT * FROM checklist_runs WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<RunRow>();
  if (!run) return null;
  const cl = await env.DB.prepare("SELECT * FROM checklists WHERE id = ?").bind(run.checklist_id).first<ChecklistRow>();
  return cl ? { run, cl } : null;
}

/** A kitöltés teljes nézete: pillanatkép-tételek, ki és mikor pipálta, a hűtőnaplóhoz kötött tételek állapota. */
export async function runView(env: AppEnv["Bindings"], a: Actor, run: RunRow, cl: ChecklistRow) {
  const items = (
    await env.DB.prepare(
      `SELECT i.*, u.display_name AS done_by_name FROM checklist_run_items i LEFT JOIN users u ON u.id = i.done_by
       WHERE i.run_id = ? ORDER BY i.sort`,
    )
      .bind(run.id)
      .all<RunItemRow & { done_by_name: string | null }>()
  ).results;
  const names = Object.fromEntries(
    (
      await env.DB.prepare("SELECT id, display_name FROM users WHERE id IN (?, ?, ?)")
        .bind(run.started_by, run.completed_by ?? "", run.checked_by ?? "")
        .all<{ id: string; display_name: string }>()
    ).results.map((r) => [r.id, r.display_name]),
  );
  let linkedDone = false;
  if (items.some((i) => i.link === "hutonaplo")) {
    const today = localParts(new Date(), a.unit.timezone).day;
    if (run.period === today) linkedDone = fridgeSlotDone(await dayStatus(env, a.unit, new Date(), [cl.area]), cl.area, linkedSlot(cl.kind));
  }
  return {
    id: run.id,
    period: run.period,
    trigger: run.trigger,
    status: run.status,
    startedAt: run.started_at,
    startedBy: names[run.started_by] ?? null,
    completedAt: run.completed_at,
    completedBy: run.completed_by ? (names[run.completed_by] ?? null) : null,
    completedById: run.completed_by,
    checkedAt: run.checked_at,
    checkedBy: run.checked_by ? (names[run.checked_by] ?? null) : null,
    note: run.note,
    checklist: {
      id: cl.id,
      name: cl.name,
      kind: cl.kind,
      area: cl.area,
      schedule: cl.schedule,
      needsChecker: !!cl.needs_checker,
      itemNotes: !!cl.item_notes,
    },
    items: items.map((i) => ({
      itemId: i.item_id,
      text: i.text,
      link: i.link,
      done: !!i.done || (i.link === "hutonaplo" && run.status === "folyamatban" && linkedDone),
      manual: !!i.done,
      doneBy: i.done_by_name,
      doneAt: i.done_at,
      note: i.note,
    })),
  };
}

/** Lista megnyitása: a folyamatban lévő kitöltés folytatása, vagy új kitöltés a tételek pillanatképével. */
lists.post("/lists/runs", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ checklistId: string; period?: string; trigger?: string | null; again?: boolean }>(c);
  const cl = await c.env.DB.prepare("SELECT * FROM checklists WHERE id = ? AND unit_id = ? AND active = 1").bind(b.checklistId ?? "", a.unit.id).first<ChecklistRow>();
  if (!cl) return c.json({ error: "Nincs ilyen lista." }, 404);
  if (!(await canUseArea(c, a, cl.area))) return c.json({ error: "Ehhez a listához műszakban kell lenned a megfelelő szerepben." }, 403);
  const now = new Date();
  const today = localParts(now, a.unit.timezone).day;
  const trigger = b.trigger ?? null;
  let period = periodKey(cl.schedule, today);
  if (trigger?.startsWith("hordo:")) {
    if (cl.kind !== "sorcsap") return c.json({ error: "Hibás kérés." }, 400);
    const keg = await c.env.DB.prepare("SELECT at FROM keg_changes WHERE id = ? AND unit_id = ?").bind(trigger.slice(6), a.unit.id).first<{ at: string }>();
    if (!keg) return c.json({ error: "Nincs ilyen hordócsere." }, 404);
    period = localParts(new Date(keg.at), a.unit.timezone).day;
  } else if (trigger !== null && trigger !== "heti") return c.json({ error: "Hibás kérés." }, 400);
  if (b.period && b.period !== period) return c.json({ error: "Ez a lista már egy másik időszakhoz tartozik. Frissítsd az oldalt." }, 409);

  const existing = (
    await c.env.DB.prepare(
      "SELECT * FROM checklist_runs WHERE unit_id = ? AND checklist_id = ? AND period = ? AND COALESCE(trigger, '') = ? ORDER BY started_at",
    )
      .bind(a.unit.id, cl.id, period, trigger ?? "")
      .all<RunRow>()
  ).results;
  const open = existing.find((r) => r.status === "folyamatban");
  if (open) return c.json(await runView(c.env, a, open, cl));
  const repeatable = cl.kind === "mosdo" || cl.kind === "sorcsap";
  if (existing.length && !(repeatable && b.again)) return c.json(await runView(c.env, a, existing[existing.length - 1], cl));

  const wd = weekdayOf(today);
  const items = (
    await c.env.DB.prepare("SELECT * FROM checklist_items WHERE checklist_id = ? AND active = 1 ORDER BY sort, created_at").bind(cl.id).all<ChecklistItemRow>()
  ).results.filter((i) => {
    const w = parseWeekdays(i.weekdays);
    return !w || w.includes(wd);
  });
  if (!items.length) return c.json({ error: "A listának ma nincs tétele." }, 400);
  const { shift } = await myAreas(c, a);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO checklist_runs (id, unit_id, checklist_id, period, trigger, shift_id, started_by, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, cl.id, period, trigger, shift?.id ?? null, a.user.id, now.toISOString()),
    ...items.map((i, n) =>
      c.env.DB.prepare("INSERT INTO checklist_run_items (run_id, item_id, sort, text, link) VALUES (?, ?, ?, ?, ?)").bind(id, i.id, n + 1, i.text, i.link),
    ),
  ]);
  const run = await c.env.DB.prepare("SELECT * FROM checklist_runs WHERE id = ?").bind(id).first<RunRow>();
  return c.json(await runView(c.env, a, run!, cl), 201);
});

lists.get("/lists/runs/:id", async (c) => {
  const a = c.get("actor");
  const r = await loadRun(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen kitöltés." }, 404);
  if (!isAdmin(a) && !(await canUseArea(c, a, r.cl.area))) return c.json({ error: "Nincs hozzáférésed." }, 403);
  return c.json(await runView(c.env, a, r.run, r.cl));
});

/** Tétel kipipálása vagy visszavonása (ki és mikor); a visszavonás naplózódik. */
lists.post("/lists/runs/:id/items/:itemId", async (c) => {
  const a = c.get("actor");
  const r = await loadRun(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen kitöltés." }, 404);
  if (!(await canUseArea(c, a, r.cl.area))) return c.json({ error: "Ehhez a listához műszakban kell lenned a megfelelő szerepben." }, 403);
  if (r.run.status !== "folyamatban") return c.json({ error: "Ez a lista már le van zárva." }, 409);
  const b = await readJson<{ done?: boolean; note?: string }>(c);
  const item = await c.env.DB.prepare("SELECT * FROM checklist_run_items WHERE run_id = ? AND item_id = ?").bind(r.run.id, c.req.param("itemId")).first<RunItemRow>();
  if (!item) return c.json({ error: "Nincs ilyen tétel." }, 404);
  if (item.link === "hutonaplo" && b.done !== undefined) return c.json({ error: "Ez a tétel a hűtőmérésekből teljesül." }, 400);
  const done = b.done === undefined ? item.done : b.done ? 1 : 0;
  const note = b.note === undefined ? item.note : b.note.trim().slice(0, 1000) || null;
  const now = new Date().toISOString();
  const stmts = [
    c.env.DB.prepare("UPDATE checklist_run_items SET done = ?, done_by = ?, done_at = ?, note = ? WHERE run_id = ? AND item_id = ?").bind(
      done,
      done ? (item.done ? item.done_by : a.user.id) : null,
      done ? (item.done ? item.done_at : now) : null,
      note,
      r.run.id,
      item.item_id,
    ),
  ];
  if (item.done && !done) {
    stmts.push(
      changeStmt(c.env, {
        unitId: a.unit.id,
        userId: a.user.id,
        action: "list_item_undo",
        entity: "checklist_run",
        entityId: r.run.id,
        field: item.text,
        oldValue: { doneBy: item.done_by, doneAt: item.done_at },
        newValue: null,
      }),
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, done: !!done, note });
});

/** Lista lezárása. Ha maradt el nem végzett tétel, csak megjegyzéssel. */
lists.post("/lists/runs/:id/complete", async (c) => {
  const a = c.get("actor");
  const r = await loadRun(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen kitöltés." }, 404);
  if (!(await canUseArea(c, a, r.cl.area))) return c.json({ error: "Ehhez a listához műszakban kell lenned a megfelelő szerepben." }, 403);
  if (r.run.status !== "folyamatban") return c.json({ error: "Ez a lista már le van zárva." }, 409);
  const b = await readJson<{ note?: string }>(c);
  const note = (b.note ?? "").trim().slice(0, 2000) || null;
  const view = await runView(c.env, a, r.run, r.cl);
  const missing = view.items.filter((i) => !i.done).map((i) => i.text);
  if (missing.length && !note) return c.json({ error: "Maradt el nem végzett tétel. Írd meg az egyéb megjegyzésben, miért.", missing }, 400);
  const now = new Date().toISOString();
  // A hűtőnaplóhoz kötött tétel lezáráskori állapota is rögzül.
  const linked = view.items.filter((i) => i.link === "hutonaplo" && i.done && !i.manual);
  await c.env.DB.batch([
    ...linked.map((i) =>
      c.env.DB.prepare("UPDATE checklist_run_items SET done = 1, done_at = ?, note = COALESCE(note, 'a hűtőnapló alapján') WHERE run_id = ? AND item_id = ?").bind(
        now,
        r.run.id,
        i.itemId,
      ),
    ),
    c.env.DB.prepare("UPDATE checklist_runs SET status = 'kesz', completed_by = ?, completed_at = ?, note = ? WHERE id = ? AND status = 'folyamatban'").bind(
      a.user.id,
      now,
      note,
      r.run.id,
    ),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "list_complete",
      entity: "checklist_run",
      entityId: r.run.id,
      newValue: { list: r.cl.name, period: r.run.period, missing },
      reason: note,
    }),
  ]);
  const run = await c.env.DB.prepare("SELECT * FROM checklist_runs WHERE id = ?").bind(r.run.id).first<RunRow>();
  return c.json(await runView(c.env, a, run!, r.cl));
});

/** Takarítás ellenőrzése: a végzőtől különböző személy igazolja (Takarítás ellenőrzési lap). */
lists.post("/lists/runs/:id/check", async (c) => {
  const a = c.get("actor");
  const r = await loadRun(c.env, a, c.req.param("id"));
  if (!r) return c.json({ error: "Nincs ilyen kitöltés." }, 404);
  if (!r.cl.needs_checker) return c.json({ error: "Ezt a listát nem kell külön ellenőrizni." }, 400);
  if (r.run.status !== "kesz") return c.json({ error: "Előbb a végzőnek le kell zárnia a listát." }, 409);
  if (r.run.checked_by) return c.json({ error: "Ezt már ellenőrizték." }, 409);
  if (r.run.completed_by === a.user.id) return c.json({ error: "A saját munkádat nem ellenőrizheted; ezt másnak kell igazolnia." }, 403);
  if (!isAdmin(a) && !(await canUseArea(c, a, r.cl.area))) return c.json({ error: "Nincs hozzáférésed." }, 403);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE checklist_runs SET checked_by = ?, checked_at = ? WHERE id = ? AND checked_by IS NULL").bind(a.user.id, now, r.run.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "list_check", entity: "checklist_run", entityId: r.run.id, newValue: { list: r.cl.name } }),
  ]);
  const run = await c.env.DB.prepare("SELECT * FROM checklist_runs WHERE id = ?").bind(r.run.id).first<RunRow>();
  return c.json(await runView(c.env, a, run!, r.cl));
});

/** Hordócsere rögzítése: utána sörcsap-mosás feladat jelenik meg. */
lists.post("/lists/keg-change", async (c) => {
  const a = c.get("actor");
  if (!(await canUseArea(c, a, "pult"))) return c.json({ error: "Hordócserét pultos műszakban rögzíthetsz." }, 403);
  const b = await readJson<{ note?: string }>(c);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const note = (b.note ?? "").trim().slice(0, 300) || null;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO keg_changes (id, unit_id, at, by_user, note) VALUES (?, ?, ?, ?, ?)").bind(id, a.unit.id, now, a.user.id, note),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "keg_change", entityId: id, newValue: { note } }),
  ]);
  return c.json({ id, at: now }, 201);
});
