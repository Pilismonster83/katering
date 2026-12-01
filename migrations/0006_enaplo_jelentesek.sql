-- 3. ütem: e-napló (üzenőfal, láttamozás, teendők) és nem megfelelőségi / incidensjelentés fényképpel.
-- Bejegyzés és jelentés nem törölhető (5. fejezet 1. szabály): a bejegyzés visszavonható, a lezárt jelentés kiegészíthető.

-- Fényképek és okmányok: a fájl az R2-ben, itt a metaadat. Feltöltéskor még nincs gazdája; a bejegyzés vagy
-- jelentés mentésekor kapcsoljuk hozzá (csak a feltöltő a saját, gazdátlan fájlját).
CREATE TABLE attachments (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  owner_type    TEXT CHECK (owner_type IN ('naplo', 'jelentes', 'jelentes_kieg')),
  owner_id      TEXT,
  r2_key        TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX attachments_owner ON attachments(owner_type, owner_id);

CREATE TABLE journal_posts (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  author_id        TEXT NOT NULL REFERENCES users(id),
  text             TEXT NOT NULL,
  tag              TEXT NOT NULL CHECK (tag IN ('atadas', 'keszlet', 'karbantartas', 'vendeg', 'esemeny', 'egyeb')),
  audience         TEXT NOT NULL CHECK (audience IN ('mindenki', 'pult', 'konyha', 'vezeto')),
  source_type      TEXT,                     -- 'jelentes': incidens- vagy nem megfelelőségi jelentésből
  source_id        TEXT,
  pinned_by        TEXT REFERENCES users(id),
  pinned_until     TEXT,                     -- helyi nap (ÉÉÉÉ-HH-NN), eddig marad felül
  retracted_at     TEXT,
  task_assignee    TEXT REFERENCES users(id),
  task_due         TEXT,                     -- helyi nap
  task_by          TEXT REFERENCES users(id),
  task_done_at     TEXT,
  task_done_by     TEXT REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX journal_posts_unit ON journal_posts(unit_id, created_at);
CREATE INDEX journal_posts_task ON journal_posts(task_assignee, task_done_at);

CREATE TABLE journal_comments (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES journal_posts(id),
  author_id   TEXT NOT NULL REFERENCES users(id),
  text        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX journal_comments_post ON journal_comments(post_id, created_at);

-- Láttamozás: ki és mikor látta (később a termékkártyák és a beosztás is ide kerülhet).
CREATE TABLE journal_seen (
  post_id   TEXT NOT NULL REFERENCES journal_posts(id),
  user_id   TEXT NOT NULL REFERENCES users(id),
  seen_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE incident_reports (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  kind             TEXT NOT NULL CHECK (kind IN ('nem_megfeleloseg', 'incidens')),
  subtype          TEXT NOT NULL,
  occurred_at      TEXT NOT NULL,
  backdated        INTEGER NOT NULL DEFAULT 0, -- „utólag rögzítve” (5. fejezet 2. szabály)
  location         TEXT,
  description      TEXT NOT NULL,
  witnesses        TEXT,
  immediate_action TEXT,
  damage_estimate  REAL,
  fields           TEXT NOT NULL DEFAULT '{}', -- fajtánkénti mezők (JSON)
  created_by       TEXT NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  status           TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'lezart')),
  cause            TEXT,
  measure          TEXT,
  responsible_id   TEXT REFERENCES users(id),
  due_date         TEXT,
  closed_by        TEXT REFERENCES users(id),
  closed_at        TEXT,
  notify_status    TEXT                        -- az ügyvezetőnek küldött e-mail állapota (dolgozói baleset)
);
CREATE INDEX incident_reports_unit ON incident_reports(unit_id, status, occurred_at);

-- Lezárás után a jelentés nem módosítható, csak kiegészíthető.
CREATE TABLE incident_additions (
  id          TEXT PRIMARY KEY,
  report_id   TEXT NOT NULL REFERENCES incident_reports(id),
  author_id   TEXT NOT NULL REFERENCES users(id),
  text        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX incident_additions_report ON incident_additions(report_id, created_at);
