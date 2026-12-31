# Katering – Kiskopár HACCP

A Kiskopár Bisztró HACCP eljárásrendjének (HACCP-ER-01) digitális naplója: mobil app a konyhának és pultnak, back-office a vezetőknek. Cím: **https://www.katering.mtb.group**

## Felépítés

| Rész | Megoldás |
|---|---|
| Futtatás | Cloudflare Worker (Hono) + statikus felület (Workers Static Assets) |
| Adatbázis | Cloudflare D1 (`migrations/`) – minden adat egységhez (telephelyhez) tartozik |
| Felület | Build nélküli PWA (`public/`): telefonra telepíthető, egy app telefonos és backoffice nézettel |
| Belépés – vezetők, könyvelő | Microsoft-fiók (Entra ID, OAuth2 v2.0 + PKCE), az MTB-s tenant (`9fab2fd7-…`); csak előre felvett fiók léphet be |
| Belépés – dolgozók | Felhasználónév + jelszó (PBKDF2) saját telefonon; első jelszót az admin adja ki, első belépéskor kötelező csere; 5 hibás próbálkozás után 15 perc zárolás |
| Munkamenet | 30 napos, használatkor megújuló `__Host-` süti; a backoffice-ból azonnal visszavonható |
| Védelem | CSP, same-origin ellenőrzés minden módosító kérésnél, jogosultság mindig a kiszolgálón |

### Szerepek (specifikáció 2.1)

- **Munkaszerep:** pultos (pulti berendezések), szakács (konyhai berendezések). Akinek kettő van, műszakkezdéskor választ; „Mindkettő” és szerepváltás csak *Kombinált műszak* joggal.
- **Kiegészítő jogok:** sushi-felelős, műszakfelelős, kombinált műszak, eltérés-riasztás, továbbított értesítés, kasszazárás, rendezvényfelelős.
- **Vezetői szerep:** szuperadmin (ügyvezető), admin (üzletvezető, HACCP-felelős), könyvelő-bérszámfejtő. Vezetői szerepet csak a szuperadmin ad.

### 1. ütem tartalma

- Egység, induló személyek (2.5) és berendezések (4.1): `migrations/0002_kiskopar_indulo_adatok.sql`
- **Műszak** (2.3): kezdés szerepválasztással, folytatás kijelentkezés után is, szándékos lezárás (el nem végzett feladatnál indoklással), lezáratlan műszak jelölése másnap nyitástól, vezetői lezárás; szerepváltás naplózva
- **Hűtő- és fagyasztónapló** (CCP 1): nyitási és zárási mérés, határérték-figyelés (eltérés → kötelező intézkedés, automatikus M11-bejegyzés, 1 órás újramérés; selejtküszöb fölött selejtezési útmutató), utólagos rögzítés jelölése, javítás csak új bejegyzéssel és indoklással, offline puffer a telefonon
- **Eltérésnapló** (M11): automatikus és kézi felvétel, ok és megelőzés, lezárás csak admin joggal
- **Backoffice:** mai állapot, hűtőnapló szűréssel, eltérések, műszakok, **Jogosultságok**, **Beállítások** (egység, nyitvatartás, rendkívüli zárva tartás, értesítési alapértékek), berendezések, **változásnapló** (ki, mikor, melyik mező, régi → új érték)
- **Kimutatás:** időszakra, nyomtatható A4-es nézet („Nyomtatás / mentés PDF-ként”), fejlécben a cégadatok és a FELIR-szám

Később: percenkénti időzített futtatás (feladatok, emlékeztetők), web push, további naplók – lásd a specifikáció 8. fejezetét.

## Első telepítés (egyszer)

