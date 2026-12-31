// Backoffice-kezdőlap (Ákos kérése, 2026-12-04, az MTB ONE mintájára): modulcsempék teendő-számlálókkal,
// alkalmazás frissítések. A csempék listáját a felület adja; itt csak a számok és a frissítések.
import { Hono } from "hono";
import type { AppEnv } from "../types";
import { isAdmin } from "../types";
import { requireLeader } from "../context";
import { localParts } from "../time";
import { RELEASES } from "../releases";

export const dashboardApi = new Hono<AppEnv>();
dashboardApi.use("*", requireLeader);

dashboardApi.get("/", async (c) => {
  const a = c.get("actor");
  const u = a.unit.id;
  const today = localParts(new Date(), a.unit.timezone).day;
  const counts: Record<string, number> = {};
  if (isAdmin(a)) {
    const q: Record<string, [string, unknown[]]> = {
      elteresek: ["SELECT COUNT(*) AS n FROM deviations WHERE unit_id = ? AND status = 'nyitott'", [u]],
      selejtezes: ["SELECT COUNT(*) AS n FROM scrap_reports WHERE unit_id = ? AND status = 'nyitott'", [u]],
      jelentesek: ["SELECT COUNT(*) AS n FROM incident_reports WHERE unit_id = ? AND status = 'nyitott'", [u]],
      kerelmek: [
        "SELECT (SELECT COUNT(*) FROM leave_requests WHERE unit_id = ? AND status = 'kert') + (SELECT COUNT(*) FROM swap_requests WHERE unit_id = ? AND status = 'elfogadva') AS n",
        [u, u],
      ],
      vallalasok: ["SELECT COUNT(*) AS n FROM shift_offers WHERE unit_id = ? AND status = 'ajanlott' AND day >= ?", [u, today]],
      kassza: ["SELECT COUNT(*) AS n FROM cash_closings WHERE unit_id = ? AND status = 'piszkozat'", [u]],
      rendezvenyek: ["SELECT COUNT(*) AS n FROM events WHERE unit_id = ? AND status = 'tervezes' AND COALESCE(end_day, day) >= ?", [u, today]],
      tudastar: ["SELECT COUNT(*) AS n FROM knowledge_cards WHERE unit_id = ? AND status = 'tervezet'", [u]],
      hatosag: [
        "SELECT COUNT(*) AS n FROM inspection_tasks t JOIN inspections i ON i.id = t.inspection_id WHERE i.unit_id = ? AND t.active = 1 AND t.done_at IS NULL",
        [u],
      ],
      jogszabaly: [
        "SELECT COUNT(*) AS n FROM reg_watch WHERE unit_id = ? AND active = 1 AND changed_at IS NOT NULL AND (acked_at IS NULL OR acked_at < changed_at)",
        [u],
      ],
      jogszabaly_atvezetendo: ["SELECT COUNT(*) AS n FROM reg_watch WHERE unit_id = ? AND active = 1 AND hataly IS NOT NULL AND (register_date IS NULL OR register_date < hataly)", [u]],
    };
    await Promise.all(
      Object.entries(q).map(async ([k, [sql, args]]) => {
        // Egy hiányzó tábla (régebbi adatbázis) ne vigye el az egész kezdőlapot.
        counts[k] = (await c.env.DB.prepare(sql).bind(...args).first<{ n: number }>().catch(() => null))?.n ?? 0;
      }),
    );
  }
  counts.fejlesztes = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM dev_requests WHERE unit_id = ? AND status = 'bekuldve'").bind(u).first<{ n: number }>().catch(() => null))?.n ?? 0;
  return c.json({ counts, releases: RELEASES.slice(0, 60), today });
});
