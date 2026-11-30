-- Katering – alap adatmodell (1. ütem). A specifikáció 6. fejezete szerint.
-- Időpontok: UTC ISO-8601 szövegként; a helyi (Europe/Budapest) napot a kód számolja.

-- Egység (telephely). Minden adat egységhez tartozik.
CREATE TABLE units (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  company       TEXT,
  address       TEXT,
  felir         TEXT,
  timezone      TEXT NOT NULL DEFAULT 'Europe/Budapest',
  -- Nyitvatartás: {"1":null,"2":null,"3":["12:00","23:00"],...} (1 = hétfő … 7 = vasárnap)
  opening_hours TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Rendkívüli zárva tartás: ezen a napon nincs elvárt rögzítés.
CREATE TABLE unit_closures (
  unit_id    TEXT NOT NULL REFERENCES units(id),
  day        TEXT NOT NULL,                        -- YYYY-MM-DD (helyi)
  reason     TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (unit_id, day)
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  auth_method   TEXT NOT NULL CHECK (auth_method IN ('m365', 'password')),
  email         TEXT UNIQUE COLLATE NOCASE,
  entra_oid     TEXT UNIQUE,
  username      TEXT UNIQUE COLLATE NOCASE,
  password_hash TEXT,                              -- NULL: az admin még nem adott ki jelszót
  must_change_password INTEGER NOT NULL DEFAULT 1,
  is_superadmin INTEGER NOT NULL DEFAULT 0,
  -- Foglalkoztatás formája (tájékoztató): alkalmazott / efo / diak
  employment    TEXT CHECK (employment IN ('alkalmazott', 'efo', 'diak')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (auth_method <> 'm365' OR email IS NOT NULL),
  CHECK (auth_method <> 'password' OR username IS NOT NULL)
);

-- Tagság egy egységben: munkaszerepek, kiegészítő jogok, vezetői szerep.
CREATE TABLE memberships (
  user_id     TEXT NOT NULL REFERENCES users(id),
  unit_id     TEXT NOT NULL REFERENCES units(id),
  -- Vezetői szerep az egységben: admin (üzletvezető, HACCP-felelős) vagy konyvelo
  leader_role TEXT CHECK (leader_role IN ('admin', 'konyvelo')),
  work_roles  TEXT NOT NULL DEFAULT '[]',          -- JSON: ["pultos","szakacs"]
  perms       TEXT NOT NULL DEFAULT '[]',          -- JSON: kiegészítő jogok
  PRIMARY KEY (user_id, unit_id)
);

-- Munkamenet: 30 napos, használatkor megújuló, visszavonható.
CREATE TABLE sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  revoked_by   TEXT,
  user_agent   TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_failures (
  username TEXT NOT NULL COLLATE NOCASE,
  at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX login_failures_user ON login_failures(username, at);

-- Beállítások egységenként (kulcs → JSON érték)
CREATE TABLE settings (
  unit_id    TEXT NOT NULL REFERENCES units(id),
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (unit_id, key)
);

-- Változásnapló: ki, mikor, mit, melyik mezőt, miről mire, indoklással.
CREATE TABLE change_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unit_id   TEXT,
  user_id   TEXT,
  action    TEXT NOT NULL,                         -- pl. create, update, login, revoke
  entity    TEXT NOT NULL,
  entity_id TEXT,
  field     TEXT,
  old_value TEXT,
  new_value TEXT,
  reason    TEXT
);
CREATE INDEX change_log_entity ON change_log(entity, entity_id);
CREATE INDEX change_log_unit_at ON change_log(unit_id, at);

-- Műszak: a belépéstől független, a kiszolgálón él.
CREATE TABLE shifts (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  roles       TEXT NOT NULL,                       -- JSON: ["pultos"] / ["szakacs"] / mindkettő
  started_at  TEXT NOT NULL,
  closed_at   TEXT,
  -- nyitott / lezart / utolag_lezart / vezeto_zarta
  status      TEXT NOT NULL DEFAULT 'nyitott'
              CHECK (status IN ('nyitott', 'lezart', 'utolag_lezart', 'vezeto_zarta')),
  close_note  TEXT,                                -- indoklás el nem végzett feladatnál / utólagos lezárásnál
  closed_by   TEXT
);
CREATE INDEX shifts_user_open ON shifts(user_id, status);
CREATE INDEX shifts_unit_started ON shifts(unit_id, started_at);

CREATE TABLE shift_role_changes (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  roles    TEXT NOT NULL
);

-- Félbehagyott űrlap (piszkozat) a kiszolgálón.
CREATE TABLE drafts (
  user_id    TEXT NOT NULL REFERENCES users(id),
  form_key   TEXT NOT NULL,
  shift_id   TEXT,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, form_key)
);

-- Hűtő- és fagyasztóberendezés (mérési pont).
CREATE TABLE equipment (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  code        TEXT NOT NULL,                       -- H1, F1 …
  kind        TEXT NOT NULL CHECK (kind IN ('huto', 'fagyaszto')),
  area        TEXT NOT NULL CHECK (area IN ('konyha', 'pult')),  -- melyik munkaszerep méri
  location    TEXT,
  name        TEXT,
  contents    TEXT,
  min_c       REAL,
  max_c       REAL,
  -- E fölött a termék selejt (hűtő: 10 °C, hal: 5 °C); NULL: nincs külön küszöb
  discard_above_c REAL,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (unit_id, code)
);

-- Mérés (kézi vagy később szenzoros). Nem törölhető, nem írható felül:
-- javítás új sor, a corrects_id az eredetire mutat, indoklással.
CREATE TABLE measurements (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  equipment_id  TEXT NOT NULL REFERENCES equipment(id),
  value_c       REAL NOT NULL,
  measured_at   TEXT NOT NULL,                     -- az esemény ideje (utólagos rögzítésnél a megadott idő)
  recorded_at   TEXT NOT NULL,                     -- a kiszolgáló órája a beérkezéskor
  late          INTEGER NOT NULL DEFAULT 0,        -- "utólag rögzítve"
  slot          TEXT NOT NULL CHECK (slot IN ('nyitas', 'zaras', 'ujrameres', 'egyeb')),
  source        TEXT NOT NULL DEFAULT 'kezi' CHECK (source IN ('kezi', 'szenzor')),
  user_id       TEXT REFERENCES users(id),
  shift_id      TEXT REFERENCES shifts(id),
  -- A mérés idején érvényes határértékek (a törzsadat későbbi módosítása nem írja át)
  min_c         REAL,
  max_c         REAL,
  discard_above_c REAL,
  status        TEXT NOT NULL CHECK (status IN ('megfelelo', 'elteres', 'selejt')),
  action_taken  TEXT,                              -- kötelező, ha nem megfelelő
  recheck_due_at TEXT,                             -- 5–10 °C: újramérés esedékessége
  corrects_id   TEXT REFERENCES measurements(id),
  correction_reason TEXT,
  client_id     TEXT UNIQUE                        -- offline újraküldésnél ne duplikálódjon
);
CREATE INDEX measurements_unit_time ON measurements(unit_id, measured_at);
CREATE INDEX measurements_equipment ON measurements(equipment_id, measured_at);

-- Eltérés- és intézkedésnapló (M11)
CREATE TABLE deviations (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  source_type      TEXT NOT NULL CHECK (source_type IN ('meres', 'kezi')),
  source_id        TEXT,
  occurred_at      TEXT NOT NULL,
  title            TEXT NOT NULL,
  description      TEXT,
  location         TEXT,
  product          TEXT,
  immediate_action TEXT,
  reported_by      TEXT REFERENCES users(id),
  cause            TEXT,
  prevention       TEXT,
  status           TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'lezart')),
  closed_by        TEXT REFERENCES users(id),
  closed_at        TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX deviations_unit_status ON deviations(unit_id, status, occurred_at);
