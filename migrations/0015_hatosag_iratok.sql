-- 9. ütem: hatósági ellenőrzések és dokumentumtár (specifikáció 4.8). Csak új táblák.
-- Hatóságonként egy szerkeszthető lista: mit szoktak kérni, és melyik irat (fajta) vagy kimutatás (link) tartozik hozzá.
-- A lista kiinduló vázlat: a vezetőség a backoffice-ban pontosítja (könyvelő, munkajogász, élelmiszerbiztonsági szakértő).
CREATE TABLE authorities (
  id         TEXT PRIMARY KEY,
  unit_id    TEXT NOT NULL REFERENCES units(id),
  name       TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE authority_items (
  id           TEXT PRIMARY KEY,
  authority_id TEXT NOT NULL REFERENCES authorities(id),
  text         TEXT NOT NULL,
  link         TEXT,                     -- az alkalmazás egy kimutatása (pl. #/m/haccp)
  doc_kind     TEXT,                     -- a bemutatandó irat fajtája (céges vagy dolgozói)
  sort         INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX authority_items_auth ON authority_items(authority_id, sort);

-- Egy ellenőrzés: ki jött, mit kért, mit állapított meg; a határidős teendők külön sorok.
CREATE TABLE inspections (
  id             TEXT PRIMARY KEY,
  unit_id        TEXT NOT NULL REFERENCES units(id),
  authority_id   TEXT REFERENCES authorities(id),
  authority_name TEXT NOT NULL,           -- a rögzítéskori név (a hatóság később átnevezhető)
  inspector      TEXT NOT NULL,           -- az ellenőr neve
  inspector_doc  TEXT,                    -- igazolvány, megbízólevél száma
  started_at     TEXT NOT NULL,
  requested      TEXT,                    -- mit kértek
  findings       TEXT,                    -- megállapítások
  note           TEXT,
  status         TEXT NOT NULL DEFAULT 'nyitott' CHECK (status IN ('nyitott', 'lezart')),
  created_by     TEXT NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT,
  closed_by      TEXT REFERENCES users(id),
  closed_at      TEXT
);
CREATE INDEX inspections_unit ON inspections(unit_id, started_at);
CREATE TABLE inspection_tasks (
  id            TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id),
  text          TEXT NOT NULL,
  due_day       TEXT NOT NULL,
  owner_id      TEXT REFERENCES users(id),
  done_at       TEXT,
  done_by       TEXT REFERENCES users(id),
  done_note     TEXT,
  active        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX inspection_tasks_insp ON inspection_tasks(inspection_id);

-- Irat: céges (vezetők; „műszakban bemutatható” jelöléssel a műszakban lévő dolgozó is) vagy dolgozói
-- (csak a dolgozó maga, az ügyvezető és a könyvelő-bérszámfejtő). A fájlok a csatolmányok között: owner_type 'irat'.
CREATE TABLE documents (
  id             TEXT PRIMARY KEY,
  unit_id        TEXT NOT NULL REFERENCES units(id),
  scope          TEXT NOT NULL CHECK (scope IN ('ceges', 'dolgozoi')),
  owner_user_id  TEXT REFERENCES users(id),   -- dolgozói iratnál a dolgozó
  kind           TEXT NOT NULL,
  title          TEXT NOT NULL,
  valid_until    TEXT,                        -- érvényesség vége (nap)
  retain_until   TEXT,                        -- megőrzési idő: egyelőre üres (későbbi fejlesztés)
  authorities    TEXT NOT NULL DEFAULT '[]',  -- JSON: hatóság-azonosítók
  shift_visible  INTEGER NOT NULL DEFAULT 0,  -- „Műszakban bemutatható”
  note           TEXT,
  active         INTEGER NOT NULL DEFAULT 1,
  created_by     TEXT NOT NULL REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by     TEXT REFERENCES users(id),
  updated_at     TEXT
);
CREATE INDEX documents_unit ON documents(unit_id, scope, active);
CREATE INDEX documents_owner ON documents(owner_user_id);
-- Minden megnyitás, letöltés, nyomtatás, bemutatás naplózva (ki, mikor, melyik iratot).
CREATE TABLE document_access_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id  TEXT NOT NULL REFERENCES documents(id),
  user_id      TEXT NOT NULL REFERENCES users(id),
  action       TEXT NOT NULL,                 -- megnyitas, letoltes, nyomtatas, bemutatas
  file_id      TEXT,
  at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX document_access_doc ON document_access_log(document_id, at);

-- Induló hatósági listák (spec 4.8 táblázata) a Kiskopár Bisztróhoz.

INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-nav', 'kiskopar', 'NAV', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nav-1', 'auth-nav', 'Nyugtaadás és online pénztárgép, pénztárgépnapló', NULL, 'penztargep', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nav-2', 'auth-nav', 'A kasszában lévő készpénz egyezése (napi zárás, átadások)', '#/kassza', NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nav-3', 'auth-nav', 'A dolgozók bejelentése', NULL, 'bejelentes', 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nav-4', 'auth-nav', 'Italbeszerzési számlák, jövedéki termékek eredete', NULL, NULL, 4);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-nebih', 'kiskopar', 'NÉBIH / járási élelmiszerlánc-biztonsági osztály', 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-1', 'auth-nebih', 'FELIR-azonosító', NULL, 'felir', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-2', 'auth-nebih', 'HACCP eljárásrend', NULL, 'haccp', 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-3', 'auth-nebih', 'HACCP-naplók (hűtők, hőkezelés, lehűtés, áruátvétel…)', '#/m/haccp', NULL, 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-4', 'auth-nebih', 'Anyaghányad-nyilvántartás', NULL, NULL, 4);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-5', 'auth-nebih', 'Allergén-tájékoztatás', '#/m/tudas?t=allergen', NULL, 5);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-6', 'auth-nebih', 'Nyomonkövethetőség: számlák, címkék, áruátvétel', '#/m/haccp', NULL, 6);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-7', 'auth-nebih', 'Egészségügyi alkalmasság és nyilatkozatok', NULL, 'egeszsegugyi', 7);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-8', 'auth-nebih', 'Oktatás', NULL, 'oktatas', 8);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-9', 'auth-nebih', 'Kártevőirtás: szerződés és munkalapok', NULL, 'kartevoirtas', 9);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nebih-10', 'auth-nebih', 'Takarítás: takarítási napló', NULL, NULL, 10);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-rendorseg', 'kiskopar', 'Rendőrség', 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-rendorseg-1', 'auth-rendorseg', 'Személyazonosság, az eseményhez kapcsolódó adatok', '#/m/jelentesek', NULL, 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-rendorseg-2', 'auth-rendorseg', 'Fiatalkorúak alkoholkiszolgálása', NULL, NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-rendorseg-3', 'auth-rendorseg', 'Csendháborítás', NULL, NULL, 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-rendorseg-4', 'auth-rendorseg', 'Nyitvatartás betartása', NULL, 'mukodesi', 4);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-munkaugy', 'kiskopar', 'Foglalkoztatás-felügyelet (munkaügy, munkavédelem)', 4);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-munkaugy-1', 'auth-munkaugy', 'Munkaszerződések és bejelentések', NULL, 'munkaszerzodes', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-munkaugy-2', 'auth-munkaugy', 'Munkaidő-nyilvántartás, beosztás', '#/m/beosztas', NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-munkaugy-3', 'auth-munkaugy', 'Munkavédelmi oktatás, kockázatértékelés', NULL, 'munkavedelem', 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-munkaugy-4', 'auth-munkaugy', 'Orvosi alkalmasság', NULL, 'egeszsegugyi', 4);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-fogyved', 'kiskopar', 'Fogyasztóvédelem', 5);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-1', 'auth-fogyved', 'Árak feltüntetése, itallap és étlap', NULL, NULL, 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-2', 'auth-fogyved', 'Vásárlók könyve', NULL, NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-3', 'auth-fogyved', 'Nyitvatartás kiírása', NULL, NULL, 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-4', 'auth-fogyved', 'Tábla: 18 év alattiak nem szolgálhatók ki szeszes itallal', NULL, NULL, 4);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-5', 'auth-fogyved', 'Hitelesített űrmértékek', NULL, NULL, 5);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-fogyved-6', 'auth-fogyved', 'Panaszkezelés', '#/m/jelentesek', NULL, 6);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-nepeu', 'kiskopar', 'Népegészségügy', 6);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nepeu-1', 'auth-nepeu', 'Dohányzási tilalom jelölése', NULL, NULL, 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nepeu-2', 'auth-nepeu', 'Mosdók, ivóvíz', NULL, NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-nepeu-3', 'auth-nepeu', 'Vegyszerek biztonsági adatlapjai', NULL, 'biztonsagi_adatlap', 3);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-katved', 'kiskopar', 'Katasztrófavédelem', 7);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-katved-1', 'auth-katved', 'Tűzoltó készülékek felülvizsgálata', NULL, 'felulvizsgalat', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-katved-2', 'auth-katved', 'Menekülési útvonal', NULL, NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-katved-3', 'auth-katved', 'Tűzvédelmi szabályzat és oktatás', NULL, 'tuzvedelem', 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-katved-4', 'auth-katved', 'Befogadóképesség', NULL, NULL, 4);
INSERT INTO authorities (id, unit_id, name, sort) VALUES ('auth-jegyzo', 'kiskopar', 'Jegyző (kereskedelmi hatóság)', 8);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-jegyzo-1', 'auth-jegyzo', 'Működési bejelentés igazolása', NULL, 'mukodesi', 1);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-jegyzo-2', 'auth-jegyzo', 'Nyitvatartás', NULL, NULL, 2);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-jegyzo-3', 'auth-jegyzo', 'Zeneszolgáltatás, terasz', NULL, NULL, 3);
INSERT INTO authority_items (id, authority_id, text, link, doc_kind, sort) VALUES ('ai-jegyzo-4', 'auth-jegyzo', 'NTAK-adatszolgáltatás', NULL, NULL, 4);
INSERT INTO settings (unit_id, key, value) SELECT id, 'irat_lejarat_nap', '30' FROM units
  WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'irat_lejarat_nap');
