-- Beosztás (Ákos kérése, 2026-12-03): a dolgozó a havi naptárban jelöli, melyik nap milyen idősávban vállal munkát;
-- az admin visszaigazolja (beosztja) vagy jelzi, hogy nem kell. A pultosok jó része EFO-s vagy iskolaszövetkezeti,
-- ezért a beosztás a vállalásokból indul. Csak új tábla.
CREATE TABLE shift_offers (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  day           TEXT NOT NULL,                  -- YYYY-MM-DD
  from_time     TEXT NOT NULL,                  -- HH:MM
  to_time       TEXT NOT NULL,                  -- HH:MM (ha korábbi, másnapra nyúlik)
  role          TEXT CHECK (role IN ('pultos', 'szakacs')), -- NULL: bármelyik saját szerepében
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'ajanlott' CHECK (status IN ('ajanlott', 'visszaigazolva', 'elutasitva', 'visszavonva')),
  slot_id       TEXT REFERENCES roster_slots(id),
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT
);
CREATE INDEX shift_offers_unit_day ON shift_offers(unit_id, day);
CREATE INDEX shift_offers_user ON shift_offers(user_id, day);
