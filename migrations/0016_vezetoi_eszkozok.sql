-- 10. ütem: vezetői eszközök (specifikáció 4.4): műszak végi átnézés, havi belső ellenőrzőlista (eljárásrend 26.6),
-- oktatás és megismerési nyilatkozat (eljárásrend 25. fejezet, M13). A reakcióidő-kimutatás nem része (Ákos döntése). Csak új táblák.

-- Műszak végi átnézés: a műszakfelelős (vagy admin) területenként igazolja, hogy átnézte a napot.
CREATE TABLE day_reviews (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  day         TEXT NOT NULL,
  area        TEXT NOT NULL CHECK (area IN ('pult', 'konyha')),
  user_id     TEXT NOT NULL REFERENCES users(id),
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  note        TEXT,
  summary     TEXT NOT NULL DEFAULT '{}',     -- JSON: az átnézéskori állapot (kész/nyitott feladatok, eltérések, műszakok)
  UNIQUE (unit_id, day, area)
);

-- Havi belső ellenőrzőlista: a kérdések szövege a kitöltéssel együtt tárolódik (a lista később változhat).
CREATE TABLE monthly_checks (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  period      TEXT NOT NULL,                  -- ÉÉÉÉ-HH
  answers     TEXT NOT NULL DEFAULT '[]',     -- JSON: [{q, ok: true|false|null, note, deviationId}]
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'piszkozat' CHECK (status IN ('piszkozat', 'lezart')),
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT,
  closed_by   TEXT REFERENCES users(id),
  closed_at   TEXT,
  UNIQUE (unit_id, period)
);

-- Oktatás: alkalom (fajta, nap, téma, oktató) és résztvevők; a résztvevő a saját telefonján fogadja el
-- a megismerési nyilatkozatot (M13). Az elfogadott szöveg változata is tárolódik.
CREATE TABLE trainings (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  kind        TEXT NOT NULL,                  -- belepo, sushi, allergen, eves, rendkivuli
  day         TEXT NOT NULL,
  topic       TEXT NOT NULL,
  trainer     TEXT NOT NULL,
  note        TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX trainings_unit ON trainings(unit_id, day);
CREATE TABLE training_participants (
  training_id   TEXT NOT NULL REFERENCES trainings(id),
  user_id       TEXT NOT NULL REFERENCES users(id),
  accepted_at   TEXT,
  statement     TEXT,                         -- az elfogadott nyilatkozat változata
  PRIMARY KEY (training_id, user_id)
);
CREATE INDEX training_participants_user ON training_participants(user_id);
