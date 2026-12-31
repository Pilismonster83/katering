-- 7. ütem: tudástár – szabálykártyák (HACCP-ER-01 III. rész, „hat szám”, CCP-teendők), helyzetkártyák,
-- ételek és italok allergénnel (M3), készítési móddal (M2) és termékkártyával; nyugtázás.
CREATE TABLE knowledge_cards (
  id            TEXT PRIMARY KEY,
  unit_id       TEXT NOT NULL REFERENCES units(id),
  kind          TEXT NOT NULL CHECK (kind IN ('szabaly', 'helyzet')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',            -- egyszerű jelölés: bekezdés, „- ” lista, „1. ” lista, **félkövér**, ## alcím
  steps         TEXT NOT NULL DEFAULT '[]',          -- helyzetkártya: teendők sorrendben (JSON)
  donts         TEXT NOT NULL DEFAULT '[]',          -- helyzetkártya: mit ne tegyél (JSON)
  notify        TEXT,                                -- kit kell értesíteni (felirat)
  phones        TEXT NOT NULL DEFAULT '[]',          -- hívható számok [{label, number}]
  incident      TEXT,                                -- előre kitöltött jelentés: 'fajta:altípus'
  tags          TEXT NOT NULL DEFAULT '[]',
  log_kinds     TEXT NOT NULL DEFAULT '[]',          -- „Mi a teendő, ha…”: mely naplóknál jelenjen meg
  source        TEXT,
  status        TEXT NOT NULL DEFAULT 'jovahagyva' CHECK (status IN ('tervezet', 'jovahagyva')),
  approved_by   TEXT REFERENCES users(id),
  approved_at   TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  sort          INTEGER NOT NULL DEFAULT 0,
  updated_by    TEXT REFERENCES users(id),
  updated_at    TEXT
);
CREATE INDEX knowledge_cards_unit ON knowledge_cards(unit_id, kind, sort);

CREATE TABLE dishes (
  id              TEXT PRIMARY KEY,
  unit_id         TEXT NOT NULL REFERENCES units(id),
  kind            TEXT NOT NULL CHECK (kind IN ('etel', 'ital')),
  menu_group      TEXT,
  name            TEXT NOT NULL,
  price           INTEGER,                            -- Ft (itallap / étlap)
  allergens       TEXT NOT NULL DEFAULT '[]',         -- betűjelek A–N (M3)
  allergen_note   TEXT,                               -- ellenőrizendő tételek, megjegyzés
  allergen_checked_by TEXT REFERENCES users(id),      -- NULL: még nincs ellenőrizve a recept és a címkék alapján
  allergen_checked_at TEXT,
  prep_mode       TEXT,                               -- M2: R, M, H, F, V, N
  prep_note       TEXT,
  special         INTEGER,                            -- különleges ital: NULL = árküszöb szerint, 1/0 = kézi jelölés
  description     TEXT,                               -- termékkártya: mi ez
  origin          TEXT,                               -- honnan jön, története
  taste           TEXT,                               -- ízvilág, jellemzők
  serving         TEXT,                               -- hogyan kínáld
  faq             TEXT NOT NULL DEFAULT '[]',         -- [{q, a}]
  photo_id        TEXT,
  is_new          INTEGER NOT NULL DEFAULT 0,
  ack_required    INTEGER NOT NULL DEFAULT 0,
  card_version    INTEGER NOT NULL DEFAULT 0,         -- a termékkártya változata (nyugtázáshoz)
  active          INTEGER NOT NULL DEFAULT 1,
  sort            INTEGER NOT NULL DEFAULT 0,
  updated_by      TEXT REFERENCES users(id),
  updated_at      TEXT
);
CREATE INDEX dishes_unit ON dishes(unit_id, kind, sort);

-- Nyugtázás (termékkártya, később más tudásanyag is): ki, melyik változatot, mikor.
CREATE TABLE knowledge_acks (
  item_type  TEXT NOT NULL,
  item_id    TEXT NOT NULL,
  version    INTEGER NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id),
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (item_type, item_id, version, user_id)
);

INSERT INTO settings (unit_id, key, value) SELECT id, 'kulonleges_ital_arkuszob', '2500' FROM units
  WHERE NOT EXISTS (SELECT 1 FROM settings s WHERE s.unit_id = units.id AND s.key = 'kulonleges_ital_arkuszob');

INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-01', 'kiskopar', 'szabaly', 'A hat szám, amit fejből tudni kell', '- **Hűtő** — **0–5 °C** (hal: 0–2 °C)
- **Fagyasztó** — **−18 °C vagy hidegebb**
- **Átsütve, átfőzve** — **75 °C** a közepén
- **Melegen tartva** — **63 °C fölött**
- **Lehűtve** — **2 óra alatt 10 °C alá**, utána hűtőben **48 óráig**
- **Hűtés és melegen tartás nélkül** — **3 órán belül** ki kell adni, utána kuka', '["hat szám"]', '["huto", "hokezeles", "lehutes"]', 'HACCP-ER-01, III. rész', 0);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-02', 'kiskopar', 'szabaly', 'Személyi higiénia', '**Mielőtt munkába állsz**

- Érvényes egészségügyi alkalmassággal és egészségügyi nyilatkozattal dolgozhatsz. A higiéniai oktatáson a belépéskor és utána évente részt veszel.
- **Ha hasmenésed, hányásod, lázad, torokgyulladásod, sárgaságod vagy gennyes sebed van, ne nyúlj élelmiszerhez.** Szólj a műszak felelősének, mielőtt bármit megfogsz. Ugyanez érvényes, ha a veled egy háztartásban élő ilyen beteg. Hasmenés és hányás után a tünetek megszűnésétől számított 48 óráig nem dolgozhatsz élelmiszerrel.
- Tiszta munkaruha, konyhán kötény és hajháló vagy sapka. Gyűrű, karóra, karkötő nem lehet rajtad ételkészítésnél. Köröm rövid, lakk és műköröm nélkül.
- Vágott seb: vízálló, színes ragtapasz és fölé kesztyű.
- A konyhában és a pult mögött nem eszünk, nem dohányzunk, nem rágózunk. Inni zárt kulacsból lehet, a munkafelülettől távol. **Enni a vendégtér erre kijelölt asztalánál** lehet, szünetben, kötény nélkül; utána kézmosás.
- Az utcai ruha és a táska az öltözőben, illetve az erre kijelölt szekrényben marad, nem a konyhán és nem a raktárban.
- A telefonod nem munkaeszköz: ha megfogtad, kezet mosol.

**Kézmosás — mikor**

- munkakezdéskor és minden szünet után,
- WC után,
- **nyers hús, baromfi, hal, tojás után**,
- mielőtt kész ételhez, salátához, sushihoz nyúlsz,
- pénz, telefon, szemetes, takarítás, göngyöleg után,
- tüsszentés, orrfújás, hajhoz vagy archoz nyúlás után,
- kesztyűcsere előtt.

**Kézmosás — hogyan:** meleg víz → fertőtlenítő folyékony szappan →
legalább 20 másodperc dörzsölés (tenyér, kézhát, ujjak köze, hüvelykujj,
körmök) → öblítés → papírtörlő → a csapot a papírral zárd el.

**Kesztyű:** nem helyettesíti a kézmosást. Egy művelet = egy kesztyű. Ha
nyers húshoz értél vele, dobd ki.', '["higienia"]', '[]', 'HACCP-ER-01, 10. fejezet', 1);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-03', 'kiskopar', 'szabaly', 'Áruátvétel', '**Minden átvételnél nézd meg:**

1. **Okmány:** számla vagy szállítólevél van-e. Okmány nélküli árut nem veszünk át.
2. **Hőmérséklet** — maghőmérővel két csomag közé téve vagy a termékbe szúrva:

- **Hűtött áru általában (tejtermék, felvágott, kész saláta)** — legfeljebb +5 °C
- **Friss hús** — legfeljebb +7 °C
- **Baromfi, előkészített hús (húspogácsa)** — legfeljebb +4 °C
- **Darált hús, friss hal** — legfeljebb +2 °C
- **Fagyasztott áru** — legfeljebb −15 °C, kemény, nem jegesedett össze

