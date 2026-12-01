// Hűtő- és fagyasztónapló (CCP 1) határérték-figyeléssel.
import { Hono } from "hono";
import { notify, permHolders } from "../notify";
import { qrSvg } from "../qr";
import type { Actor, AppEnv, EquipmentRow, ShiftRow } from "../types";
import { ROLE_AREA, WORK_ROLES, isAdmin, isLeader, parseJsonArray } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { evaluate, limitText } from "../rules";
import { dayStatus, openingHours, dayOverridesFor } from "../status";
import { defaultSlot, hoursFor, localParts } from "../time";

export const fridge = new Hono<AppEnv>();

/** Késve rögzítettnek számít, ha az esemény ideje ennél régebbi a beérkezéskor. */
const LATE_AFTER_MS = 15 * 60_000;
/** Utólag legfeljebb ennyi idővel korábbi mérés rögzíthető. */
const MAX_BACKDATE_MS = 48 * 3600_000;

export function equipmentDto(e: EquipmentRow) {
  return {
    id: e.id,
    code: e.code,
    kind: e.kind,
    area: e.area,
    location: e.location,
    name: e.name,
    contents: e.contents,
    minC: e.min_c,
    maxC: e.max_c,
    discardAboveC: e.discard_above_c,
    limitText: limitText(e),
    active: !!e.active,
    sort: e.sort,
  };
}

async function openShift(c: { env: AppEnv["Bindings"] }, a: Actor) {
  return c.env.DB.prepare("SELECT * FROM shifts WHERE user_id = ? AND unit_id = ? AND status = 'nyitott' ORDER BY started_at DESC LIMIT 1")
    .bind(a.user.id, a.unit.id)
    .first<ShiftRow>();
}

/** Mely területek berendezéseit láthatja/mérheti most: a nyitott műszak szerepei szerint; admin mindet. */
export async function myAreas(c: { env: AppEnv["Bindings"] }, a: Actor): Promise<{ areas: ("konyha" | "pult")[]; shift: ShiftRow | null }> {
  const s = await openShift(c, a);
  const areas = s ? parseJsonArray(s.roles, WORK_ROLES).map((r) => ROLE_AREA[r]) : [];
  if (isAdmin(a)) return { areas: ["konyha", "pult"], shift: s };
  return { areas, shift: s };
}

/** A mai nap a dolgozó szemszögéből (Mai teendőim – hűtők). */
fridge.get("/today", async (c) => {
  const a = c.get("actor");
  const { areas, shift } = await myAreas(c, a);
  const all = c.req.query("all") === "1" && isLeader(a);
  const st = await dayStatus(c.env, a.unit, new Date(), all ? undefined : areas);
  return c.json({
    ...st,
    hasShift: !!shift,
    equipment: st.equipment.map((e) => ({ ...e, equipment: equipmentDto(e.equipment) })),
  });
});

interface NewMeasurement {
  equipmentId: string;
  value: number;
  slot: "nyitas" | "zaras" | "ujrameres" | "egyeb";
  actionTaken: string;
  measuredAt: string;
  clientId: string;
}

