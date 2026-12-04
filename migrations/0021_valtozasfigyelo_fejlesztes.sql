-- Változásfigyelő és fejlesztési kérések (Ákos kérése, 2026-12-04), az MTB ONE mintájára.
--
-- Változásfigyelő: a vendéglátásra, HACCP-ra, pénztárgépre, NTAK-ra, foglalkoztatásra vonatkozó jogszabályok
-- hatályos változata a Nemzeti Jogszabálytárban (njt.jog.gov.hu). Naponta ellenőrizzük; ha új hatályos változat
-- jelenik meg, vagy módosítás várható, az admin értesítést kap. „Tudomásul vettem” = látta; „Átvezettük” = a saját
-- eljárásrendünk, listáink már a hatályos változathoz igazodnak (register_date = hataly).
--
-- Fejlesztési kérések: a dolgozók és a vezetők kérés-kártyát adnak be a Katering fejlesztésére; státusz,
-- prioritás, hozzászólások, csatolt képernyőfotó (attachments.owner_type = 'fejlesztes').

CREATE TABLE reg_watch (
  id             TEXT PRIMARY KEY,
  unit_id        TEXT NOT NULL REFERENCES units(id),
  domain         TEXT NOT NULL,                  -- terület: Élelmiszer-higiénia, Vendéglátás, NTAK, Pénztárgép és adó…
  short_title    TEXT NOT NULL,                  -- „68/2007. (VII. 26.) FVM–EüM–SZMM együttes rendelet”
  title          TEXT,                           -- a jogszabály címe
  kind           TEXT NOT NULL DEFAULT 'egyeb',  -- torveny, rendelet, eu, egyeb
  url            TEXT,                           -- njt.jog.gov.hu link (vagy EUR-Lex: kézi figyelés)
  doc_id         TEXT,                           -- njt azonosító (pl. 2007-68-20-82); NULL = nem automatikus
  activities     TEXT,                           -- mit érint nálunk (HACCP-pont, lista, folyamat)
  priority       TEXT NOT NULL DEFAULT 'fontos', -- kiemelt, fontos, normal
  note           TEXT,
  active         INTEGER NOT NULL DEFAULT 1,
  hataly         TEXT,                           -- a hatályos változat kezdőnapja (YYYY-MM-DD)
  hataly_prev    TEXT,                           -- az előző hatályos változat kezdőnapja
  version_no     INTEGER,                        -- njt változatszám
  next_date      TEXT,                           -- a legközelebbi várható (már kihirdetett) módosítás hatálybalépése
  next_undated   INTEGER NOT NULL DEFAULT 0,     -- van kihirdetett módosítás, de az időpontja még nincs megállapítva
  changed_at     TEXT,                           -- mikor észleltük az új hatályos változatot
  acked_at       TEXT,                           -- mikor vette tudomásul az admin
  acked_by       TEXT REFERENCES users(id),
  register_date  TEXT,                           -- melyik hatályos változathoz igazítottuk az eljárásrendet
  last_checked   TEXT,
  last_error     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT,
  updated_by     TEXT REFERENCES users(id)
);
CREATE INDEX reg_watch_unit ON reg_watch(unit_id, active, domain);
CREATE INDEX reg_watch_check ON reg_watch(active, last_checked);

-- Történet: észlelt változás, várható módosítás, tudomásulvétel, átvezetés, hiba
CREATE TABLE reg_watch_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reg_id      TEXT NOT NULL REFERENCES reg_watch(id),
  kind        TEXT NOT NULL,                    -- valtozas, varhato, tudomasul, atvezetve, hiba, felvetel, modositas
  from_value  TEXT,
  to_value    TEXT,
  user_id     TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX reg_watch_events_reg ON reg_watch_events(reg_id, created_at);

