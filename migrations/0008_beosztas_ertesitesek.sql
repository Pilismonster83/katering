-- 4. ütem: beosztás (4.6) és értesítések, vezetői üzenetek (4.5).

-- Műszakhely: egy nap, egy szerep, kezdés–vég (helyi idő; ha a vég korábbi, mint a kezdés, másnapra nyúlik).
CREATE TABLE roster_slots (
  id         TEXT PRIMARY KEY,
  unit_id    TEXT NOT NULL REFERENCES units(id),
  day        TEXT NOT NULL,                         -- YYYY-MM-DD (helyi)
  role       TEXT NOT NULL CHECK (role IN ('pultos', 'szakacs')),
  start_time TEXT NOT NULL,                         -- HH:MM
  end_time   TEXT NOT NULL,                         -- HH:MM
  user_id    TEXT REFERENCES users(id),             -- NULL: üres műszakhely
  note       TEXT,
  missed_alert_at TEXT,                             -- a vezető értesítést kapott a hiányzó kezdésről
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX roster_slots_day ON roster_slots(unit_id, day);
CREATE INDEX roster_slots_user ON roster_slots(user_id, day);

-- Hét közzététele (hétfői nappal azonosítva). A pillanatkép a közzétett állapot: ehhez mérjük a későbbi módosítást.
CREATE TABLE roster_weeks (
  unit_id      TEXT NOT NULL REFERENCES units(id),
  week_start   TEXT NOT NULL,                       -- hétfő, YYYY-MM-DD
  version      INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  published_by TEXT,
  snapshot     TEXT,                                -- JSON: a közzétett műszakhelyek
  PRIMARY KEY (unit_id, week_start)
);

-- Ki mit nyugtázott: a személyt érintő utolsó változás verziója és az általa nyugtázott verzió.
CREATE TABLE roster_week_users (
  unit_id         TEXT NOT NULL,
  week_start      TEXT NOT NULL,
  user_id         TEXT NOT NULL REFERENCES users(id),
  changed_version INTEGER NOT NULL,
  acked_version   INTEGER,
  acked_at        TEXT,
  PRIMARY KEY (unit_id, week_start, user_id)
);

-- Műszak: beosztás szerinti-e (beugrásnál jelölés, 4.6).
ALTER TABLE shifts ADD COLUMN roster_slot_id TEXT;
ALTER TABLE shifts ADD COLUMN unscheduled INTEGER NOT NULL DEFAULT 0;

-- Web push feliratkozás eszközönként.
CREATE TABLE push_subscriptions (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  endpoint      TEXT NOT NULL UNIQUE,
  user_agent    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_ok_at    TEXT,
  last_error    TEXT,
  last_error_at TEXT
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);

-- Vezetői üzenet (4.5): címzett-kör, nyugtázást kér-e, tartozik-e hozzá feladat.
CREATE TABLE messages (
  id           TEXT PRIMARY KEY,
  unit_id      TEXT NOT NULL REFERENCES units(id),
  sender_id    TEXT NOT NULL REFERENCES users(id),
  target_type  TEXT NOT NULL CHECK (target_type IN ('szemely', 'szerep', 'muszak', 'mindenki')),
  target_value TEXT,
  text         TEXT NOT NULL,
  needs_ack    INTEGER NOT NULL DEFAULT 0,
  task_text    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Értesítés személyenként. A tartalom csak az alkalmazásban olvasható; a push csak jelez.
CREATE TABLE notifications (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  kind          TEXT NOT NULL CHECK (kind IN ('feladat', 'uzenet', 'riasztas', 'beosztas', 'emlekezteto', 'hianyzo', 'tovabbitas', 'proba')),
  title         TEXT NOT NULL,
  body          TEXT,
  link          TEXT,                               -- a felületen megnyitandó cím (#/…)
  message_id    TEXT REFERENCES messages(id),
  source_id     TEXT,                               -- továbbításnál az eredeti értesítés
  dedupe_key    TEXT,                               -- ugyanarról egyszer
  needs_ack     INTEGER NOT NULL DEFAULT 0,
  has_task      INTEGER NOT NULL DEFAULT 0,
  escalate      INTEGER NOT NULL DEFAULT 0,         -- ismétlés és továbbítás, ha nem nyitják meg
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  pushed_at     TEXT,
  push_status   TEXT,                               -- elkuldve / nincs_eszkoz / hiba
  opened_at     TEXT,
  acked_at      TEXT,
  task_done_at  TEXT,
  repeated_at   TEXT,
  forwarded_at  TEXT
);
CREATE INDEX notifications_user ON notifications(user_id, opened_at);
CREATE INDEX notifications_escalate ON notifications(escalate, opened_at, created_at);
CREATE INDEX notifications_message ON notifications(message_id);
CREATE UNIQUE INDEX notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Kiszolgálóoldali titkok, amelyeket a program maga állít elő (pl. VAPID-kulcspár). A Beállítások lap nem mutatja.
CREATE TABLE app_secrets (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO settings (unit_id, key, value)
SELECT id, 'hianyzo_kezdes_perc', '15' FROM units WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'hianyzo_kezdes_perc');