3. **Lejárat:** van-e elég idő a felhasználásra. Lejárt vagy aznap lejáró árut nem veszünk át.
4. **Csomagolás:** ép, tiszta, nem felfúvódott, nem ázott.
5. **Érzékszervi vizsgálat:** szag, szín, állag.

**Ha valami nem jó:** ne vedd át. Írd rá a szállítólevélre, miért,
fotózd le, és küldd be a csoportba.

**Átvétel után:** a hűtött és fagyasztott áru **15 percen belül** a
helyére kerül — először a fagyasztott, aztán a hűtött, végül a száraz.
**Kartondobozt, zsugorfóliás gyűjtőcsomagot a főzőtérbe bevinni tilos**
— az árut a konyha előtt tiszta, mosható ládába vagy edénybe rakjuk
át. Kartondobozban a konyhán semmit nem tárolunk.

**Nyers hal (CCP 5):** külön szabály a 17. fejezetben. Hal átvételét
csak a sushi-felelős vagy az általa megbízott végezheti.

**Felírás:** a hőmérsékletet és a nevedet a szállítólevélre írod; halnál
az M6 naplót is kitöltöd. A számlát vagy szállítólevelet megőrizzük:
ezzel igazoljuk, honnan származik az áru. **Okmány nélküli,
azonosíthatatlan élelmiszer nem lehet a házban.**', '["aruatvetel"]', '["aruatvetel"]', 'HACCP-ER-01, 11. fejezet', 2);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-04', 'kiskopar', 'szabaly', 'Tárolás', '**Hűtők (CCP 1)**

- A hőmérőt **nyitáskor és záráskor** leolvasod, és beírod a hűtő lapjára. Ha nem 0 és 5 °C között van (halhűtő: 0–2 °C, fagyasztó: −18 °C vagy hidegebb), **azonnal szólsz**.
- **Fent a kész, lent a nyers.** Nyers hús, baromfi, hal mindig a legalsó polcon, tálcán, hogy ne csöpöghessen semmire.
- Minden **fedve vagy fóliázva**. Nyitott konzerv nem maradhat a dobozában: át kell tenni zárható edénybe.
- **Minden edényen címke:** mi van benne, mikor készült vagy mikor bontottuk fel, meddig használható. Címke nélküli ételt kidobunk.
- **FIFO:** a régebbi elöl, az új hátul. A korábban lejáró fogy előbb.
- A hűtőt ne tömd tele: a levegőnek járnia kell. Meleg ételt nem teszünk hűtőbe.
- A saját ennivalód a dolgozói polcon van, névvel.

**Meddig tartható — ha a gyártó mást nem ír elő**

- **Helyben főzött, lehűtött étel, leves, szósz, köret** — **48 óra**
- **Felbontott tejtermék, tejszín, krémsajt, felvágott, sajt** — a gyártó szerint, de legfeljebb 3 nap
- **Mosott, darabolt zöldség, káposztasaláta** — 48 óra
- **Főtt tojás, pácolt főtt tojás** — 48 óra
- **Saját sütésű krémes sütemény** — 48 óra
- **Pácolt nyers hús** — 24 óra
- **Felengedett fagyasztott áru** — 24 óra
- **Nyers hal sushihoz** — **24 óra** a felbontástól vagy felengedéstől

**Nyomonkövethetőség a polcon:** ami az eredeti csomagolásból kikerül,
annak az edényére átírod a **nevet, a gyártói lejáratot és a felbontás
napját**. A felbontott csomagot visszazárod, és ráírod a felbontás
dátumát. Pácolt, félkész és kész ételen: név, a készítés napja és órája,
felhasználható eddig. Élelmiszer és edény a padlóra közvetlenül nem
kerülhet.

**Szárazraktár:** hűvös, száraz, zárt edényben vagy eredeti
csomagolásban, a padlótól legalább 15 cm-re. A felbontott liszt, rizs,
panko, szezám zárható dobozba kerül, címkével. Az allergéneket
tartalmazó alapanyagot (földimogyoró, szezám, liszt) külön polcon vagy
zárt dobozban tartjuk.

**Vegyszerek:** külön, zárt szekrényben, eredeti flakonban. Élelmiszeres
flakonba vegyszert önteni tilos.', '["tarolas"]', '["huto"]', 'HACCP-ER-01, 12. fejezet', 3);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-05', 'kiskopar', 'szabaly', 'Előkészítés', '- **Egy deszka, egy feladat.** Piros: nyers hús · sárga: nyers baromfi · kék: nyers hal · zöld: zöldség · fehér: kész étel. A nyers után a deszkát és a kést el kell mosni és fertőtleníteni.
- A nyers húst, halat csak annyi időre vedd ki, amíg dolgozol vele — **legfeljebb 30 percre**.
- **Nyers hús és zöldség előkészítése térben vagy időben elválik:** a nyers húst a kijelölt hús-előkészítő helyen bontjuk és daraboljuk; ugyanazon a pulton csak takarítás és fertőtlenítés után jöhet más.
- **Zöldség:** amíg külön zöldség-előkészítő helyiség nincs, földes, tisztítatlan zöldség nem jöhet be — csak **tisztított, mosott vagy mirelit** zöldséget veszünk. A tisztított zöldséget is utómossuk, a csak erre használt, megjelölt szűrőbetétes edényben.
- **Pácolás mindig hűtőben**, fedett edényben. A nyers hús páclevét nem használjuk szósznak, hacsak nem forraltuk fel.
- **Zöldség, gyümölcs, friss fűszer:** folyó ivóvízben megmosod, akkor is, ha meghámozod. Citrom, lime, narancs a pultban: felvágás előtt megmosva.
- **Tojás:** csak ép héjú. A feltört tojást azonnal felhasználod; feltörés után kezet mosol. **Nyers tojás nem kerülhet olyan ételbe, amely utána nem sül vagy fő át** — a szószok alapja bolti majonéz.
- **Csíra (Pad Thai):** a wokban a többi hozzávalóval együtt átforrósítod; nyersen nem tesszük a tányérra.
- **Konzervnyitó, szeletelő, botmixer:** használat után szétszedve elmosod.
- Ha valami **leesett a földre**, kidobod. Ha üveg tört a közelben, a nyitott ételt is.', '["elokeszites"]', '[]', 'HACCP-ER-01, 13. fejezet', 4);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-06', 'kiskopar', 'szabaly', 'Sütés, főzés (CCP 2)', '**A szabály: a közepe legyen legalább 75 °C.**

- **Burger húspogácsa, pljeskavica, minden darált húsos étel: mindig teljesen átsütve.** Közepesen sült burgert nem készítünk. Belül nem lehet rózsaszín, a leve tiszta.
- **Csirke, szárny, saslik, csibefalat, rántott csirkemell:** a legvastagabb résznél, csont mellett mérve 75 °C; a hús fehér, a leve tiszta.
- **Sertés (ojakhuri), garnéla:** teljesen átsütve; a garnéla rózsaszín és kifehéredett.
- **Pelmenyi:** fagyosan a lobogó vízbe; a feljövetel után még legalább 3 percig főzöd; egyet kettévágva ellenőrzöl és megmérsz.
- **Cseburek, gyoza, tavaszi tekercs, torpedórák:** az olajban a gyártó szerinti ideig; a töltelék közepe 75 °C.
- **Leves, szósz, ragu:** forrásig, kevergetve.
- **Rizs, tészta:** frissen főzve azonnal felhasználod, vagy a 15. fejezet szerint lehűtöd. Főtt rizs nem állhat a pulton.

**Mérés maghőmérővel**

1. A szondát fertőtlenítő kendővel letörlöd.
2. A legvastagabb rész közepébe szúrod, csontot, edényt nem érve.
3. Megvárod, amíg a szám megáll.
4. Mérés után újra letörlöd.

**Mikor mérsz és írsz (M4 napló):**

