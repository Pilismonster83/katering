// Jogszabályfigyelő (Ákos kérése, 2026-12-04, az MTB ONE jogszabályfigyelőjének mintájára): a bisztróra vonatkozó
// jogszabályok hatályos változata a Nemzeti Jogszabálytárban. Naponta ellenőrizzük (cron), új hatályos változatnál
// és új várható módosításnál az admin értesítést kap. Admin (és szuperadmin) kezeli.
import { Hono } from "hono";
import type { AppEnv, Env, UnitRow } from "../types";
import { readJson, requireAdmin } from "../context";
import { changeStmt } from "../changelog";
import { admins, notify } from "../notify";
import { localParts } from "../time";
import {
  DOMAINS,
  FILTERS,
  KINDS,
  NJT,
  PRIORITIES,
  applyCheck,
  dueForCheck,
  flags,
  huDate,
  njtDocId,
  parseVersions,
  type FilterKey,
  type WatchState,
} from "../regwatch";

export const regwatchApi = new Hono<AppEnv>();
regwatchApi.use("*", requireAdmin);

export interface RegRow extends WatchState {
  id: string;
  unit_id: string;
  domain: string;
  short_title: string;
  title: string | null;
  kind: string;
  url: string | null;
  doc_id: string | null;
  activities: string | null;
  priority: string;
  note: string | null;
  active: number;
  acked_at: string | null;
  acked_by: string | null;
  register_date: string | null;
  last_checked: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string | null;
}

const PRIO_ORDER: Record<string, number> = { kiemelt: 0, fontos: 1, normal: 2 };

function view(r: RegRow) {
  return {
    id: r.id,
    domain: r.domain,
    shortTitle: r.short_title,
    title: r.title,
    kind: r.kind,
    kindLabel: KINDS[r.kind] ?? r.kind,
    url: r.url,
    docId: r.doc_id,
    activities: r.activities,
    priority: r.priority,
    priorityLabel: PRIORITIES[r.priority] ?? r.priority,
    note: r.note,
    active: !!r.active,
    hataly: r.hataly,
    hatalyPrev: r.hataly_prev,
    nextDate: r.next_date,
    nextUndated: !!r.next_undated,
    changedAt: r.changed_at,
    ackedAt: r.acked_at,
    registerDate: r.register_date,
    lastChecked: r.last_checked,
    lastError: r.last_error,
    flags: flags(r),
  };
}

regwatchApi.get("/", async (c) => {
  const a = c.get("actor");
  const rows = (await c.env.DB.prepare("SELECT * FROM reg_watch WHERE unit_id = ?").bind(a.unit.id).all<RegRow>()).results;
  const list = rows
    .map(view)
    .sort(
      (x, y) =>
        Number(y.active) - Number(x.active) ||
        DOMAINS.indexOf(x.domain as (typeof DOMAINS)[number]) - DOMAINS.indexOf(y.domain as (typeof DOMAINS)[number]) ||
        (PRIO_ORDER[x.priority] ?? 9) - (PRIO_ORDER[y.priority] ?? 9) ||
        x.shortTitle.localeCompare(y.shortTitle, "hu"),
    );
  const active = list.filter((x) => x.active);
  const count = (k: FilterKey) => active.filter((x) => x.flags[FILTERS[k]]).length;
  const lastChecked = active.reduce<string | null>((m, x) => (x.lastChecked && (!m || x.lastChecked > m) ? x.lastChecked : m), null);
  return c.json({
    rows: list,
    stats: { total: active.length, valtozott: count("valtozott"), atvezetendo: count("atvezetendo"), varhato: count("varhato"), kezi: count("kezi"), hiba: count("hiba") },
    lastChecked,
    domains: DOMAINS,
    kinds: KINDS,
    priorities: PRIORITIES,
  });
});

