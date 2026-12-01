// Backoffice: Jogosultságok, Beállítások, törzsadatok, változásnapló, műszakok.
import { Hono } from "hono";
import type { AppEnv, EquipmentRow, MembershipRow, ShiftRow, UnitRow, UserRow } from "../types";
import {
  EMPLOYMENT_LABELS,
  LEADER_LABELS,
  LEADER_ROLES,
  PERMS,
  PERM_LABELS,
  WORK_ROLES,
  WORK_ROLE_LABELS,
  isAdmin,
  parseJsonArray,
} from "../types";
import { readJson, requireAdmin, requireLeader } from "../context";
import { changeStmt, diffStmts, logChange } from "../changelog";
import { hashPassword, passwordProblem } from "../auth/password";
import { revokeAllSessions } from "../auth/session";
import { equipmentDto } from "./fridge";
import { isUnclosed } from "../status";

export const admin = new Hono<AppEnv>();
admin.use("*", requireLeader);

admin.get("/meta", (c) =>
  c.json({
    workRoles: WORK_ROLES.map((id) => ({ id, label: WORK_ROLE_LABELS[id] })),
    perms: PERMS.map((id) => ({ id, label: PERM_LABELS[id] })),
    leaderRoles: [
      { id: "admin", label: LEADER_LABELS.admin },
      { id: "konyvelo", label: LEADER_LABELS.konyvelo },
    ],
    employment: Object.entries(EMPLOYMENT_LABELS).map(([id, label]) => ({ id, label })),
  }),
);

// ---------------- Jogosultságok (csak admin) ----------------

interface UserJoin extends UserRow {
  leader_role: MembershipRow["leader_role"];
  work_roles: string | null;
  perms: string | null;
  active_sessions: number;
}

function personDto(u: UserJoin) {
  return {
    id: u.id,
    displayName: u.display_name,
    authMethod: u.auth_method,
    email: u.email,
    username: u.username,
    hasPassword: !!u.password_hash,
    mustChangePassword: !!u.must_change_password,
    isSuperadmin: !!u.is_superadmin,
    leaderRole: u.leader_role,
    workRoles: parseJsonArray(u.work_roles, WORK_ROLES),
    perms: parseJsonArray(u.perms, PERMS),
    employment: u.employment,
    active: !!u.active,
    activeSessions: u.active_sessions,
  };
}

async function loadPerson(env: AppEnv["Bindings"], unitId: string, userId: string) {
  return env.DB.prepare(
    `SELECT u.*, m.leader_role, m.work_roles, m.perms,
       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions
     FROM users u JOIN memberships m ON m.user_id = u.id AND m.unit_id = ?
     WHERE u.id = ?`,
  )
    .bind(new Date().toISOString(), unitId, userId)
    .first<UserJoin>();
}

admin.get("/users", requireAdmin, async (c) => {
  const a = c.get("actor");
  const { results } = await c.env.DB.prepare(
    `SELECT u.*, m.leader_role, m.work_roles, m.perms,
       (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions
     FROM users u JOIN memberships m ON m.user_id = u.id AND m.unit_id = ?
     ORDER BY u.active DESC, u.is_superadmin DESC, m.leader_role IS NULL, u.display_name`,
  )
    .bind(new Date().toISOString(), a.unit.id)
    .all<UserJoin>();
  return c.json(results.map(personDto));
});

admin.post("/users", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ displayName: string; authMethod: "m365" | "password"; email: string; username: string }>(c);
  const name = (b.displayName ?? "").trim();
  if (!name) return c.json({ error: "A név kötelező." }, 400);
  const id = crypto.randomUUID();
  try {
    if (b.authMethod === "m365") {
      const email = (b.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: "Érvényes e-mail cím kell." }, 400);
      await c.env.DB.prepare("INSERT INTO users (id, display_name, auth_method, email, must_change_password) VALUES (?, ?, 'm365', ?, 0)")
        .bind(id, name, email)
        .run();
    } else if (b.authMethod === "password") {
      const username = (b.username ?? "").trim();
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) return c.json({ error: "Felhasználónév: 3–40 karakter, betű, szám, pont, kötőjel." }, 400);
      await c.env.DB.prepare("INSERT INTO users (id, display_name, auth_method, username) VALUES (?, ?, 'password', ?)").bind(id, name, username).run();
    } else {
      return c.json({ error: "Válassz belépési módot." }, 400);
    }
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Ez az e-mail cím vagy felhasználónév már foglalt." }, 409);
    throw e;
  }
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO memberships (user_id, unit_id) VALUES (?, ?)").bind(id, a.unit.id),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "user", entityId: id, newValue: { name, authMethod: b.authMethod } }),
  ]);
  return c.json(personDto((await loadPerson(c.env, a.unit.id, id))!), 201);
});