- minden **előre készített főzetnél** (leves, ragu, előre sütött csirke),
- a **rendelésre sütött húsoknál és a fagyasztott félkész termékeknél** műszakonként egyszer, terméktípusonként,
- mindig, ha új a recept, más az adagméret, vagy új kolléga süt.

**Ha nincs meg a 75 °C:** tovább sütöd, újra méred. Nem megy ki a
vendégnek addig.', '["ccp2"]', '["hokezeles"]', 'HACCP-ER-01, 14. fejezet', 5);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-07', 'kiskopar', 'szabaly', 'Melegen tartás, lehűtés, újramelegítés', '**Három út van az elkészült ételnek — negyedik nincs:**

- **1. Azonnal kiadod** — rendelésre készült · —
- **2. Melegen tartod (CCP 4)** — melegen tartóban, fedve · **63 °C fölött**; óránként méred és felírod
- **3. Lehűtöd (CCP 3)** — kis adagokban, jeges vízben · 30 percen belül elkezded, **a főzés végétől 2 óra alatt 10 °C alá**, utána hűtő, **48 óra**

Ami sem melegen, sem hűtve nincs tartva, azt az elkészítéstől számított
**3 órán belül** ki kell adni. Ami 3 óránál tovább állt, az **kuka** —
újramelegítve sem adható ki.

**Melegen tartás**

- A melegen tartót előre felfűtöd; az étel forrón kerül bele.
- Óránként megméred. Ha 63 °C alá esett, és biztosan kevesebb mint egy órája: **egyszer** felforrósíthatod 75 °C-ra. Ha nem tudod, mióta: kuka.
- A nap végén a melegen tartott maradékot **nem hűtjük vissza**. Kuka.

**Lehűtés — sokkoló nélkül így megy**

