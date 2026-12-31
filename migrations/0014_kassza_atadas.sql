-- Műszakváltáskor a kassza átadása a következő pultosnak (Ákos kérése, 2026-12-01).
-- A kimenő pultos átszámolja a fiókot, és átadja; a bejövő a saját telefonján átveszi: a napi zárólap (piszkozat)
-- adataival együtt az övé lesz, és ha még nincs műszakja, pultosként elindul. Csak új tábla.
CREATE TABLE shift_handovers (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  from_shift_id    TEXT NOT NULL REFERENCES shifts(id),
  from_user_id     TEXT NOT NULL REFERENCES users(id),
  to_user_id       TEXT REFERENCES users(id),          -- NULL: bármelyik pultos átveheti
  cash_closing_id  TEXT REFERENCES cash_closings(id),  -- a napi zárólap (Bisztró), amelyet átvesz
  denoms           TEXT NOT NULL DEFAULT '{}',          -- a kimenő pultos számolása átadáskor
  counted          INTEGER NOT NULL DEFAULT 0,
  note             TEXT,
  open_tasks       TEXT NOT NULL DEFAULT '[]',          -- átadáskor el nem végzett pulti feladatok
  status           TEXT NOT NULL DEFAULT 'var' CHECK (status IN ('var', 'atvett', 'visszavont')),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  accepted_by      TEXT REFERENCES users(id),
  accepted_at      TEXT,
  to_shift_id      TEXT REFERENCES shifts(id),
  accept_denoms    TEXT,                                -- a bejövő számolása, ha eltér
  accept_counted   INTEGER,
  accept_note      TEXT
);
CREATE INDEX shift_handovers_unit ON shift_handovers(unit_id, status, created_at);
