-- 2. ütem: napi rutinok (specifikáció 4.2) – listák, tételek, kitöltések, hordócsere.

-- A lista szerkesztése nem írja át a múltat: a kitöltés a tételek szövegét pillanatképként őrzi (5. szabály 13.).

CREATE TABLE checklists (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  code          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('nyitas', 'zaras', 'mosdo', 'sorcsap', 'takaritas')),
  area          TEXT NOT NULL CHECK (area IN ('pult', 'konyha')),
  name          TEXT NOT NULL,
  -- Ismétlődés: napi (nyitvatartási napokon), heti, havi, éves
  schedule      TEXT NOT NULL DEFAULT 'napi' CHECK (schedule IN ('napi', 'heti', 'havi', 'eves')),
  weekdays      TEXT,                              -- JSON [1..7]; NULL = minden nyitvatartási nap (napi listánál)
  anchor        TEXT NOT NULL DEFAULT 'nyitas' CHECK (anchor IN ('nyitas', 'zaras', 'napkozben')),
  needs_checker INTEGER NOT NULL DEFAULT 0,        -- takarítás: a végző mellett egy másik személy ellenőrzi
  item_notes    INTEGER NOT NULL DEFAULT 0,        -- mosdó: tételenként hiányosság és intézkedés szövegesen
  sort          INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (unit_id, code)
);

