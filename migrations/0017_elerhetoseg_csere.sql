-- 11. ütem (szenzoros adatfogadás nélkül, Ákos döntése): elérhetőség, szabadság és cserekérés a beosztásban (4.6 „Későbbre”),
-- további egységek felvétele. Csak új táblák.

-- Mikor NEM ér rá a dolgozó: egy adott napon vagy hetente ismétlődve (1 = hétfő … 7 = vasárnap), egész nap vagy időablakban.
CREATE TABLE availability (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  day         TEXT,                           -- YYYY-MM-DD, vagy NULL, ha heti ismétlődő
  weekday     INTEGER CHECK (weekday BETWEEN 1 AND 7),
  from_time   TEXT,                           -- HH:MM; NULL: egész nap
  to_time     TEXT,
  note        TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((day IS NULL) <> (weekday IS NULL))
);
CREATE INDEX availability_user ON availability(unit_id, user_id);

-- Szabadságkérés: a vezető jóváhagyja vagy elutasítja.
CREATE TABLE leave_requests (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  from_day      TEXT NOT NULL,
  to_day        TEXT NOT NULL,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'kert' CHECK (status IN ('kert', 'jovahagyva', 'elutasitva', 'visszavonva')),
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX leave_requests_unit ON leave_requests(unit_id, status, from_day);

-- Cserekérés: a dolgozó átadja a közzétett műszakját (bárkinek vagy egy kollégának), vagy elcseréli egy kolléga műszakjára.
-- A kolléga elfogadja, a vezető jóváhagyja; ekkor módosul a beosztás.
CREATE TABLE swap_requests (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  slot_id       TEXT NOT NULL REFERENCES roster_slots(id),
  from_user     TEXT NOT NULL REFERENCES users(id),
  to_user       TEXT REFERENCES users(id),    -- NULL: bárki átveheti, akinek megvan a szerepe
  to_slot_id    TEXT REFERENCES roster_slots(id), -- csere esetén a kolléga műszakja
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'elfogadva', 'jovahagyva', 'elutasitva', 'visszavonva', 'lejart')),
  accepted_by   TEXT REFERENCES users(id),
  accepted_at   TEXT,
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX swap_requests_unit ON swap_requests(unit_id, status);
