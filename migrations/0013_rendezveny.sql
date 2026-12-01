-- 8. ütem: rendezvény (4.10) és kitelepülés (4.11) – sablonok szakaszos listákkal, rendezvények adatlappal,
-- felelőssel és határidővel, leltárívvel, az ételekből felvett HACCP-teendőkkel és tapasztalatokkal.
-- Csak új táblák: a korábbi változat ugyanezen az adatbázison is fut.
CREATE TABLE event_templates (
  id          TEXT PRIMARY KEY,
  unit_id     TEXT NOT NULL REFERENCES units(id),
  kind        TEXT NOT NULL CHECK (kind IN ('rendezveny', 'kitelepules')),
  name        TEXT NOT NULL,
  jelleg      TEXT,                                -- pl. születésnap, céges vacsora, koncertest
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by  TEXT REFERENCES users(id),
  updated_at  TEXT
);

CREATE TABLE event_template_items (
  id          TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES event_templates(id),
  phase       TEXT NOT NULL,                       -- src/events.ts: EVENT_PHASES / OUTDOOR_PHASES
  kind        TEXT NOT NULL DEFAULT 'teendo' CHECK (kind IN ('teendo', 'termek', 'eszkoz')),
  text        TEXT NOT NULL,
  qty         REAL,                                -- leltárív: javasolt mennyiség
  unit        TEXT,
  price       INTEGER,                             -- termék eladási ára (Ft)
  food_only   INTEGER NOT NULL DEFAULT 0,          -- csak ha ételt is viszünk
  source      TEXT,                                -- honnan került be (pl. „Eljárásrend 2025, rev0”, „2026 · Majális”)
  notes       TEXT NOT NULL DEFAULT '[]',          -- a tételhez kapcsolt tanulságok [{text, source, at}]
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT REFERENCES users(id),
  updated_at  TEXT
);
CREATE INDEX event_template_items_tpl ON event_template_items(template_id, phase, sort);

CREATE TABLE events (
  id               TEXT PRIMARY KEY,
  unit_id          TEXT NOT NULL REFERENCES units(id),
  kind             TEXT NOT NULL CHECK (kind IN ('rendezveny', 'kitelepules')),
  parent_id        TEXT REFERENCES events(id),       -- rendezvényhez kapcsolt kitelepülés
  template_id      TEXT REFERENCES event_templates(id),
  name             TEXT NOT NULL,
  day              TEXT NOT NULL,                    -- YYYY-MM-DD (helyi)
  end_day          TEXT,
  start_time       TEXT,                             -- HH:MM
  end_time         TEXT,
  location_type    TEXT NOT NULL DEFAULT 'haz' CHECK (location_type IN ('haz', 'kitelepules')),
  location         TEXT,
  client_name      TEXT,
  client_contact   TEXT,
  headcount        INTEGER,
  jelleg           TEXT,
  offer            TEXT,                             -- étel- és italkínálat
  special_requests TEXT,                             -- allergia, diéta, egyéb kérés
  price            INTEGER,
  deposit          INTEGER,
  deposit_paid     INTEGER NOT NULL DEFAULT 0,
  owner_id         TEXT REFERENCES users(id),        -- felelős
  staff            TEXT NOT NULL DEFAULT '[]',       -- a rendezvényen dolgozók (JSON)
  with_food        INTEGER NOT NULL DEFAULT 0,       -- kitelepülés: ételt is viszünk
  status           TEXT NOT NULL DEFAULT 'tervezes' CHECK (status IN ('tervezes', 'lezart', 'lemondva')),
  lessons          TEXT,                             -- {jol, hianyzott, maskepp}
  closed_by        TEXT REFERENCES users(id),
  closed_at        TEXT,
  created_by       TEXT NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by       TEXT REFERENCES users(id),
  updated_at       TEXT
);
CREATE INDEX events_unit_day ON events(unit_id, day);