1. **Entra alkalmazásregisztráció** (Entra admin center → App registrations → New):
   - Név: `Katering`, *Accounts in this organizational directory only* (egytenantos)
   - Redirect URI (Web): `https://katering.mtb.group/auth/callback` és az ideiglenes `https://katering.mtb-group.workers.dev/auth/callback` (helyi teszthez: `http://localhost:8787/auth/callback`)
   - Certificates & secrets → új client secret
   - API permissions: `openid`, `profile`, `email` (Microsoft Graph, delegated) a belépéshez
   - A selejtezési jegyzőkönyv e-mailjéhez: `Mail.Send` (Microsoft Graph, **application**) + *Grant admin consent*. Ezt korlátozd egyetlen postafiókra (hello@kiskopar.hu), hogy az app máséval ne küldhessen: Exchange Online PowerShellben `New-ApplicationAccessPolicy -AppId <client ID> -PolicyScopeGroupId hello@kiskopar.hu -AccessRight RestrictAccess -Description "Katering: csak hello@"` (vagy az újabb *RBAC for Applications* szerepkör-hozzárendeléssel). A feladó és a címzettek a backoffice → Beállítások → Selejtezési jegyzőkönyv részben módosíthatók.
   - Az *Application (client) ID* kerüljön a `wrangler.jsonc` → `ENTRA_CLIENT_ID` mezőbe
2. **D1 adatbázis:** `npx wrangler d1 create katering`, a kapott azonosító a `wrangler.jsonc` → `database_id` mezőbe, majd `npm run db:migrate:remote`.
3. **Titok:** `npx wrangler secret put ENTRA_CLIENT_SECRET` (csak itt, soha ne a repóba vagy chatbe).
4. **Induló adatok:** a migráció felveszi a Kiskopár Bisztrót, az induló személyeket (Széles Ákos szuperadmin) és a berendezéseket. A dolgozók első jelszavát az admin adja ki a Jogosultságok lapon.
5. **Telepítés:** `npm run deploy`.

**GitHubról (helyi Node.js nélkül):** a repó titkai közé kell az `MTB_CLOUDFLARE_API_TOKEN` és az `MTB_CLOUDFLARE_ACCOUNT_ID`, utána az `eles` ágra pusholás indítja az `.github/workflows/eles-telepites.yml` folyamatot. Amíg a saját cím nincs bekötve, a Katering a `https://katering.<fiók>.workers.dev` címen indul (a futás összegzése kiírja). A Microsoft-belépéshez az Entra-alkalmazás azonosítója `MTB_ENTRA_CLIENT_ID`, a titka `MTB_ENTRA_CLIENT_SECRET` néven kerül a repó titkai közé. Ez létrehozza a D1-et és az R2-t (ha még nincs), migrál és telepít. Amíg a Microsoft-belépés nincs bekötve, az első indításnál a commit üzenetbe `[elso-admin]` kell: létrejön a `katering.admin` szuperadmin, az első jelszava a futás összegzésébe kerül, belépéskor cserélni kell.

**Végleges cím (`katering.mtb.group`):** az `mtb.group` zónát a Tukan kezeli a saját Cloudflare-fiókjában, ezért a Worker nem kaphat közvetlenül egyéni domaint. A `cim-atjaro/` egy apró Pages-projekt, amely minden kérést továbbad a `katering` Workernek; a telepítő ehhez veszi fel a címet, és kiírja a CNAME célcímét. A Tukan DNS-ében: `katering` CNAME → a kiírt `….pages.dev` cím. A tokenhez ehhez *Cloudflare Pages: Edit* jog is kell.

## Tesztpéldány (kipróbáláshoz)

Külön Worker (`katering-teszt`) és külön D1 (`katering-teszt`), `workers.dev` címen; az éles adatokhoz nem nyúl. Belépés jelszavas próbafiókokkal (Microsoft-belépés itt nincs bekötve).

```bash
npm install
npx wrangler login                       # böngészőben a cégcsoport Cloudflare-fiókjával
npx wrangler d1 create katering-teszt    # a kapott azonosító a wrangler.jsonc → env.teszt → database_id mezőbe
npm run teszt:migrate
npm run teszt:deploy                     # a végén kiírja a https://katering-teszt.<…>.workers.dev címet
npm run teszt:fiokok                     # próbafiókok véletlen jelszóval, csak a saját gépen jelennek meg
```

