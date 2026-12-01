// Kimutatás hatósági ellenőrzéshez: hűtő- és fagyasztónapló időszakra (a felület nyomtatható/PDF nézetet készít belőle).
import { Hono } from "hono";
import type { AppEnv, EquipmentRow } from "../types";
import { isAdmin } from "../types";
import { equipmentDto } from "./fridge";
import { zonedToUtc, addDays } from "../time";
import { closedDaysFor } from "../status";
import { logChange } from "../changelog";

export const reports = new Hono<AppEnv>();

const DAY = /^\d{4}-\d{2}-\d{2}$/;

reports.get("/fridge", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const from = c.req.query("from") ?? "";
  const to = c.req.query("to") ?? "";
  if (!DAY.test(from) || !DAY.test(to) || from > to) return c.json({ error: "Adj meg érvényes időszakot." }, 400);
  if (addDays(from, 93) < to) return c.json({ error: "Legfeljebb 3 hónapos időszak kérhető egyszerre." }, 400);

  const tz = a.unit.timezone;
  const fromUtc = zonedToUtc(from, "00:00", tz).toISOString();
  const toUtc = zonedToUtc(addDays(to, 1), "00:00", tz).toISOString();

  const equipment = (
    await c.env.DB.prepare("SELECT * FROM equipment WHERE unit_id = ? ORDER BY sort, code").bind(a.unit.id).all<EquipmentRow>()
  ).results;
  const { results: measurements } = await c.env.DB.prepare(
    `SELECT m.id, m.equipment_id, m.value_c, m.measured_at, m.recorded_at, m.late, m.slot, m.status, m.action_taken,
            m.min_c, m.max_c, m.corrects_id, m.correction_reason, u.display_name AS user_name,
            (SELECT c2.id FROM measurements c2 WHERE c2.corrects_id = m.id) AS corrected_by_id
     FROM measurements m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.unit_id = ? AND m.measured_at >= ? AND m.measured_at < ?
     ORDER BY m.measured_at, m.recorded_at`,
  )
    .bind(a.unit.id, fromUtc, toUtc)
    .all();
  const { results: deviations } = await c.env.DB.prepare(
    `SELECT d.*, r.display_name AS reported_by_name, cl.display_name AS closed_by_name
     FROM deviations d LEFT JOIN users r ON r.id = d.reported_by LEFT JOIN users cl ON cl.id = d.closed_by
     WHERE d.unit_id = ? AND d.occurred_at >= ? AND d.occurred_at < ? ORDER BY d.occurred_at`,
  )
    .bind(a.unit.id, fromUtc, toUtc)
    .all();
  const closed = [...(await closedDaysFor(c.env, a.unit.id, from, to))];
  const extraOpenings = (
    await c.env.DB.prepare("SELECT day, open_time AS openTime, close_time AS closeTime, reason FROM unit_extra_openings WHERE unit_id = ? AND day BETWEEN ? AND ? ORDER BY day")
      .bind(a.unit.id, from, to)
      .all()
  ).results;

  await logChange(c.env, { unitId: a.unit.id, userId: a.user.id, action: "report", entity: "report", entityId: "fridge", newValue: { from, to } });
  return c.json({
    unit: { name: a.unit.name, company: a.unit.company, address: a.unit.address, felir: a.unit.felir, timezone: tz, openingHours: JSON.parse(a.unit.opening_hours) },
    from,
    to,
    generatedAt: new Date().toISOString(),
    generatedBy: a.user.display_name,
    equipment: equipment.map(equipmentDto),
    measurements,
    deviations,
    closedDays: closed,
    extraOpenings,
  });
});