admin.patch("/users/:id", requireAdmin, async (c) => {
  const a = c.get("actor");
  const target = await loadPerson(c.env, a.unit.id, c.req.param("id"));
  if (!target) return c.json({ error: "Nincs ilyen személy ebben az egységben." }, 404);
  const b = await readJson<{
    displayName: string;
    workRoles: string[];
    perms: string[];
    leaderRole: string | null;
    employment: string | null;
    active: boolean;
  }>(c);

  // Admin jogot adni és elvenni csak a szuperadmin tud (2.1 pont); szuperadmint itt nem lehet módosítani.
  if (target.is_superadmin && !a.isSuperadmin) return c.json({ error: "A szuperadmint csak szuperadmin módosíthatja." }, 403);
  if (b.leaderRole !== undefined && b.leaderRole !== target.leader_role) {
    if (!a.isSuperadmin) return c.json({ error: "Vezetői szerepet csak a szuperadmin adhat vagy vehet el." }, 403);
    if (b.leaderRole !== null && !(LEADER_ROLES as readonly string[]).includes(b.leaderRole)) return c.json({ error: "Érvénytelen vezetői szerep." }, 400);
  }
  if (b.active === false && target.id === a.user.id) return c.json({ error: "Saját magadat nem tilthatod le." }, 400);
  if (b.employment !== undefined && b.employment !== null && !(b.employment in EMPLOYMENT_LABELS)) return c.json({ error: "Érvénytelen foglalkoztatási forma." }, 400);

  const userAfter: Record<string, unknown> = {};
  const memAfter: Record<string, unknown> = {};
  if (b.displayName !== undefined) {
    const n = b.displayName.trim();
    if (!n) return c.json({ error: "A név nem lehet üres." }, 400);
    userAfter.display_name = n;
  }
  if (b.employment !== undefined) userAfter.employment = b.employment;
  if (b.active !== undefined) userAfter.active = b.active ? 1 : 0;
  if (b.workRoles !== undefined) memAfter.work_roles = JSON.stringify(WORK_ROLES.filter((r) => b.workRoles!.includes(r)));
  if (b.perms !== undefined) memAfter.perms = JSON.stringify(PERMS.filter((p) => b.perms!.includes(p)));
  if (b.leaderRole !== undefined) memAfter.leader_role = b.leaderRole;

  const base = { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "user", entityId: target.id };
  const stmts: D1PreparedStatement[] = [];
  if (Object.keys(userAfter).length) {
    const cols = Object.keys(userAfter);
    stmts.push(
      c.env.DB.prepare(`UPDATE users SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(
        ...cols.map((k) => userAfter[k]),
        target.id,
      ),
    );
  }
  if (Object.keys(memAfter).length) {
    const cols = Object.keys(memAfter);
    stmts.push(
      c.env.DB.prepare(`UPDATE memberships SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE user_id = ? AND unit_id = ?`).bind(
        ...cols.map((k) => memAfter[k]),
        target.id,
        a.unit.id,
      ),
    );
  }
  if (!stmts.length) return c.json({ error: "Nincs módosítás." }, 400);
  stmts.push(...diffStmts(c.env, base, target as unknown as Record<string, unknown>, { ...userAfter, ...memAfter }));
  await c.env.DB.batch(stmts);
  if (b.active === false) await revokeAllSessions(c.env, target.id, a.user.id);
  return c.json(personDto((await loadPerson(c.env, a.unit.id, target.id))!));
});

/** Első jelszó kiadása / jelszó-visszaállítás: első belépéskor kötelező megváltoztatni. */
admin.post("/users/:id/password", requireAdmin, async (c) => {
  const a = c.get("actor");
  const target = await loadPerson(c.env, a.unit.id, c.req.param("id"));
  if (!target) return c.json({ error: "Nincs ilyen személy." }, 404);
  if (target.auth_method !== "password") return c.json({ error: "Microsoft-fióknak nincs itteni jelszava." }, 400);
  if (target.is_superadmin && !a.isSuperadmin) return c.json({ error: "Nincs jogosultságod." }, 403);
  const b = await readJson<{ password: string }>(c);
  const problem = passwordProblem(b.password ?? "");
  if (problem) return c.json({ error: problem }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(
      await hashPassword(b.password!),
      target.id,
    ),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: target.password_hash ? "password_reset" : "password_issued", entity: "user", entityId: target.id }),
  ]);
  await revokeAllSessions(c.env, target.id, a.user.id);
  return c.json({ ok: true });
});

/** Munkamenetek visszavonása (elveszett telefon, kilépő dolgozó). */
admin.post("/users/:id/revoke-sessions", requireAdmin, async (c) => {
  const a = c.get("actor");
  const target = await loadPerson(c.env, a.unit.id, c.req.param("id"));
  if (!target) return c.json({ error: "Nincs ilyen személy." }, 404);
  const n = await revokeAllSessions(c.env, target.id, a.user.id);
  await logChange(c.env, { unitId: a.unit.id, userId: a.user.id, action: "revoke_sessions", entity: "user", entityId: target.id, newValue: n });
  return c.json({ ok: true, revoked: n });
});

// ---------------- Beállítások (admin) ----------------

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;

const SETTING_KEYS: Record<string, (v: unknown) => boolean> = {
  ertesites_ismetles_perc: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 240,
  muszak_elotti_emlekezteto_orak: (v) => Array.isArray(v) && v.length <= 4 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 72),
  reakcioido_kimutatas: (v) => typeof v === "boolean",
  pultos_kezdes_perc_nyitas_elott: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 240,
  szakacs_kezdes_perc_nyitas_elott: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 240,
  hianyzo_kezdes_perc: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 240,
  irat_lejarat_nap: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365,
  kulonleges_ital_arkuszob: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000,
  kassza_valto: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000,
  ottfelejtett_muszak_ora_zaras_utan: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 24,
  selejt_jkv_cimzettek: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 10 && v.every((x) => typeof x === "string" && EMAIL.test(x)),
  selejt_jkv_felado: (v) => typeof v === "string" && EMAIL.test(v),
};

admin.get("/settings", requireAdmin, async (c) => {
  const a = c.get("actor");
  const { results } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE unit_id = ?").bind(a.unit.id).all<{ key: string; value: string }>();
  const closures = (
    await c.env.DB.prepare("SELECT day, reason FROM unit_closures WHERE unit_id = ? AND day >= date('now', '-30 day') ORDER BY day").bind(a.unit.id).all()
  ).results;
  return c.json({
    unit: { ...a.unit, opening_hours: JSON.parse(a.unit.opening_hours) },
    settings: Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.value)])),
    closures,
  });
});

admin.put("/settings", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown>>(c);
  const stmts: D1PreparedStatement[] = [];
  const old = Object.fromEntries(
    (await c.env.DB.prepare("SELECT key, value FROM settings WHERE unit_id = ?").bind(a.unit.id).all<{ key: string; value: string }>()).results.map((r) => [
      r.key,
      r.value,
    ]),
  );
  for (const [k, v] of Object.entries(b)) {
    const check = SETTING_KEYS[k];
    if (!check) return c.json({ error: `Ismeretlen beállítás: ${k}` }, 400);
    if (!check(v)) return c.json({ error: `Érvénytelen érték: ${k}` }, 400);
    const json = JSON.stringify(v);
    if (old[k] === json) continue;
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO settings (unit_id, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT (unit_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      ).bind(a.unit.id, k, json, a.user.id),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "setting", entityId: k, field: k, oldValue: old[k], newValue: json }),
    );
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true, changed: stmts.length / 2 });
});

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Egység adatai és nyitvatartás. */
admin.patch("/unit", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ name: string; company: string; address: string; felir: string; openingHours: Record<string, [string, string] | null> }>(c);
  const after: Record<string, unknown> = {};
  for (const k of ["name", "company", "address", "felir"] as const) if (b[k] !== undefined) after[k] = String(b[k]).trim() || null;
  if (after.name === null) return c.json({ error: "Az egység neve kötelező." }, 400);
  if (b.openingHours !== undefined) {
    const oh: Record<string, [string, string] | null> = {};
    for (let d = 1; d <= 7; d++) {
      const v = b.openingHours[String(d)];
      if (v === null || v === undefined) oh[String(d)] = null;
      else if (Array.isArray(v) && HHMM.test(v[0]) && HHMM.test(v[1])) oh[String(d)] = [v[0], v[1]];
      else return c.json({ error: "Hibás nyitvatartás (ÓÓ:PP)." }, 400);
    }
    after.opening_hours = JSON.stringify(oh);
  }
  const cols = Object.keys(after);
  if (!cols.length) return c.json({ error: "Nincs módosítás." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE units SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...cols.map((k) => after[k]), a.unit.id),
    ...diffStmts(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "unit", entityId: a.unit.id }, a.unit as unknown as Record<string, unknown>, after),
  ]);
  return c.json({ ok: true });
});

/** Rendkívüli zárva tartás: ezen a napon nincs elvárt rögzítés. */
admin.post("/closures", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ day: string; reason: string }>(c);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.day ?? "")) return c.json({ error: "Hibás dátum." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR REPLACE INTO unit_closures (unit_id, day, reason, created_by) VALUES (?, ?, ?, ?)").bind(a.unit.id, b.day, b.reason?.trim() || null, a.user.id),
    // Egy nap vagy rendkívül zárva, vagy rendkívül nyitva: a zárva tartás felülírja a rendkívüli nyitást.
    c.env.DB.prepare("DELETE FROM unit_extra_openings WHERE unit_id = ? AND day = ?").bind(a.unit.id, b.day),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "closure", entityId: b.day!, newValue: b.reason ?? null }),
  ]);
  return c.json({ ok: true });
});

admin.delete("/closures/:day", requireAdmin, async (c) => {
  const a = c.get("actor");
  const day = c.req.param("day");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM unit_closures WHERE unit_id = ? AND day = ?").bind(a.unit.id, day),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "closure", entityId: day }),
  ]);
  return c.json({ ok: true });
});

/** Rendkívüli nyitvatartás (pl. hétfői rendezvény): ezen a napon a megadott idő szerint elvártak a rögzítések. */
admin.get("/extra-openings", requireAdmin, async (c) => {
  const a = c.get("actor");
  const { results } = await c.env.DB.prepare(
    `SELECT e.day, e.open_time AS openTime, e.close_time AS closeTime, e.reason, u.display_name AS createdBy
     FROM unit_extra_openings e LEFT JOIN users u ON u.id = e.created_by
     WHERE e.unit_id = ? AND e.day >= date('now', '-7 day') ORDER BY e.day`,
  )
    .bind(a.unit.id)
    .all();
  return c.json(results);
});

admin.post("/extra-openings", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<{ day: string; openTime: string; closeTime: string; reason: string }>(c);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.day ?? "")) return c.json({ error: "Hibás dátum." }, 400);
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!hhmm.test(b.openTime ?? "") || !hhmm.test(b.closeTime ?? "")) return c.json({ error: "Add meg a nyitás és a zárás idejét (ÓÓ:PP)." }, 400);
  if (b.openTime === b.closeTime) return c.json({ error: "A nyitás és a zárás nem lehet ugyanaz." }, 400);
  const reason = b.reason?.trim() || null;
  if (!reason) return c.json({ error: "Írd be az okát (pl. rendezvény neve)." }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT OR REPLACE INTO unit_extra_openings (unit_id, day, open_time, close_time, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(a.unit.id, b.day, b.openTime, b.closeTime, reason, a.user.id),
    c.env.DB.prepare("DELETE FROM unit_closures WHERE unit_id = ? AND day = ?").bind(a.unit.id, b.day),
    changeStmt(c.env, {
      unitId: a.unit.id,
      userId: a.user.id,
      action: "create",
      entity: "extra_opening",
      entityId: b.day,
      newValue: { open: b.openTime, close: b.closeTime, reason },
    }),
  ]);
  return c.json({ ok: true }, 201);
});

admin.delete("/extra-openings/:day", requireAdmin, async (c) => {
  const a = c.get("actor");
  const day = c.req.param("day");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM unit_extra_openings WHERE unit_id = ? AND day = ?").bind(a.unit.id, day),
    changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "delete", entity: "extra_opening", entityId: day }),
  ]);
  return c.json({ ok: true });
});

// ---------------- Törzsadatok: berendezések (admin) ----------------

/** Új berendezés a lista végére kerül. */
async function nextSort(env: AppEnv["Bindings"], unitId: string): Promise<number> {
  const r = await env.DB.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM equipment WHERE unit_id = ?").bind(unitId).first<{ n: number }>();
  return r?.n ?? 1;
}

function parseEquipment(b: Record<string, unknown>, partial: boolean): { data?: Record<string, unknown>; error?: string } {
  const d: Record<string, unknown> = {};
  const str = (k: string, col: string, required = false) => {
    if (b[k] === undefined) {
      if (required && !partial) throw new Error(`Hiányzó mező: ${k}`);
      return;
    }
    const v = String(b[k] ?? "").trim();
    if (required && !v) throw new Error(`Hiányzó mező: ${k}`);
    d[col] = v || null;
  };
  const num = (k: string, col: string) => {
    if (b[k] === undefined) return;
    if (b[k] === null || b[k] === "") {
      d[col] = null;
      return;
    }
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < -50 || n > 60) throw new Error(`Hibás érték: ${k}`);
    d[col] = n;
  };
  try {
    str("code", "code", true);
    if (b.kind !== undefined) {
      if (b.kind !== "huto" && b.kind !== "fagyaszto") throw new Error("Típus: hűtő vagy fagyasztó.");
      d.kind = b.kind;
    } else if (!partial) throw new Error("Hiányzó mező: kind");
    if (b.area !== undefined) {
      if (b.area !== "konyha" && b.area !== "pult") throw new Error("Terület: konyha vagy pult.");
      d.area = b.area;
    } else if (!partial) throw new Error("Hiányzó mező: area");
    str("location", "location");
    str("name", "name");
    str("contents", "contents");
    num("minC", "min_c");
    num("maxC", "max_c");
    num("discardAboveC", "discard_above_c");
    if (b.active !== undefined) d.active = b.active ? 1 : 0;
    if (b.sort !== undefined) d.sort = Number(b.sort) || 0;
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (d.min_c !== undefined && d.max_c !== undefined && d.min_c !== null && d.max_c !== null && (d.min_c as number) > (d.max_c as number)) {
    return { error: "Az alsó határ nem lehet nagyobb a felsőnél." };
  }
  return { data: d };
}

admin.post("/equipment", requireAdmin, async (c) => {
  const a = c.get("actor");
  const { data, error } = parseEquipment(await readJson<Record<string, unknown>>(c), false);
  if (error) return c.json({ error }, 400);
  if (data!.sort === undefined) data!.sort = await nextSort(c.env, a.unit.id);
  const id = crypto.randomUUID();
  const cols = Object.keys(data!);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO equipment (id, unit_id, ${cols.join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})`).bind(
        id,
        a.unit.id,
        ...cols.map((k) => data![k]),
      ),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "equipment", entityId: id, newValue: data }),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Ez a jel már foglalt." }, 409);
    throw e;
  }
  const row = await c.env.DB.prepare("SELECT * FROM equipment WHERE id = ?").bind(id).first<EquipmentRow>();
  return c.json(equipmentDto(row!), 201);
});