regwatchApi.get("/:id", async (c) => {
  const a = c.get("actor");
  const r = await c.env.DB.prepare("SELECT * FROM reg_watch WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<RegRow>();
  if (!r) return c.json({ error: "Nincs ilyen jogszabály a figyelőben." }, 404);
  const events = (
    await c.env.DB.prepare(
      `SELECT e.kind, e.from_value, e.to_value, e.created_at, u.display_name AS user_name
       FROM reg_watch_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.reg_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100`,
    )
      .bind(r.id)
      .all<{ kind: string; from_value: string | null; to_value: string | null; created_at: string; user_name: string | null }>()
  ).results;
  return c.json({ row: view(r), events, domains: DOMAINS, kinds: KINDS, priorities: PRIORITIES });
});

interface SaveBody {
  domain: string;
  shortTitle: string;
  title: string;
  kind: string;
  url: string;
  activities: string;
  priority: string;
  note: string;
  active: boolean;
}

function clean(b: Partial<SaveBody>) {
  const s = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const url = s(b.url, 500);
  if (url && !/^https:\/\//i.test(url)) return { error: "A link https:// kezdetű legyen (njt.jog.gov.hu vagy EUR-Lex)." } as const;
  const shortTitle = s(b.shortTitle, 200);
  if (!shortTitle) return { error: "Add meg a jogszabály számát (pl. 68/2007. (VII. 26.) FVM–EüM–SZMM együttes rendelet)." } as const;
  return {
    value: {
      domain: (DOMAINS as readonly string[]).includes(b.domain ?? "") ? b.domain! : "Egyéb",
      short_title: shortTitle,
      title: s(b.title, 500) || null,
      kind: b.kind && b.kind in KINDS ? b.kind : "egyeb",
      url: url || null,
      doc_id: njtDocId(url),
      activities: s(b.activities, 500) || null,
      priority: b.priority && b.priority in PRIORITIES ? b.priority : "fontos",
      note: s(b.note, 2000) || null,
      active: b.active === false ? 0 : 1,
    },
  } as const;
}

regwatchApi.post("/", async (c) => {
  const a = c.get("actor");
  const r = clean(await readJson<SaveBody>(c));
  if ("error" in r) return c.json({ error: r.error }, 400);
  const v = r.value;
  if (v.url?.includes("njt.jog.gov.hu") && !v.doc_id) return c.json({ error: "Ebből az njt-linkből nem olvasható ki a jogszabály azonosítója (pl. …/jogszabaly/2007-68-20-82)." }, 400);
  if (v.doc_id) {
    const dup = await c.env.DB.prepare("SELECT id FROM reg_watch WHERE unit_id = ? AND doc_id = ?").bind(a.unit.id, v.doc_id).first();
    if (dup) return c.json({ error: "Ez a jogszabály már szerepel a figyelőben." }, 409);
  }
  const id = "rw-" + crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, note, active, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, a.unit.id, v.domain, v.short_title, v.title, v.kind, v.url, v.doc_id, v.activities, v.priority, v.note, v.active, now, a.user.id),
    c.env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, to_value, user_id) VALUES (?, 'felvetel', ?, ?)").bind(id, v.short_title, a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "letrehozas", entity: "jogszabalyfigyelo", entityId: id, newValue: v }),
  ]);
  // Az első ellenőrzés rögtön: kitölti a hatályos változatot (ez még nem „változás”).
  let checked: string | null = null;
  if (v.doc_id) checked = await checkOne(c.env, a.unit, id).catch((e) => String(e?.message ?? e));
  return c.json({ id, checked }, 201);
});