CREATE TABLE dev_requests (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  number        INTEGER NOT NULL,               -- egységen belüli sorszám (#12)
  title         TEXT NOT NULL,
  description   TEXT,
  module        TEXT NOT NULL DEFAULT 'egyeb',
  priority      INTEGER NOT NULL DEFAULT 2 CHECK (priority IN (1, 2, 3)),  -- 1 sürgős, 2 normál, 3 ráér
  status        TEXT NOT NULL DEFAULT 'bekuldve'
                CHECK (status IN ('bekuldve', 'elfogadva', 'folyamatban', 'kesz', 'elutasitva')),
  author_id     TEXT NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT,
  closed_at     TEXT
);
CREATE UNIQUE INDEX dev_requests_number ON dev_requests(unit_id, number);
CREATE INDEX dev_requests_status ON dev_requests(unit_id, status, created_at);

CREATE TABLE dev_request_comments (
  id          TEXT PRIMARY KEY,
  request_id  TEXT NOT NULL REFERENCES dev_requests(id),
  user_id     TEXT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'hozzaszolas',  -- hozzaszolas, statusz (rendszer-bejegyzés a státuszváltásról)
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dev_request_comments_req ON dev_request_comments(request_id, created_at);

-- Induló jogszabálylista a Kiskopár Bisztróhoz. A hatályos változat dátuma 2026-12-04-i njt-állapot; az
-- „átvezetve” dátum ugyanez (az eljárásrend 0.9 tervezete ehhez készült). Az első napi ellenőrzés a várható
-- módosításokat is kitölti. (Soronként külön INSERT: a D1 nem enged hosszú UNION-t.)
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-elelmiszerlanc', 'kiskopar', 'Élelmiszer-higiénia', '2008. évi XLVI. törvény',
    'az élelmiszerláncról és hatósági felügyeletéről', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2008-46-00-00', '2008-46-00-00',
    'HACCP-rendszer kötelezettsége, Nébih-ellenőrzés, nyomon követhetőség, bírság', 'kiemelt', '2026-10-24', '2026-10-24' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-higienia', 'kiskopar', 'Élelmiszer-higiénia', '68/2007. (VII. 26.) FVM–EüM–SZMM együttes rendelet',
    'az élelmiszer-előállítás és forgalomba hozatal egyes élelmiszer-higiéniai feltételeiről és az élelmiszerek hatósági ellenőrzéséről', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2007-68-20-82', '2007-68-20-82',
    'Hőmérséklet-határértékek, hűtési lánc, ételminta, személyi higiénia', 'kiemelt', '2024-01-01', '2024-01-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-tajekoztatas', 'kiskopar', 'Élelmiszer-higiénia', '36/2014. (XII. 17.) FM rendelet',
    'az élelmiszerekkel kapcsolatos tájékoztatásról', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2014-36-20-11', '2014-36-20-11',
    'Allergén-tájékoztatás nem előre csomagolt ételnél (étlap, tudástár)', 'kiemelt', '2025-10-01', '2025-10-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-kereskedelem', 'kiskopar', 'Vendéglátás, üzlet', '2005. évi CLXIV. törvény',
    'a kereskedelemről', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2005-164-00-00', '2005-164-00-00',
    'Vendéglátó tevékenység bejelentése, nyitvatartás', 'fontos', '2026-11-14', '2026-11-14' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-ker-feltetelek', 'kiskopar', 'Vendéglátás, üzlet', '210/2009. (IX. 29.) Korm. rendelet',
    'a kereskedelmi tevékenységek végzésének feltételeiről', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2009-210-20-22', '2009-210-20-22',
    'Üzlet működése, vendéglátó-üzlet besorolása, rendezvény/kitelepülés', 'fontos', '2026-01-08', '2026-01-08' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-turizmus', 'kiskopar', 'NTAK, turizmus', '2016. évi CLVI. törvény',
    'a turisztikai térségek fejlesztésének állami feladatairól', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2016-156-00-00', '2016-156-00-00',
    'NTAK-adatszolgáltatás kötelezettsége, turizmusfejlesztési hozzájárulás', 'fontos', '2026-10-01', '2026-10-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-ntak', 'kiskopar', 'NTAK, turizmus', '235/2019. (X. 15.) Korm. rendelet',
    'a turisztikai térségek fejlesztésének állami feladatairól szóló törvény végrehajtásáról', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2019-235-20-22', '2019-235-20-22',
    'Vendéglátó NTAK-adatküldés (kassza), szoftvertanúsítás', 'kiemelt', '2026-01-01', '2026-01-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-penztargep', 'kiskopar', 'Pénztárgép és adó', '48/2013. (XI. 15.) NGM rendelet',
    'a pénztárgépek műszaki követelményeiről, a nyugtakibocsátásra szolgáló pénztárgépek forgalmazásáról, használatáról és szervizeléséről, valamint a pénztárgéppel rögzített adatok adóhatóság felé történő szolgáltatásáról', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2013-48-20-2X', '2013-48-20-2X',
    'Pénztárgép, e-pénztárgép, nyugta, kasszazárás', 'kiemelt', '2025-07-08', '2025-07-08' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-afa', 'kiskopar', 'Pénztárgép és adó', '2007. évi CXXVII. törvény',
    'az általános forgalmi adóról', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2007-127-00-00', '2007-127-00-00',
    'Helyben fogyasztott étel/ital ÁFA-kulcsa, számlázás', 'fontos', '2026-12-01', '2026-12-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-jovedeki', 'kiskopar', 'Pénztárgép és adó', '2016. évi LXVIII. törvény',
    'a jövedéki adóról', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2016-68-00-00', '2016-68-00-00',
    'Szeszes ital beszerzése, tárolása, kimérése', 'normal', '2026-12-01', '2026-12-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-drs', 'kiskopar', 'Környezet, hulladék', '450/2023. (X. 4.) Korm. rendelet',
    'a visszaváltási díj megállapításának és alkalmazásának, valamint a visszaváltási díjas termék forgalmazásának részletes szabályairól', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2023-450-20-22', '2023-450-20-22',
    'DRS visszaváltási díj (50 Ft) a kasszán', 'fontos', '2026-01-01', '2026-01-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-hulladek', 'kiskopar', 'Környezet, hulladék', '2012. évi CLXXXV. törvény',
    'a hulladékról', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2012-185-00-00', '2012-185-00-00',
    'Konyhai hulladék, használt sütőolaj, selejt elszállítása', 'normal', '2026-10-01', '2026-10-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-fogyasztovedelem', 'kiskopar', 'Fogyasztóvédelem', '1997. évi CLV. törvény',
    'a fogyasztóvédelemről', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/1997-155-00-00', '1997-155-00-00',
    'Árfeltüntetés, vásárlók könyve, panaszkezelés', 'normal', '2026-10-01', '2026-10-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-nemdohanyzok', 'kiskopar', 'Fogyasztóvédelem', '1999. évi XLII. törvény',
    'a nemdohányzók védelméről és a dohánytermékek fogyasztásának, forgalmazásának egyes szabályairól', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/1999-42-00-00', '1999-42-00-00',
    'Dohányzási tilalom, terasz, jelzések', 'normal', '2025-03-01', '2025-03-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-munkavedelem', 'kiskopar', 'Munkavédelem, tűzvédelem', '1993. évi XCIII. törvény',
    'a munkavédelemről', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/1993-93-00-00', '1993-93-00-00',
    'Munkavédelmi oktatás, kockázatértékelés, munkabaleset', 'fontos', '2026-10-01', '2026-10-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-otsz', 'kiskopar', 'Munkavédelem, tűzvédelem', '54/2014. (XII. 5.) BM rendelet',
    'az Országos Tűzvédelmi Szabályzatról', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2014-54-20-0A', '2014-54-20-0A',
    'Tűzoltó készülék, menekülési út, konyhai tűzvédelem', 'normal', '2025-09-23', '2025-09-23' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-tuzszabalyzat', 'kiskopar', 'Munkavédelem, tűzvédelem', '101/2023. (XII. 29.) BM rendelet',
    'a tűzvédelmi szabályzatról, a tűzvédelmi házirendről, valamint a tűzvédelmi oktatásról', 'rendelet', 'https://njt.jog.gov.hu/jogszabaly/2023-101-20-0A', '2023-101-20-0A',
    'Tűzvédelmi házirend, tűzvédelmi oktatás (Oktatás menü)', 'normal', '2026-11-19', '2026-11-19' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-mt', 'kiskopar', 'Foglalkoztatás', '2012. évi I. törvény',
    'a munka törvénykönyvéről', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2012-1-00-00', '2012-1-00-00',
    'Munkaidő, pihenőidő, beosztás közlése, szabadság', 'fontos', '2026-11-14', '2026-11-14' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority, hataly, register_date)
  SELECT 'rw-efo', 'kiskopar', 'Foglalkoztatás', '2010. évi LXXV. törvény',
    'az egyszerűsített foglalkoztatásról', 'torveny', 'https://njt.jog.gov.hu/jogszabaly/2010-75-00-00', '2010-75-00-00',
    'Alkalmi (EFO) pultosok bejelentése, napi keret', 'fontos', '2026-01-01', '2026-01-01' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');

-- Uniós rendeletek: az njt nem közli, kézi figyelés (EUR-Lex)
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority)
  SELECT 'rw-eu-852', 'kiskopar', 'Élelmiszer-higiénia', '852/2004/EK rendelet', 'az élelmiszer-higiéniáról', 'eu',
    'https://eur-lex.europa.eu/legal-content/HU/TXT/?uri=CELEX:32004R0852', NULL, 'HACCP-elvek, előfeltétel-programok (eljárásrend alapja)', 'kiemelt' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
INSERT INTO reg_watch (id, unit_id, domain, short_title, title, kind, url, doc_id, activities, priority)
  SELECT 'rw-eu-1169', 'kiskopar', 'Élelmiszer-higiénia', '1169/2011/EU rendelet', 'a fogyasztók élelmiszerekkel kapcsolatos tájékoztatásáról', 'eu',
    'https://eur-lex.europa.eu/legal-content/HU/TXT/?uri=CELEX:32011R1169', NULL, '14 allergén, allergén-tájékoztatás', 'kiemelt' WHERE EXISTS (SELECT 1 FROM units WHERE id = 'kiskopar');