GitHubról is telepíthető (helyi Node.js nélkül): a repó titkai közé kell a `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, D1: Edit jogosultsággal) és a `CLOUDFLARE_ACCOUNT_ID`, utána a `teszt-peldany` ágra pusholás indítja a `.github/workflows/teszt-telepites.yml` folyamatot. A próbafiókok jelszava ilyenkor a futás összegzésében jelenik meg, és első belépéskor cserélni kell. Új próbafiók-jelszavakat az a push kér, amelynek commit üzenetében szerepel a `[fiokok]` jelölés; a többi push csak frissíti a kódot és az adatbázis-sémát.

Próbafiókok: `tesztadmin` (szuperadmin, mobilon is dolgozhat), `farkas.nikolett` (pultos + szakács), `kotyuk.beatrix` (szakács), `thuma.zsofia` (pultos). A `teszt:fiokok` újrafuttatva új jelszavakat ad. Törlés: `npx wrangler delete --env teszt` és `npx wrangler d1 delete katering-teszt`.

## Értesítések és időzített futás (4. ütem)

- **Web push:** tartalom nélküli jelzés VAPID-aláírással. A kulcspárt a Worker első használatkor maga állítja elő, és a D1 `app_secrets` táblájában tartja (a Beállítások lap nem mutatja). Külön titkot nem kell beállítani. Ha a kulcspár törlődik, mindenkinek újra be kell kapcsolnia az értesítést.
- **A zárolt képernyőn** csak általános szöveg jelenik meg („Kiskopár: új feladatod van — nyisd meg”); a részletet az alkalmazás tölti be belépés után.
- **Percenkénti futás** (`triggers.crons` a `wrangler.jsonc`-ben): feladat-emlékeztető a műszakban lévőknek, műszak előtti emlékeztető, hiányzó kezdés jelzése a vezetőnek, meg nem nyitott értesítés ismétlése és továbbítása. Helyben: `wrangler dev --test-scheduled`, majd `POST /cdn-cgi/local/explorer/api/local/scheduled?worker=katering` `{"cron":"* * * * *"}` törzzsel.
- **QR-címkék:** Backoffice → Berendezések → QR-címkék nyomtatása. A kód a `/#/m/meres/<berendezés>` címre mutat, a mérés műszak közben rögtön megnyílik.

## Többi HACCP-napló (5. ütem)

Hőkezelés és melegen tartás (M4), lehűtés (M5), halátvétel és hal felbontása (M6), sushi-rizs (M7), saját fagyasztás (M8),
sütőolaj-csere (M9), hőmérő-ellenőrzés (M10), ételminta (M12) és áruátvétel egy közös `haccp_logs` táblában
(`src/haccp.ts`: mezők, határértékek, teendők; `src/routes/haccp.ts`). Határérték-túllépésnél kötelező az intézkedés,
és eltérés nyílik (riasztással). Időzítők a percenkénti futásban: lehűtés 2 órás mérése, melegen tartás óránként,
sushi-rizs +3 óra, felbontott hal +24 óra, ételminta +72 óra. Javítás új bejegyzéssel, indoklással.

## Kasszazárás (6. ütem)

Napi zárólap a Bisztróra vagy kitelepülésre (`cash_closings`, `src/cash.ts`, `src/routes/cash.ts`): forgalom, kártya
(terminál és pénztárgép, különbözet), készpénz, címletjegyzék 20 000–5 Ft, egyeztetés, bizonylatfotók. Eltérésnél
kötelező megjegyzés; lezáráskor a borítékba tehető összeg (a váltó a Beállításokban: `kassza_valto`). Minden mentés
mezőnként a változásnaplóba kerül; lezárás után csak indoklással javítható. Rögzítés: Kasszazárás jog; megtekintés:
a saját, a szuperadmin és a könyvelő mindet, másnak a „Kasszazárások megtekintése” joggal. Excel: `/api/cash/export.xlsx`.
A `source` oszlop egy későbbi saját kasszaprogram adatainak fogadására van fenntartva.

## Tudástár (7. ütem)

- **Szabálykártyák:** a HACCP-eljárásrend III. része és „a hat szám”, kereshetően; a CCP-teendők külön kártyákon.
- **„Mi a teendő, ha…”** gomb minden HACCP-naplónál és a hűtőmérésnél: az adott naplóhoz rendelt kártyák, az eltérés-kártyák elöl.
- **Helyzetkártyák:** teendők, mit ne tegyél, hívható számok, egy gombbal értesítés a vezetőnek (admin + eltérés-riasztás címzettje), előre kitöltött jelentés. A dolgozó csak a vezetőség által jóváhagyott kártyát látja; szövegmódosítás után a kártya újra jóváhagyásra vár.
- **Allergénmátrix (M3) és készítési mód (M2):** ételenként; „a vendég nem ehet” szűrő; az ellenőrizetlen tételeknél „kérdezd a konyhát”. Szerkeszteni csak a backoffice **Ételek, allergének** lapján lehet.
- **Termékkártya:** leírás, eredet, ízvilág, kínálás, vendégkérdések, fénykép, „új a kínálatban”, nyugtázás kérése (változatonként). Különleges ital: a Beállításokban megadott árküszöb fölött automatikusan, tételenként kézzel felülírható.

