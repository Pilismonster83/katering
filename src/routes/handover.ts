// Kasszaátadás műszakváltáskor (Ákos kérése, 2026-12-01): a kimenő pultos átszámolja a fiókot és átadja a kasszát;
// a bejövő pultos a saját telefonján veszi át, a napi zárólap (piszkozat) adataival és a nyitott pult-feladatokkal együtt.
// Átvételkor a zárólap pultosa a bejövő lesz (ő zár a nap végén); ha nincs műszakja, pultosként elindul.
import { Hono } from "hono";
import type { Actor, AppEnv, Env, ShiftRow } from "../types";
import { WORK_ROLES, isAdmin, parseJsonArray } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { cleanDenoms, huf, type Denoms } from "../cash";
import { admins, members, notify, permHolders, type NewNotif } from "../notify";
import { isUnclosed } from "../status";
import { localParts } from "../time";
import { cashStateForShift, openShiftOf, openTasksForShift, startShift } from "./shift";
import { canSeeAll } from "./cash";

export const handover = new Hono<AppEnv>();

interface HandoverRow {
  id: string;
  unit_id: string;
  from_shift_id: string;
  from_user_id: string;
  to_user_id: string | null;
  cash_closing_id: string | null;
  denoms: string;
  counted: number;
  note: string | null;
  open_tasks: string;
  status: "var" | "atvett" | "visszavont";
  created_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
  to_shift_id: string | null;
  accept_denoms: string | null;
  accept_counted: number | null;
  accept_note: string | null;
}

const json = <T>(s: string | null, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};

/** A fiók tartalma a címletjegyzékből. */
export const countDenoms = (d: Denoms) => Object.entries(d).reduce((s, [k, n]) => s + Number(k) * n, 0);

const isPultos = (a: Actor) => a.workRoles.includes("pultos");

/** Láthatja: az átadó, a címzett (név nélküli átadásnál bármelyik pultos), az átvevő, az admin és aki minden zárást lát. */
function canSee(a: Actor, h: HandoverRow) {
  return (
    isAdmin(a) ||
    canSeeAll(a) ||
    h.from_user_id === a.user.id ||
    h.to_user_id === a.user.id ||
    h.accepted_by === a.user.id ||
    (h.to_user_id === null && isPultos(a))
  );
}

/** Átveheti: pultos, nem ő adta át, és neki szól (vagy bárkinek). */
const canAccept = (a: Actor, h: HandoverRow) => h.status === "var" && isPultos(a) && h.from_user_id !== a.user.id && (h.to_user_id === null || h.to_user_id === a.user.id);

async function names(env: Env, unitId: string) {
  return new Map((await members(env, unitId)).map((m) => [m.id, m.name]));
}

async function dto(env: Env, a: Actor, h: HandoverRow, full: boolean) {
  const nm = await names(env, a.unit.id);
  const base = {
    id: h.id,
    status: h.status,
    fromUserId: h.from_user_id,
    fromName: nm.get(h.from_user_id) ?? null,
    toUserId: h.to_user_id,
    toName: h.to_user_id ? (nm.get(h.to_user_id) ?? null) : null,
    createdAt: h.created_at,
    counted: h.counted,
    countedText: huf(h.counted),
    note: h.note,
    acceptedName: h.accepted_by ? (nm.get(h.accepted_by) ?? null) : null,
    acceptedAt: h.accepted_at,
    acceptCounted: h.accept_counted,
    acceptNote: h.accept_note,
    canAccept: canAccept(a, h),
    canCancel: h.status === "var" && (h.from_user_id === a.user.id || isAdmin(a)),
    mine: h.from_user_id === a.user.id,
  };
  if (!full) return base;
  // A műszak, amelyet átvesz: mikor kezdődött, mit rögzített a kimenő pultos, mi maradt nyitva.
  const s = await env.DB.prepare("SELECT * FROM shifts WHERE id = ?").bind(h.from_shift_id).first<ShiftRow>();
  const measured = await env.DB.prepare("SELECT COUNT(*) AS n FROM measurements WHERE shift_id = ?").bind(h.from_shift_id).first<{ n: number }>();
  const runs = (
    await env.DB.prepare(
      `SELECT r.id, r.status, l.name FROM checklist_runs r JOIN checklists l ON l.id = r.checklist_id WHERE r.shift_id = ? ORDER BY r.started_at`,
    )
      .bind(h.from_shift_id)
      .all<{ id: string; status: string; name: string }>()
  ).results;
  const cash = h.cash_closing_id
    ? await env.DB.prepare("SELECT id, day, status, vals, cashier_id FROM cash_closings WHERE id = ?").bind(h.cash_closing_id).first<{ id: string; day: string; status: string; vals: string; cashier_id: string | null }>()
    : null;
  return {
    ...base,
    denoms: json<Denoms>(h.denoms, {}),
    acceptDenoms: json<Denoms | null>(h.accept_denoms, null),
    openTasks: json<string[]>(h.open_tasks, []),
    shift: s ? { startedAt: s.started_at, roles: parseJsonArray(s.roles, WORK_ROLES), status: s.status } : null,
    done: { measurements: measured?.n ?? 0, runs },
    cash: cash ? { id: cash.id, day: cash.day, status: cash.status, vals: json<Record<string, number>>(cash.vals, {}), cashierName: cash.cashier_id ? (nm.get(cash.cashier_id) ?? null) : null } : null,
    float: await setting<number>(env, a.unit.id, "kassza_valto", 50000),
  };
}