/**
 * Kombinált (hűtő/fagyasztó) gép felvétele egy lépésben: két mérési pont jön létre,
 * a hűtőrész és a fagyasztórész saját jellel és határértékkel (mint a H4/F3 párnál).
 */
admin.post("/equipment/kombinalt", requireAdmin, async (c) => {
  const a = c.get("actor");
  const b = await readJson<Record<string, unknown>>(c);
  const common = { area: b.area, location: b.location, contents: b.contents, active: true };
  const name = String(b.name ?? "").trim();
  const h = (b.huto ?? {}) as Record<string, unknown>;
  const f = (b.fagyaszto ?? {}) as Record<string, unknown>;
  const hp = parseEquipment(
    { ...common, kind: "huto", code: h.code, name: name ? `${name} – hűtőrész` : "hűtőrész", minC: h.minC, maxC: h.maxC, discardAboveC: h.discardAboveC },
    false,
  );
  if (hp.error) return c.json({ error: `Hűtőrész: ${hp.error}` }, 400);
  const fp = parseEquipment(
    { ...common, kind: "fagyaszto", code: f.code, name: name ? `${name} – fagyasztórész` : "fagyasztórész", minC: null, maxC: f.maxC, discardAboveC: null },
    false,
  );
  if (fp.error) return c.json({ error: `Fagyasztórész: ${fp.error}` }, 400);
  if (String(hp.data!.code).toLowerCase() === String(fp.data!.code).toLowerCase()) return c.json({ error: "A két résznek különböző jel kell." }, 400);
  const sort = await nextSort(c.env, a.unit.id);
  hp.data!.sort = sort;
  fp.data!.sort = sort + 1;
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const stmts = [hp.data!, fp.data!].flatMap((data, i) => {
    const cols = Object.keys(data);
    return [
      c.env.DB.prepare(`INSERT INTO equipment (id, unit_id, ${cols.join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})`).bind(
        ids[i],
        a.unit.id,
        ...cols.map((k) => data[k]),
      ),
      changeStmt(c.env, { unitId: a.unit.id, userId: a.user.id, action: "create", entity: "equipment", entityId: ids[i], newValue: data }),
    ];
  });
  try {
    await c.env.DB.batch(stmts);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Valamelyik jel már foglalt." }, 409);
    throw e;
  }
  const rows = await c.env.DB.prepare("SELECT * FROM equipment WHERE id IN (?, ?)").bind(ids[0], ids[1]).all<EquipmentRow>();
  return c.json(rows.results.map(equipmentDto), 201);
});