## Rendezvény és kitelepülés (8. ütem)

- **Rendezvény** sablonból indul (Backoffice → Rendezvények, vagy a Rendezvényfelelős jogú dolgozó a telefonján). Adatlap: időpont, helyszín, megrendelő, létszám, jelleg, kínálat, különleges kérések, ár és előleg, felelős, személyzet.
- **Szakaszos listák:** Egyeztetés → 2–4 héttel előtte → 1 héttel → 2–3 nappal → Előző nap → Aznap → Utána; a szakasz a nap közeledtével nyílik meg. Minden tételnek felelőse és határideje van; az esedékes teendőről reggel 8 után értesítés megy (személyenként, rendezvényenként egy). A Mai teendőimen „Rendezvény-teendőim” kártya.
- **Ételek** (adagszám, tálalás módja) → HACCP-teendők maguktól: melegen tartás félóránként, lehűtés és újramelegítés, ételminta 29 adag fölött; a tétel az előre kitöltött naplót nyitja.
- **Kitelepülés** a „Kitelepülés eljárásrendje” (2025, rev0) szerinti listával; önállóan vagy rendezvényhez kapcsolva. **Leltárív:** kivitt és visszahozott mennyiség, fogyás, várható bevétel, eszközhiány, összevetés a kitelepülési kasszazárással.
- **Lezárás** csak a tapasztalatok kitöltésével; az admin egy gombbal a sablonba emeli a tanulságot (új tétel vagy megjegyzés egy tételhez, „év · esemény” forrással). Sablonok: Backoffice → Rendezvény-sablonok (másolással jellegenként több).

## Műszakzárás, kasszaátadás, menü (Ákos kérése, 2026-12-01)

- Pultos szerep zárásához a napi Bisztró-kasszát le kell zárni, vagy át kell adni a következő pultosnak (`shift_handovers`, migráció 0014). Kasszazárást ezért minden pultos rögzíthet.
- Átadás: a kimenő pultos címletjegyzékkel átszámolja a fiókot, választ címzettet (vagy bármelyik pultos); a bejövő a saját telefonján veszi át (`#/atadas/<id>`): látja a fiókot, a nyitott pult-feladatokat és a zárólap eddigi adatait. Átvételkor a zárólap pultosa ő lesz, és ha nincs műszakja, pultosként elindul. Eltérésnél indoklás kell, a vezetők és a riasztás címzettjei értesítést kapnak.
- Kettős szerepnél záráskor választható: csak a szakács, csak a pultos, vagy mindkét szerep (a műszak a másikkal fut tovább).
- Rendezvények és kitelepülések: külön kártya a Mai teendőim képernyőn, és külön főmenüpont (telefonon „Esemény”). A backoffice telefonon a fejléc ikonjáról érhető el.
- Vissza gomb a fejlécben minden nem főmenü oldalon: az alkalmazáson belül az előző oldalra lép, közvetlen megnyitásnál a szülőoldalra.

## Hatósági ellenőrzések és dokumentumtár (9. ütem)