1. A főzés végétől **30 percen belül** elkezded.
2. Az ételt **lapos edényekbe** osztod, legfeljebb 5 cm vastagon; levest kisebb fazekakba.
3. Az edényt **jeges vízfürdőbe** állítod (mosogatómedence hideg vízzel és jéggel), és 10–15 percenként megkevered.
4. **2 óra múlva megméred:** ha 10 °C alatt van, lefeded, felcímkézed (név, dátum, óra, „felhasználható: ... -ig") és hűtőbe teszed.
5. Beírod az M5 naplóba a kezdés idejét és a 2 órás hőmérsékletet.

Ha 2 óra alatt nem hűlt le: ha a főzés vége óta még nincs 3 óra, azonnal
újraforralod és **aznap** kiadod; különben kuka.

**Újramelegítés**

- Csak annyit melegítesz, amennyi kell.
- **75 °C-ra**, leves és szósz forrásig. Megméred és felírod (M4).
- **Egyszer.** Amit egyszer újramelegítettél, azt nem hűtöd vissza.
- Mikróban: megkevered, állni hagyod, és több ponton méred.', '["ccp3", "ccp4"]', '["hokezeles", "lehutes"]', 'HACCP-ER-01, 15. fejezet', 6);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-08', 'kiskopar', 'szabaly', 'Fagyasztás és felengedtetés', '**Mit szabad lefagyasztanunk?** Saját felhasználásra, **frissen,
kifejezetten erre a célra készített** terméket: pelmenyit, bucit,
süteményt, alaplevet. Adagolva, csomagolva, felcímkézve.

**Pelmenyi és cseburek — külön szabály, mert a töltelék nyers darált
hús.** A tölteléket a készítés napján, hűtve tartott, lejáraton belüli
húsból készítjük; a megtöltött tésztát **még aznap, a töltéstől
számított 2 órán belül** fagyasztóba tesszük, addig hűtőben áll.
Töltelék és nyers darált hús másnapra nem marad. A kész terméket
kizárólag fagyosan, **teljes átfőzéssel vagy átsütéssel** adjuk ki (14.
fejezet), nyersen vagy félkészen soha.

**Mit nem szabad?**

- **Nyers darált húst lefagyasztani tilos.** Ez a vásárolt, hűtött húspogácsára is vonatkozik: azt hűtve, a lejáratán belül használjuk fel, vagy **gyárilag fagyasztott** pogácsát rendelünk.
- A lejárat előtt álló hűtött árut nem „mentjük meg" fagyasztással.
- **Ami egyszer felengedett, azt nem fagyasztjuk vissza.**
- Melegen tartott vagy vendégtől visszajött ételt nem fagyasztunk.

**Hogyan fagyasztunk?**

1. A meleg terméket előbb gyorsan lehűtjük (15. fejezet).
2. **Kis adagokban, laposan**, tálcán egy rétegben tesszük a fagyasztóba, hogy gyorsan átfagyjon; a pelmenyit tálcán előfagyasztjuk, utána zacskózzuk.
3. **Címke minden csomagon:** megnevezés · **a fagyasztás dátuma** · **a minőségmegőrzés lejárta** · aki készítette. Ha a csomagban vásárolt alapanyag van, a **számla vagy szállítólevél száma** is.
4. Beírjuk az M8 nyilvántartásba.

**Saját fagyasztású termék eltarthatósága** (a Bisztró által
megállapított idő): pelmenyi 1 hónap · buci és pékáru 1 hónap · sütemény
krém nélkül 1 hónap · alaplé, főtt alap 1 hónap. Krémmel töltött
süteményt nem fagyasztunk, hacsak a konyhafelelős próbával nem igazolta,
hogy bírja.

**Felengedtetés**

- **Hűtőben, 0–5 °C-on**, csepegtető tálcán, a legalsó polcon, a kész ételektől külön.
- Soha nem a pulton, nem langyos vízben.
- A felengedett árut **24 órán belül** felhasználjuk.
- Pelmenyit, gyozát, tavaszi tekercset, sült krumplit, edamamét **fagyosan** főzünk vagy sütünk.
- A buci és a sütemény hűtőben enged fel; a bucit kiadás előtt megpirítjuk.', '["fagyasztas"]', '["fagyasztas"]', 'HACCP-ER-01, 16. fejezet', 7);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-09', 'kiskopar', 'szabaly', 'A hal (CCP 5)', '**Csak olyan hal kerülhet nyersen a vendég elé, amelyről papírunk van.**

- **Tonhal** — fagyasztva · a szállítólevélen vagy külön nyilatkozatban szerepel a fagyasztás (−20 °C, legalább 24 óra)
- **Lazac** — frissen, hűtve, jégen · beszállítói nyilatkozat arról, hogy **tenyésztett** lazac, amely megfelel a 853/2004/EK rendelet szerinti parazita-mentességi feltételeknek, **nyers fogyasztásra alkalmas**
- **Lazac** — fagyasztva · mint a tonhalnál

- **Ha nincs meg az okmány, a halból nem lesz sushi.** Visszaküldjük, vagy csak átsütve használjuk fel. Ezt nem lehet „megbeszélni".
- **Saját fagyasztás csak akkor számít parazitaölő kezelésnek**, ha a fagyasztó a hal belsejében is eléri a **−20 °C-ot**, és ott **24 órán át** tartja — hőmérővel igazolva, az M6 naplóba írva. Egy −18 °C-os fagyasztó erre nem elég. Amíg ilyen berendezésünk nincs, a friss lazacot nem fagyasztjuk parazitaölés céljából: vagy igazoltan mentes tenyésztett lazacot, vagy gyárilag fagyasztott halat veszünk.
- **Átvételkor:** a friss hal legfeljebb +2 °C, jégen érkezik; a szaga friss, tengeri; a húsa feszes, fényes; a szín élénk. A fagyasztott hal kemény, a csomag ép. Mindent beírsz az M6 naplóba.

**Tárolás:** a hal a **H3 hűtőben, 0–2 °C-on**, fedett edényben,
jégágyon vagy a leghidegebb polcon. A leolvadt jégvizet naponta leöntöd.

**Felengedtetés:** hűtőben, csepegtető rácson. Felengedés után **24 órán
belül** felhasználod; vissza nem fagyasztható.

**Felhasználás:** a friss lazac a felbontástól, a fagyasztott hal a
felengedéstől számított **24 óráig** mehet nyersen. Ami ezen túl
megmarad, az — ha a lejáratán belül van — csak átsütve használható,
különben kuka. A dobozra ráírod a felbontás vagy felengedés napját és
óráját.

**Tonhal:** a tonhal melegben hisztamint képez, amit a sütés sem bont
le. Ezért a tonhal a hűtőből csak a szeletelés idejére jön ki.', '["ccp5", "sushi"]', '["halatvetel", "halbontas"]', 'HACCP-ER-01, 17.1. fejezet', 8);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-10', 'kiskopar', 'szabaly', 'A rizs (CCP 6)', '1. A rizst megmosod, megfőzöd.
2. **Még melegen** összeforgatod a sushi-ecettel, a receptben megadott arányban. A recept arányán nem változtatsz.
3. Amikor kihűlt, **megméred a pH-ját**: egy evőkanálnyi rizst ugyanannyi desztillált vagy forralt, lehűtött vízzel pépesítesz, belemártod a tesztcsíkot. **A pH legfeljebb 4,6 lehet.**
4. Az edényre ráírod **a savanyítás óráját**, és beírod az M7 naplóba a pH-val együtt.
5. A rizs letakarva, szobahőmérsékleten **legfeljebb 3 óráig** használható. **Ami 3 óra után megmaradt: kuka.** Nem tesszük hűtőbe másnapra.

Ha a pH 4,6 fölött van: még ecet, alapos átforgatás, újramérés. Ha
rendszeresen magas, szólsz a sushi-felelősnek — a receptet kell
javítani.

Inkább főzz **többször kevesebbet**, mint egyszer sokat.', '["ccp6", "sushi"]', '["sushirizs"]', 'HACCP-ER-01, 17.2. fejezet', 9);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-11', 'kiskopar', 'szabaly', 'A sushi-pult rendje', '- **Kék deszka és külön kés** a nyers halhoz. Zöldséghez, surimihez, főtt rákhoz másik deszka.
- Kézmosás tekerés előtt; a kezedet a tekerés közben ecetes vízbe mártod. Sebes kézzel nem tekersz.
- A bambuszlap fóliába csomagolva; a fóliát műszakonként és hal–zöldség váltáskor cseréled.
- A hal, a surimi, a rák, a krémsajt **a hűtőben vár**, nem a pulton. Egyszerre csak annyit veszel ki, amennyi a következő rendeléshez kell.
- A **tekercs rendelésre készül.** Előre legyártott, nyers halas sushit legfeljebb +5 °C-on, legfeljebb 3 óráig tarthatunk; utána kuka.
- Szezám, szójaszósz, wasabi, majonéz: figyelj az allergénekre (19. fejezet).
- **Elvitelre:** a dobozra matrica — „Nyers halat tartalmaz. Hűtve tartandó, 2 órán belül fogyasztandó."', '["sushi"]', '[]', 'HACCP-ER-01, 17.3. fejezet', 10);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-12', 'kiskopar', 'szabaly', 'Sütött japán előételek', 'Gyoza, tavaszi tekercs, torpedórák: fagyosan az olajba, a közepe 75 °C.
Edamame: forró serpenyőben átpirítva. Ramen, miso: az alaplé forró; a
feltét (előre sütött csirke, garnéla, pácolt főtt tojás) hűtőből jön, 48
órán belül, és a forró lében melegszik át — a csirkét és a garnélát
előtte 75 °C-ra újramelegíted.', '["sushi"]', '[]', 'HACCP-ER-01, 17.4. fejezet', 11);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-13', 'kiskopar', 'szabaly', 'Olajsütő', '- Az olaj hőfoka **legfeljebb 175 °C**. A magasabb hőfok nem süt gyorsabban, csak rontja az olajat.
- A sült krumplit **aranysárgára** sütjük, nem barnára.
- Az olajat **naponta átszűröd**, a sütőt kitakarítod.
- **Cseréld le az olajat**, ha sötét, sűrű, habzik, füstöl, vagy kesernyés, kaparós a szaga és az íze. A cserét beírod az M9 naplóba.
- Használt olajat nem „frissítünk fel" új hozzáöntésével.
- **Allergén:** ha ugyanabban az olajban sül a panírozott (gluténos), rákos és tojásos termék, mint a krumpli, akkor a krumpli sem glutén-, sem rákmentes. Ezt a vendégnek meg kell mondani — lásd a következő fejezetet.
- A használt olajat a gyűjtőhordóba öntjük; lefolyóba önteni tilos.', '["olaj"]', '["olajcsere"]', 'HACCP-ER-01, 18. fejezet', 12);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-14', 'kiskopar', 'szabaly', 'Allergének', '**A 14 allergén és az étlapi betűjelük:** A glutén · B rákfélék · C
tojás · D hal · E földimogyoró · F szója · G tej · H diófélék · I zeller
· J mustár · K szezámmag · L kén-dioxid, szulfitok · M csillagfürt · N
puhatestűek.

**A szabályok**

1. **Az allergénmátrix (M3) az igazság**, nem az emlékezeted. A pultnál és a konyhán is ki van téve.
2. Ha a vendég allergiát jelez: megnézed a mátrixot, **megkérdezed a konyhát**, és csak akkor mondasz igent, ha biztos. Ha nem biztos: „Ezt nem tudom garantálni."
3. Az allergiás vendég rendelését a konyha felé **külön jelzed** (FruitSys megjegyzés és szóban).
4. A konyhán az allergiás rendeléshez: kézmosás, tiszta deszka, tiszta kés, tiszta serpenyő; friss kesztyű; a feltétet zárt edényből veszed.
5. **Közös olaj, közös grilllap, közös wok = keresztszennyeződés.** Súlyos allergiásnak ezt meg kell mondani.
6. **Recept vagy beszállító változik → az M3-at és az étlapot is javítani kell**, mielőtt az étel kimegy. Ezt a konyhafelelős intézi; a pultos nem ír át allergént.
7. Szezám, földimogyoró, liszt: külön kanál, zárt doboz, kiszóródás után azonnali takarítás.', '["allergen"]', '[]', 'HACCP-ER-01, 19. fejezet', 13);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-15', 'kiskopar', 'szabaly', 'Pult és italok', '- **Jég:** csak a jéggépből, **lapáttal** — soha pohárral, soha kézzel. A lapát a gépen kívül, tiszta tartóban van. A jégbe üveget hűteni nem teszünk. A jéggépet a takarítási terv szerint tisztítjuk; ha a víz állott, cseréljük.
- **Sörcsap:** tisztítás a Működési Rend szerint (szerdán nyitáskor, hetente legalább kétszer, és minden hordó után); beírva a sörcsap-takarítási lapra. A csepptálcát és a csapvéget naponta mossuk.
- **Kávégép, tej:** a tej a hűtőben van, a kannán a felbontás dátuma. A gőzölőcsövet **minden használat után** letörlöd és kifúvatod. Felhabosított, megmaradt tejet nem használunk újra.
- **Limonádé, koktél:** a gyümölcs megmosva; a felvágott citrus fedett edényben, hűtve, aznap. A szirupon a felbontás dátuma. A shakert, mérőt, kanalat italok között elöblíted.
- **Poharak:** gépben mosva; csorba pohár azonnal kukába. A poharat a szájánál nem fogod meg.
- **Forralt bor, forró csokoládé:** aznap készül, melegen tartva; a maradékot nap végén kiöntjük.
- **Jégkrém:** a fagyasztó −18 °C vagy hidegebb; felengedett, deformálódott terméket nem adunk el.
- **Chips, földimogyoró:** eredeti csomagolásban; kimérve nem kínáljuk.', '["pult"]', '[]', 'HACCP-ER-01, 20. fejezet', 14);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-16', 'kiskopar', 'szabaly', 'Tálalás, elvitel, rendezvény', '- A tányér tiszta és száraz. A kész ételhez **csipesszel, kanállal vagy kesztyűvel** nyúlsz.
- A vendégtől visszajött ételt, kenyeret, szószt nem adjuk ki újra, és nem keverjük friss ételhez.
- Az elkészült étel **nem vár a pulton**: ha 10 percnél tovább nem megy ki, szólsz.
- **Elvitel:** csak élelmiszerrel érintkezésre alkalmas, tisztán és zártan tárolt dobozba; meleg és hideg külön. Az allergénekről ugyanúgy tájékoztatunk. A csomagba betesszük az **elviteles tájékoztatót**: a meleg ételt az átvételtől számított 1 órán belül, a hideg ételt és a desszertet hűtve tartva, aznap kell elfogyasztani; a sushit hűtve tartva, 2 órán belül.
- **Kiszállítás:** csak teljesen átsütött, átfőzött (75 °C) meleg ételt viszünk, hőtartó ládában; a sushit és a hideg ételt hűtőtáskában, jégakkuval, 5 °C alatt. A szállítás a lehető legrövidebb, a hőtartó ládát és a hűtőtáskát naponta kimossuk. Az ételszállító járműben az étel mellett hulladékot, vegyszert, oda nem illő tárgyat nem szállítunk.
- **Rendezvény, kitelepülés:**
 - meleg étel 63 °C fölött, vagy az elkészítéstől 3 órán belül kiadva; hideg étel 5 °C alatt;
 - a hőmérsékletet félóránként mérjük és felírjuk (M4);
 - a hőtartó ládákat, melegen tartókat és a kézmosás lehetőségét a helyszínen is biztosítjuk.
- **Ételminta:** minden olyan ételből, amelyből **egyszerre 29 adagnál több készül** (rendezvény, csoport, nagy főzet), ételmintát teszünk el: legalább 100 gramm, az utolsó adagból, a tálalás végén, tiszta kanállal, tiszta, zárt edénybe; címke: az étel neve, dátum, óra, perc, a mintavevő aláírása; **72 óráig, 0–5 °C-on** őrizzük a készétel-hűtőben (M12). A mintán utólag változtatni tilos.', '["talalas"]', '["etelminta"]', 'HACCP-ER-01, 21. fejezet', 15);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-17', 'kiskopar', 'szabaly', 'Takarítás, hulladék, kártevők', '**Alapelv: tisztítás, öblítés, fertőtlenítés — ebben a sorrendben.** A
fertőtlenítő csak tiszta felületen hat, és csak akkor, ha megvárod a
behatási idejét.

- **Műszak közben, azonnal** — kiömlött étel, ital; nyers hús, hal után a deszka, kés, pult; maghőmérő szondája
- **Naponta, záráskor** — munkapultok, tűzhely, grill, olajsütő környéke, mosogatók, padló, hulladékgyűjtők, kilincsek, kézmosók; sushi-pult és bambuszlapok; csepptálcák
- **Hetente** — hűtők belseje és tömítése, polcok, falburkolat, lefolyók, jéggép, mikró, szeletelő szétszedve; hőtartó ládák
- **Havonta** — az elszívó kivehető zsírszűrői (szennyeződéskor gyakrabban), fagyasztók külseje, raktárpolcok, berendezések mögötti területek, szellőzőrácsok
- **Évente** — **a szag- és páraelszívó teljes tisztítása szakcéggel, a csővezetékkel és a kürtővel együtt — jegyzőkönyvvel, amelyet a helyszínen őrzünk**; fagyasztók leolvasztása, nagytakarítás, festés szükség szerint

- Csak **élelmiszeripari felhasználásra engedélyezett** tisztító- és fertőtlenítőszert használunk, a címke szerinti hígításban. A szerek listája és biztonsági adatlapja a vegyszeres szekrénynél van.
- **Külön, színnel megjelölt takarítóeszköz** (törlő, vödör, felmosó) a konyhához, a vendégtérhez és a mosdóhoz; az eszközöket zártan, száradni hagyva tároljuk. A konyharuha naponta cserélendő; szivacsot nem tartunk napokig.
- **Mosogatás:** gépben; kézzel három lépésben — zsíroldás, fertőtlenítés, öblítés —, majd szárítás csepegtetőn, nem ruhával. A fertőtlenítő mosogatószert **mérőpohárral, a címke szerinti koncentrációban** adagoljuk, és a behatási időt kivárjuk. Ha a gép nem mos vagy szárít 85 °C fölött, a gépbe is fertőtlenítő hatású szer kell.
- **Konyhai (üzemi) és vendégedény:** időben elválasztva mosogatjuk, a kettő között a medencét fertőtlenítjük. A vendégtől visszajött maradék a mosogatónál kerül a hulladékba, a főzőtérbe nem megy vissza.
- **Kézmosó:** mindig hozzáférhető, tárolásra nem használjuk; van mellette folyékony szappan, kézfertőtlenítő, körömkefe, papírtörlő és szemetes.
- A takarítást a **Takarítás ellenőrzési lapon** igazoljuk (a végző és az ellenőrző aláírásával), a mosdókat a mosdónaplóban.

**Hulladék:** fedeles, lábpedálos gyűjtőbe; legalább naponta
(műszakonként) ürítve, a gyűjtő kimosva. A kivitt hulladék az épületen
kívül, zárható tartályban áll az elszállításig. **Az ételhulladékot és a
használt sütőolajat külön gyűjtjük, és csak engedéllyel rendelkező
átvevőnek adjuk át**; haszonállatnak ételhulladék nem adható. Az átadási
bizonylatokat 2 évig megőrizzük.

**Kártevők:** a megelőző irtást szerződött szakcég végzi, **évente
legalább kétszer**; a munkalapokat, a kihelyezett csalétek-állomások
térképét és az irtószer biztonsági adatlapját a helyszínen őrizzük. A
HACCP-felelős havonta körbenéz (26.6 pont). Ha rágcsáló vagy rovar
nyomát látod (ürülék, rágás, élő példány), **azonnal szólsz** — magad
nem irtasz. Az ajtókat nem támasztjuk ki; a szúnyogháló ép.', '["takaritas"]', '[]', 'HACCP-ER-01, 22. fejezet', 16);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-18', 'kiskopar', 'szabaly', 'Eltérés kezelése', '1. **Állítsd meg:** az érintett ételt ne add ki; tedd félre, jelöld meg: „NEM KIADHATÓ".
2. **Tedd meg a helyesbítő lépést** a 9. fejezet táblázata szerint.
3. **Írd fel** az M11 naplóba: mi történt, mikor, melyik termékkel, mit tettél.
4. **Szólj** a műszak felelősének; ő értesíti a HACCP-felelőst.
5. A HACCP-felelős megnézi az **okot**, és intézkedik, hogy ne ismétlődjön (javítás, oktatás, szabály módosítása); az esetet az M11-ben lezárja.

Kétség esetén: **kuka.** Egy adag étel ára soha nem éri meg a
kockázatot.', '["elteres"]', '[]', 'HACCP-ER-01, 26.1. fejezet', 17);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-19', 'kiskopar', 'szabaly', 'Ételmérgezés, ételfertőzés gyanúja', '1. Az érintett ételt és alapanyagait **azonnal félretesszük, nem dobjuk ki** — hűtve, megjelölve megőrizzük a hatóság számára. Az ételmintát megsemmisíteni tilos.
2. Az érintett étel kiadását leállítjuk.
3. Felírjuk: ki, mikor, mit fogyasztott, milyen tünetek, mikor jelentkeztek; ki készítette az ételt; mely alapanyag-szállítmányból.
4. **Azonnal értesítjük az ügyvezetőt és a HACCP-felelőst**, akik bejelentést tesznek az illetékes népegészségügyi és élelmiszerlánc-biztonsági hatóságnál.
5. A dolgozók egészségi állapotát ellenőrizzük; a tünetes dolgozó nem dolgozhat.
6. A hatóság megérkezéséig a konyhán semmit nem takarítunk el, ami a vizsgálatot akadályozná.', '["etelmergezes"]', '[]', 'HACCP-ER-01, 26.3. fejezet', 18);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-20', 'kiskopar', 'szabaly', 'Termékvisszahívás', 'Ha beszállító, hatóság vagy saját észlelés alapján kiderül, hogy egy
alapanyag nem biztonságos: a tételt a szállítólevelek alapján
azonosítjuk, a készletet elkülönítjük és megjelöljük, a belőle készült
ételeket kivonjuk, a beszállítót és szükség esetén a hatóságot
értesítjük, és az esetet az M11-ben rögzítjük.', '["visszahivas"]', '[]', 'HACCP-ER-01, 26.4. fejezet', 19);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-21', 'kiskopar', 'szabaly', 'Hűtő vagy fagyasztó határértéken kívül (CCP 1)', '- Hűtő **5–10 °C** között: ellenőrizd az ajtót, a terhelést és a beállítást, **1 óra múlva mérd újra**. Ha nem javul: az árut tedd át másik hűtőbe, és mérd meg a maghőmérsékletét.
- **Termék 10 °C fölött vagy ismeretlen ideig határérték fölött: selejt.** Hal és darált húsos félkész: **5 °C fölött selejt.**
- Felengedett fagyasztott áru **nem fagyasztható vissza**: 24 órán belül hőkezelve felhasználni, vagy selejt.
- Szólj a műszak felelősének, és értesítsétek a szervizt.', '["eltérés", "CCP"]', '["huto"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 20);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-22', 'kiskopar', 'szabaly', 'Nem éri el a 75 °C-ot (CCP 2)', '- **Süsd, főzd tovább**, amíg el nem éri a 75 °C-ot (vagy 72 °C-on 2 percig), és mérd újra.
- Ha az étel így már nem adható ki: **selejt**.
- Visszatérő alulsütésnél a sütési idő vagy hőfok módosítása, a berendezés ellenőrzése — szólj a konyhafelelősnek.', '["eltérés", "CCP"]', '["hokezeles"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 21);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-23', 'kiskopar', 'szabaly', 'Nem hűlt le 2 óra alatt 10 °C alá (CCP 3)', '- Ha a főzés vége óta **3 óránál kevesebb** telt el: azonnal forrald újra, és **aznap** add ki vagy tartsd melegen.
- Egyébként: **selejt**.
- Legközelebb: kisebb adag, laposabb edény, több jég.', '["eltérés", "CCP"]', '["lehutes"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 22);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-24', 'kiskopar', 'szabaly', 'Melegen tartott étel 63 °C alatt (CCP 4)', '- Ha **biztosan 1 óránál rövidebb** ideje van 63 °C alatt: **egyszer** újramelegíthető 75 °C-ra.
- Ha nem tudható, mióta, vagy 3 órán túl: **selejt**.
- A nap végén megmaradt, melegen tartott ételt **nem hűtjük vissza**: selejt.', '["eltérés", "CCP"]', '["hokezeles"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 23);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-25', 'kiskopar', 'szabaly', 'Hal okmány nélkül vagy nem megfelelő (CCP 5)', '- **Nincs okmány: a hal nyersen nem használható fel** — visszaküldjük, vagy kizárólag átsütve (≥ 75 °C) használjuk. Ezt nem lehet „megbeszélni”.
- Meleg, kellemetlen szagú, nyálkás, elszíneződött hal: visszautasítás vagy selejt.
- 24 órán túli (felbontott vagy felengedett) hal: csak hőkezelve, a lejáraton belül.', '["eltérés", "CCP"]', '["halatvetel", "halbontas"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 24);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-26', 'kiskopar', 'szabaly', 'Sushi-rizs pH 4,6 fölött vagy 3 órán túl (CCP 6)', '- pH 4,6 fölött: további sushi-ecet, alapos átkeverés, **újramérés** (új bejegyzésként); a receptarány javítása.
- **3 órán túli rizs: selejt**, nem hűthető vissza későbbi felhasználásra.', '["eltérés", "CCP"]', '["sushirizs"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 25);
INSERT INTO knowledge_cards (id, unit_id, kind, title, body, tags, log_kinds, source, sort) VALUES ('sz-27', 'kiskopar', 'szabaly', 'Hőmérő nem mutat 0 ± 1 °C-ot', '- A hőmérő **nem használható**, amíg nincs beállítva vagy kicserélve.
- Használjátok a tartalék hőmérőt, és írd fel, melyiket.
- Szólj a HACCP-felelősnek.', '["eltérés", "CCP"]', '["homero"]', 'HACCP-ER-01, 9. fejezet (CCP-terv)', 26);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-01', 'kiskopar', 'helyzet', 'Dulakodás, agresszív vendég', '["A saját és a vendégek biztonsága az első.", "Nyugodt hangon szólítsd fel távozásra.", "**Hívd a 112-t.**", "Az érintettek kiszolgálását állítsd le.", "Sérültnél hívj mentőt, és adj elsősegélyt.", "Értesítsd a vezetőt.", "Jegyezd fel az időpontot, a történteket és a tanúkat."]', '["Fizikailag ne avatkozz be.", "A rendőrség megérkezéséig ne takaríts el nyomot."]', 'vezető', '[{"label": "Általános segélyhívó", "number": "112"}]', 'incidens:rendorseg', 'jovahagyva', 'specifikáció 4.3', 0);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-02', 'kiskopar', 'helyzet', 'A szomszéd jelzi az elégedetlenségét', '["Fogadd udvariasan, köszönd meg a jelzést.", "Azonnal tégy valamit: zene lehalkítása, terasz rendezése, a hangos társaság megkérése.", "22:00 után kint a zene szinte nulla, a nagy napernyő behúzva.", "Jegyezd fel, ki, mikor, mit kifogásolt.", "Értesítsd a vezetőt.", "Ha hatóság érkezik, a hatósági lista szerint járj el."]', '["Ne vitatkozz."]', 'vezető', '[]', 'incidens:szomszed', 'jovahagyva', 'specifikáció 4.3', 1);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-03', 'kiskopar', 'helyzet', 'Ittas vendég, a kiszolgálás megtagadása', '["Udvariasan, de egyértelműen mondd meg, hogy alkoholt már nem szolgálsz ki neki.", "Kínálj vizet, alkoholmentes italt vagy ételt.", "Ha zavarja a többieket, kérd meg, hogy távozzon; szükség esetén hívj segítséget.", "Értesítsd a vezetőt."]', '["Ne vitatkozz és ne szégyenítsd meg mások előtt.", "Ne szolgálj ki „még egy utolsót”."]', 'vezető', '[{"label": "Általános segélyhívó", "number": "112"}]', 'incidens:vasarloi', 'tervezet', 'javaslat, jóváhagyásra vár', 2);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-04', 'kiskopar', 'helyzet', '18 év alatti vendég, életkor ellenőrzése', '["Ha kétséged van, kérj fényképes igazolványt.", "Igazolvány nélkül alkoholt és dohányterméket nem adsz.", "18 év alattinak alkoholt nem szolgálsz ki akkor sem, ha a felnőtt kísérője kéri."]', '["Ne hagyd, hogy a felnőtt társaság továbbadja neki az italt."]', NULL, '[]', NULL, 'tervezet', 'javaslat, jóváhagyásra vár', 3);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-05', 'kiskopar', 'helyzet', 'Rosszullét, baleset, allergiás reakció', '["**Hívd a 112-t**, ha a vendég nehezen lélegzik, eszméletét veszti, vagy gyorsan romlik az állapota.", "Adj elsősegélyt; allergiás reakciónál kérdezd meg, van-e nála adrenalin-injekció (EpiPen), és segíts használni.", "Az érintett ételt tedd félre, ne dobd ki.", "Értesítsd a vezetőt és a HACCP-felelőst.", "Jegyezd fel, mit evett, mikor, milyen tünetei vannak, kik a tanúk."]', '["Ne hagyd egyedül a rosszul lévő vendéget.", "Ne adj neki gyógyszert a saját belátásod szerint."]', 'vezető', '[{"label": "Általános segélyhívó", "number": "112"}, {"label": "Mentők", "number": "104"}]', 'incidens:baleset', 'tervezet', 'javaslat, jóváhagyásra vár', 4);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-06', 'kiskopar', 'helyzet', 'Fizetés nélküli távozás, lopás', '["Szólítsd meg udvariasan, ha még a közelben van.", "Jegyezd fel a személyleírást, az időpontot, a fogyasztást és a tanúkat.", "Értesítsd a vezetőt; ő dönt a rendőrségi bejelentésről."]', '["Ne üldözd és ne tartsd vissza erővel."]', 'vezető', '[{"label": "Általános segélyhívó", "number": "112"}]', 'nem_megfeleloseg:hiany', 'tervezet', 'javaslat, jóváhagyásra vár', 5);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-07', 'kiskopar', 'helyzet', 'Tűz, füst, gázszag', '["**Tűznél, füstnél: hívd a 112-t**, és vezesd ki a vendégeket és a dolgozókat.", "Kis, kezdődő tűznél használd a tűzoltó készüléket vagy a tűzoltó takarót; olajtüzet soha ne olts vízzel.", "Gázszagnál: zárd el a gázt a főelzárónál, nyiss ablakot, ne kapcsolj villanyt, ne használj nyílt lángot, és mindenki hagyja el az épületet.", "Értesítsd a vezetőt."]', '["Olajtüzet ne olts vízzel.", "Gázszagnál ne kapcsolj villanyt és ne telefonálj a helyiségben."]', 'vezető', '[{"label": "Általános segélyhívó", "number": "112"}, {"label": "Tűzoltóság", "number": "105"}]', 'nem_megfeleloseg:berendezes', 'tervezet', 'javaslat, jóváhagyásra vár', 6);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-08', 'kiskopar', 'helyzet', 'Áramszünet, hűtő meghibásodása', '["A hűtők és fagyasztók ajtaját **ne nyisd ki** feleslegesen.", "Jegyezd fel, mikor kezdődött; mérd meg a hűtők hőmérsékletét, és rögzítsd a hűtőnaplóban.", "Hűtő 5–10 °C között: az árut tedd át működő hűtőbe, 1 óra múlva mérd újra.", "**Termék 10 °C fölött vagy ismeretlen ideig határérték fölött: selejt** (CCP 1).", "Felengedett fagyasztott árut nem fagyasztunk vissza: 24 órán belül hőkezelve felhasználni, vagy selejt.", "Értesítsd a vezetőt; ő hívja a szervizt."]', '["Bizonytalan ideig meleg árut ne adj ki."]', 'vezető', '[]', 'nem_megfeleloseg:berendezes', 'tervezet', 'javaslat, jóváhagyásra vár', 7);
INSERT INTO knowledge_cards (id, unit_id, kind, title, steps, donts, notify, phones, incident, status, source, sort) VALUES ('hk-09', 'kiskopar', 'helyzet', 'Hatósági ellenőrzés érkezik', '["Fogadd udvariasan, nézd meg az ellenőr igazolványát.", "**Azonnal értesítsd az üzletvezetőt.**", "Kérésre bemutatjuk: az eljárásrendet, a naplókat, a halbeszállítói okmányokat, az allergénmátrixot, az anyaghányad-nyilvántartást, az oktatási jegyzőkönyveket, az egészségügyi alkalmasság igazolásait, a kártevőirtási munkalapokat, a vásárlók könyvét.", "A jegyzőkönyvből másolatot kérünk."]', '["Csak arról nyilatkozz, amit biztosan tudsz."]', 'üzletvezető', '[]', NULL, 'jovahagyva', 'HACCP-ER-01, 26.5', 8);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-001', 'kiskopar', 'etel', 'Levesek', 'Borscs fokhagymás bucival', '["A", "G"]', 'Ellenőrizendő: zeller (I) az alaplében vagy leveskockában?', 'M vagy H', 'naponta főzve, melegen tartva; ha marad lehűtött adag: 48 óra', 0);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-002', 'kiskopar', 'etel', 'Levesek', 'Kharcho marhahússal', '["I"]', 'Ellenőrizendő: dió (H)? glutén (A) a fűszerkeverékben?', 'M vagy H', 'marhahús és rizs: lassú hűlésre érzékeny', 1);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-003', 'kiskopar', 'etel', 'Levesek', 'Sütőtök-krémleves baconnel vagy garnélával', '["B", "G"]', 'Ellenőrizendő: B csak a garnélás változatnál — külön jelölni', 'M vagy H', 'feltét (bacon, garnéla) rendelésre pirítva', 2);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-004', 'kiskopar', 'etel', 'Levesek', 'Ramen (bevezetés alatt)', '[]', 'Ellenőrizendő: tészta: A; tojás: C; szója, miso: F; naruto, alaplé: D, B?', 'M vagy H', 'feltétek hűtőből; csirke, garnéla újramelegítve', 3);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-005', 'kiskopar', 'etel', 'Levesek', 'Miso leves (bevezetés alatt)', '[]', 'Ellenőrizendő: miso, tofu: F; dashi: D?', 'R', 'forró vízzel frissen; tofu hűtőből', 4);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-006', 'kiskopar', 'etel', 'Saláták, köretek', 'Cézár saláta', '["A", "G"]', 'Ellenőrizendő: öntet: tojás (C), szardella (D), mustár (J)?', 'N + R', 'saláta mosva; csirke rendelésre grillezve; öntet bolti majonéz alapon', 5);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-007', 'kiskopar', 'etel', 'Saláták, köretek', 'Káposztasaláta', '[]', 'Ellenőrizendő: öntet: mustár (J), majonéz (C)?', 'N', 'előre készítve, hűtve legfeljebb 48 óra', 6);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-008', 'kiskopar', 'etel', 'Saláták, köretek', 'Sült krumpli, édesburgonya', '[]', 'Ellenőrizendő: közös olaj a panírozott és rákos termékekkel → A, B, C nyomokban', 'V', 'fagyosan az olajba', 7);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-009', 'kiskopar', 'etel', 'Burgerek', 'Kiskopár hamburger, sajtburger, smash burger, miniburger', '["A", "C", "G", "J"]', 'Ellenőrizendő: szezám (K) a zsemlén? szója (F) a pogácsában vagy szószban?', 'R', 'vásárolt húspogácsa, teljesen átsütve', 8);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-010', 'kiskopar', 'etel', 'Burgerek', 'Csirkemell burger sajttal', '["A", "C", "G", "J"]', 'Ellenőrizendő: mint fent', 'R', 'rántott csirkemell rendelésre', 9);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-011', 'kiskopar', 'etel', 'Burgerek', 'Vega burger', '["A", "F", "J"]', 'Ellenőrizendő: sajt van benne → tej (G) hiányzik; házi szósz: tojás (C)?', 'R', 'zöldségpogácsa átsütve', 10);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-012', 'kiskopar', 'etel', 'Töltött tészták', 'Pelmenyi csirkés, háromhúsos, sertéshúsos', '["A", "C"]', 'Ellenőrizendő: tejföllel tálalva: G?', 'F', 'helyben készítve, fagyasztva; fagyosan főzve', 11);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-013', 'kiskopar', 'etel', 'Töltött tészták', 'Pelmenyi juhtúrós', '["A", "C", "G"]', NULL, 'F', 'helyben készítve, fagyasztva; fagyosan főzve', 12);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-014', 'kiskopar', 'etel', 'Töltött tészták', 'Cseburek salátával', '["A"]', 'Ellenőrizendő: tészta: tojás (C)? saláta öntete?', 'R vagy F', 'nyers húsos töltelék; olajban sütve', 13);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-015', 'kiskopar', 'etel', 'Wok', 'Pad Thai garnélás', '["B", "C", "D", "E", "F"]', 'Ellenőrizendő: szójaszósz: glutén (A)?', 'R', 'csíra a wokban átforrósítva', 14);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-016', 'kiskopar', 'etel', 'Wok', 'Pad Thai csirkés', '["C", "D", "E", "F"]', 'Ellenőrizendő: szójaszósz: glutén (A)?', 'R', 'csíra a wokban átforrósítva', 15);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-017', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Csibefalat sült krumplival', '["A", "C"]', NULL, 'R', 'pácolás hűtőben, legfeljebb 24 óra', 16);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-018', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Csirkesaslik', '[]', 'Ellenőrizendő: nincs jelölés: pác, házi szósz, káposztasaláta (C, G, J)?', 'R', 'pácolás hűtőben, legfeljebb 24 óra', 17);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-019', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Pljeskavica', '[]', 'Ellenőrizendő: nincs jelölés: fűszerkeverék (I, J), kötőanyag (A, C)?', 'R', 'teljesen átsütve', 18);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-020', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Kétszemélyes tál csirkeszárnnyal', '["I", "J"]', 'Ellenőrizendő: szószok: C, G?', 'R', 'pácolás hűtőben, legfeljebb 24 óra', 19);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-021', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Ojakhuri', '["I"]', NULL, 'R', NULL, 20);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-022', 'kiskopar', 'etel', 'Sült, grillezett húsok', 'Khachapuri (időszakos)', '["A", "C", "G"]', NULL, 'R', NULL, 21);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-023', 'kiskopar', 'etel', 'Kiegészítők', 'Tejföl · ketchup · majonéz · Kiskopár szósz', '[]', 'Ellenőrizendő: nincs jelölés: tejföl G; majonéz C, J; Kiskopár szósz a recept szerint', NULL, NULL, 22);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-024', 'kiskopar', 'etel', 'Kiegészítők', 'Jalapeno', '[]', 'Ellenőrizendő: szulfit (L) a konzervben?', NULL, NULL, 23);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-025', 'kiskopar', 'etel', 'Desszertek', 'Túrólepény', '["A", "C", "G"]', NULL, 'R', 'tojásos-túrós massza hűtve, aznap', 24);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-026', 'kiskopar', 'etel', 'Desszertek', 'Mézes krémes', '["A", "C", "G"]', 'Ellenőrizendő: dió (H)?', 'F vagy hűtve', 'krém főzve; hűtve 48 óra', 25);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-027', 'kiskopar', 'etel', 'Desszertek', 'Almás sütemény fagylalttal', '["A", "C", "G"]', 'Ellenőrizendő: fagylalt: a csomagolás szerint (F, H?)', 'F vagy hűtve', 'fagylalt előrecsomagolt', 26);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-028', 'kiskopar', 'etel', 'Desszertek', 'Mochi', '[]', 'Ellenőrizendő: nincs jelölés: a csomagolás szerint (G, F, E, K ízenként)', '—', 'előrecsomagolt, a gyártó szerint tárolva', 27);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-029', 'kiskopar', 'etel', 'Desszertek', 'Előrecsomagolt jégkrém, chips, ropi, földimogyoró', '[]', 'Étlapon jelölt: a csomagoláson. Ellenőrizendő: kérésre a csomagolást megmutatjuk', NULL, NULL, 28);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-030', 'kiskopar', 'etel', 'Sushi — előételek', 'Gyoza', '["A"]', 'Ellenőrizendő: szója (F), szezám (K)?', 'V', 'fagyosan sütve', 29);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-031', 'kiskopar', 'etel', 'Sushi — előételek', 'Torpedórák', '["A", "B"]', 'Ellenőrizendő: panír: tojás (C)?', 'V', 'fagyosan sütve', 30);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-032', 'kiskopar', 'etel', 'Sushi — előételek', 'Tavaszi tekercs', '["A"]', 'Ellenőrizendő: szója (F)?', 'V', 'fagyosan sütve', 31);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-033', 'kiskopar', 'etel', 'Sushi — előételek', 'Edamame', '["F"]', 'Ellenőrizendő: szezámolajon pirítva → K?', 'V', 'serpenyőben átpirítva', 32);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-034', 'kiskopar', 'etel', 'Sushi — maki, nigiri', 'Lazac · tonhal', '["D"]', NULL, 'N', 'CCP 5, CCP 6; rendelésre', 33);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-035', 'kiskopar', 'etel', 'Sushi — maki, nigiri', 'Torpedórák', '["A", "B"]', 'Ellenőrizendő: panír: tojás (C)?', 'N', 'CCP 6; rendelésre', 34);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-036', 'kiskopar', 'etel', 'Sushi — maki, nigiri', 'Surimi', '["A", "B", "D"]', 'Ellenőrizendő: surimi: tojás (C), szója (F)?', 'N', 'CCP 5, CCP 6; rendelésre', 35);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-037', 'kiskopar', 'etel', 'Sushi — maki, nigiri', 'Tigrisrák', '["B"]', NULL, 'N', 'CCP 6; rendelésre', 36);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-038', 'kiskopar', 'etel', 'Sushi — maki, nigiri', 'Japán retek · avokádó · uborka', '[]', 'Ellenőrizendő: pácolt retek: szulfit (L)?', 'N', 'CCP 6; rendelésre', 37);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-039', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Lazac–avokádó', '["D", "K"]', NULL, 'N', 'CCP 5, CCP 6; rendelésre', 38);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-040', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Torpedórák–avokádó', '["A", "B", "K"]', NULL, 'N', 'CCP 6; rendelésre', 39);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-041', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Philadelphia', '["D", "G", "K"]', NULL, 'N', 'CCP 5, CCP 6; rendelésre', 40);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-042', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Spicy tuna', '["A", "B", "C", "D", "K"]', 'Ellenőrizendő: chili mayo: mustár (J)?', 'N', 'CCP 5, CCP 6; rendelésre', 41);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-043', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Vega', '["A", "K"]', 'Ellenőrizendő: teriyaki: szója (F)', 'N', 'CCP 6; rendelésre', 42);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-044', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Maki box', '["A", "B", "D"]', 'Ellenőrizendő: surimi: C, F?', 'N', 'CCP 5, CCP 6; rendelésre', 43);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-045', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', 'Sushi box', '["B", "D"]', NULL, 'N', 'CCP 5, CCP 6; rendelésre', 44);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-046', 'kiskopar', 'etel', 'Sushi — uramaki, válogatások', '2 személyes box', '["A", "B", "D", "G"]', 'Ellenőrizendő: Philadelphia van benne → szezám (K) hiányzik', 'N', 'CCP 5, CCP 6; rendelésre', 45);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-047', 'kiskopar', 'etel', 'Sushi — kísérők', 'Szójaszósz (minden sushi mellé)', '[]', 'Ellenőrizendő: nincs az étlapon: szója (F), glutén (A)', NULL, NULL, 46);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-048', 'kiskopar', 'etel', 'Sushi — kísérők', 'Wasabi', '["J"]', NULL, NULL, NULL, 47);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-049', 'kiskopar', 'etel', 'Sushi — kísérők', 'Gyömbér', '[]', 'Ellenőrizendő: szulfit (L), édesítőszer?', NULL, NULL, 48);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-050', 'kiskopar', 'etel', 'Sushi — kísérők', 'Teriyaki szósz', '["A"]', 'Ellenőrizendő: szója (F)', NULL, NULL, 49);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-051', 'kiskopar', 'etel', 'Sushi — kísérők', 'Chili mayo', '["C"]', 'Ellenőrizendő: mustár (J)?', NULL, NULL, 50);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-052', 'kiskopar', 'etel', 'Sushi — kísérők', 'Sweet chili szósz', '[]', NULL, NULL, NULL, 51);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-053', 'kiskopar', 'ital', 'Italok', 'Sörök (alkoholmentes is)', '[]', 'Ellenőrizendő: árpa, búza: glutén (A) — az itallapon jelölendő', NULL, NULL, 52);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-054', 'kiskopar', 'ital', 'Italok', 'Borok, pezsgők, forralt bor, cider', '[]', 'Ellenőrizendő: szulfit (L)', NULL, NULL, 53);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-055', 'kiskopar', 'ital', 'Italok', 'Cappuccino, caffè latte, forró csokoládé', '[]', 'Ellenőrizendő: tej (G)', NULL, NULL, 54);
INSERT INTO dishes (id, unit_id, kind, menu_group, name, allergens, allergen_note, prep_mode, prep_note, sort) VALUES ('d-056', 'kiskopar', 'ital', 'Italok', 'Koktélok, limonádék, szörpök', '[]', 'Ellenőrizendő: a szirup címkéje szerint', NULL, NULL, 55);