CREATE TABLE checklist_items (
  id           TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL REFERENCES checklists(id),
  text         TEXT NOT NULL,
  sort         INTEGER NOT NULL DEFAULT 0,
  weekdays     TEXT,                               -- JSON [1..7]; NULL = minden alkalommal
  link         TEXT CHECK (link IN ('hutonaplo')),  -- a tétel egy naplóból teljesül (pl. hűtőmérések)
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX checklist_items_list ON checklist_items (checklist_id, sort);

CREATE TABLE checklist_runs (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  checklist_id  TEXT NOT NULL REFERENCES checklists(id),
  period        TEXT NOT NULL,                     -- napi: YYYY-MM-DD; heti: YYYY-Www; havi: YYYY-MM; éves: YYYY
  trigger       TEXT,                              -- pl. hordócsere azonosítója
  shift_id      TEXT,
  started_by    TEXT NOT NULL REFERENCES users(id),
  started_at    TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'folyamatban' CHECK (status IN ('folyamatban', 'kesz')),
  completed_by  TEXT REFERENCES users(id),
  completed_at  TEXT,
  note          TEXT,                              -- „Egyéb megjegyzés”
  checked_by    TEXT REFERENCES users(id),
  checked_at    TEXT
);
CREATE INDEX checklist_runs_period ON checklist_runs (unit_id, checklist_id, period);
CREATE INDEX checklist_runs_started ON checklist_runs (unit_id, started_at);

CREATE TABLE checklist_run_items (
  run_id    TEXT NOT NULL REFERENCES checklist_runs(id),
  item_id   TEXT NOT NULL,
  sort      INTEGER NOT NULL,
  text      TEXT NOT NULL,                         -- pillanatkép a kitöltés kezdetekor
  link      TEXT,
  done      INTEGER NOT NULL DEFAULT 0,
  done_by   TEXT REFERENCES users(id),
  done_at   TEXT,
  note      TEXT,
  PRIMARY KEY (run_id, item_id)
);

CREATE TABLE keg_changes (
  id         TEXT PRIMARY KEY,
  unit_id    TEXT NOT NULL REFERENCES units(id),
  at         TEXT NOT NULL,
  by_user    TEXT NOT NULL REFERENCES users(id),
  note       TEXT
);
CREATE INDEX keg_changes_at ON keg_changes (unit_id, at);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-nyitas-pult', 'kiskopar', 'nyitas-pult', 'nyitas', 'pult', 'Nyitás – pult', 'napi', NULL, 'nyitas', 0, 0, 10);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-nyitas-pult-01', 'cl-nyitas-pult', 'Asztalok, székek kipakolása, áttörlése kint és bent; megállítótábla kihelyezése', 10, NULL, NULL),
  ('cl-nyitas-pult-02', 'cl-nyitas-pult', 'KEG-fejek felhelyezése, mindkét CO₂-palack megnyitása (sör, szóda)', 20, NULL, NULL),
  ('cl-nyitas-pult-03', 'cl-nyitas-pult', 'Mosogatógépek ellenőrzése, mosószer pótlása', 30, NULL, NULL),
  ('cl-nyitas-pult-04', 'cl-nyitas-pult', 'Mosdók ellenőrzése, feltöltése', 40, NULL, NULL),
  ('cl-nyitas-pult-05', 'cl-nyitas-pult', 'Kassza leszámolása (váltó 50 000 Ft)', 50, NULL, NULL),
  ('cl-nyitas-pult-06', 'cl-nyitas-pult', 'Ernyők nyitása; sötétedéskor kültéri világítás és cégér', 60, NULL, NULL),
  ('cl-nyitas-pult-07', 'cl-nyitas-pult', 'Hamutálak, étlap, evőeszköztartók, asztaldíszek kihelyezése', 70, NULL, NULL),
  ('cl-nyitas-pult-08', 'cl-nyitas-pult', 'Számítógép és FruitSys indítása, pénztárgép nyitása', 80, NULL, NULL),
  ('cl-nyitas-pult-09', 'cl-nyitas-pult', 'Kártyaterminál töltőre, bekapcsolás', 90, NULL, NULL),
  ('cl-nyitas-pult-10', 'cl-nyitas-pult', 'Pult készleteinek felmérése, hűtő és rágcsák feltöltése', 100, NULL, NULL),
  ('cl-nyitas-pult-11', 'cl-nyitas-pult', 'Zene bekapcsolása (22:00 után kint lehalkítva)', 110, NULL, NULL),
  ('cl-nyitas-pult-12', 'cl-nyitas-pult', 'TV és az értékelő tablet elindítása', 120, NULL, NULL),
  ('cl-nyitas-pult-13', 'cl-nyitas-pult', 'Csipogók töltése, ha van konyha', 130, NULL, NULL),
  ('cl-nyitas-pult-14', 'cl-nyitas-pult', 'Hűtők hőmérsékletének rögzítése', 140, NULL, 'hutonaplo');

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-zaras-pult', 'kiskopar', 'zaras-pult', 'zaras', 'pult', 'Zárás – pult', 'napi', NULL, 'zaras', 0, 0, 20);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-zaras-pult-01', 'cl-zaras-pult', 'Hamutálak behordása, elmosása; székek fel; napernyők összecsukása', 10, NULL, NULL),
  ('cl-zaras-pult-02', 'cl-zaras-pult', 'Poharak, csepptálcák, pultszőnyegek elmosása', 20, NULL, NULL),
  ('cl-zaras-pult-03', 'cl-zaras-pult', 'Szemét kivitele, zsákcsere; visszaváltható palackok és göngyöleg szétválogatása', 30, NULL, NULL),
  ('cl-zaras-pult-04', 'cl-zaras-pult', 'Asztalok letörlése, pult kitakarítása, készletek feltöltése', 40, NULL, NULL),
  ('cl-zaras-pult-05', 'cl-zaras-pult', 'CO₂-palackok elzárása, KEG-fejek levétele; csapok elzárása, csövek 1 percig forró vízben; torony letörlése', 50, NULL, NULL),
  ('cl-zaras-pult-06', 'cl-zaras-pult', 'Napi készpénz borítékban a széfbe; a fiókban 50 000 Ft marad', 60, NULL, NULL),
  ('cl-zaras-pult-07', 'cl-zaras-pult', 'Villany, TV, számítógép, játékgépek, klíma, mosogatógépek lekapcsolása', 70, NULL, NULL),
  ('cl-zaras-pult-08', 'cl-zaras-pult', 'Hűtők hőmérsékletének rögzítése', 80, NULL, 'hutonaplo'),
  ('cl-zaras-pult-09', 'cl-zaras-pult', 'Riasztó élesítése', 90, NULL, NULL),
  ('cl-zaras-pult-10', 'cl-zaras-pult', 'Ajtók, ablakok zárásának ellenőrzése (a Fészekben is)', 100, NULL, NULL),
  ('cl-zaras-pult-11', 'cl-zaras-pult', 'Fontos közölnivalók felírva (az e-napló a 3. ütemben jön; addig az egyéb megjegyzésbe)', 110, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-nyitas-konyha', 'kiskopar', 'nyitas-konyha', 'nyitas', 'konyha', 'Nyitás – konyha', 'napi', NULL, 'nyitas', 0, 0, 30);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-nyitas-konyha-01', 'cl-nyitas-konyha', 'Egészséges vagyok: nincs hasmenésem, hányásom, lázam, gennyes sebem', 10, NULL, NULL),
  ('cl-nyitas-konyha-02', 'cl-nyitas-konyha', 'Tiszta munkaruha, kötény, hajháló; kézmosás', 20, NULL, NULL),
  ('cl-nyitas-konyha-03', 'cl-nyitas-konyha', 'Hűtők és fagyasztók hőmérsékletének rögzítése', 30, NULL, 'hutonaplo'),
  ('cl-nyitas-konyha-04', 'cl-nyitas-konyha', 'Előző napi tételek átnézése: címke, lejárat; lejárt vagy jelöletlen tétel selejtezése', 40, NULL, NULL),
  ('cl-nyitas-konyha-05', 'cl-nyitas-konyha', 'Munkafelületek, deszkák, kések tiszták; fertőtlenítőoldat bekeverve', 50, NULL, NULL),
  ('cl-nyitas-konyha-06', 'cl-nyitas-konyha', 'Kézmosónál szappan, kézfertőtlenítő, papírtörlő', 60, NULL, NULL),
  ('cl-nyitas-konyha-07', 'cl-nyitas-konyha', 'Maghőmérő megvan, szondája fertőtlenítve; sushi-napon pH-csík is', 70, NULL, NULL),
  ('cl-nyitas-konyha-08', 'cl-nyitas-konyha', 'Olajsütő: olajszint és az olaj állapota; csere, ha kell', 80, NULL, NULL),
  ('cl-nyitas-konyha-09', 'cl-nyitas-konyha', 'Elszívó bekapcsolva', 90, NULL, NULL),
  ('cl-nyitas-konyha-10', 'cl-nyitas-konyha', 'A mai felengedtetések és előkészítések; sushi-napon a hal okmánya megvan', 100, NULL, NULL),
  ('cl-nyitas-konyha-11', 'cl-nyitas-konyha', 'A napi ajánlat allergénjei átadva a pultnak', 110, NULL, NULL),
  ('cl-nyitas-konyha-12', 'cl-nyitas-konyha', 'Az e-napló új bejegyzéseinek elolvasása', 120, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-zaras-konyha', 'kiskopar', 'zaras-konyha', 'zaras', 'konyha', 'Zárás – konyha', 'napi', NULL, 'zaras', 0, 0, 40);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-zaras-konyha-01', 'cl-zaras-konyha', 'Melegen tartott maradék selejtezve', 10, NULL, NULL),
  ('cl-zaras-konyha-02', 'cl-zaras-konyha', 'Lehűtendő ételek lehűtve, felcímkézve (név, dátum, óra, felhasználható eddig)', 20, NULL, NULL),
  ('cl-zaras-konyha-03', 'cl-zaras-konyha', 'Felbontott alapanyagok visszazárva, címkézve; nyers alul, kész felül', 30, NULL, NULL),
  ('cl-zaras-konyha-04', 'cl-zaras-konyha', 'Sushi-rizs maradéka kidobva; felbontott hal lejárata ellenőrizve', 40, NULL, NULL),
  ('cl-zaras-konyha-05', 'cl-zaras-konyha', 'Olaj leszűrve, sütő kitakarítva; csere naplózva', 50, NULL, NULL),
  ('cl-zaras-konyha-06', 'cl-zaras-konyha', 'Munkapultok, tűzhely, grill, wok, deszkák, kések elmosva és fertőtlenítve', 60, NULL, NULL),
  ('cl-zaras-konyha-07', 'cl-zaras-konyha', 'Mosogató, lefolyó, padló kitakarítva', 70, NULL, NULL),
  ('cl-zaras-konyha-08', 'cl-zaras-konyha', 'Konyharuhák, törlők mosásba', 80, NULL, NULL),
  ('cl-zaras-konyha-09', 'cl-zaras-konyha', 'Hulladék kivive, gyűjtők kimosva; használt olaj a gyűjtőbe', 90, NULL, NULL),
  ('cl-zaras-konyha-10', 'cl-zaras-konyha', 'Hűtők és fagyasztók hőmérsékletének rögzítése, ajtók zárva', 100, NULL, 'hutonaplo'),
  ('cl-zaras-konyha-11', 'cl-zaras-konyha', 'Gáz, tűzhely, sütő, elszívó lekapcsolva', 110, NULL, NULL),
  ('cl-zaras-konyha-12', 'cl-zaras-konyha', 'Hiány és rendelnivaló felírva', 120, NULL, NULL),
  ('cl-zaras-konyha-13', 'cl-zaras-konyha', 'A mai naplók hiánytalanok', 130, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-mosdo-ferfi', 'kiskopar', 'mosdo-ferfi', 'mosdo', 'pult', 'Mosdó-ellenőrzés – férfi', 'napi', NULL, 'napkozben', 0, 1, 50);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-mosdo-ferfi-01', 'cl-mosdo-ferfi', 'WC-csésze és piszoár', 10, NULL, NULL),
  ('cl-mosdo-ferfi-02', 'cl-mosdo-ferfi', 'Mosdókagyló', 20, NULL, NULL),
  ('cl-mosdo-ferfi-03', 'cl-mosdo-ferfi', 'Padló', 30, NULL, NULL),
  ('cl-mosdo-ferfi-04', 'cl-mosdo-ferfi', 'Tükör, csempe, kilincsek', 40, NULL, NULL),
  ('cl-mosdo-ferfi-05', 'cl-mosdo-ferfi', 'Szappan', 50, NULL, NULL),
  ('cl-mosdo-ferfi-06', 'cl-mosdo-ferfi', 'Papírtörlő', 60, NULL, NULL),
  ('cl-mosdo-ferfi-07', 'cl-mosdo-ferfi', 'WC-papír', 70, NULL, NULL),
  ('cl-mosdo-ferfi-08', 'cl-mosdo-ferfi', 'Szemetes', 80, NULL, NULL),
  ('cl-mosdo-ferfi-09', 'cl-mosdo-ferfi', 'Szellőztetés', 90, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-mosdo-noi', 'kiskopar', 'mosdo-noi', 'mosdo', 'pult', 'Mosdó-ellenőrzés – női', 'napi', NULL, 'napkozben', 0, 1, 60);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-mosdo-noi-01', 'cl-mosdo-noi', 'WC-csésze', 10, NULL, NULL),
  ('cl-mosdo-noi-02', 'cl-mosdo-noi', 'Mosdókagyló', 20, NULL, NULL),
  ('cl-mosdo-noi-03', 'cl-mosdo-noi', 'Padló', 30, NULL, NULL),
  ('cl-mosdo-noi-04', 'cl-mosdo-noi', 'Tükör, csempe, kilincsek', 40, NULL, NULL),
  ('cl-mosdo-noi-05', 'cl-mosdo-noi', 'Szappan', 50, NULL, NULL),
  ('cl-mosdo-noi-06', 'cl-mosdo-noi', 'Papírtörlő', 60, NULL, NULL),
  ('cl-mosdo-noi-07', 'cl-mosdo-noi', 'WC-papír', 70, NULL, NULL),
  ('cl-mosdo-noi-08', 'cl-mosdo-noi', 'Szemetes', 80, NULL, NULL),
  ('cl-mosdo-noi-09', 'cl-mosdo-noi', 'Szellőztetés', 90, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-sorcsap', 'kiskopar', 'sorcsap', 'sorcsap', 'pult', 'Sörcsap-mosás', 'napi', '[3]', 'nyitas', 0, 0, 70);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-sorcsap-01', 'cl-sorcsap', 'Tisztítófolyadék átvezetése a csöveken, behatási idő kivárva', 10, NULL, NULL),
  ('cl-sorcsap-02', 'cl-sorcsap', 'Öblítés tiszta vízzel, amíg a víz tiszta és szagtalan', 20, NULL, NULL),
  ('cl-sorcsap-03', 'cl-sorcsap', 'Csapcsőrök és KEG-fejek szétszedve, elmosva', 30, NULL, NULL),
  ('cl-sorcsap-04', 'cl-sorcsap', 'Csepptálca és torony letörölve', 40, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-takaritas-heti-konyha', 'kiskopar', 'takaritas-heti-konyha', 'takaritas', 'konyha', 'Heti takarítás – konyha', 'heti', NULL, 'napkozben', 1, 0, 80);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-takaritas-heti-konyha-01', 'cl-takaritas-heti-konyha', 'Hűtők belseje és tömítése', 10, NULL, NULL),
  ('cl-takaritas-heti-konyha-02', 'cl-takaritas-heti-konyha', 'Polcok', 20, NULL, NULL),
  ('cl-takaritas-heti-konyha-03', 'cl-takaritas-heti-konyha', 'Falburkolat', 30, NULL, NULL),
  ('cl-takaritas-heti-konyha-04', 'cl-takaritas-heti-konyha', 'Lefolyók', 40, NULL, NULL),
  ('cl-takaritas-heti-konyha-05', 'cl-takaritas-heti-konyha', 'Mikró', 50, NULL, NULL),
  ('cl-takaritas-heti-konyha-06', 'cl-takaritas-heti-konyha', 'Szeletelő szétszedve', 60, NULL, NULL),
  ('cl-takaritas-heti-konyha-07', 'cl-takaritas-heti-konyha', 'Hőtartó ládák', 70, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-takaritas-heti-pult', 'kiskopar', 'takaritas-heti-pult', 'takaritas', 'pult', 'Heti takarítás – pult', 'heti', NULL, 'napkozben', 1, 0, 90);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-takaritas-heti-pult-01', 'cl-takaritas-heti-pult', 'Jéggép (víz cseréje, belső tisztítás)', 10, NULL, NULL),
  ('cl-takaritas-heti-pult-02', 'cl-takaritas-heti-pult', 'Pulthűtők belseje és tömítése', 20, NULL, NULL),
  ('cl-takaritas-heti-pult-03', 'cl-takaritas-heti-pult', 'Polcok', 30, NULL, NULL),
  ('cl-takaritas-heti-pult-04', 'cl-takaritas-heti-pult', 'Lefolyók', 40, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-takaritas-havi-konyha', 'kiskopar', 'takaritas-havi-konyha', 'takaritas', 'konyha', 'Havi takarítás – konyha', 'havi', NULL, 'napkozben', 1, 0, 100);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-takaritas-havi-konyha-01', 'cl-takaritas-havi-konyha', 'Az elszívó kivehető zsírszűrői', 10, NULL, NULL),
  ('cl-takaritas-havi-konyha-02', 'cl-takaritas-havi-konyha', 'Fagyasztók külseje', 20, NULL, NULL),
  ('cl-takaritas-havi-konyha-03', 'cl-takaritas-havi-konyha', 'Raktárpolcok', 30, NULL, NULL),
  ('cl-takaritas-havi-konyha-04', 'cl-takaritas-havi-konyha', 'Berendezések mögötti területek', 40, NULL, NULL),
  ('cl-takaritas-havi-konyha-05', 'cl-takaritas-havi-konyha', 'Szellőzőrácsok', 50, NULL, NULL);

INSERT INTO checklists (id, unit_id, code, kind, area, name, schedule, weekdays, anchor, needs_checker, item_notes, sort) VALUES ('cl-takaritas-eves-konyha', 'kiskopar', 'takaritas-eves-konyha', 'takaritas', 'konyha', 'Éves takarítás – konyha', 'eves', NULL, 'napkozben', 1, 0, 110);

INSERT INTO checklist_items (id, checklist_id, text, sort, weekdays, link) VALUES
  ('cl-takaritas-eves-konyha-01', 'cl-takaritas-eves-konyha', 'Szag- és páraelszívó teljes tisztítása szakcéggel (csővezeték, kürtő) – jegyzőkönyv a helyszínen', 10, NULL, NULL),
  ('cl-takaritas-eves-konyha-02', 'cl-takaritas-eves-konyha', 'Fagyasztók leolvasztása', 20, NULL, NULL),
  ('cl-takaritas-eves-konyha-03', 'cl-takaritas-eves-konyha', 'Nagytakarítás, festés szükség szerint', 30, NULL, NULL);