const load = (env: Env, a: Actor, id: string) => env.DB.prepare("SELECT * FROM shift_handovers WHERE id = ? AND unit_id = ?").bind(id, a.unit.id).first<HandoverRow>();

/** Kinek adhatom át: a többi pultos; aki most műszakban van, előre kerül. */
handover.get("/candidates", async (c) => {
  const a = c.get("actor");
  const open = new Set(
    (
      await c.env.DB.prepare("SELECT user_id FROM shifts WHERE unit_id = ? AND status = 'nyitott' AND started_at > ?")
        .bind(a.unit.id, new Date(Date.now() - 20 * 3600_000).toISOString())
        .all<{ user_id: string }>()
    ).results.map((r) => r.user_id),
  );
  const people = (await members(c.env, a.unit.id))
    .filter((m) => m.id !== a.user.id && m.workRoles.includes("pultos"))
    .map((m) => ({ id: m.id, name: m.name, inShift: open.has(m.id) }))
    .sort((x, y) => Number(y.inShift) - Number(x.inShift) || x.name.localeCompare(y.name, "hu"));
  return c.json({ people, float: await setting<number>(c.env, a.unit.id, "kassza_valto", 50000) });
});

/** A rám váró átadások (és a saját, még át nem vett átadásom) a Mai teendőim tetejére. */
handover.get("/pending", async (c) => {
  const a = c.get("actor");
  const rows = (
    await c.env.DB.prepare("SELECT * FROM shift_handovers WHERE unit_id = ? AND status = 'var' AND created_at > ? ORDER BY created_at DESC")
      .bind(a.unit.id, new Date(Date.now() - 36 * 3600_000).toISOString())
      .all<HandoverRow>()
  ).results.filter((h) => canAccept(a, h) || h.from_user_id === a.user.id);
  return c.json({ items: await Promise.all(rows.map((h) => dto(c.env, a, h, false))) });
});