CREATE TABLE event_items (
  id               TEXT PRIMARY KEY,
  event_id         TEXT NOT NULL REFERENCES events(id),
  template_item_id TEXT REFERENCES event_template_items(id),
  phase            TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'teendo' CHECK (kind IN ('teendo', 'termek', 'eszkoz', 'haccp')),
  text             TEXT NOT NULL,
  owner_id         TEXT REFERENCES users(id),
  due_day          TEXT,
  done_at          TEXT,
  done_by          TEXT REFERENCES users(id),
  note             TEXT,
  qty_out          REAL,                             -- leltárív: kivitt
  qty_back         REAL,                             -- leltárív: visszahozott
  unit             TEXT,
  price            INTEGER,
  link             TEXT,                             -- HACCP-teendőnél az előre kitöltött napló
  auto_key         TEXT,                             -- az ételekből felvett teendő kulcsa
  custom           INTEGER NOT NULL DEFAULT 0,       -- egyedi (nem sablonból)
  active           INTEGER NOT NULL DEFAULT 1,
  sort             INTEGER NOT NULL DEFAULT 0,
  notified_at      TEXT,                             -- a lejárati értesítés ideje
  updated_by       TEXT REFERENCES users(id),
  updated_at       TEXT
);
CREATE INDEX event_items_event ON event_items(event_id, phase, sort);
CREATE INDEX event_items_due ON event_items(due_day, done_at);

