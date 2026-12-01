// Kasszazárás (6. ütem, specifikáció 4.13). A könyvelő kérése: minden követhető legyen – minden mentés mezőnként naplózva,
// lezárás után csak indoklással javítható, az eredeti érték a változásnaplóban látható marad.
import { Hono } from "hono";
import type { Actor, AppEnv, Env } from "../types";
import { isAdmin } from "../types";
import { readJson } from "../context";
import { changeStmt } from "../changelog";
import { setting } from "../settings";
import { addDays, localParts } from "../time";
import { attachStmts, attachmentsOf } from "./files";
import { ATT_KINDS, CASH_FIELDS, DENOMS, PLACES, cleanDenoms, cleanVals, diffCash, huf, summarize, type Denoms, type Place, type Vals } from "../cash";
import { xlsx, type Cell } from "../xlsx";

export const cash = new Hono<AppEnv>();

export interface CashRow {
  id: string;
  unit_id: string;
  day: string;
  place: Place;
  place_name: string;
  status: "piszkozat" | "lezart";
  source: string;
  cashier_id: string | null;
  vals: string;
  denoms: string;
  att_kinds: string;
  note: string | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const json = <T>(s: string | null, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};

/** Rögzítheti: minden pultos (a műszak zárásához kell), akinél a Kasszazárás jog be van kapcsolva, és a szuperadmin. */
export const canRecord = (a: Actor) => a.isSuperadmin || a.perms.includes("kassza") || a.workRoles.includes("pultos");
/** Mindet láthatja: szuperadmin, könyvelő-bérszámfejtő, vagy külön joggal. */
export const canSeeAll = (a: Actor) => a.isSuperadmin || a.leaderRole === "konyvelo" || a.perms.includes("kassza_megtekintes");
export const canSee = (a: Actor, r: Pick<CashRow, "created_by" | "cashier_id">) => canSeeAll(a) || r.created_by === a.user.id || r.cashier_id === a.user.id;
/** Piszkozatot a rögzítő vagy a pultos szerkeszthet (és a szuperadmin); lezártat a rögzítő vagy a szuperadmin javíthat, indoklással. */
const canEdit = (a: Actor, r: CashRow) => a.isSuperadmin || (canRecord(a) && (r.created_by === a.user.id || r.cashier_id === a.user.id));

export async function cashAttachmentVisible(env: Env, a: Actor, ownerId: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT created_by, cashier_id FROM cash_closings WHERE id = ? AND unit_id = ?").bind(ownerId, a.unit.id).first<CashRow>();
  return !!r && canSee(a, r);
}

const SELECT = `SELECT c.*, cu.display_name AS cashier_name, cb.display_name AS created_by_name, cl.display_name AS closed_by_name
  FROM cash_closings c LEFT JOIN users cu ON cu.id = c.cashier_id LEFT JOIN users cb ON cb.id = c.created_by LEFT JOIN users cl ON cl.id = c.closed_by`;

type Named = CashRow & { cashier_name?: string | null; created_by_name?: string | null; closed_by_name?: string | null };

function dto(r: Named, float: number, a: Actor) {
  const vals = json<Vals>(r.vals, {});
  const denoms = json<Denoms>(r.denoms, {});
  return {
    id: r.id,
    day: r.day,
    place: r.place,
    placeName: r.place_name,
    placeLabel: r.place === "kitelepules" ? `Kitelepülés${r.place_name ? ": " + r.place_name : ""}` : PLACES.bisztro,
    status: r.status,
    source: r.source,
    cashierId: r.cashier_id,
    cashierName: r.cashier_name ?? null,
    createdByName: r.created_by_name ?? null,
    closedByName: r.closed_by_name ?? null,
    closedAt: r.closed_at,
    updatedAt: r.updated_at,
    version: r.version,
    vals,
    denoms,
    note: r.note,
    attKinds: json<Record<string, string>>(r.att_kinds, {}),
    summary: summarize(vals, denoms, float),
    canEdit: canEdit(a, r),
  };
}

cash.get("/meta", async (c) => {
  const a = c.get("actor");
  const people = canRecord(a)
    ? (
        await c.env.DB.prepare(
          `SELECT u.id, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.unit_id = ? AND u.active = 1 AND (m.work_roles LIKE '%pultos%' OR m.perms LIKE '%"kassza"%') ORDER BY u.display_name`,
        )
          .bind(a.unit.id)
          .all<{ id: string; name: string }>()
      ).results
    : [];
  return c.json({
    fields: CASH_FIELDS,
    denoms: DENOMS,
    places: PLACES,
    attKinds: ATT_KINDS,
    float: await setting<number>(c.env, a.unit.id, "kassza_valto", 50000),
    canRecord: canRecord(a),
    canSeeAll: canSeeAll(a),
    today: localParts(new Date(), a.unit.timezone).day,
    people,
  });
});

/** Lista időszakra. A dolgozó a sajátját látja; a szuperadmin, a könyvelő és a külön joggal rendelkező mindet. */
cash.get("/", async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const today = localParts(new Date(), a.unit.timezone).day;
  const from = DAY.test(q.from ?? "") ? q.from! : addDays(today, -31);
  const to = DAY.test(q.to ?? "") ? q.to! : today;
  const where = ["c.unit_id = ?", "c.day BETWEEN ? AND ?"];
  const args: unknown[] = [a.unit.id, from, to];
  if (!canSeeAll(a)) {
    where.push("(c.created_by = ? OR c.cashier_id = ?)");
    args.push(a.user.id, a.user.id);
  }
  if (q.place === "bisztro" || q.place === "kitelepules") {
    where.push("c.place = ?");
    args.push(q.place);
  }
  const rows = (await c.env.DB.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY c.day DESC, c.place, c.place_name`).bind(...args).all<Named>()).results;
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  return c.json({ from, to, items: rows.map((r) => dto(r, float, a)) });
});

/** Új zárás (vagy a már meglévő megnyitása) egy napra és helyre. */
cash.post("/", async (c) => {
  const a = c.get("actor");
  if (!canRecord(a)) return c.json({ error: "Kasszazárást az rögzíthet, akinél a Kasszazárás jog be van kapcsolva." }, 403);
  const b = await readJson<{ day: string; place: Place; placeName: string }>(c);
  const today = localParts(new Date(), a.unit.timezone).day;
  const day = DAY.test(b.day ?? "") ? b.day! : today;
  if (day > today || day < addDays(today, -7)) return c.json({ error: "Zárás a mai napra vagy az elmúlt 7 napra rögzíthető." }, 400);
  const place: Place = b.place === "kitelepules" ? "kitelepules" : "bisztro";
  const placeName = place === "kitelepules" ? (b.placeName ?? "").trim().slice(0, 120) : "";
  if (place === "kitelepules" && !placeName) return c.json({ error: "Add meg a kitelepülés helyszínét." }, 400);
  const existing = await c.env.DB.prepare("SELECT * FROM cash_closings WHERE unit_id = ? AND day = ? AND place = ? AND place_name = ?")
    .bind(a.unit.id, day, place, placeName)
    .first<CashRow>();
  if (existing) {
    if (!canSee(a, existing)) return c.json({ error: "Erre a napra már van zárás, amelyet más rögzített." }, 409);
    return c.json({ id: existing.id, existing: true });
  }
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO cash_closings (id, unit_id, day, place, place_name, cashier_id, vals, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      a.unit.id,
      day,
      place,
      placeName,
      a.user.id,
      JSON.stringify({ nyito: float }),
      a.user.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "cash_closing", entityId: id, newValue: { day, place, placeName } }),
  ]);
  return c.json({ id }, 201);
});

cash.get("/export.xlsx", async (c) => {
  const a = c.get("actor");
  if (!canSeeAll(a) && !canRecord(a)) return c.json({ error: "Nincs jogosultságod." }, 403);
  const q = c.req.query();
  if (!DAY.test(q.from ?? "") || !DAY.test(q.to ?? "") || q.from! > q.to!) return c.json({ error: "Adj meg érvényes időszakot." }, 400);
  const where = ["c.unit_id = ?", "c.day BETWEEN ? AND ?"];
  const args: unknown[] = [a.unit.id, q.from, q.to];
  if (!canSeeAll(a)) {
    where.push("(c.created_by = ? OR c.cashier_id = ?)");
    args.push(a.user.id, a.user.id);
  }
  const rows = (await c.env.DB.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY c.day, c.place, c.place_name`).bind(...args).all<Named>()).results;
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  const head: Cell[] = [
    "Nap",
    "Hely",
    "Állapot",
    "Pultos",
    ...CASH_FIELDS.map((f) => f.label),
    "Kártya-különbözet",
    "Elvárt készpénz",
    "Fiók tartalma (címletjegyzék)",
    "Készpénz-különbözet",
    "Forgalom-ellenőrzés",
    "Borítékba (széfbe)",
    ...DENOMS.map((d) => `${d} Ft (db)`),
    "Megjegyzés",
    "Rögzítette",
    "Lezárta",
    "Lezárva",
    "Javítások száma",
  ];
  const data = rows.map((r) => {
    const d = dto(r, float, a);
    const s = d.summary;
    return [
      d.day,
      d.placeLabel,
      d.status === "lezart" ? "lezárva" : "piszkozat",
      d.cashierName,
      ...CASH_FIELDS.map((f) => d.vals[f.key] ?? null),
      s.cardDiff,
      s.expectedCash,
      s.counted,
      s.cashDiff,
      s.turnoverDiff,
      s.envelope,
      ...DENOMS.map((x) => d.denoms[String(x)] ?? 0),
      d.note,
      d.createdByName,
      d.closedByName,
      d.closedAt ? localParts(new Date(d.closedAt), a.unit.timezone).day + " " + localParts(new Date(d.closedAt), a.unit.timezone).time : null,
      d.version - 1,
    ] as Cell[];
  });
  const ids = rows.map((r) => r.id);
  const log = ids.length
    ? (
        await c.env.DB.prepare(
          `SELECT l.at, l.entity_id, l.action, l.field, l.old_value, l.new_value, l.reason, u.display_name AS user_name
           FROM change_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.entity = 'cash_closing' AND l.entity_id IN (${ids.map(() => "?").join(",")}) ORDER BY l.at`,
        )
          .bind(...ids)
          .all<{ at: string; entity_id: string; action: string; field: string | null; old_value: string | null; new_value: string | null; reason: string | null; user_name: string | null }>()
      ).results
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const t = (iso: string) => {
    const p = localParts(new Date(iso), a.unit.timezone);
    return `${p.day} ${p.time}`;
  };
  const book = xlsx([
    { name: "Kasszazárások", rows: [head, ...data], widths: [11, 18, 10, 18, ...CASH_FIELDS.map(() => 14), 14, 14, 16, 14, 14, 14, ...DENOMS.map(() => 9), 30, 18, 18, 16, 9] },
    {
      name: "Változásnapló",
      rows: [
        ["Időpont", "Nap", "Hely", "Ki", "Művelet", "Mező", "Régi érték", "Új érték", "Indoklás"],
        ...log.map((l) => {
          const r = byId.get(l.entity_id)!;
          return [t(l.at), r.day, r.place === "kitelepules" ? `Kitelepülés: ${r.place_name}` : "Bisztró", l.user_name, ACTION_LABEL[l.action] ?? l.action, l.field, cellVal(l.old_value), cellVal(l.new_value), l.reason] as Cell[];
        }),
      ],
      widths: [17, 11, 18, 18, 12, 26, 14, 14, 40],
    },
  ]);
  await c.env.DB.prepare("INSERT INTO change_log (unit_id, user_id, action, entity, entity_id, new_value) VALUES (?, ?, 'export', 'cash_closing', NULL, ?)")
    .bind(a.unit.id, a.user.id, JSON.stringify({ from: q.from, to: q.to }))
    .run();
  return new Response(book as unknown as BodyInit, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="kasszazarasok_${q.from}_${q.to}.xlsx"`,
      "cache-control": "no-store",
    },
  });
});

/** Változásnapló-érték az Excelbe: szám számként, az összefoglaló JSON olvasható szövegként. */
function cellVal(v: string | null): Cell {
  if (v === null || v === "null") return null;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v.startsWith("{")) {
    try {
      const o = JSON.parse(v) as Record<string, unknown>;
      if ("boritekba" in o) return `fiók ${huf(o.fiok as number)}, borítékba ${huf(o.boritekba as number)}, készpénz-különbözet ${huf(o.keszpenzKulonbozet as number)}, kártya-különbözet ${huf(o.kartyaKulonbozet as number)}`;
      if ("place" in o) return `${o.day}, ${o.place === "kitelepules" ? `kitelepülés: ${o.placeName}` : "Bisztró"}`;
    } catch {
      /* marad szövegként */
    }
  }
  return v;
}

const ACTION_LABEL: Record<string, string> = { create: "létrehozás", update: "mentés", close: "lezárás", correct: "javítás", export: "letöltés" };

cash.get("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare(`${SELECT} WHERE c.id = ? AND c.unit_id = ?`).bind(c.req.param("id"), a.unit.id).first<Named>();
  if (!r || !canSee(a, r)) return c.json({ error: "Nincs ilyen kasszazárás." }, 404);
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  const files = await attachmentsOf(c.env, "kassza", [r.id]);
  const log = (
    await c.env.DB.prepare(
      `SELECT l.at, l.action, l.field, l.old_value, l.new_value, l.reason, u.display_name AS user_name
       FROM change_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.entity = 'cash_closing' AND l.entity_id = ? ORDER BY l.at, l.id`,
    )
      .bind(r.id)
      .all<{ field: string | null; old_value: string | null; new_value: string | null }>()
  ).results;
  // A pultos mezőben azonosító áll: névre cseréljük.
  if (log.some((l) => l.field === "Pultos")) {
    const nm = new Map(
      (await c.env.DB.prepare("SELECT u.id, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.unit_id = ?").bind(a.unit.id).all<{ id: string; display_name: string }>()).results.map((u) => [u.id, u.display_name]),
    );
    for (const l of log)
      if (l.field === "Pultos") {
        l.old_value = (l.old_value && nm.get(l.old_value)) || l.old_value;
        l.new_value = (l.new_value && nm.get(l.new_value)) || l.new_value;
      }
  }
  // A nap kasszaátadásai pultosról pultosra (ki, mikor, mennyit számolt a fiókban).
  const handovers = (
    await c.env.DB.prepare(
      `SELECT h.id, h.status, h.created_at, h.counted, h.accepted_at, h.accept_counted, h.note, h.accept_note,
              fu.display_name AS from_name, tu.display_name AS to_name, au.display_name AS accepted_name
       FROM shift_handovers h LEFT JOIN users fu ON fu.id = h.from_user_id LEFT JOIN users tu ON tu.id = h.to_user_id LEFT JOIN users au ON au.id = h.accepted_by
       WHERE h.cash_closing_id = ? AND h.status != 'visszavont' ORDER BY h.created_at`,
    )
      .bind(r.id)
      .all()
  ).results;
  return c.json({ ...dto(r, float, a), attachments: files[r.id] ?? [], log, handovers });
});

interface SaveBody {
  vals: Record<string, unknown>;
  denoms: Record<string, unknown>;
  note: string;
  cashierId: string;
  attachments: { id: string; kind: string }[];
  reason: string;
}

async function applySave(c: { env: Env }, a: Actor, r: CashRow, b: Partial<SaveBody>, action: "update" | "correct", reason: string | null) {
  const { vals, invalid } = cleanVals(b.vals);
  const { denoms, invalid: inv2 } = cleanDenoms(b.denoms);
  if (invalid.length || inv2.length) return { error: `Hibás érték: ${[...invalid, ...inv2].join(", ")}.` };
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 2000) || null : r.note;
  let cashierId = r.cashier_id;
  if (typeof b.cashierId === "string" && b.cashierId && b.cashierId !== r.cashier_id) {
    const m = await c.env.DB.prepare("SELECT user_id FROM memberships WHERE unit_id = ? AND user_id = ?").bind(a.unit.id, b.cashierId).first();
    if (!m) return { error: "Nincs ilyen pultos." };
    cashierId = b.cashierId;
  }
  const before = { vals: json<Vals>(r.vals, {}), denoms: json<Denoms>(r.denoms, {}), note: r.note, cashierId: r.cashier_id };
  const changes = diffCash(before, { vals, denoms, note, cashierId });
  // Csatolmányok: a saját, még gazdátlan fájlok fajtával.
  const att = Array.isArray(b.attachments) ? b.attachments.filter((x) => x && typeof x.id === "string" && x.kind in ATT_KINDS).slice(0, 12) : [];
  const attStmts = await attachStmts(c.env, a, att.map((x) => x.id), "kassza", r.id);
  const kinds = { ...json<Record<string, string>>(r.att_kinds, {}) };
  for (const x of att) kinds[x.id] = x.kind;
  if (!changes.length && !attStmts.length) return { changes: 0, stmts: [] as D1PreparedStatement[], vals, denoms, note };
  const now = new Date().toISOString();
  const stmts = [
    c.env.DB.prepare(
      "UPDATE cash_closings SET vals = ?, denoms = ?, note = ?, cashier_id = ?, att_kinds = ?, updated_by = ?, updated_at = ?, version = version + ? WHERE id = ?",
    ).bind(JSON.stringify(vals), JSON.stringify(denoms), note, cashierId, JSON.stringify(kinds), a.user.id, now, action === "correct" ? 1 : 0, r.id),
    ...changes.map((ch) => changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action, entity: "cash_closing", entityId: r.id, field: ch.field, oldValue: ch.old, newValue: ch.new, reason })),
    ...attStmts,
    ...(attStmts.length
      ? [changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action, entity: "cash_closing", entityId: r.id, field: "Csatolmány", newValue: att.map((x) => ATT_KINDS[x.kind as keyof typeof ATT_KINDS]).join(", "), reason })]
      : []),
  ];
  return { changes: changes.length, stmts, vals, denoms, note };
}

/** Piszkozat mentése (mezőnként naplózva). */
cash.put("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM cash_closings WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<CashRow>();
  if (!r || !canSee(a, r)) return c.json({ error: "Nincs ilyen kasszazárás." }, 404);
  if (!canEdit(a, r)) return c.json({ error: "Ezt a zárást nem szerkesztheted." }, 403);
  if (r.status === "lezart") return c.json({ error: "A lezárt zárás csak indoklással javítható." }, 409);
  const res = await applySave(c, a, r, await readJson<SaveBody>(c), "update", null);
  if ("error" in res) return c.json({ error: res.error }, 400);
  if (res.stmts.length) await c.env.DB.batch(res.stmts);
  return c.json({ ok: true, changes: res.changes });
});

/** Lezárás: kötelező mezők, címletjegyzék; eltérésnél kötelező megjegyzés. */
cash.post("/:id/close", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM cash_closings WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<CashRow>();
  if (!r || !canSee(a, r)) return c.json({ error: "Nincs ilyen kasszazárás." }, 404);
  if (!canEdit(a, r)) return c.json({ error: "Ezt a zárást nem zárhatod le." }, 403);
  if (r.status === "lezart") return c.json({ error: "Már le van zárva." }, 409);
  const res = await applySave(c, a, r, await readJson<SaveBody>(c), "update", null);
  if ("error" in res) return c.json({ error: res.error }, 400);
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  const s = summarize(res.vals, res.denoms, float);
  if (s.missing.length) {
    if (res.stmts.length) await c.env.DB.batch(res.stmts);
    return c.json({ error: `Lezárás előtt töltsd ki: ${s.missing.join(", ")}.` }, 400);
  }
  if (s.hasDifference && !res.note) {
    if (res.stmts.length) await c.env.DB.batch(res.stmts);
    return c.json({ error: "Eltérés van: írd le megjegyzésben, mi lehet az oka.", needsNote: true }, 422);
  }
  const now = new Date().toISOString();
  await c.env.DB.batch([
    ...res.stmts,
    c.env.DB.prepare("UPDATE cash_closings SET status = 'lezart', closed_by = ?, closed_at = ? WHERE id = ? AND status = 'piszkozat'").bind(a.user.id, now, r.id),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "close",
      entity: "cash_closing",
      entityId: r.id,
      newValue: { kartyaKulonbozet: s.cardDiff, keszpenzKulonbozet: s.cashDiff, fiok: s.counted, boritekba: s.envelope },
    }),
  ]);
  return c.json({ ok: true, envelope: s.envelope, envelopeText: huf(s.envelope), float });
});

/** Javítás lezárás után: kötelező indoklás; minden módosított mező régi és új értéke a változásnaplóba kerül. */
cash.post("/:id/correct", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM cash_closings WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<CashRow>();
  if (!r || !canSee(a, r)) return c.json({ error: "Nincs ilyen kasszazárás." }, 404);
  if (!(a.isSuperadmin || r.created_by === a.user.id || (isAdmin(a) && canSeeAll(a)))) return c.json({ error: "Lezárt zárást a rögzítő vagy a szuperadmin javíthat." }, 403);
  if (r.status !== "lezart") return c.json({ error: "A piszkozatot egyszerűen mentsd." }, 409);
  const b = await readJson<SaveBody>(c);
  const reason = (b.reason ?? "").trim();
  if (!reason) return c.json({ error: "A javításhoz indoklás kell." }, 400);
  const res = await applySave(c, a, r, b, "correct", reason.slice(0, 500));
  if ("error" in res) return c.json({ error: res.error }, 400);
  if (!res.stmts.length) return c.json({ error: "Nincs változás." }, 400);
  const float = await setting<number>(c.env, a.unit.id, "kassza_valto", 50000);
  const s = summarize(res.vals, res.denoms, float);
  if (s.missing.length) return c.json({ error: `Hiányzik: ${s.missing.join(", ")}.` }, 400);
  if (s.hasDifference && !res.note) return c.json({ error: "Eltérés van: a megjegyzés kötelező.", needsNote: true }, 422);
  await c.env.DB.batch(res.stmts);
  return c.json({ ok: true, changes: res.changes });
});

/** A dolgozó mai zárása(i) a Mai teendőim kártyához. */
cash.get("/today/mine", async (c) => {
  const a = c.get("actor");
  if (!canRecord(a)) return c.json({ canRecord: false, items: [] });
  const today = localParts(new Date(), a.unit.timezone).day;
  const rows = (
    await c.env.DB.prepare("SELECT * FROM cash_closings WHERE unit_id = ? AND day = ? ORDER BY place, place_name").bind(a.unit.id, today).all<CashRow>()
  ).results.filter((r) => canSee(a, r));
  return c.json({ canRecord: true, today, items: rows.map((r) => ({ id: r.id, place: r.place, placeName: r.place_name, status: r.status })) });
});