/** Átadás indítása: a kimenő pultos átszámolta a fiókot. */
handover.post("/", async (c) => {
  const a = c.get("actor");
  if (!isPultos(a)) return c.json({ error: "Kasszát pultos adhat át." }, 403);
  const s = await openShiftOf(c, a.user.id, a.unit.id);
  if (!s || !parseJsonArray(s.roles, WORK_ROLES).includes("pultos")) return c.json({ error: "Nincs nyitott pultos műszakod." }, 400);
  if (await isUnclosed(c.env, a.unit, s)) return c.json({ error: "Az előző napról nyitva maradt műszakot zárd le utólag; ilyenkor átadás nem kell." }, 400);
  const b = await readJson<{ toUserId: string | null; denoms: Record<string, unknown>; note: string }>(c);
  const cs = await cashStateForShift(c.env, a, s);
  if (cs.handover?.status === "var") return c.json({ error: "Már elindítottad az átadást; várj, amíg átveszik, vagy vond vissza.", id: cs.handover.id }, 409);
  if (cs.cashStatus === "lezart") return c.json({ error: "A mai kassza már le van zárva, nincs mit átadni." }, 400);
  const { denoms, invalid } = cleanDenoms(b.denoms);
  if (invalid.length) return c.json({ error: `Hibás darabszám: ${invalid.join(", ")}.` }, 400);
  if (!Object.keys(denoms).length) return c.json({ error: "Számold át a fiókot: add meg a címletjegyzéket." }, 400);
  let to: string | null = null;
  const people = await members(c.env, a.unit.id);
  if (b.toUserId) {
    const m = people.find((p) => p.id === b.toUserId);
    if (!m || !m.workRoles.includes("pultos") || m.id === a.user.id) return c.json({ error: "Válassz pultost." }, 400);
    to = m.id;
  }
  const note = (b.note ?? "").trim().slice(0, 1000) || null;
  const counted = countDenoms(denoms);
  const tasks = await openTasksForShift(c, a, s, ["pultos"]);
  const id = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [];
  // A napi zárólap: ha még nincs, piszkozatként létrejön (a kimenő pultos nevén), hogy az adatok vele együtt menjenek át.
  let cashId = cs.cashId;
  if (!cashId) {
    cashId = crypto.randomUUID();
    const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
    stmts.push(
      c.env.DB.prepare("INSERT OR IGNORE INTO cash_closings (id, unit_id, day, place, place_name, cashier_id, vals, created_by) VALUES (?, ?, ?, 'bisztro', '', ?, ?, ?)").bind(
        cashId,
        a.unit.id,
        cs.day,
        a.user.id,
        JSON.stringify({ nyito: float }),
        a.user.id,
      ),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "cash_closing", entityId: cashId, newValue: { day: cs.day, place: "bisztro", placeName: "" } }),
    );
  }
  stmts.push(
    c.env.DB.prepare(
      "INSERT INTO shift_handovers (id, unit_id, from_shift_id, from_user_id, to_user_id, cash_closing_id, denoms, counted, note, open_tasks) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, a.unit.id, s.id, a.user.id, to, cashId, JSON.stringify(denoms), counted, note, JSON.stringify(tasks)),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "handover_create", entity: "shift_handover", entityId: id, newValue: { to, counted, openTasks: tasks.length }, reason: note }),
  );
  await c.env.DB.batch(stmts);
  const targets = to ? [to] : people.filter((p) => p.id !== a.user.id && p.workRoles.includes("pultos")).map((p) => p.id);
  await notify(
    c.env,
    a.unit.id,
    targets.map((u) => ({
      userId: u,
      kind: "feladat" as const,
      title: `Kasszaátadás: ${a.user.display_name} átadja a kasszát`,
      body: `A fiókban ${huf(counted)}.${tasks.length ? ` Nyitott pult-feladat: ${tasks.length}.` : ""} Vedd át a saját telefonodon.`,
      link: `#/atadas/${id}`,
      dedupeKey: `atadas:${id}:${u}`,
      hasTask: true,
    })),
  );
  return c.json({ id, counted, cashId }, 201);
});

handover.get("/:id", async (c) => {
  const a = c.get("actor");
  const h = await load(c.env, a, c.req.param("id"));
  if (!h || !canSee(a, h)) return c.json({ error: "Nincs ilyen átadás." }, 404);
  return c.json(await dto(c.env, a, h, true));
});

