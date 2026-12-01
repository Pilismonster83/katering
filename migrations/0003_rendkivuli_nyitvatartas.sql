-- Rendkívüli nyitvatartás: egy egyébként zárt (vagy eltérő idejű) napon nyitva vagyunk, pl. hétfői rendezvény.
-- Ezen a napon a megadott idő szerint elvártak a napi rögzítések (nyitási és zárási mérés stb.).
CREATE TABLE unit_extra_openings (
  unit_id    TEXT NOT NULL REFERENCES units(id),
  day        TEXT NOT NULL,                        -- YYYY-MM-DD (helyi)
  open_time  TEXT NOT NULL,                        -- HH:MM
  close_time TEXT NOT NULL,                        -- HH:MM (éjfél utánra is eshet)
  reason     TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (unit_id, day)
);