- Migráció 0015: `authorities`, `authority_items` (induló lista a spec 4.8 táblázatából, 8 hatóság), `inspections`, `inspection_tasks`, `documents`, `document_access_log`; beállítás `irat_lejarat_nap` (30).
- Telefonon „Hatósági ellenőrzés érkezik” (`#/hatosag`): általános lépések, „Vezető értesítése most” (riasztás az adminoknak és az ügyvezetőnek), hatóságonként mit szoktak kérni, tételenként a bemutatható irat vagy a kimutatás. Ellenőrzés rögzítése (`#/hatosag/uj`) jegyzőkönyv-fotóval és határidős teendőkkel; a határidők a vezetőnél feladatként és a Mai teendőim kártyán jelennek meg.
- Iratok: céges (vezetők; „műszakban bemutatható” jelöléssel a műszakban lévő dolgozó is) és dolgozói (csak a dolgozó, a szuperadmin és a könyvelő-bérszámfejtő; az admin sem). A fájlok csak a `/api/docs/:id/file/:fid` útvonalon, belépve, `no-store` fejléccel érhetők el (a `/api/files` az iratot nem adja ki). Megnyitás, letöltés, nyomtatás, bemutatás naplózva (`document_access_log`), a backoffice-ban iratonként megnézhető. Az R2 a fájlokat titkosítva tárolja.
- Időzített: reggel 8 után lejáró iratok (beállított nap, 7 nap, lejárat napja) és hatósági határidők (3 nappal előtte, aznap, lejárt).
- Backoffice: Hatósági ellenőrzések (lista, hatóságok és tételeik szerkesztése), Céges iratok, Dolgozói iratok.

## Vezetői eszközök (10. ütem)

- **Műszak végi átnézés** (`#/atnezes`): a műszakfelelős a saját területét (pult/konyha), az admin mindkettőt nézi át: kész és elmaradt feladatok, a nap eltérései, HACCP-bejegyzések, műszakok. Ha maradt el feladat, megjegyzés kötelező. Területenként naponta egyszer; zárás előtt fél órától emlékeztető a műszakban lévő műszakfelelősnek (ha nincs, az adminnak). Visszanézés: Backoffice → Műszak végi átnézések.
- **Havi belső ellenőrzés** (Backoffice → Havi belső ellenőrzés): az eljárásrend 26.6 pontjának 16 kérdése, piszkozat és lezárás. Lezáráskor minden eltérésből eltérésnapló-bejegyzés lesz. A hónap 25-étől emlékeztető az adminoknak, amíg nincs lezárva.
- **Oktatás** (Backoffice → Oktatás): alkalmak (belépő, allergén, sushi, éves ismétlő, rendkívüli) résztvevőkkel; a résztvevő értesítést kap, és a telefonján fogadja el az M13 megismerési nyilatkozatot (a szöveg változata tárolódik). Dolgozónkénti hiánylista: belépő és allergén mindenkinek, sushi a sushi-joggal rendelkezőknek, éves ismétlő 365 naponként.
- A reakcióidő-kimutatás Ákos döntése szerint kimarad.
- Migráció: `0016_vezetoi_eszkozok.sql` (csak új táblák).

## Elérhetőség, csere, további egységek (11. ütem)

A szenzoros hőmérséklet-fogadás Ákos döntése szerint egyelőre kimarad.

- **Elérhetőség és szabadság** (telefon: Beosztás → „Mikor nem érek rá, szabadság”, `#/m/beosztas/elerhetoseg`): egy napra vagy hetente ismétlődve, egész nap vagy időablakban. A szabadságkérésről a vezető dönt (Backoffice → Szabadság és csere). A beosztás szerkesztőjében a nap mellett látszik, ki nem ér rá, és az Ellenőrzés figyelmeztet, ha mégis be van osztva.
- **Cserekérés** (`#/m/beosztas/csere`): a saját, közzétett műszak átadása bárkinek (akinek megvan a szerepe) vagy egy kollégának, illetve csere egy kolléga műszakjára. A kolléga elfogadja, a vezető jóváhagyja; jóváhagyáskor a beosztás és a közzétett pillanatkép is módosul (a két érintettnek nem kell újra nyugtáznia). Elutasításnál indoklás kötelező. Múltbeli műszakra a kérés lejár.
- **További egységek** (Backoffice → Egységek, csak szuperadmin): új egység a törzsadatok átmásolásával (listák, beállítások, tudástár tervezetként, hatósági listák, rendezvény-sablonok, kérésre étlap). A berendezéseket és a dolgozók szerepeit az új egységben kell beállítani; meglévő dolgozó a Jogosultságok lapon adható hozzá. Egységváltás a fejlécben.
- Migráció: `0017_elerhetoseg_csere.sql` (csak új táblák).

## Műszakvállalás havi naptárban (Ákos kérése, 2026-12-03)