/** Módosítás naplózva; a korábbi mérések megfelelőségét nem írja át (a mérés a saját határértékét őrzi). */
admin.patch("/equipment/:id", requireAdmin, async (c) => {
  const a = c.get("actor");
  const eq = await c.env.DB.prepare("SELECT * FROM equipment WHERE id = ? AND unit_id = ?").bind(c.req.param("id"), a.unit.id).first<EquipmentRow>();
  if (!eq) return c.json({ error: "Nincs ilyen berendezés." }, 404);
  const { data, error } = parseEquipment(await readJson<Record<string, unknown>>(c), true);
  if (error) return c.json({ error }, 400);
  const merged = { ...eq, ...data };
  if (merged.min_c !== null && merged.max_c !== null && merged.min_c > merged.max_c) return c.json({ error: "Az alsó határ nem lehet nagyobb a felsőnél." }, 400);
  const cols = Object.keys(data!);
  if (!cols.length) return c.json({ error: "Nincs módosítás." }, 400);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE equipment SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...cols.map((k) => data![k]), eq.id),
      ...diffStmts(c.env, { unitId: a.unit.id, userId: a.user.id, action: "update", entity: "equipment", entityId: eq.id }, eq as unknown as Record<string, unknown>, data!),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Ez a jel már foglalt." }, 409);
    throw e;
  }
  const row = await c.env.DB.prepare("SELECT * FROM equipment WHERE id = ?").bind(eq.id).first<EquipmentRow>();
  return c.json(equipmentDto(row!));
});