regwatchApi.put("/:id", async (c) => {
  const a = c.get("actor");
  const old = await c.env.DB.prepare("SELECT * FROM reg_watch WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<RegRow>();
  if (!old) return c.json({ error: "Nincs ilyen jogszabály a figyelőben." }, 404);
  const r = clean(await readJson<SaveBody>(c));
  if ("error" in r) return c.json({ error: r.error }, 400);
  const v = r.value;
  if (v.url?.includes("njt.jog.gov.hu") && !v.doc_id) return c.json({ error: "Ebből az njt-linkből nem olvasható ki a jogszabály azonosítója." }, 400);
  const docChanged = v.doc_id !== old.doc_id;
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE reg_watch SET domain = ?, short_title = ?, title = ?, kind = ?, url = ?, doc_id = ?, activities = ?, priority = ?, note = ?, active = ?,
         ${docChanged ? "hataly = NULL, hataly_prev = NULL, version_no = NULL, next_date = NULL, next_undated = 0, changed_at = NULL, last_checked = NULL, last_error = NULL," : ""}
         updated_at = ?, updated_by = ? WHERE id = ?`,
    ).bind(v.domain, v.short_title, v.title, v.kind, v.url, v.doc_id, v.activities, v.priority, v.note, v.active, now, a.user.id, old.id),
    c.env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, to_value, user_id) VALUES (?, 'modositas', ?, ?)").bind(old.id, v.active ? "adatok" : "figyelés kikapcsolva", a.user.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "modositas", entity: "jogszabalyfigyelo", entityId: old.id, oldValue: { short_title: old.short_title, url: old.url, active: old.active }, newValue: v }),
  ]);
  if (docChanged && v.doc_id && v.active) await checkOne(c.env, a.unit, old.id).catch(() => null);
  return c.json({ ok: true });
});

/** Tudomásulvétel: seen = láttam; register = átvezettük az eljárásrendbe (a nyilvántartási dátum a hatályos változat). */
regwatchApi.post("/:id/ack", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ action: "seen" | "register" }>(c);
  const r = await c.env.DB.prepare("SELECT * FROM reg_watch WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<RegRow>();
  if (!r) return c.json({ error: "Nincs ilyen jogszabály a figyelőben." }, 404);
  const now = new Date().toISOString();
  if (b.action === "register") {
    if (!r.hataly) return c.json({ error: "Még nincs ismert hatályos változat (az ellenőrzés még nem futott le)." }, 400);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE reg_watch SET register_date = ?, acked_at = ?, acked_by = ? WHERE id = ?").bind(r.hataly, now, a.user.id, r.id),
      c.env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, from_value, to_value, user_id) VALUES (?, 'atvezetve', ?, ?, ?)").bind(r.id, r.register_date, r.hataly, a.user.id),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "atvezetve", entity: "jogszabalyfigyelo", entityId: r.id, field: "register_date", oldValue: r.register_date, newValue: r.hataly }),
    ]);
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE reg_watch SET acked_at = ?, acked_by = ? WHERE id = ?").bind(now, a.user.id, r.id),
      c.env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, to_value, user_id) VALUES (?, 'tudomasul', ?, ?)").bind(r.id, r.hataly, a.user.id),
    ]);
  }
  return c.json({ ok: true });
});

/** Kézi ellenőrzés most: egy jogszabály, vagy (id nélkül) az összes automatikusan figyelt. */
regwatchApi.post("/check", async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ id: string }>(c);
  const ids = b.id
    ? [b.id]
    : (
        await c.env.DB.prepare("SELECT id FROM reg_watch WHERE unit_id = ? AND active = 1 AND doc_id IS NOT NULL ORDER BY last_checked LIMIT 40").bind(a.unit.id).all<{ id: string }>()
      ).results.map((r) => r.id);
  let ok = 0;
  const errors: string[] = [];
  for (const id of ids) {
    const err = await checkOne(c.env, a.unit, id).catch((e) => String(e?.message ?? e));
    if (err) errors.push(err);
    else ok++;
  }
  return c.json({ checked: ok, errors });
});

// ---------------- Ellenőrzés (njt) ----------------

async function fetchVersions(docId: string): Promise<unknown> {
  const res = await fetch(`${NJT}/ajax/collectAllDocumentVersion.json`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "x-requested-with": "XMLHttpRequest",
      accept: "application/json",
      "user-agent": "Katering-valtozasfigyelo/1.0",
    },
    body: `documentId=${encodeURIComponent(docId)}`,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`njt válasz: HTTP ${res.status}`);
  return res.json();
}

/** Egy jogszabály ellenőrzése. Hibánál a hibaüzenetet adja vissza (és rögzíti), sikernél null-t. */
export async function checkOne(env: Env, unit: UnitRow, id: string, now = new Date()): Promise<string | null> {
  const r = await env.DB.prepare("SELECT * FROM reg_watch WHERE id = ? AND unit_id = ?").bind(id, unit.id).first<RegRow>();
  if (!r || !r.doc_id) return null;
  const nowIso = now.toISOString();
  let parsed;
  try {
    parsed = parseVersions(await fetchVersions(r.doc_id), localParts(now, unit.timezone).day);
    if (!parsed) throw new Error("Az njt nem adott változatlistát (hibás azonosító?).");
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 300);
    const stmts = [env.DB.prepare("UPDATE reg_watch SET last_checked = ?, last_error = ? WHERE id = ?").bind(nowIso, msg, r.id)];
    if (!r.last_error) stmts.push(env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, to_value) VALUES (?, 'hiba', ?)").bind(r.id, msg));
    await env.DB.batch(stmts);
    return `${r.short_title}: ${msg}`;
  }
  const res = applyCheck(r, parsed, nowIso);
  const u = res.update;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE reg_watch SET hataly = ?, hataly_prev = ?, version_no = ?, next_date = ?, next_undated = ?, changed_at = ?, last_checked = ?, last_error = NULL WHERE id = ?`,
    ).bind(u.hataly, u.hataly_prev, u.version_no, u.next_date, u.next_undated, u.changed_at, u.last_checked, r.id),
    ...res.events.map((e) => env.DB.prepare("INSERT INTO reg_watch_events (reg_id, kind, from_value, to_value) VALUES (?, ?, ?, ?)").bind(r.id, e.kind, e.from, e.to)),
  ]);
  if (res.events.length) {
    const to = await admins(env, unit.id);
    await notify(
      env,
      unit.id,
      res.events.flatMap((e) =>
        to.map((userId) => ({
          userId,
          kind: "uzenet" as const,
          title: e.kind === "valtozas" ? `Jogszabályváltozás: ${r.short_title}` : `Várható módosítás: ${r.short_title}`,
          body:
            e.kind === "valtozas"
              ? `Új hatályos változat, hatályos ettől: ${huDate(e.to)} (előző: ${huDate(e.from)}). ${r.activities ? "Érinti: " + r.activities + ". " : ""}Nézd át, kell-e módosítani az eljárásrendet.`
              : `Kihirdetett módosítás, hatálybalépés: ${huDate(e.to)}. ${r.activities ? "Érinti: " + r.activities + "." : ""}`,
          link: `#/bo/jogszabalyfigyelo?id=${encodeURIComponent(r.id)}`,
          dedupeKey: `jogszabaly:${r.id}:${e.kind}:${e.to}`,
        })),
      ),
    );
  }
  return null;
}

/** Időzített futás: percenként legfeljebb 3 esedékes jogszabály (naponta egyszer mindegyik, 5 órától). */
export async function regwatchScheduled(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const hour = Number(localParts(now, unit.timezone).time.slice(0, 2));
  if (hour < 5) return 0;
  const rows = (
    await env.DB.prepare(
      "SELECT id, last_checked FROM reg_watch WHERE unit_id = ? AND active = 1 AND doc_id IS NOT NULL ORDER BY last_checked IS NOT NULL, last_checked LIMIT 10",
    )
      .bind(unit.id)
      .all<{ id: string; last_checked: string | null }>()
  ).results.filter((r) => dueForCheck(r.last_checked, now, hour));
  let n = 0;
  for (const r of rows.slice(0, 3)) {
    await checkOne(env, unit, r.id, now);
    n++;
  }
  return n;
}

