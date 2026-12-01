-- 6. ütem: kasszazárás (specifikáció 4.13). A papír zárólap első oldalának megfelelője, a Bisztróra vagy egy kitelepülésre.
-- Lezárásig piszkozat (minden mentés mezőnként naplózva); lezárás után csak indoklással javítható, a régi érték a
-- változásnaplóban látható marad. A source mező későbbi saját kasszaprogramhoz: onnan érkező adat 'kassza' forrással.
CREATE TABLE cash_closings (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  day           TEXT NOT NULL,                                   -- helyi nap (ÉÉÉÉ-HH-NN)
  place         TEXT NOT NULL CHECK (place IN ('bisztro', 'kitelepules')),
  place_name    TEXT NOT NULL DEFAULT '',                        -- kitelepülésnél a helyszín vagy rendezvény neve
  status        TEXT NOT NULL DEFAULT 'piszkozat' CHECK (status IN ('piszkozat', 'lezart')),
  source        TEXT NOT NULL DEFAULT 'kezi',
  cashier_id    TEXT REFERENCES users(id),                       -- (fő)pultos
  vals          TEXT NOT NULL DEFAULT '{}',                      -- JSON: forgalmi, kártya- és készpénzadatok (Ft)
  denoms        TEXT NOT NULL DEFAULT '{}',                      -- JSON: címletjegyzék, címlet → darab
  att_kinds     TEXT NOT NULL DEFAULT '{}',                      -- JSON: csatolmány-azonosító → fajta
  note          TEXT,
  version       INTEGER NOT NULL DEFAULT 1,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by    TEXT REFERENCES users(id),
  updated_at    TEXT,
  closed_by     TEXT REFERENCES users(id),
  closed_at     TEXT,
  UNIQUE (unit_id, day, place, place_name)
);
CREATE INDEX cash_closings_unit_day ON cash_closings(unit_id, day);

-- A csatolmány gazdája ezentúl bármi lehet (a fajtát a program ellenőrzi), így új gazdához nem kell újraépíteni a táblát.
CREATE TABLE attachments_new (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  owner_type    TEXT,
  owner_id      TEXT,
  r2_key        TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  name          TEXT
);
INSERT INTO attachments_new SELECT id, unit_id, owner_type, owner_id, r2_key, content_type, size, created_by, created_at, name FROM attachments;
DROP TABLE attachments;
ALTER TABLE attachments_new RENAME TO attachments;
CREATE INDEX attachments_owner ON attachments(owner_type, owner_id);