// ---------------- Változásnapló (admin) ----------------

admin.get("/changelog", requireAdmin, async (c) => {
  const a = c.get("actor");
  const q = c.req.query();
  const where = ["(l.unit_id = ? OR l.unit_id IS NULL)"];
  const args: unknown[] = [a.unit.id];
  if (q.entity) {
    where.push("l.entity = ?");
    args.push(q.entity);
  }
  if (q.entityId) {
    where.push("l.entity_id = ?");
    args.push(q.entityId);
  }
  if (q.from) {
    where.push("l.at >= ?");
    args.push(q.from);
  }
  if (q.to) {
    where.push("l.at < ?");
    args.push(q.to);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT l.*, u.display_name AS user_name FROM change_log l LEFT JOIN users u ON u.id = l.user_id
     WHERE ${where.join(" AND ")} ORDER BY l.id DESC LIMIT 500`,
  )
    .bind(...args)
    .all();
  return c.json(results);
});

// ---------------- Műszakok (vezető) ----------------

admin.get("/shifts", async (c) => {
  const a = c.get("actor");
  if (!isAdmin(a)) return c.json({ error: "Ehhez admin jog kell." }, 403);
  const q = c.req.query();
  const from = q.from ?? new Date(Date.now() - 7 * 86400_000).toISOString();
  const { results } = await c.env.DB.prepare(
    `SELECT s.*, u.display_name AS user_name, cb.display_name AS closed_by_name
     FROM shifts s JOIN users u ON u.id = s.user_id LEFT JOIN users cb ON cb.id = s.closed_by
     WHERE s.unit_id = ? AND (s.status = 'nyitott' OR s.started_at >= ?)
     ORDER BY s.started_at DESC LIMIT 300`,
  )
    .bind(a.unit.id, from)
    .all<ShiftRow & { user_name: string; closed_by_name: string | null }>();
  const out = [];
  for (const s of results) {
    out.push({ ...s, roles: parseJsonArray(s.roles, WORK_ROLES), unclosed: await isUnclosed(c.env, a.unit as UnitRow, s) });
  }
  return c.json(out);
});