- A dolgozó a telefonján (Beosztás → „Havi naptár”, `#/m/beosztas/naptar`) bejelöli, melyik nap milyen idősávban vállal munkát; több nap egyszerre is kijelölhető. Látja a visszaigazolt műszakjait, a „nem kell” jelzéseket és a jóváhagyott szabadságot.
- Az admin a Backoffice → Beosztás → Havi nézetben a „Vállalások” oszlopban visszaigazolja („Beosztom”: szerep és idő megadható; üres műszakhelyre kerül, ha van) vagy jelzi, hogy nem kell (indoklás nem kötelező). A dolgozó mindkettőről értesítést kap. Ha a hét már közzé van téve, a módosítás rögtön megjelenik, külön nyugtázás nélkül.
- Az admin magát is beoszthatja („+ magam”), ha van munkaszerepe (Jogosultságok).
- Migráció: `0018_muszak_vallalas.sql` (csak új tábla).

## Műszakok a saját naptárban (Ákos kérése, 2026-12-03)

- Fiókom vagy Beosztás → Havi naptár → „Műszakjaim a saját naptáramban”: dolgozónként titkos, csak olvasható iCal-link (`/naptar/<token>.ics`). Gombok: Google Naptárba (Androidon is így), iPhone/Mac (webcal), link másolása; új link kérésekor a régi megszűnik, ki is kapcsolható.
- A naptárba a közzétett beosztás és a visszaigazolt vállalások műszakjai kerülnek (elmúlt 30 nap, következő 120 nap), minden egységből. A naptáralkalmazások pár óránként frissítenek.
- A `/naptar/*` útvonal belépés nélkül, a worker felé megy (`run_worker_first`). Migráció: `0019_naptar_feliratkozas.sql` (csak új tábla).

## Helyi fejlesztés

```bash
npm install
cp .dev.vars.example .dev.vars   # APP_URL=http://localhost:8787
npm run db:migrate:local
npm run dev
```

Helyi próbához (Microsoft-belépés nélkül) adj jelszót egy induló dolgozónak, vagy vegyél fel egy jelszavas teszt-admint:

```bash
H=$(node scripts/hash-password.mjs 'legalabb-10-karakter')
npx wrangler d1 execute katering --local --command \
  "INSERT INTO users (id,display_name,auth_method,username,password_hash,must_change_password) VALUES ('u-teszt','Teszt Admin','password','tesztadmin','$H',0);
   INSERT INTO memberships (user_id,unit_id,leader_role) VALUES ('u-teszt','kiskopar','admin');"
```

Ellenőrzés: `npm run typecheck` és `npm test`.

## Árrés-figyelő (admin)

Backoffice → **Árrés-figyelő** (csak admin és szuperadmin). Termékenként az utolsó beszerzési egységár a ONE-ba rögzített beszállítói számlákból (NAV-adat), a számla ÁFA-kulcsával bruttósítva, összevetve a bruttó menüárral: nominális és %-os árrés a bruttó menüárhoz képest (eltérő ÁFA-kulcsnál a nettó árrés is látszik), színkód (piros = elolvadt, sárga = figyelni; küszöb kategóriánként), utolsó beszerzési forrás és dátum, és hogy az ár mennyit mozdult az előző beszerzéshez képest (ugyanannál a számlatételnél). Első körben üdítők, sörök, borok, töményitalok (üveges ár), szörpök, rágcsák.

- **Menüárak:** a Fruit *Törzsadatok → Termék árak* táblázata beillesztve (`POST /api/margin/items/import`). A cikktörzs (`sale_items`, `sale_item_prices`) a későbbi kassza alapja: egy sor egy eladható kiszerelés, az árváltozás dátummal megmarad; a kassza a `GET /api/margin/changes?since=` végponttal követi a változásokat.
- **Beszerzés:** a ONE NAV beszállítói számlatételeinek JSON-exportja (`POST /api/margin/purchases/import`, cég a `one_ceg` beállítás szerint, Kiskopár: `PIL`). Betétdíj, göngyöleg, jóváírás, kerekítés, szállítási díj nem számít árnak; kedvezményes sornál a sor összegéből számol. A közvetlen ONE-szinkron a ONE API-kulcsával jön.
- **Párosítás:** a számlatétel (normalizált név) egyszer köthető a menütételhez, kiszereléssel (×: hány eladási egység lesz egy beszerzési egységből; 30 l-es hordó, 0,5 l → 60). A rendszer javasol; az egyértelmű egyezések egy gombbal elfogadhatók. A konyhai alapanyagok „nem menütétel”-ként elrejthetők.

