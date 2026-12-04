-- Készletgazdálkodás és standolás (Ákos kérése, 2026-12-04; az iBar mintájára).
--
-- Alapelv: minden eladott tétel (sale_items, a Fruit/kassza cikktörzse) egy RECEPT szerint fogyaszt készletcikket.
--   • ital, rágcsa: egysoros recept (Jägermeister 4 cl → 40 ml Jägermeister; Coca-Cola 0,25 → 250 ml / 1 üveg)
--   • koktél, étel: többsoros receptúra (Mojito → 4 cl rum, 2 cl szirup, 10 g menta…)
-- A készletcikk alapegysége ml, g vagy db; a kiszerelés (pack_size) egy teli tároló (üveg, hordó, zacskó) tartalma.
-- Nyitott üveg standolása mérleggel: maradék = (mért tömeg − üres tömeg) / (teli tömeg − üres tömeg) × kiszerelés.
--
-- Elméleti készlet egy raktárhelyen = előző standolás + bevételezés ± áttárolás − eladás × recept − selejt ± korrekció.
-- Eltérés = standolt − elméleti; értéke az utolsó beszerzési egységárral (ONE számlák).

CREATE TABLE stock_locations (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  name        TEXT NOT NULL,                      -- Pult, Raktár, Konyha, Pult hűtő…
  kind        TEXT NOT NULL DEFAULT 'raktar',     -- pult, raktar, konyha
  sort        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX stock_locations_unit ON stock_locations(unit_id, sort);

CREATE TABLE stock_items (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  name             TEXT NOT NULL,
  category         TEXT NOT NULL DEFAULT 'egyeb',   -- italok: udito, sor, bor, tomeny, szorp, kave_tea, ragcsa; alapanyag: hus, hal, tejtermek, zoldseg, szaraz, egyeb
  base_unit        TEXT NOT NULL DEFAULT 'db' CHECK (base_unit IN ('ml', 'g', 'db')),
  pack_size        REAL NOT NULL DEFAULT 1,         -- egy teli tároló tartalma alapegységben (0,7 l üveg = 700 ml; 30 l hordó = 30000 ml)
  pack_label       TEXT,                            -- üveg, hordó, doboz, zacskó, kg-os csomag
  count_open       INTEGER NOT NULL DEFAULT 0,      -- standoláskor nyitott tároló is számít (tömény, bor, szörp, hordó)
  tare_g           REAL,                            -- üres tároló tömege (g)
  full_g           REAL,                            -- teli tároló tömege (g)
  sale_location_id TEXT REFERENCES stock_locations(id),  -- honnan fogy az eladás (alapból a pult / konyha)
  receive_location_id TEXT REFERENCES stock_locations(id), -- hová érkezik a bevételezés (alapból a raktár)
  min_qty          REAL,                            -- minimum készlet alapegységben (rendelési figyelmeztetés)
  cost_override    REAL,                            -- kézi nettó egységár / alapegység, ha nincs számla
  note             TEXT,
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT,
  updated_by       TEXT REFERENCES users(id)
);
CREATE INDEX stock_items_unit ON stock_items(unit_id, category, name);

-- Gyári vonalkód (EAN-13, EAN-8, UPC) vagy saját QR; egy cikknek több kódja lehet (új címke, más kiszerelés).
CREATE TABLE stock_item_codes (
  unit_id     TEXT NOT NULL REFERENCES units(id),
  code        TEXT NOT NULL,
  item_id     TEXT NOT NULL REFERENCES stock_items(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by  TEXT REFERENCES users(id),
  PRIMARY KEY (unit_id, code)
);
CREATE INDEX stock_item_codes_item ON stock_item_codes(item_id);

-- Recept: egy eladási egység (sale_items) mennyi készletcikket fogyaszt (alapegységben).
CREATE TABLE recipe_lines (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_item_id   TEXT NOT NULL REFERENCES sale_items(id),
  stock_item_id  TEXT NOT NULL REFERENCES stock_items(id),
  qty            REAL NOT NULL,
  note           TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX recipe_lines_uniq ON recipe_lines(sale_item_id, stock_item_id);
CREATE INDEX recipe_lines_stock ON recipe_lines(stock_item_id);

-- Számlatétel (ONE, normalizált név) → készletcikk: 1 számlázott egység hány alapegység (24-es karton 0,25 → 6000 ml).
CREATE TABLE stock_purchase_links (
  unit_id        TEXT NOT NULL REFERENCES units(id),
  product_key    TEXT NOT NULL,
  stock_item_id  TEXT REFERENCES stock_items(id),
  factor         REAL NOT NULL DEFAULT 1,
  ignored        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by     TEXT REFERENCES users(id),
  PRIMARY KEY (unit_id, product_key)
);
CREATE INDEX stock_purchase_links_item ON stock_purchase_links(stock_item_id);

-- Készletmozgás (a standolások közti fizikai mozgások; az eladás nem ide kerül, hanem a recept szerint számoljuk).
CREATE TABLE stock_moves (
  id           TEXT PRIMARY KEY,
  unit_id      TEXT NOT NULL REFERENCES units(id),
  item_id      TEXT NOT NULL REFERENCES stock_items(id),
  location_id  TEXT NOT NULL REFERENCES stock_locations(id),
  day          TEXT NOT NULL,                     -- üzleti nap (YYYY-MM-DD)
  kind         TEXT NOT NULL CHECK (kind IN ('bevet', 'attarolas', 'selejt', 'korrekcio', 'szemelyzeti', 'reprezentacio')),
  qty          REAL NOT NULL,                     -- előjeles, alapegységben (+ be, − ki)
  ref_type     TEXT,                              -- purchase_line, scrap, kezi
  ref_id       TEXT,
  pair_id      TEXT,                              -- áttárolás párja (ugyanaz minden lábon)
  note         TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by   TEXT REFERENCES users(id)
);
CREATE INDEX stock_moves_item ON stock_moves(unit_id, item_id, location_id, day);
CREATE UNIQUE INDEX stock_moves_ref ON stock_moves(unit_id, ref_type, ref_id, item_id) WHERE ref_type = 'purchase_line';

-- Standolás (leltár): egy vagy több raktárhely számolása egy üzleti nap végi állapotra.
CREATE TABLE stock_counts (
  id           TEXT PRIMARY KEY,
  unit_id      TEXT NOT NULL REFERENCES units(id),
  day          TEXT NOT NULL,                     -- melyik üzleti nap végi állapot (zárás utáni / másnap nyitás előtti)
  kind         TEXT NOT NULL DEFAULT 'napi' CHECK (kind IN ('napi', 'heti', 'havi', 'nyito', 'reszleges')),
  locations    TEXT NOT NULL,                     -- JSON: a számolt raktárhelyek
  scope        TEXT,                              -- JSON: kategóriák (üres = minden készletcikk)
  status       TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'lezart', 'torolt')),
  note         TEXT,
  started_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_by   TEXT REFERENCES users(id),
  closed_at    TEXT,
  closed_by    TEXT REFERENCES users(id)
);
CREATE INDEX stock_counts_unit ON stock_counts(unit_id, day);

CREATE TABLE stock_count_lines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  count_id      TEXT NOT NULL REFERENCES stock_counts(id),
  item_id       TEXT NOT NULL REFERENCES stock_items(id),
  location_id   TEXT NOT NULL REFERENCES stock_locations(id),
  full_qty      REAL NOT NULL DEFAULT 0,          -- teli (bontatlan) tárolók száma
  open_weights  TEXT,                             -- JSON: nyitott tárolók mért tömege (g)
  open_parts    TEXT,                             -- JSON: nyitott tárolók becsült töltöttsége (0–1), ha nincs mérleg
  loose_qty     REAL NOT NULL DEFAULT 0,          -- laza mennyiség alapegységben (pl. 350 g sajt)
  qty           REAL NOT NULL,                    -- összesen alapegységben (kiszámolva)
  method        TEXT,                             -- vonalkod, kereses, lista
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by    TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX stock_count_lines_uniq ON stock_count_lines(count_id, item_id, location_id);

-- Eladások (amíg a Fruit fut: termékforgalmi kimutatás beillesztve; később a saját kasszából).
CREATE TABLE sales_imports (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  day_from    TEXT NOT NULL,
  day_to      TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'fruit',
  rows_total  INTEGER NOT NULL DEFAULT 0,
  rows_matched INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'aktiv' CHECK (status IN ('aktiv', 'torolt')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by  TEXT REFERENCES users(id)
);
CREATE INDEX sales_imports_unit ON sales_imports(unit_id, day_from, day_to);

CREATE TABLE sales_lines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  import_id     TEXT NOT NULL REFERENCES sales_imports(id),
  sale_item_id  TEXT REFERENCES sale_items(id),   -- NULL: nem sikerült párosítani (name alapján később javítható)
  name          TEXT NOT NULL,
  code          TEXT,
  qty           REAL NOT NULL,
  amount        REAL
);
CREATE INDEX sales_lines_import ON sales_lines(import_id);
CREATE INDEX sales_lines_item ON sales_lines(sale_item_id);

-- Induló raktárhelyek (Ákos, 2026-12-04): a pult és a raktár egy helyként számolódik („Bár”); a konyha később indul.
-- Külön raktár bármikor felvehető (Készlet → Beállítás), a mozgások és az eltérés helyenként működnek.
INSERT INTO stock_locations (id, unit_id, name, kind, sort) SELECT id || '~loc-bar', id, 'Bár (pult és raktár)', 'pult', 1 FROM units;
INSERT INTO stock_locations (id, unit_id, name, kind, sort) SELECT id || '~loc-konyha', id, 'Konyha', 'konyha', 2 FROM units;

-- Eltérés-küszöb (%): e fölött a standolás lezárásakor jelzés megy az adminnak.
INSERT INTO settings (unit_id, key, value) SELECT id, 'keszlet_elteres_kuszob', '{"pct":3,"ft":2000}' FROM units
  WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'keszlet_elteres_kuszob');