/** Átvétel: a bejövő pultos megszámolja a fiókot (egyezik, vagy saját címletjegyzék); eltérésnél indoklás és jelzés a vezetőknek. */
handover.post("/:id/accept", async (c) => {
  const a = c.get("actor");
  const h = await load(c.env, a, c.req.param("id"));
  if (!h || !canSee(a, h)) return c.json({ error: "Nincs ilyen átadás." }, 404);
  if (h.status !== "var") return c.json({ error: h.status === "atvett" ? "Ezt az átadást már átvették." : "Ezt az átadást visszavonták." }, 409);
  if (!canAccept(a, h)) return c.json({ error: "Ezt az átadást nem te veheted át." }, 403);
  const b = await readJson<{ match: boolean; denoms: Record<string, unknown>; note: string }>(c);
  let acceptDenoms: Denoms = json<Denoms>(h.denoms, {});
  if (!b.match) {
    const r = cleanDenoms(b.denoms);
    if (r.invalid.length) return c.json({ error: `Hibás darabszám: ${r.invalid.join(", ")}.` }, 400);
    if (!Object.keys(r.denoms).length) return c.json({ error: "Add meg, mit számoltál a fiókban." }, 400);
    acceptDenoms = r.denoms;
  }
  const counted = countDenoms(acceptDenoms);
  const diff = counted - h.counted;
  const note = (b.note ?? "").trim().slice(0, 1000) || null;
  if (diff !== 0 && !note) return c.json({ error: `A fiókban ${huf(Math.abs(diff))}-tal ${diff > 0 ? "több" : "kevesebb"} van, mint az átadáskor: írd le, mi lehet az oka.`, needsNote: true, diff }, 422);

  // A saját műszak: ha nincs, pultosként indul; ha van, pultos szerep kell benne.
  let mine = await openShiftOf(c, a.user.id, a.unit.id);
  if (mine && (await isUnclosed(c.env, a.unit, mine))) return c.json({ error: "Az előző napról nyitva maradt műszakodat előbb zárd le." }, 409);
  if (mine && !parseJsonArray(mine.roles, WORK_ROLES).includes("pultos"))
    return c.json({ error: "A mostani műszakodban nem vagy pultos. Válts pultos szerepre (Szerepváltás), utána vedd át a kasszát." }, 409);

  const now = new Date().toISOString();
  // Elsőként foglaljuk le, hogy ketten ne vehessék át egyszerre.
  const claim = await c.env.DB.prepare("UPDATE shift_handovers SET status = 'atvett', accepted_by = ?, accepted_at = ?, accept_denoms = ?, accept_counted = ?, accept_note = ? WHERE id = ? AND status = 'var'")
    .bind(a.user.id, now, JSON.stringify(acceptDenoms), counted, note, h.id)
    .run();
  if (!claim.meta.changes) return c.json({ error: "Ezt az átadást közben más átvette." }, 409);
  let started = false;
  if (!mine) {
    const r = await startShift(c.env, a, ["pultos"]);
    started = true;
    mine = { id: r.id } as ShiftRow;
  }
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE shift_handovers SET to_shift_id = ? WHERE id = ?").bind(mine.id, h.id),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "handover_accept",
      entity: "shift_handover",
      entityId: h.id,
      newValue: { counted, handedOver: h.counted, diff },
      reason: note,
    }),
  ];
  if (h.cash_closing_id) {
    const cash = await c.env.DB.prepare("SELECT status, cashier_id FROM cash_closings WHERE id = ?").bind(h.cash_closing_id).first<{ status: string; cashier_id: string | null }>();
    if (cash?.status === "piszkozat" && cash.cashier_id !== a.user.id)
      stmts.push(
        c.env.DB.prepare("UPDATE cash_closings SET cashier_id = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = 'piszkozat'").bind(a.user.id, a.user.id, now, h.cash_closing_id),
        changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "cash_closing", entityId: h.cash_closing_id, field: "Pultos", oldValue: cash.cashier_id, newValue: a.user.id, reason: "Kasszaátadás" }),
      );
  }
  await c.env.DB.batch(stmts);
  // Az átadó megtudja, hogy átvették; eltérésnél a vezetők és a riasztás címzettjei is.
  const items: NewNotif[] = [
    {
      userId: h.from_user_id,
      kind: "uzenet",
      title: `${a.user.display_name} átvette a kasszát`,
      body: diff ? `Eltérés: ${diff > 0 ? "+" : "−"}${huf(Math.abs(diff))}. ${note ?? ""}` : "A fiók tartalma egyezik.",
      link: `#/atadas/${h.id}`,
      dedupeKey: `atadas-atvett:${h.id}`,
    },
  ];
  if (diff) {
    const t = localParts(new Date(), a.unit.timezone);
    const fromName = (await names(c.env, a.unit.id)).get(h.from_user_id) ?? "";
    for (const u of new Set([...(await admins(c.env, a.unit.id)), ...(await permHolders(c.env, a.unit.id, "riasztas"))]))
      if (u !== a.user.id)
        items.push({
          userId: u,
          kind: "riasztas",
          title: `Kasszaátadás eltéréssel: ${diff > 0 ? "+" : "−"}${huf(Math.abs(diff))}`,
          body: `${fromName} → ${a.user.display_name}, ${t.day} ${t.time}. Átadáskor ${huf(h.counted)}, átvételkor ${huf(counted)}. ${note ?? ""}`,
          link: `#/atadas/${h.id}`,
          dedupeKey: `atadas-elteres:${h.id}:${u}`,
        });
  }
  await notify(c.env, a.unit.id, items);
  return c.json({ ok: true, started, cashId: h.cash_closing_id, diff });
});

/** Visszavonás, amíg nem vették át (az átadó vagy admin). */
handover.post("/:id/cancel", async (c) => {
  const a = c.get("actor");
  const h = await load(c.env, a, c.req.param("id"));
  if (!h || !canSee(a, h)) return c.json({ error: "Nincs ilyen átadás." }, 404);
  if (!(h.from_user_id === a.user.id || isAdmin(a))) return c.json({ error: "Csak az átadó vagy admin vonhatja vissza." }, 403);
  // Lezárt műszak átadását csak admin vonhatja vissza (a zárás feltétele volt).
  if (!isAdmin(a)) {
    const s = await c.env.DB.prepare("SELECT status FROM shifts WHERE id = ?").bind(h.from_shift_id).first<{ status: string }>();
    if (s?.status !== "nyitott") return c.json({ error: "A műszakodat már lezártad; az átadást csak a vezető vonhatja vissza." }, 409);
  }
  const r = await c.env.DB.prepare("UPDATE shift_handovers SET status = 'visszavont' WHERE id = ? AND status = 'var'").bind(h.id).run();
  if (!r.meta.changes) return c.json({ error: "Már átvették, nem vonható vissza." }, 409);
  await changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "handover_cancel", entity: "shift_handover", entityId: h.id }).run();
  return c.json({ ok: true });
});
