-- Alap: felhasználók, munkamenetek, belépési kísérletek, napló (audit).

CREATE TABLE users (
  id            TEXT PRIMARY KEY,                 -- UUID
  display_name  TEXT NOT NULL,
  -- Belépési mód: 'm365' (Microsoft-fiók) vagy 'password' (felhasználónév + jelszó)
  auth_method   TEXT NOT NULL CHECK (auth_method IN ('m365', 'password')),
  email         TEXT UNIQUE COLLATE NOCASE,       -- m365 esetén kötelező
  entra_oid     TEXT UNIQUE,                      -- Entra objektumazonosító, első belépéskor töltjük
  username      TEXT UNIQUE COLLATE NOCASE,       -- password esetén kötelező
  password_hash TEXT,                             -- pbkdf2$sha256$iter$salt$hash
  must_change_password INTEGER NOT NULL DEFAULT 0,
  -- Szerepkör az eljárásrend 3. fejezete szerint
  role          TEXT NOT NULL CHECK (role IN (
                  'admin', 'haccp_felelos', 'konyhafelelos', 'sushi_felelos',
                  'muszakvezeto', 'dolgozo')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (auth_method <> 'm365' OR email IS NOT NULL),
  CHECK (auth_method <> 'password' OR (username IS NOT NULL AND password_hash IS NOT NULL))
);

CREATE TABLE sessions (
  id_hash     TEXT PRIMARY KEY,                   -- a süti értékének SHA-256 hash-e
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT NOT NULL,
  user_agent  TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Sikertelen jelszavas belépések, a zároláshoz (brute force ellen)
CREATE TABLE login_failures (
  username    TEXT NOT NULL COLLATE NOCASE,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX login_failures_user ON login_failures(username, at);

-- Változásnapló: ki, mikor, mit módosított (hatósági ellenőrzéshez is)
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id     TEXT REFERENCES users(id),
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   TEXT,
  details     TEXT                                -- JSON
);
CREATE INDEX audit_log_entity ON audit_log(entity, entity_id);
