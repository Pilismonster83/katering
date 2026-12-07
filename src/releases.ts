// Alkalmazás frissítések (az MTB ONE „Alkalmazás frissítések” paneljének mintájára): dátum, modul, rövid leírás.
// Minden kiadással új sor kerül a lista elejére (a legfrissebb elöl). Dolgozói nyelven, a felhasználónak szól.

export interface Release {
  date: string; // YYYY-MM-DD
  module: string;
  text: string;
}

export const RELEASES: Release[] = [
  { date: "2026-12-07", module: "Tudástár", text: "Fagyasztás: a vásárolt húspogácsa a beérkezés napján, érintetlenül lefagyasztható (feltételek a kártyán); tojás: mosatlanul tároljuk, mosni csak közvetlenül feltörés előtt szabad." },
  { date: "2026-12-04", module: "Készlet, standolás", text: "Standolás telefonon gyári vonalkóddal (kamera vagy vonalkódolvasó), teli darab + nyitott üveg grammban; receptek (ital, koktél, étel), bevételezés a ONE-számlákból, Fruit-eladás betöltése, eltéréskimutatás forintban." },
  { date: "2026-12-04", module: "Fejlesztési kérések", text: "Kérések oszlopos táblán (Kérés, Elfogadva, Folyamatban, Kész), kereséssel, modul- és személyszűrővel; az „Új kérés” ablakban formázott leírás, kapcsolódó hivatkozás és képernyőkép-beillesztés." },
  { date: "2026-12-04", module: "Kezdőlap", text: "Backoffice-kezdőlap modulcsempékkel: számítógépen az admin ide érkezik; a csempék mutatják, hol van teendő (nyitott eltérés, jóváhagyandó kérés, jogszabályváltozás…)." },
  { date: "2026-12-04", module: "Alkalmazás frissítések", text: "Új lista a kezdőlapon: mi változott az alkalmazásban, dátummal és modullal." },
  { date: "2026-12-04", module: "Jogszabályfigyelő", text: "21 vendéglátásra, HACCP-ra, pénztárgépre, NTAK-ra vonatkozó jogszabály hatályos változata a Nemzeti Jogszabálytárban, napi ellenőrzéssel, értesítéssel, „Tudomásul vettem” és „Átvezettük” gombbal." },
  { date: "2026-12-04", module: "Fejlesztési kérések", text: "Bárki beadhat fejlesztési kérést (telefonon: Fiókom → Fejlesztési kérés), képernyőfotóval; státusz, hozzászólás, értesítés." },
  { date: "2026-12-04", module: "Árrés-figyelő", text: "Utolsó beszerzési ár a ONE beszállítói számláiból a menüárhoz mérve: nominális és %-os árrés, színkód, ármozgás." },
  { date: "2026-12-03", module: "Beosztás", text: "Műszakok a saját naptárban: titkos iCal-feliratkozás (Google, iPhone)." },
  { date: "2026-12-03", module: "Beosztás", text: "Műszakvállalás havi naptárban (nap és idősáv); az admin visszaigazolja, és magát is beoszthatja." },
  { date: "2026-12-01", module: "Beosztás", text: "Elérhetőség, szabadságkérés, cserekérés kolléga elfogadásával és vezetői jóváhagyással; további egységek felvétele." },
  { date: "2026-12-01", module: "Vezetői eszközök", text: "Műszak végi átnézés, havi belső ellenőrzés, oktatás és M13 nyilatkozat." },
  { date: "2026-12-01", module: "Hatóság, iratok", text: "Hatósági ellenőrzések csempéi és dokumentumtár; dolgozói iratot csak a dolgozó, az ügyvezető és a könyvelő lát." },
  { date: "2026-12-01", module: "Kassza", text: "Pultos műszakzárás kasszazárással vagy kasszaátadással; kettős szerepnél választható, melyik zárul; vissza gomb mindenhol." },
  { date: "2026-12-01", module: "Rendezvények", text: "Rendezvény és kitelepülés sablonból: szakaszos listák felelőssel, határidővel, HACCP-teendők az ételekből, leltárív, lezárás." },
  { date: "2026-12-01", module: "Tudástár", text: "Szabály- és helyzetkártyák, allergénmátrix, termékismeret, „Mi a teendő, ha…”." },
  { date: "2026-12-01", module: "Kassza", text: "Kasszazárás: zárólap, címletjegyzék, egyeztetés, bizonylatfotók, indokolt javítás változásnaplóval, Excel-letöltés." },
  { date: "2026-12-01", module: "HACCP-naplók", text: "Hőkezelés, lehűtés időzítővel, halátvétel, sushi-rizs, saját fagyasztás, olajcsere, ételminta, hőmérő-ellenőrzés, áruátvétel." },
  { date: "2026-12-01", module: "Beosztás", text: "Heti beosztás közzététellel és nyugtázással, értesítések a telefonra, vezetői üzenet, emlékeztetők; QR-címke berendezésenként." },
  { date: "2026-12-01", module: "E-napló", text: "E-napló láttamozással; nem megfelelőségi és incidensjelentés fényképpel." },
  { date: "2026-12-01", module: "Selejtezés", text: "Selejtezési jegyzőkönyv: rögzítés telefonon, admin hitelesítés, PDF e-mailben a könyvelésnek." },
  { date: "2026-12-01", module: "Mai teendők", text: "Napi rutinok és feladatlisták; rendkívüli nyitvatartás." },
  { date: "2026-12-01", module: "Alap", text: "Belépés, műszak, hűtőnapló, eltérésnapló, backoffice." },
];