CREATE TABLE event_meals (
  id        TEXT PRIMARY KEY,
  event_id  TEXT NOT NULL REFERENCES events(id),
  name      TEXT NOT NULL,
  portions  INTEGER,
  service   TEXT NOT NULL DEFAULT 'meleg' CHECK (service IN ('meleg', 'hideg', 'lehutott')),
  sort      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX event_meals_event ON event_meals(event_id);

INSERT INTO event_templates (id, unit_id, kind, name, jelleg, sort) VALUES ('tpl-rendezveny', 'kiskopar', 'rendezveny', 'Rendezvény – alapsablon', 'általános', 0);
INSERT INTO event_templates (id, unit_id, kind, name, jelleg, sort) VALUES ('tpl-kitelepules', 'kiskopar', 'kitelepules', 'Kitelepülés – Eljárásrend 2025, rev0', NULL, 1);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-001', 'tpl-rendezveny', 'egyeztetes', 'teendo', 'Igények felmérése: jelleg, létszám, étel- és italkínálat, különleges kérések (allergia, diéta)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 1);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-002', 'tpl-rendezveny', 'egyeztetes', 'teendo', 'Ár egyeztetése, árajánlat a megrendelőnek', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 2);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-003', 'tpl-rendezveny', 'egyeztetes', 'teendo', 'Időpont és terem lefoglalása', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 3);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-004', 'tpl-rendezveny', 'egyeztetes', 'teendo', 'Előleg bekérése, beérkezésének rögzítése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 4);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-005', 'tpl-rendezveny', 'het2_4', 'teendo', 'Menü véglegesítése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 5);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-006', 'tpl-rendezveny', 'het2_4', 'teendo', 'Allergének egyeztetése a menühöz (Tudástár → Allergének)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 6);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-007', 'tpl-rendezveny', 'het2_4', 'teendo', 'Személyzeti igény meghatározása', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 7);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-008', 'tpl-rendezveny', 'het2_4', 'teendo', 'Bérelendő eszközök listája és megrendelése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 8);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-009', 'tpl-rendezveny', 'het2_4', 'teendo', 'Engedélyek beszerzése, ha kellenek', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 9);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-010', 'tpl-rendezveny', 'het1', 'teendo', 'Végleges létszám a megrendelőtől', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 10);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-011', 'tpl-rendezveny', 'het1', 'teendo', 'Alapanyag-rendelés', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 11);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-012', 'tpl-rendezveny', 'het1', 'teendo', 'Beosztás a rendezvényre (Beosztás)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 12);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-013', 'tpl-rendezveny', 'het1', 'teendo', 'Ültetés, berendezés terve', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 13);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-014', 'tpl-rendezveny', 'het1', 'teendo', 'Zene, technika', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 14);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-015', 'tpl-rendezveny', 'nap2_3', 'teendo', 'Áruátvétel (HACCP-napló: Áruátvétel)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 15);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-016', 'tpl-rendezveny', 'nap2_3', 'teendo', 'Előkészíthető tételek elkészítése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 16);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-017', 'tpl-rendezveny', 'nap2_3', 'teendo', 'Italkészlet ellenőrzése, rendelés', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 17);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-018', 'tpl-rendezveny', 'nap2_3', 'teendo', 'Dekoráció', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 18);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-019', 'tpl-rendezveny', 'nap2_3', 'teendo', 'Visszaigazolás a megrendelőtől', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 19);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-020', 'tpl-rendezveny', 'elozo', 'teendo', 'Előkészítés', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 20);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-021', 'tpl-rendezveny', 'elozo', 'teendo', 'Hűtőkapacitás ellenőrzése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 21);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-022', 'tpl-rendezveny', 'elozo', 'teendo', 'Eszközök, terítés előkészítése', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 22);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-023', 'tpl-rendezveny', 'elozo', 'teendo', 'A napi forgatókönyv átbeszélése a személyzettel', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 23);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-024', 'tpl-rendezveny', 'aznap', 'teendo', 'Forgatókönyv szerinti teendők', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 24);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-025', 'tpl-rendezveny', 'aznap', 'teendo', 'HACCP: az ételekből felvett teendők (melegen tartás félóránként, ételminta 29 adag fölött)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 25);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-026', 'tpl-rendezveny', 'utana', 'teendo', 'Elszámolás a megrendelővel (végösszeg, előleg beszámítása)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 26);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-027', 'tpl-rendezveny', 'utana', 'teendo', 'Visszapakolás, takarítás', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 27);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-028', 'tpl-rendezveny', 'utana', 'teendo', 'Tapasztalatok rögzítése (a lezárásnál kötelező)', NULL, NULL, NULL, 0, 'Specifikáció 4.10 (kiinduló sablon)', 28);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-029', 'tpl-kitelepules', 'megallapodas', 'teendo', 'A tárgyévi rendezvények számbavétele, jelentkezés', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 29);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-030', 'tpl-kitelepules', 'megallapodas', 'teendo', 'A szükséges engedélyek beszerzése', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 30);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-031', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Szerződés vagy megállapodás: a rendezvény pontos címe és időpontja', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 31);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-032', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Megállapodás: helypénz, illetve az ingyen nyújtandó termékek köre, mennyisége, értéke', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 32);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-033', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Megállapodás: az árusítható termékek köre', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 33);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-034', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Megállapodás: víz, áram (a teljesítmény is), mellékhelyiség, hulladékkezelés', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 34);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-035', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Megállapodás: marketinglehetőségek (zászló, molinó, közösségi média)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 35);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-036', 'tpl-kitelepules', 'megallapodas', 'teendo', 'Helyszínrajz (fénykép vagy vázlat feltöltése): sátor helye és mérete, asztalok, kassza, hűtők, display-ek, tartalék áru, a dolgozók helye, megközelítés és áruszállítási útvonal', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 36);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-037', 'tpl-kitelepules', 'arazas', 'teendo', 'Költségek: a személyzet bére és járuléka, az előkészítés idejével együtt', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 37);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-038', 'tpl-kitelepules', 'arazas', 'teendo', 'Költségek: szállítás (beszerzés, kiszállítás, nem tervezett fuvarok)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 38);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-039', 'tpl-kitelepules', 'arazas', 'teendo', 'Költségek: eszközbérlés (pénztárgép, sátor, asztalok, padok)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 39);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-040', 'tpl-kitelepules', 'arazas', 'teendo', 'Költségek: visszaváltható palackok és üvegek díja', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 40);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-041', 'tpl-kitelepules', 'arazas', 'teendo', 'Árak megfelelő haszonkulccsal, 100 forintra kerekítve, árcsoportokba rendezve (a 10, 20 és 50 forintos érmék kerülendők)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 41);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-042', 'tpl-kitelepules', 'arazas', 'teendo', 'RePohár kerek 1000 Ft; a RePohár-tájékoztató és az árlista jól láthatóan kifüggesztve', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 42);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-043', 'tpl-kitelepules', 'arazas', 'teendo', 'A visszaváltási díj az árban van; az árlistán szerepel, hogy a helyszínen visszaváltani nem tudunk', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 43);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-044', 'tpl-kitelepules', 'termekek', 'termek', 'Csapolt sör', NULL, 'l', NULL, 0, 'Eljárásrend 2025, rev0', 44);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-045', 'tpl-kitelepules', 'termekek', 'termek', 'Üveges sör', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 45);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-046', 'tpl-kitelepules', 'termekek', 'termek', 'Dobozos sör', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 46);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-047', 'tpl-kitelepules', 'termekek', 'termek', 'Bor', NULL, 'palack', NULL, 0, 'Eljárásrend 2025, rev0', 47);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-048', 'tpl-kitelepules', 'termekek', 'termek', 'Alkoholmentes sör', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 48);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-049', 'tpl-kitelepules', 'termekek', 'termek', 'Üdítő (műanyag palackos)', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 49);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-050', 'tpl-kitelepules', 'termekek', 'termek', 'Gyümölcslé', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 50);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-051', 'tpl-kitelepules', 'termekek', 'termek', 'Limonádé', NULL, 'l', NULL, 0, 'Eljárásrend 2025, rev0', 51);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-052', 'tpl-kitelepules', 'termekek', 'termek', 'Víz', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 52);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-053', 'tpl-kitelepules', 'termekek', 'termek', 'Jegeskávé', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 53);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-054', 'tpl-kitelepules', 'termekek', 'termek', 'Energiaital', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 54);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-055', 'tpl-kitelepules', 'termekek', 'termek', 'Tömény italok', NULL, 'palack', NULL, 0, 'Eljárásrend 2025, rev0', 55);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-056', 'tpl-kitelepules', 'termekek', 'termek', 'Rágcsálnivaló', NULL, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 56);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-057', 'tpl-kitelepules', 'termekek', 'termek', 'Szóda', NULL, 'l', NULL, 0, 'Eljárásrend 2025, rev0', 57);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-058', 'tpl-kitelepules', 'termekek', 'termek', 'RePohár', NULL, 'db', 1000, 0, 'Eljárásrend 2025, rev0', 58);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-059', 'tpl-kitelepules', 'termekek', 'teendo', 'A csapolt sörön és a RePoháron a legnagyobb a haszon: ha van mobil sörcsap, az üveges és dobozos sör nem elsődleges', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 59);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-060', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Mobil sörcsap', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 60);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-061', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Gázpalack a sörcsaphoz', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 61);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-062', 'tpl-kitelepules', 'eszkozok', 'eszkoz', '1 dl-es mérőedény', 4, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 62);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-063', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Öblítőedény vízzel', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 63);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-064', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Csepptálca, gumialátét, pultszőnyeg', 1, 'klt', NULL, 0, 'Eljárásrend 2025, rev0', 64);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-065', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Sörnyitó', 2, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 65);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-066', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Jegyzetlap, tollak', 1, 'klt', NULL, 0, 'Eljárásrend 2025, rev0', 66);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-067', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Kuka és zsákok', 1, 'klt', NULL, 0, 'Eljárásrend 2025, rev0', 67);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-068', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Pénztárgép', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 68);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-069', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Pénzfiók vagy doboz', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 69);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-070', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Kártyaterminál töltővel és tartalék papírszalaggal', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 70);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-071', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Váltópénz', NULL, 'Ft', NULL, 0, 'Eljárásrend 2025, rev0', 71);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-072', 'tpl-kitelepules', 'eszkozok', 'eszkoz', '2 és 4 cl-es jelölt műanyag pohár', 150, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 72);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-073', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Laminált árlista (a jégkrémeké külön is)', 2, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 73);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-074', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Nyugta- és számlatömb, bélyegző', 1, 'klt', NULL, 0, 'Eljárásrend 2025, rev0', 74);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-075', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Feliratos hűtő', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 75);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-076', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Roll-up, zászló vagy molinó', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 76);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-077', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Égőfüzér', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 77);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-078', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Tálca a poharaknak', 2, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 78);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-079', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Hosszabbító (egy legalább 20 m-es kábeldob)', 3, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 79);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-080', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Elosztó', 2, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 80);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-081', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Szék', 2, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 81);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-082', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Display vagy polc a nem hűtött áruknak', 1, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 82);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-083', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Szívószál', 1, 'csomag', NULL, 0, 'Eljárásrend 2025, rev0', 83);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-084', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Papírtörlő', 2, 'tekercs', NULL, 0, 'Eljárásrend 2025, rev0', 84);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-085', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Takarítóeszközök', 1, 'klt', NULL, 0, 'Eljárásrend 2025, rev0', 85);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-086', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Állóasztal', 3, 'db', NULL, 0, 'Eljárásrend 2025, rev0', 86);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-087', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Szalvéta', 1, 'csomag', NULL, 1, 'Eljárásrend 2025, rev0', 87);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-088', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Só, bors', 1, 'klt', NULL, 1, 'Eljárásrend 2025, rev0', 88);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-089', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Fogpiszkáló', 1, 'doboz', NULL, 1, 'Eljárásrend 2025, rev0', 89);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-090', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Tálca, tányérok, evőeszközök', NULL, 'db', NULL, 1, 'Eljárásrend 2025, rev0', 90);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-091', 'tpl-kitelepules', 'eszkozok', 'eszkoz', 'Csipogók töltővel és kis hosszabbítóval', 1, 'klt', NULL, 1, 'Eljárásrend 2025, rev0', 91);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-092', 'tpl-kitelepules', 'elotte', 'teendo', 'Mobil sörcsap és jégkrémfagyasztó megrendelése napokkal előre', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 92);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-093', 'tpl-kitelepules', 'elotte', 'teendo', 'Gáz a sörcsaphoz (kis palack, a Bisztróban használtakon felül)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 93);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-094', 'tpl-kitelepules', 'elotte', 'teendo', 'A jégkrémfagyasztó feltöltése az árusítandó termékekkel', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 94);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-095', 'tpl-kitelepules', 'elotte', 'teendo', 'Az italhűtő előkészítése: takarítás, üvegajtó tisztítása, feliratozás, polckiosztás a termékméretekhez, árak a termékek mellett vagy az ajtón', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 95);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-096', 'tpl-kitelepules', 'elotte', 'teendo', 'Leltárív: a kivitt mennyiségek beírása a termék- és az eszközlistába', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 96);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-097', 'tpl-kitelepules', 'elotte', 'teendo', 'A kártyaterminál előző nap töltőre', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 97);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-098', 'tpl-kitelepules', 'elotte', 'teendo', 'Közösségimédia-bejegyzés a részvételről (a Bisztró közben a szokott rend szerint nyitva van)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 98);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-099', 'tpl-kitelepules', 'elotte', 'teendo', 'Nagy molinó és messziről olvasható menütábla, hogy a sorban állók előre választhassanak', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 99);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-100', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'Maghőmérő, fertőtlenítő, kézmosási lehetőség, kesztyű', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 100);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-101', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'Hűtött és meleg áru elkülönítve szállítva; hőmérséklet mérése induláskor és érkezéskor', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 101);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-102', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'A helyszínen hőmérséklet-ellenőrzés félóránként', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 102);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-103', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'Allergén-tájékoztató kitéve (Tudástár → Allergének)', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 103);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-104', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'Ételminta, ha egy ételből 29 adagnál több készül', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 104);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-105', 'tpl-kitelepules', 'elelmiszer', 'teendo', 'A melegen tartott, visszahozott étel selejt', NULL, NULL, NULL, 1, 'Eljárásrend 2025, rev0 · HACCP-ER-01, 21. fejezet', 105);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-106', 'tpl-kitelepules', 'helyszin', 'teendo', 'A jégkrémfagyasztót a lehető leggyorsabban szállítjuk, és azonnal áram alá tesszük; árnyék és szabad szellőzés a hűtőrácsnak; árlista a fagyasztón', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 106);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-107', 'tpl-kitelepules', 'helyszin', 'teendo', 'A hűtőket lehetőleg állítva szállítjuk, a kezdés előtt bekapcsoljuk; vízszintes, stabil talaj, árnyék, a kiszolgálást segítő ajtónyitási irány', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 107);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-108', 'tpl-kitelepules', 'helyszin', 'teendo', 'Hosszabbítók botlásveszély nélkül', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 108);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-109', 'tpl-kitelepules', 'helyszin', 'teendo', 'Bormérő edények öblítése, vagy boronként külön, feliratozott mérőedény', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 109);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-110', 'tpl-kitelepules', 'helyszin', 'teendo', 'Bőséges váltópénz, érmékkel', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 110);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-111', 'tpl-kitelepules', 'helyszin', 'teendo', 'Bejelentkező videó a közösségi médiában', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 111);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-112', 'tpl-kitelepules', 'ertekesites', 'teendo', 'Nagy forgalomnál a kasszát és a termékkiadást külön ember viszi', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 112);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-113', 'tpl-kitelepules', 'ertekesites', 'teendo', 'A szervező megkérése, hogy hangosbemondón hívja fel a figyelmet a standra', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 113);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-114', 'tpl-kitelepules', 'ertekesites', 'teendo', 'Nyugtaadás; a bevétel és az árumozgás a leltárívvel és a kasszazárással (Kitelepülés) követhető', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 114);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-115', 'tpl-kitelepules', 'visszapakolas', 'teendo', 'Az olajsütőt olaj nélkül szállítjuk (leeresztőcsapos olajsütő ajánlott)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 115);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-116', 'tpl-kitelepules', 'visszapakolas', 'teendo', 'A leltárív visszaellenőrzése: a visszahozott mennyiségek beírása, hiányok rögzítése', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 116);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-117', 'tpl-kitelepules', 'visszapakolas', 'teendo', 'Elszámolás, kasszazárás (Kasszazárás → Kitelepülés)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 117);
INSERT INTO event_template_items (id, template_id, phase, kind, text, qty, unit, price, food_only, source, sort) VALUES ('ti-118', 'tpl-kitelepules', 'visszapakolas', 'teendo', 'Tapasztalatok rögzítése (a lezárásnál kötelező)', NULL, NULL, NULL, 0, 'Eljárásrend 2025, rev0', 118);