fridge.post("/measurements", async (c) => {
  const a = c.get("actor");
  const b = await readJson<NewMeasurement>(c);
  const db = c.env.DB;

  if (b.clientId) {
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(b.clientId)) return c.json({ error: "Hibás azonosító." }, 400);
    const dup = await db.prepare("SELECT id, status FROM measurements WHERE client_id = ?").bind(b.clientId).first<{ id: string; status: string }>();
    if (dup) return c.json({ id: dup.id, status: dup.status, duplicate: true });
  }

  const value = Number(b.value);
  if (!Number.isFinite(value) || value < -50 || value > 60) return c.json({ error: "Adj meg egy valós hőmérsékletet (−50 … 60 °C)." }, 400);

  const eq = await db.prepare("SELECT * FROM equipment WHERE id = ? AND unit_id = ? AND active = 1").bind(b.equipmentId ?? "", a.unit.id).first<EquipmentRow>();
  if (!eq) return c.json({ error: "Nincs ilyen berendezés." }, 404);

  const { areas, shift } = await myAreas(c, a);
  if (!areas.includes(eq.area)) {
    return c.json({ error: shift ? "Ez a berendezés nem a te területed." : "Előbb kezdd el a műszakot." }, 403);
  }

  const now = new Date();
  let measuredAt = now;
  if (b.measuredAt) {
    const t = new Date(b.measuredAt);
    if (Number.isNaN(t.getTime())) return c.json({ error: "Hibás időpont." }, 400);
    if (now.getTime() - t.getTime() > MAX_BACKDATE_MS) return c.json({ error: "48 óránál régebbi mérés nem rögzíthető utólag." }, 400);
    // Jövőbeli idő (eltérő telefonóra) esetén a kiszolgáló ideje számít.
    measuredAt = t.getTime() > now.getTime() ? now : t;
  }
  const late = now.getTime() - measuredAt.getTime() > LATE_AFTER_MS;

  const ev = evaluate(value, eq);
  const actionTaken = (b.actionTaken ?? "").trim();
  if (ev.status !== "megfelelo" && !actionTaken) {
    // A felület ilyenkor megmutatja a teendőt, és kéri az intézkedést (4.1 pont).
    return c.json({ error: "Határérték-túllépés: írd be, mit tettél.", needsAction: true, evaluation: ev, limitText: limitText(eq) }, 422);
  }

  let slot = b.slot;
  if (!slot || !["nyitas", "zaras", "ujrameres", "egyeb"].includes(slot)) {
    const day = localParts(measuredAt, a.unit.timezone).day;
    const overrides = await dayOverridesFor(c.env, a.unit.id, day, day);
    slot = defaultSlot(measuredAt, hoursFor(day, openingHours(a.unit), a.unit.timezone, overrides));
  }

  const id = crypto.randomUUID();
  const recheckDue = ev.recheckMinutes ? new Date(measuredAt.getTime() + ev.recheckMinutes * 60_000).toISOString() : null;
  const stmts = [
    db.prepare(
      `INSERT INTO measurements (id, unit_id, equipment_id, value_c, measured_at, recorded_at, late, slot, source, user_id, shift_id,
         min_c, max_c, discard_above_c, status, action_taken, recheck_due_at, client_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kezi', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      a.unit.id,
      eq.id,
      value,
      measuredAt.toISOString(),
      now.toISOString(),
      late ? 1 : 0,
      slot,
      a.user.id,
      shift?.id ?? null,
      eq.min_c,
      eq.max_c,
      eq.discard_above_c,
      ev.status,
      actionTaken || null,
      recheckDue,
      b.clientId ?? null,
    ),
  ];

  let deviationId: string | null = null;
  if (ev.status !== "megfelelo") {
    deviationId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO deviations (id, unit_id, source_type, source_id, occurred_at, title, description, location, product, immediate_action, reported_by)
         VALUES (?, ?, 'meres', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        deviationId,
        a.unit.id,
        id,
        measuredAt.toISOString(),
        `${eq.code} ${ev.status === "selejt" ? "selejtezési küszöb fölött" : "határértéken kívül"}: ${value.toLocaleString("hu-HU")} °C`,
        `Határérték: ${limitText(eq)}.${eq.discard_above_c !== null ? ` Selejt ${eq.discard_above_c} °C fölött.` : ""}`,
        [eq.code, eq.name, eq.location].filter(Boolean).join(" · "),
        eq.contents,
        actionTaken,
        a.user.id,
      ),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "deviation", entityId: deviationId, newValue: { measurementId: id } }),
    );
  }
  await db.batch(stmts);

  // Eltérés-riasztás (4.5): akinél a Jogosultságok lapon be van kapcsolva.
  if (deviationId) {
    const alert = permHolders(c.env, a.unit.id, "riasztas").then((to) =>
      notify(
        c.env,
        a.unit.id,
        to.map((u) => ({
          userId: u,
          kind: "riasztas" as const,
          title: `Eltérés: ${eq.code} ${value.toLocaleString("hu-HU")} °C`,
          body: `${[eq.name, eq.location].filter(Boolean).join(" · ")}. Határérték: ${limitText(eq)}. Rögzítette: ${a.user.display_name}.${actionTaken ? ` Intézkedés: ${actionTaken}` : ""}`,
          link: "#/m/elteresek",
          dedupeKey: `riasztas:${deviationId}`,
          escalate: true,
        })),
      ),
    );
    try {
      c.executionCtx.waitUntil(alert.catch((e) => console.error("riasztas", e)));
    } catch {
      await alert.catch(() => {});
    }
  }

  return c.json({ id, status: ev.status, guidance: ev.guidance, recheckDueAt: recheckDue, late, slot, deviationId }, 201);
});

/**
 * Javítás: új bejegyzés kötelező indoklással; az eredeti látható marad (5. fejezet 1. szabály).
 * Csak a rögzítő (a saját bejegyzését, 24 órán belül) vagy admin javíthat.
 */
fridge.post("/measurements/:id/correct", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ value: number; reason: string; actionTaken: string }>(c);
  const db = c.env.DB;
  const orig = await db
    .prepare("SELECT * FROM measurements WHERE id = ? AND unit_id = ?")
    .bind(c.req.param("id"), a.unit.id)
    .first<{ id: string; equipment_id: string; user_id: string; recorded_at: string; measured_at: string; slot: string; shift_id: string | null }>();
  if (!orig) return c.json({ error: "Nincs ilyen mérés." }, 404);
  const already = await db.prepare("SELECT id FROM measurements WHERE corrects_id = ?").bind(orig.id).first();
  if (already) return c.json({ error: "Ezt a bejegyzést már javították; a javítást javítsd." }, 409);
  const own = orig.user_id === a.user.id && Date.now() - Date.parse(orig.recorded_at) < 24 * 3600_000;
  if (!own && !isAdmin(a)) return c.json({ error: "Csak a saját, 24 órán belüli bejegyzésedet javíthatod." }, 403);
  const reason = (b.reason ?? "").trim();
  if (!reason) return c.json({ error: "A javításhoz indoklás kell." }, 400);
  const value = Number(b.value);
  if (!Number.isFinite(value) || value < -50 || value > 60) return c.json({ error: "Adj meg egy valós hőmérsékletet." }, 400);

  const eq = await db.prepare("SELECT * FROM equipment WHERE id = ?").bind(orig.equipment_id).first<EquipmentRow>();
  if (!eq) return c.json({ error: "Nincs ilyen berendezés." }, 404);
  const ev = evaluate(value, eq);
  const actionTaken = (b.actionTaken ?? "").trim();
  if (ev.status !== "megfelelo" && !actionTaken) {
    return c.json({ error: "Határérték-túllépés: írd be, mit tettél.", needsAction: true, evaluation: ev, limitText: limitText(eq) }, 422);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const stmts = [
    db.prepare(
      `INSERT INTO measurements (id, unit_id, equipment_id, value_c, measured_at, recorded_at, late, slot, source, user_id, shift_id,
         min_c, max_c, discard_above_c, status, action_taken, recheck_due_at, corrects_id, correction_reason)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'kezi', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      a.unit.id,
      eq.id,
      value,
      orig.measured_at,
      now,
      orig.slot,
      a.user.id,
      orig.shift_id,
      eq.min_c,
      eq.max_c,
      eq.discard_above_c,
      ev.status,
      actionTaken || null,
      ev.recheckMinutes ? new Date(Date.parse(orig.measured_at) + ev.recheckMinutes * 60_000).toISOString() : null,
      orig.id,
      reason,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "correct", entity: "measurement", entityId: orig.id, field: "value_c", newValue: value, reason }),
  ];
  if (ev.status !== "megfelelo") {
    stmts.push(
      db.prepare(
        `INSERT INTO deviations (id, unit_id, source_type, source_id, occurred_at, title, description, location, product, immediate_action, reported_by)
         VALUES (?, ?, 'meres', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        a.unit.id,
        id,
        orig.measured_at,
        `${eq.code} határértéken kívül (javított bejegyzés): ${value.toLocaleString("hu-HU")} °C`,
        `Határérték: ${limitText(eq)}. Javítás oka: ${reason}`,
        [eq.code, eq.name, eq.location].filter(Boolean).join(" · "),
        eq.contents,
        actionTaken,
        a.user.id,
      ),
    );
  }
  await db.batch(stmts);
  return c.json({ id, status: ev.status, guidance: ev.guidance }, 201);
});

/** Naplólista (backoffice): szűrés dátumra, berendezésre, dolgozóra. Dolgozó csak a sajátját látja. */
fridge.get("/measurements", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["m.unit_id = ?"];
  const args: unknown[] = [a.unit.id];
  if (q.from) {
    where.push("m.measured_at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("m.measured_at < ?");
    args.push(q.to);
  }
  if (q.equipment) {
    where.push("m.equipment_id = ?");
    args.push(q.equipment);
  }
  if (q.status) {
    where.push("m.status = ?");
    args.push(q.status);
  }
  if (!isLeader(a)) {
    where.push("m.user_id = ?");
    args.push(a.user.id);
  } else if (q.user) {
    where.push("m.user_id = ?");
    args.push(q.user);
  }
  const limit = Math.min(Number(q.limit) || 500, 2000);
  const { results } = await c.env.DB.prepare(
    `SELECT m.*, e.code AS equipment_code, e.name AS equipment_name, u.display_name AS user_name,
            (SELECT c2.id FROM measurements c2 WHERE c2.corrects_id = m.id) AS corrected_by_id
     FROM measurements m
     JOIN equipment e ON e.id = m.equipment_id
     LEFT JOIN users u ON u.id = m.user_id
     WHERE ${where.join(" AND ")}
     ORDER BY m.measured_at DESC, m.recorded_at DESC
     LIMIT ${limit}`,
  )
    .bind(...args)
    .all();
  return c.json(results);
});

/** Berendezés QR-kódja: a cím a mérést nyitja meg a telefonon (#/m/meres/<id>). */
fridge.get("/equipment/:id/qr.svg", async (c) => {
  const a = c.get("actor");
  const eq = await c.env.DB.prepare("SELECT id FROM equipment WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<{ id: string }>();
  if (!eq) return c.json({ error: "Nincs ilyen berendezés." }, 404);
  const url = `${new URL(c.req.url).origin}/#/m/meres/${eq.id}`;
  return new Response(qrSvg(url), { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "private, max-age=86400" } });
});

fridge.get("/equipment", async (c) => {
  const a = c.get("actor");
  const { results } = await c.env.DB.prepare("SELECT * FROM equipment WHERE unit_id = ? ORDER BY active DESC, sort, code")
    .bind(a.unit.id)
    .all<EquipmentRow>();
  return c.json(results.map(equipmentDto));
});
