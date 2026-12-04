-- Árrés-figyelő (Ákos kérése, 2026-12-04): utolsó beszerzési egységár a ONE-ba rögzített beszállítói számlákból,
-- összevetve a menüárakkal. Első körben italok, szörpök, rágcsák. Csak új táblák.
--
-- A cikktörzs (sale_items + sale_item_prices) úgy készül, hogy a későbbi kasszamodul erre épüljön:
-- egy sor = egy eladható kiszerelés (pl. „Coca-Cola 0,25 l”, „Jägermeister 0,7 l üveg”), az ár dátummal érvényes,
-- a régi ár megmarad. A tudástár `dishes` tételéhez (allergén, termékkártya) dish_id köti.

CREATE TABLE sale_items (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  category      TEXT NOT NULL,                    -- udito, sor, bor, tomeny, szorp, kave_tea, ragcsa, egyeb
  menu_group    TEXT,                             -- a Fruit / itallap csoportja
  name          TEXT NOT NULL,
  sale_unit     TEXT,                             -- kiszerelés szövegesen: „0,25 l”, „0,7 l üveg”, „60 g”
  price         INTEGER,                          -- aktuális bruttó eladási ár (Ft); a sale_item_prices legutóbbi sora
  vat_rate      INTEGER NOT NULL DEFAULT 27,      -- helyben fogyasztás ÁFA-kulcsa (%)
  external_code TEXT,                             -- Fruit cikkszám / kód (importhoz)
  dish_id       TEXT REFERENCES dishes(id),
  source        TEXT NOT NULL DEFAULT 'kezi',     -- fruit, kezi, kassza
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT,
  updated_by    TEXT REFERENCES users(id)
);
CREATE INDEX sale_items_unit ON sale_items(unit_id, category, name);
CREATE UNIQUE INDEX sale_items_code ON sale_items(unit_id, external_code) WHERE external_code IS NOT NULL;

-- Árváltozások (a kassza és az árrés-figyelő is ebből követi a menü változásait)
CREATE TABLE sale_item_prices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     TEXT NOT NULL REFERENCES sale_items(id),
  price       INTEGER NOT NULL,
  valid_from  TEXT NOT NULL,                      -- YYYY-MM-DD
  source      TEXT NOT NULL,                      -- fruit, kezi, kassza
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by  TEXT REFERENCES users(id)
);
CREATE INDEX sale_item_prices_item ON sale_item_prices(item_id, valid_from);

-- Beszállítói számlatételek a ONE-ból (NAV-adat). Egy sor = egy számlasor; újraimportnál felülíródik.
CREATE TABLE purchase_lines (
  id              TEXT PRIMARY KEY,               -- cég|számlaszám|sor
  unit_id         TEXT NOT NULL REFERENCES units(id),
  company         TEXT NOT NULL,                  -- ONE cégkód (Kiskopár: PIL)
  supplier        TEXT NOT NULL,
  invoice_number  TEXT NOT NULL,
  issue_date      TEXT NOT NULL,
  line_no         INTEGER NOT NULL,
  product         TEXT NOT NULL,
  product_key     TEXT NOT NULL,                  -- normalizált név (párosítás kulcsa)
  ean             TEXT,
  quantity        REAL NOT NULL,
  unit            TEXT,
  net_unit_price  REAL NOT NULL,
  net_amount      REAL,
  vat_rate        REAL,
  is_deposit      INTEGER NOT NULL DEFAULT 0,
  is_discount     INTEGER NOT NULL DEFAULT 0,
  is_credit_note  INTEGER NOT NULL DEFAULT 0,
  imported_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX purchase_lines_key ON purchase_lines(unit_id, product_key, issue_date);
CREATE INDEX purchase_lines_date ON purchase_lines(unit_id, issue_date);

-- Párosítás: számlatétel (normalizált név) → eladási tétel, kiszereléssel. Egyszer kell megadni, utána megjegyzi.
-- sale_item_id NULL + ignored = 1: nem menütétel (pl. liszt), a párosítandók közül eltűnik.
CREATE TABLE purchase_links (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  product_key   TEXT NOT NULL,
  sale_item_id  TEXT REFERENCES sale_items(id),   -- egy számlatétel több menütételhez is tartozhat (hordó → 0,3 l és 0,5 l)
  pack_qty      REAL NOT NULL DEFAULT 1,          -- 1 beszerzési egységből hány eladási egység lesz (30 l hordó, 0,5 l → 60; 1 l palack, 0,7 l-es ár → 0,7)
  ignored       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by    TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX purchase_links_uniq ON purchase_links(unit_id, product_key, COALESCE(sale_item_id, ''));
CREATE INDEX purchase_links_item ON purchase_links(sale_item_id);

-- Színkódolás küszöbei (%-os árrés a nettó eladási árhoz képest), kategóriánként felülírható.
INSERT INTO settings (unit_id, key, value) SELECT id, 'arres_kuszob', '{"piros":45,"sarga":55}' FROM units
  WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'arres_kuszob');
INSERT INTO settings (unit_id, key, value) SELECT id, 'one_ceg', '"PIL"' FROM units WHERE id = 'kiskopar'
  AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'one_ceg');
