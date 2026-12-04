-- Naptár-feliratkozás (Ákos kérése, 2026-12-03): dolgozónként titkos iCal-link, amivel a beosztott műszakok
-- a telefonos vagy Google-naptárba kerülnek. A link csak olvas; új link kérésekor a régi megszűnik. Csak új tábla.
CREATE TABLE calendar_feeds (
  token       TEXT PRIMARY KEY,               -- véletlen, 32 bájt hex
  user_id     TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at  TEXT,
  last_used_at TEXT
);
CREATE INDEX calendar_feeds_user ON calendar_feeds(user_id);