## Jogszabályfigyelő (admin)

Backoffice → **Jogszabályfigyelő** (az MTB ONE jogszabályfigyelőjének mintájára). A bisztróra vonatkozó jogszabályok (élelmiszer-higiénia, vendéglátás, NTAK, pénztárgép és adó, foglalkoztatás, munka- és tűzvédelem, hulladék, fogyasztóvédelem) hatályos változata a Nemzeti Jogszabálytárban. Induló lista: 19 njt-jogszabály + 2 uniós rendelet kézi figyeléssel (migráció 0021).

- **Ellenőrzés:** naponta egyszer, reggel 5 órától (a percenkénti cron jogszabályonként, legfeljebb 3-at percenként), vagy kézzel az *Ellenőrzés most* gombbal. Forrás: `POST https://njt.jog.gov.hu/ajax/collectAllDocumentVersion.json` (`documentId=2007-68-20-82`), ez adja a hatályos és a már kihirdetett, később hatályba lépő változatokat (a 3000-01-01 = dátum nélküli módosítás).
- **Jelzések:** *változott* (új hatályos változat, nincs tudomásul véve), *átvezetendő* (az eljárásrend régebbi változathoz igazodik), *várható módosítás*, *kézi* (nem njt-link), *hiba*. Új hatályos változatnál és új várható módosításnál az adminok értesítést kapnak.
- **Tudomásul vettem** = látta; **Átvezettük** = az eljárásrend, a listák, a tudástár már a hatályos változathoz igazodnak (nyilvántartási dátum). Minden lépés a jogszabály történetében és a változásnaplóban.

## Fejlesztési kérések

Mindenki beadhat kérést a Katering fejlesztésére (telefonon: *Fiókom → Fejlesztési kérés*, `#/fejlesztes`; backoffice: *Fejlesztési kérések*), az MTB ONE kérés-kártyáinak mintájára: cím, részletek, érintett menü, sürgősség, képernyőfotó (`attachments.owner_type = 'fejlesztes'`). Az egység minden tagja látja és hozzászólhat. Státusz (beküldve → elfogadva → folyamatban → kész / elutasítva) és prioritás: admin; a szerző a még beküldött kérését szerkesztheti. Értesítés: új kérésről az adminok, státuszváltásról a szerző, hozzászólásról a szerző és a korábbi hozzászólók (nem admin hozzászólásáról az adminok is).

## Backoffice-kezdőlap és alkalmazás frissítések

Számítógépen (legalább 900 px széles ablakban) a vezető belépés után a **Kezdőlapon** (`#/bo`) nyit, az MTB ONE mintájára: a backoffice modulok csoportosított csempéken, a teendő-számlálóval (`GET /api/dashboard`: nyitott eltérés, selejtezés, jelentés, jóváhagyandó szabadság/csere, visszaigazolandó vállalás, piszkozat kasszazárás, közelgő rendezvény, tudástár-tervezet, nyitott hatósági intézkedés, jogszabályváltozás, beküldött fejlesztési kérés). A régi „Mai állapot” lap: `#/bo/mai`. Telefonon a dolgozói nézet (Mai teendőim) marad a kezdőoldal.

Jobb oldalt az **Alkalmazás frissítések** görgethető listája (dátum, modul, leírás). A lista a `src/releases.ts` fájlban van: minden kiadásnál új sor kerül az elejére.

A kérések oszlopos táblán (Kérés / Elfogadva / Folyamatban / Kész, kérésre Elutasítva) jelennek meg, kereséssel, modul- és személyszűrővel; az „Új kérés” ablakban formázott leírás (félkövér, dőlt, aláhúzott, felsorolás, hivatkozás), kapcsolódó hivatkozás és képernyőkép-beillesztés. A formázott leírást a kiszolgáló szűri (`sanitizeHtml`: csak b/i/u/lista/bekezdés/sortörés és http(s)/mailto hivatkozás marad), migráció 0022.
