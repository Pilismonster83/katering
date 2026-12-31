// Backoffice-kezdőlap (az MTB ONE mintájára): a modulok csempéken, csoportosítva, teendő-számlálóval;
// mellette az „Alkalmazás frissítések” görgethető listája (dátum, modul, leírás).
import { api, esc } from "./lib.js";

const P = {
  home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
  therm: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  clip: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/>',
  alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  report: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  book: '<path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  swap: '<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9v.01M18 15v.01"/>',
  percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  food: '<path d="M7 3v8a2 2 0 0 0 4 0V3M9 3v18M16 3c-2 2-2 6 0 8v10"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
  month: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 13l2 2 5-5"/>',
  grad: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  scale: '<path d="M12 4v16M5 20h14M6 8l-3 6h6zM18 8l-3 6h6zM6 8h12"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  msg: '<path d="M4 5h16v11H8l-4 4z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  fridge: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M6 10h12M9 6v2M9 13v3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  building: '<path d="M4 21V5l8-3v19M12 8h8v13M8 8v.01M8 12v.01M8 16v.01M16 12v.01M16 16v.01"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  idea: '<path d="M12 2v2M4.9 4.9l1.4 1.4M2 12h2M20 12h2M17.7 6.3l1.4-1.4"/><path d="M8 16a5 5 0 1 1 8 0c-.6.7-1 1.4-1 2.3V19H9v-.7c0-.9-.4-1.6-1-2.3zM10 22h4"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${P[k] || P.list}</svg>`;

/** Csoportok és csempék: [útvonal, cím, leírás, ikon, szín, számláló kulcsa, jelzés fajtája]. A láthatóságot a menülista dönti el. */
const GROUPS = [
  ["Napi működés", [
    ["#/bo/mai", "Mai állapot", "Nyitvatartás, műszakok, feladatok ma", "home", "c1"],
    ["#/bo/naplo", "Hűtőnapló", "Hőmérséklet-mérések", "therm", "c1"],
    ["#/bo/haccp", "HACCP-naplók", "Hőkezelés, lehűtés, áruátvétel…", "clip", "c1"],
    ["#/bo/elteresek", "Eltérések", "Nyitott eltérések lezárása", "alert", "c1", "elteresek", "bad"],
    ["#/bo/selejtezes", "Selejtezés", "Jegyzőkönyvek hitelesítése", "trash", "c1", "selejtezes", "warn"],
    ["#/bo/jelentesek", "Jelentések", "Nem megfelelőség, incidens", "report", "c1", "jelentesek", "warn"],
    ["#/bo/enaplo", "E-napló", "Bejegyzések, teendők", "book", "c1"],
    ["#/bo/listanaplo", "Listanapló", "Nyitó, záró és napi listák", "list", "c1"],
    ["#/bo/muszakok", "Műszakok", "Ki mikor dolgozott", "clock", "c1"],
  ]],
  ["Beosztás és csapat", [
    ["#/bo/beosztas", "Beosztás", "Heti beosztás, vállalások", "cal", "c2", "vallalasok", "warn"],
    ["#/bo/beosztas/kimutatas", "Beosztási kimutatás", "Órák a bérszámfejtéshez", "chart", "c2"],
    ["#/bo/kerelmek", "Szabadság és csere", "Jóváhagyandó kérések", "swap", "c2", "kerelmek", "warn"],
    ["#/bo/uzenetek", "Üzenetek", "Vezetői üzenet a csapatnak", "msg", "c2"],
    ["#/bo/oktatas", "Oktatás", "Oktatások, jelenlét", "grad", "c2"],
    ["#/bo/jogosultsagok", "Jogosultságok", "Dolgozók, szerepek, jogok", "key", "c2"],
  ]],
  ["Pénzügy", [
    ["#/bo/kassza", "Kasszazárások", "Zárólapok, egyeztetés", "cash", "c3", "kassza", "warn"],
    ["#/bo/arres", "Árrés-figyelő", "Beszerzési ár a menüárhoz", "percent", "c3"],
    ["#/bo/keszlet", "Készlet, standolás", "Standolás, eltérés, receptek", "box", "c3"],
    ["#/bo/kimutatas", "Kimutatás", "HACCP-kimutatás nyomtatásra", "report", "c3"],
  ]],
  ["Rendezvények", [
    ["#/bo/rendezvenyek", "Rendezvények", "Közelgő rendezvények, kitelepülések", "flag", "c4", "rendezvenyek", "info"],
    ["#/bo/sablonok", "Rendezvény-sablonok", "Listák sablonjai", "layers", "c4"],
  ]],
  ["Tudás és megfelelés", [
    ["#/bo/tudastar", "Tudástár", "Szabály- és helyzetkártyák", "bulb", "c5", "tudastar", "warn"],
    ["#/bo/etelek", "Ételek, allergének", "Termékkártyák, allergénmátrix", "food", "c5"],
    ["#/bo/atnezesek", "Műszak végi átnézések", "Napi átnézés", "check", "c5"],
    ["#/bo/havi", "Havi belső ellenőrzés", "Havi lista, lezárás", "month", "c5"],
    ["#/bo/hatosagok", "Hatósági ellenőrzések", "Ellenőrzések, intézkedések", "shield", "c5", "hatosag", "warn"],
    ["#/bo/jogszabalyfigyelo", "Jogszabályfigyelő", "Jogszabályok változásai", "scale", "c5", "jogszabaly", "bad"],
    ["#/bo/iratok", "Céges iratok", "Engedélyek, szerződések", "folder", "c5"],
    ["#/bo/dolgozoi-iratok", "Dolgozói iratok", "Egészségügyi, oktatási iratok", "person", "c5"],
  ]],
  ["Beállítások", [
    ["#/bo/berendezesek", "Berendezések", "Hűtők, QR-címkék", "fridge", "c6"],
    ["#/bo/listak", "Listák", "Feladatlisták szerkesztése", "list", "c6"],
    ["#/bo/beallitasok", "Beállítások", "Egység, értesítések", "gear", "c6"],
    ["#/bo/egysegek", "Egységek", "További egységek", "building", "c6"],
    ["#/bo/valtozasnaplo", "Változásnapló", "Ki mit módosított", "history", "c6"],
    ["#/bo/fejlesztes", "Fejlesztési kérések", "Ötletek, hibák a Kateringhez", "idea", "c6", "fejlesztes", "info"],
  ]],
];

/** visible: a felhasználónak látható backoffice-útvonalak halmaza (a menüből). */
export async function pageDashboard(main, visible, me) {
  const r = await api("/api/dashboard");
  const c = r.counts || {};
  const tile = ([href, title, desc, ic, color, key, kind]) => {
    const n = key ? c[key] || 0 : 0;
    const extra = key === "jogszabaly" && !n && c.jogszabaly_atvezetendo ? `<span class="db-badge warn" title="átvezetendő">${c.jogszabaly_atvezetendo}</span>` : "";
    return `<a class="db-tile ${color}" href="${href}">
      <span class="db-ic">${svg(ic)}</span>
      <span class="db-txt"><b>${esc(title)}</b><span>${esc(desc)}</span></span>
      ${n ? `<span class="db-badge ${kind}">${n}</span>` : extra}
    </a>`;
  };
  const groups = GROUPS.map(([name, tiles]) => [name, tiles.filter(([h]) => visible.has(h))]).filter(([, t]) => t.length);
  const hour = Number(new Intl.DateTimeFormat("hu-HU", { timeZone: "Europe/Budapest", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const hello = hour < 10 ? "Jó reggelt" : hour < 18 ? "Jó napot" : "Jó estét";
  main.innerHTML = `
    <div class="db">
      <div class="db-main">
        <h1>${hello}, ${esc((me.user.displayName || "").split(" ").slice(-1)[0])}!</h1>
        <p class="muted">${esc(me.unit.name)} · a számok azt mutatják, hol van teendő.</p>
        ${groups.map(([name, tiles]) => `<h2 class="db-group">${esc(name)}</h2><div class="db-grid">${tiles.map(tile).join("")}</div>`).join("")}
      </div>
      <aside class="db-side">
        <h2 class="db-group">Alkalmazás frissítések</h2>
        <div class="db-releases">
          ${r.releases.map((x) => `<div class="db-rel"><div class="db-rel-head"><span class="db-rel-date">${esc(x.date)}</span><span class="db-rel-mod">${esc(x.module)}</span></div><p>${esc(x.text)}</p></div>`).join("")}
        </div>
        <p class="muted small">Ötleted van, vagy valami nem jó? <a href="#/bo/fejlesztes?uj=1">Fejlesztési kérés</a></p>
      </aside>
    </div>`;
}
