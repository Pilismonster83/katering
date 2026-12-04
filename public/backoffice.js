// Backoffice (számítógépre): mai állapot, naplók, eltérések, műszakok, Jogosultságok, Beállítások, törzsadatok, változásnapló, kimutatás.
import { $app, api, esc, fmtC, fmtDate, fmtDateTime, fmtTime, localDay, dayStartIso, addDays, toast, parseNumber, STATUS_LABEL, SLOT_LABEL } from "./lib.js";
import { state, go } from "./app.js";
import { postCard, bindSeen, TAG_LABEL } from "./journal.js";
import { photoStrip } from "./photos.js";
import { pageRoster, pageRosterMonth, pageRosterReport } from "./roster.js";
import { pageMessages } from "./notifs.js";
import { entryHtml, dueText } from "./haccp.js";
import { pageCash } from "./cash.js";
import { pageKnowledgeAdmin, pageDishesAdmin } from "./knowledge.js";
import { renderEventList, pageTemplates } from "./events.js";
import { pageDocs, pageAuthorities } from "./authority.js";
import { pageReviews, pageMonthly, pageTrainings } from "./leader.js";
import { pageRequests, pageUnits, addMemberBox } from "./planning.js";
import { pageMargin } from "./margin.js";
import { pageStock } from "./stock.js";
import { pageRegwatch } from "./regwatch.js";
import { pageDashboard } from "./dashboard.js";
import { renderDevRequests } from "./devreq.js";

const PAGES = [
  ["#/bo", "Kezdőlap", "leader"],
  ["#/bo/mai", "Mai állapot", "admin"],
  ["#/bo/naplo", "Hűtőnapló", "admin"],
  ["#/bo/haccp", "HACCP-naplók", "admin"],
  ["#/bo/elteresek", "Eltérések", "admin"],
  ["#/bo/selejtezes", "Selejtezés", "admin"],
  ["#/bo/jelentesek", "Jelentések", "admin"],
  ["#/bo/enaplo", "E-napló", "admin"],
  ["#/bo/listanaplo", "Listanapló", "admin"],
  ["#/bo/beosztas", "Beosztás", "admin"],
  ["#/bo/beosztas/kimutatas", "Beosztási kimutatás", "leader"],
  ["#/bo/kerelmek", "Szabadság és csere", "admin"],
  ["#/bo/kassza", "Kasszazárások", "cash"],
  ["#/bo/arres", "Árrés-figyelő", "admin"],
  ["#/bo/keszlet", "Készlet, standolás", "admin"],
  ["#/bo/rendezvenyek", "Rendezvények", "admin"],
  ["#/bo/sablonok", "Rendezvény-sablonok", "admin"],
  ["#/bo/tudastar", "Tudástár", "admin"],
  ["#/bo/etelek", "Ételek, allergének", "admin"],
  ["#/bo/atnezesek", "Műszak végi átnézések", "admin"],
  ["#/bo/havi", "Havi belső ellenőrzés", "admin"],
  ["#/bo/oktatas", "Oktatás", "admin"],
  ["#/bo/hatosagok", "Hatósági ellenőrzések", "admin"],
  ["#/bo/jogszabalyfigyelo", "Jogszabályfigyelő", "admin"],
  ["#/bo/iratok", "Céges iratok", "docs"],
  ["#/bo/dolgozoi-iratok", "Dolgozói iratok", "empdocs"],
  ["#/bo/uzenetek", "Üzenetek", "admin"],
  ["#/bo/muszakok", "Műszakok", "admin"],
  ["#/bo/kimutatas", "Kimutatás", "admin"],
  ["#/bo/jogosultsagok", "Jogosultságok", "admin"],
  ["#/bo/berendezesek", "Berendezések", "admin"],
  ["#/bo/listak", "Listák", "admin"],
  ["#/bo/beallitasok", "Beállítások", "admin"],
  ["#/bo/egysegek", "Egységek", "super"],
  ["#/bo/valtozasnaplo", "Változásnapló", "admin"],
  ["#/bo/fejlesztes", "Fejlesztési kérések", "leader"],
];

const ROLE_LABEL = { pultos: "Pultos", szakacs: "Szakács" };

function visiblePages() {
  const me = state.me;
  return PAGES.filter(([, , need]) =>
    need === "cash" ? me.cash?.seeAll || me.cash?.record : need === "docs" ? me.docs?.company : need === "empdocs" ? me.docs?.employee : need === "super" ? me.leaderRole === "superadmin" : need !== "admin" || me.isAdmin,
  );
}

function shell(route, inner) {
  const pages = visiblePages();
  return `
    <div class="bo ${route === "#/bo" || (route === "#/bo/fejlesztes" && !/[?&]id=/.test(location.hash)) ? "bo-home" : ""}">
      <aside class="bo-nav">${pages.map(([h, t]) => `<a href="${h}" class="${route === h ? "active" : ""}">${t}</a>`).join("")}</aside>
      <div class="bo-main">${inner}</div>
    </div>`;
}

export async function renderBackoffice(route) {
  const me = state.me;
  const page = route.split("?")[0];
  if (!me.isAdmin) {
    // Könyvelő-bérszámfejtő: beosztási kimutatás, kasszazárások, céges és dolgozói iratok.
    const cashPage = page === "#/bo/kassza" && (me.cash?.seeAll || me.cash?.record);
    const docPage = (page === "#/bo/iratok" && me.docs?.company) || (page === "#/bo/dolgozoi-iratok" && me.docs?.employee);
    const devPage = page === "#/bo/fejlesztes";
    const homePage = page === "#/bo";
    const target = cashPage || docPage || devPage || homePage ? page : "#/bo/beosztas/kimutatas";
    $app.innerHTML = shell(target, `<p class="muted">Betöltés…</p>`);
    const main = $app.querySelector(".bo-main");
    try {
      if (homePage) await pageDashboard(main, new Set(visiblePages().map(([h]) => h)), me);
      else if (devPage) await renderDevRequests(route, main);
      else if (cashPage) await pageCash(main);
      else if (docPage) await pageDocs(main, route, page === "#/bo/dolgozoi-iratok" ? "dolgozoi" : "ceges");
      else await pageRosterReport(main, route.startsWith("#/bo/beosztas/kimutatas") ? route : "#/bo/beosztas/kimutatas");
    } catch (e) {
      main.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
    return;
  }
  const handlers = {
    "#/bo": (m) => pageDashboard(m, new Set(visiblePages().map(([h]) => h)), me),
    "#/bo/mai": pageToday,
    "#/bo/naplo": pageLog,
    "#/bo/elteresek": pageDeviations,
    "#/bo/haccp": (m) => pageHaccp(m, route),
    "#/bo/kassza": pageCash,
    "#/bo/muszakok": pageShifts,
    "#/bo/kimutatas": pageReport,
    "#/bo/jogosultsagok": pagePeople,
    "#/bo/berendezesek": pageEquipment,
    "#/bo/listak": pageLists,
    "#/bo/selejtezes": pageScrap,
    "#/bo/jelentesek": pageIncidents,
    "#/bo/enaplo": pageJournal,
    "#/bo/listanaplo": pageListLog,
    "#/bo/beallitasok": pageSettings,
    "#/bo/valtozasnaplo": pageChangelog,
    "#/bo/beosztas": (m) => pageRoster(m, route),
    "#/bo/beosztas/honap": (m) => pageRosterMonth(m, route),
    "#/bo/beosztas/kimutatas": (m) => pageRosterReport(m, route),
    "#/bo/uzenetek": pageMessages,
    "#/bo/atnezesek": pageReviews,
    "#/bo/kerelmek": pageRequests,
    "#/bo/egysegek": (m) => (me.leaderRole === "superadmin" ? pageUnits(m) : (m.innerHTML = `<p class="muted">Egységet a szuperadmin kezel.</p>`)),
    "#/bo/havi": (m) => pageMonthly(m, route),
    "#/bo/oktatas": (m) => pageTrainings(m, route),
    "#/bo/hatosagok": (m) => pageAuthorities(m, route),
    "#/bo/iratok": (m) => pageDocs(m, route, "ceges"),
    "#/bo/dolgozoi-iratok": (m) => (me.docs?.employee ? pageDocs(m, route, "dolgozoi") : (m.innerHTML = `<p class="muted">A dolgozói iratokat csak az ügyvezető és a könyvelő-bérszámfejtő látja.</p>`)),
    "#/bo/tudastar": (m) => pageKnowledgeAdmin(m, route),
    "#/bo/rendezvenyek": (m) => renderEventList(route, m),
    "#/bo/sablonok": (m) => pageTemplates(m, route),
    "#/bo/etelek": (m) => pageDishesAdmin(m, route),
    "#/bo/qr": (m) => pageQr(m, route),
    "#/bo/jogszabalyfigyelo": (m) => pageRegwatch(m, route),
    "#/bo/fejlesztes": (m) => renderDevRequests(route, m),
    "#/bo/keszlet": (m) => pageStock(m, route),
    "#/bo/keszlet/standolasok": (m) => pageStock(m, route),
    "#/bo/keszlet/cikkek": (m) => pageStock(m, route),
    "#/bo/keszlet/receptek": (m) => pageStock(m, route),
    "#/bo/keszlet/bevetel": (m) => pageStock(m, route),
    "#/bo/keszlet/eladas": (m) => pageStock(m, route),
    "#/bo/keszlet/mozgasok": (m) => pageStock(m, route),
    "#/bo/keszlet/javaslat": (m) => pageStock(m, route),
    "#/bo/keszlet/beallitas": (m) => pageStock(m, route),
    "#/bo/arres": (m) => pageMargin(m, route),
    "#/bo/arres/parositas": (m) => pageMargin(m, route),
    "#/bo/arres/menu": (m) => pageMargin(m, route),
    "#/bo/arres/betoltes": (m) => pageMargin(m, route),
  };
  const h = handlers[page] || pageToday;
  $app.innerHTML = shell(page, `<p class="muted">Betöltés…</p>`);
  const main = $app.querySelector(".bo-main");
  try {
    await h(main);
  } catch (e) {
    main.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

// ---------------- Mai állapot ----------------

async function pageToday(main) {
  const [today, shifts, extras, board] = await Promise.all([
    api("/api/fridge/today?all=1"),
    api("/api/admin/shifts"),
    api("/api/admin/extra-openings"),
    api("/api/tasks"),
  ]);
  const inc = await api("/api/incidents/summary").catch(() => ({ open: 0, overdue: 0, recent: 0 }));
  const tasks = board.tasks.filter((t) => t.type !== "hutomeres" && t.type !== "ujrameres");
  const late = tasks.filter((t) => t.state === "kesik").length;
  const open = shifts.filter((s) => s.status === "nyitott");
  const cls = (st) => (st.done ? (st.status === "megfelelo" ? "ok" : "bad") : st.state === "kesik" ? "bad" : st.state === "esedekes" ? "warn" : "");
  const txt = (st) => (st.done ? fmtC(st.value) : { var: "később", esedekes: "esedékes", kesik: "hiányzik" }[st.state]);
  main.innerHTML = `
    <h1>Mai állapot <span class="muted small">${fmtDate(new Date().toISOString())} · ${today.open ? `${today.extraOpening ? "rendkívüli nyitvatartás" : "nyitva"} ${fmtTime(today.openAt)}–${fmtTime(today.closeAt)}` : "ma zárva"}</span></h1>
    ${today.extraOpening ? `<p class="pill warn">Ma rendkívüli nyitvatartás: ${esc(today.extraOpening.reason || "")}</p>` : ""}
    <div class="kpis">
      <a class="kpi ${today.openDeviations ? "bad" : "ok"}" href="#/bo/elteresek"><b>${today.openDeviations}</b><span>nyitott eltérés</span></a>
      <a class="kpi" href="#/bo/muszakok"><b>${open.length}</b><span>nyitott műszak</span></a>
      <div class="kpi ${today.equipment.some((e) => e.recheck) ? "warn" : ""}"><b>${today.equipment.filter((e) => e.recheck).length}</b><span>esedékes újramérés</span></div>
      <a class="kpi ${late ? "bad" : "ok"}" href="#/bo/mai"><b>${late}</b><span>késő feladat</span></a>
      <a class="kpi ${inc.overdue ? "bad" : inc.open ? "warn" : "ok"}" href="#/bo/jelentesek"><b>${inc.open}</b><span>nyitott jelentés${inc.overdue ? `, ebből ${inc.overdue} lejárt határidejű` : ""}</span></a>
    </div>
    ${tasksTable(tasks, board)}
    <section class="card" id="extra">
      <div class="row-between"><h2>Rendkívüli nyitvatartás</h2><button class="primary small-btn" id="extra-new">+ Rendkívüli nyitás</button></div>
      <p class="muted small">Egy egyébként zárt (vagy eltérő idejű) napon, pl. hétfői rendezvénynél: azon a napon a megadott idő szerint kötelezőek a nyitási és zárási feladatok, és a műszakfigyelés is ehhez igazodik. A rendkívüli zárva tartás a Beállításokban van.</p>
      <form id="extra-form" class="filters" hidden>
        <label>Nap<input type="date" name="day" required></label>
        <label>Nyitás<input type="time" name="openTime" value="12:00" required></label>
        <label>Zárás<input type="time" name="closeTime" value="23:00" required></label>
        <label>Ok<input name="reason" placeholder="pl. céges rendezvény" required></label>
        <button class="primary" type="submit">Felvétel</button>
      </form>
      ${
        extras.length
          ? `<ul>${extras
              .map(
                (x) =>
                  `<li><b>${esc(x.day)}</b> (${DAYS[isoWeekday(x.day)].toLowerCase()}) ${esc(x.openTime)}–${esc(x.closeTime)} – ${esc(x.reason || "")}${x.createdBy ? ` <span class="muted small">· ${esc(x.createdBy)}</span>` : ""} <button class="link" data-xdel="${esc(x.day)}">törlés</button></li>`,
              )
              .join("")}</ul>`
          : `<p class="muted">Nincs felvett rendkívüli nyitvatartás.</p>`
      }
    </section>
    <section class="card">
      <h2>Hűtők és fagyasztók</h2>
      <table><thead><tr><th>Jel</th><th>Berendezés</th><th>Határérték</th><th>Nyitás</th><th>Zárás</th><th>Újramérés</th></tr></thead>
      <tbody>${today.equipment
        .map(
          (e) => `<tr><td><b>${esc(e.equipment.code)}</b></td><td>${esc(e.equipment.name || "")}<br><span class="muted small">${esc(e.equipment.location || "")} · ${esc(e.equipment.area)}</span></td>
          <td>${esc(e.equipment.limitText)}</td>
          <td><span class="pill ${cls(e.nyitas)}">${txt(e.nyitas)}</span></td>
          <td><span class="pill ${cls(e.zaras)}">${txt(e.zaras)}</span></td>
          <td>${e.recheck ? `<span class="pill ${e.recheck.overdue ? "bad" : "warn"}">${fmtTime(e.recheck.dueAt)}</span>` : "–"}</td></tr>`,
        )
        .join("")}</tbody></table>
    </section>
    <section class="card">
      <h2>Műszakban</h2>
      ${open.length ? `<ul>${open.map((s) => `<li><b>${esc(s.user_name)}</b> – ${s.roles.map((r) => ROLE_LABEL[r]).join(" + ")} · ${fmtDateTime(s.started_at)} óta ${s.unclosed ? `<span class="pill bad">lezáratlan</span>` : ""}</li>`).join("")}</ul>` : `<p class="muted">Most senki sincs műszakban.</p>`}
    </section>`;

  const xf = main.querySelector("#extra-form");
  main.querySelector("#extra-new").onclick = () => {
    xf.hidden = !xf.hidden;
    if (!xf.day.value) xf.day.value = localDay();
  };
  xf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/extra-openings", { body: Object.fromEntries(new FormData(xf)) });
      toast("Rendkívüli nyitvatartás felvéve.");
      renderBackoffice(location.hash);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  for (const b of main.querySelectorAll("[data-xdel]")) {
    b.onclick = async () => {
      await api(`/api/admin/extra-openings/${b.dataset.xdel}`, { method: "DELETE" }).catch((ex) => toast(ex.message, "bad"));
      renderBackoffice(location.hash);
    };
  }
}

const AREA_TEXT = { pult: "Pultos", konyha: "Szakács" };
const TASK_STATE = { var: "később", esedekes: "esedékes", kesik: "késik", kesz: "kész" };

function tasksTable(tasks, board) {
  const byArea = (area) => {
    const ts = tasks.filter((t) => t.area === area);
    if (!ts.length) return `<p class="muted">Ma nincs ${AREA_TEXT[area].toLowerCase()} feladat.</p>`;
    return `<table><thead><tr><th>Feladat</th><th>Határidő</th><th>Állapot</th></tr></thead><tbody>${ts
      .map((t) => {
        const prog = t.progress && t.state !== "kesz" && t.progress.done ? ` (${t.progress.done}/${t.progress.total})` : "";
        return `<tr><td><b>${esc(t.title)}</b>${t.detail ? `<br><span class="muted small">${esc(t.detail)}</span>` : ""}</td>
          <td>${!t.daily && t.type === "lista" && t.lateAt ? `${fmtDate(new Date(Date.parse(t.lateAt) - 12 * 3600e3).toISOString())}-ig` : `${t.dueAt ? fmtTime(t.dueAt) : "–"}${t.lateAt ? `<span class="muted small"> · késik ${fmtTime(t.lateAt)}</span>` : ""}`}</td>
          <td><span class="pill ${t.state}">${TASK_STATE[t.state]}${prog}</span></td></tr>`;
      })
      .join("")}</tbody></table>`;
  };
  return `
    <section class="card">
      <div class="row-between"><h2>Mai feladatok szerepkörönként</h2><a href="#/bo/listanaplo" class="small">Listanapló →</a></div>
      <p class="muted small">A hűtőmérések lent, külön táblában. Sörcsap-mosás ezen a héten: ${board.sorcsapWeek.done} / ${board.sorcsapWeek.needed}.</p>
      <div class="grid2"><div><h3>Pultos</h3>${byArea("pult")}</div><div><h3>Szakács</h3>${byArea("konyha")}</div></div>
    </section>`;
}

// ---------------- Listák (szerkesztő) ----------------

const KIND_TEXT = { nyitas: "Nyitás", zaras: "Zárás", mosdo: "Mosdó", sorcsap: "Sörcsap", takaritas: "Takarítás" };
const SCHED_TEXT = { napi: "naponta", heti: "hetente", havi: "havonta", eves: "évente" };
const ANCHOR_TEXT = { nyitas: "nyitáskor", zaras: "záráskor", napkozben: "napközben" };
const WD = ["H", "K", "Sze", "Cs", "P", "Szo", "V"];

function wdPicker(name, sel) {
  const on = (d) => !sel || sel.includes(d);
  return `<span class="wd">${WD.map((t, i) => `<label>${t}<input type="checkbox" name="${name}" value="${i + 1}" ${on(i + 1) ? "checked" : ""}></label>`).join("")}</span>`;
}
const wdValue = (root, name) => [...root.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => Number(x.value));
const wdText = (w) => (!w ? "minden nap" : w.map((d) => WD[d - 1]).join(", "));
const opt = (map, v) => Object.entries(map).map(([k, t]) => `<option value="${k}" ${k === v ? "selected" : ""}>${t}</option>`).join("");

async function pageLists(main) {
  const ls = await api("/api/admin/lists");
  const sel = new URLSearchParams(location.hash.split("?")[1] || "").get("id") || ls[0]?.id;
  const l = ls.find((x) => x.id === sel);
  main.innerHTML = `
    <h1>Listák</h1>
    <p class="muted small">A dolgozók telefonján megjelenő ellenőrző listák. A módosítás a már kitöltött listákat nem írja át: azok a kitöltéskori szöveget őrzik a Listanaplóban.</p>
    <div class="tabs">${ls
      .map((x) => `<a href="#/bo/listak?id=${x.id}" class="${x.id === sel ? "active" : ""}">${esc(x.name)}${x.active ? "" : " (inaktív)"}</a>`)
      .join("")}<a href="#/bo/listak?id=uj" class="${sel === "uj" ? "active" : ""}">+ Új lista</a></div>
    <div id="lbody"></div>`;
  const body = main.querySelector("#lbody");
  const reload = () => pageLists(main);

  const listForm = (x) => `
    <form id="lf">
      <div class="row">
        <label>Név<input name="name" value="${esc(x?.name || "")}" required></label>
        ${x ? "" : `<label>Típus<select name="kind">${opt(KIND_TEXT, "takaritas")}</select></label>`}
        <label>Terület<select name="area">${opt({ pult: "Pult (pultos)", konyha: "Konyha (szakács)" }, x?.area || "konyha")}</select></label>
      </div>
      <div class="row">
        <label>Ismétlődés<select name="schedule">${opt(SCHED_TEXT, x?.schedule || "napi")}</select></label>
        <label>Mikor<select name="anchor">${opt(ANCHOR_TEXT, x?.anchor || "napkozben")}</select></label>
        <label>Napok (napi listánál)${wdPicker("lwd", x?.weekdays)}</label>
      </div>
      <label class="chk"><input type="checkbox" name="needsChecker" ${x?.needsChecker ? "checked" : ""}> Második személy ellenőrzi (pl. takarítás)</label>
      <label class="chk"><input type="checkbox" name="itemNotes" ${x?.itemNotes ? "checked" : ""}> Tételenként hiányosság / intézkedés mező (pl. mosdó)</label>
      ${x ? `<label class="chk"><input type="checkbox" name="active" ${x.active ? "checked" : ""}> Aktív</label>` : ""}
      <button class="primary auto" type="submit">${x ? "Lista mentése" : "Lista létrehozása"}</button>
    </form>`;
  const readList = (f) => ({
    name: f.name.value,
    ...(f.kind ? { kind: f.kind.value } : {}),
    area: f.area.value,
    schedule: f.schedule.value,
    anchor: f.anchor.value,
    weekdays: wdValue(f, "lwd"),
    needsChecker: f.needsChecker.checked,
    itemNotes: f.itemNotes.checked,
    ...(f.active ? { active: f.active.checked } : {}),
  });

  if (sel === "uj" || !l) {
    body.innerHTML = `<section class="card"><h2>Új lista</h2>${listForm(null)}</section>`;
    body.querySelector("#lf").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api("/api/admin/lists", { body: readList(e.target) });
        toast("Lista létrehozva.");
        go(`#/bo/listak?id=${r.id}`);
      } catch (ex) {
        toast(ex.message, "bad");
      }
    };
    return;
  }

  body.innerHTML = `
    <section class="card">
      <div class="row-between"><h2>${esc(l.name)}</h2><span class="muted small">${KIND_TEXT[l.kind]} · ${SCHED_TEXT[l.schedule]} · ${ANCHOR_TEXT[l.anchor]}${l.schedule === "napi" ? ` · ${wdText(l.weekdays)}` : ""}</span></div>
      <details><summary>Lista beállításai</summary>${listForm(l)}</details>
    </section>
    <section class="card">
      <h2>Tételek</h2>
      <div class="scroll"><table class="edit bo-items"><thead><tr><th></th><th>Szöveg</th><th>Napok</th><th>Aktív</th><th></th></tr></thead><tbody>
      ${l.items
        .map(
          (i, n) => `<tr data-it="${i.id}" class="${i.active ? "" : "inactive"}">
            <td class="inline-actions"><button class="icon" data-mv="-1" ${n === 0 ? "disabled" : ""} title="Fel">↑</button><button class="icon" data-mv="1" ${n === l.items.length - 1 ? "disabled" : ""} title="Le">↓</button></td>
            <td><input type="text" name="text" value="${esc(i.text)}">${i.link === "hutonaplo" ? `<br><span class="muted small">a hűtőmérésekből teljesül</span>` : ""}</td>
            <td>${wdPicker("iwd-" + i.id, i.weekdays)}</td>
            <td><input type="checkbox" name="active" ${i.active ? "checked" : ""}></td>
            <td><button class="secondary small-btn" data-save>Mentés</button></td></tr>`,
        )
        .join("")}
      </tbody></table></div>
      <form id="nf" class="filters mt">
        <label class="grow">Új tétel<input name="text" placeholder="pl. Hűtők külső tisztítása" required></label>
        <button class="primary" type="submit">Hozzáadás</button>
      </form>
    </section>`;

  body.querySelector("#lf").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/admin/lists/${l.id}`, { method: "PATCH", body: readList(e.target) });
      toast("Lista mentve.");
      reload();
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  body.querySelector("#nf").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/admin/lists/${l.id}/items`, { body: { text: e.target.text.value } });
      reload();
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  for (const tr of body.querySelectorAll("[data-it]")) {
    const id = tr.dataset.it;
    tr.querySelector("[data-save]").onclick = async () => {
      try {
        await api(`/api/admin/lists/items/${id}`, {
          method: "PATCH",
          body: { text: tr.querySelector("[name=text]").value, weekdays: wdValue(tr, "iwd-" + id), active: tr.querySelector("[name=active]").checked },
        });
        toast("Tétel mentve.");
        reload();
      } catch (ex) {
        toast(ex.message, "bad");
      }
    };
    for (const b of tr.querySelectorAll("[data-mv]"))
      b.onclick = async () => {
        await api(`/api/admin/lists/items/${id}/move`, { body: { dir: Number(b.dataset.mv) } }).catch((ex) => toast(ex.message, "bad"));
        reload();
      };
  }
}

// ---------------- Listanapló ----------------

async function pageListLog(main) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const [ls, data] = await Promise.all([api("/api/admin/lists"), api(`/api/admin/lists/runs?${q}`)]);
  const lid = q.get("checklistId") || "";
  const period = (r) => (r.trigger?.startsWith("hordo:") ? "hordócsere után" : r.period);
  main.innerHTML = `
    <h1 class="no-print">Listanapló</h1>
    <form id="lf" class="filters no-print">
      <label>Ettől<input type="date" name="from" value="${data.from}"></label>
      <label>Eddig<input type="date" name="to" value="${data.to}"></label>
      <label>Lista<select name="checklistId"><option value="">mind</option>${ls.map((l) => `<option value="${l.id}" ${l.id === lid ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label>
      <button class="primary" type="submit">Szűrés</button>
      <button class="secondary" type="button" id="print">Nyomtatás</button>
    </form>
    <div class="report">
      <div class="rep-head"><div><b>Ellenőrző listák naplója</b><br>${esc(state.me.unit?.name || "Kiskopár Bisztró")}</div><div class="right">${esc(data.from)} – ${esc(data.to)}<br><span class="muted small">${data.runs.length} kitöltés</span></div></div>
      ${
        data.runs.length
          ? data.runs
              .map(
                (r) => `<div class="rep-eq">
            <h3>${esc(r.list_name)} <span class="muted small">· ${esc(period(r))}</span>
              <span class="pill ${r.status === "kesz" ? "kesz" : "esedekes"}">${r.status === "kesz" ? "kész" : "folyamatban"}</span>
              ${r.needs_checker ? (r.checked_by_name ? `<span class="pill ok">ellenőrizve</span>` : r.status === "kesz" ? `<span class="pill warn">ellenőrzésre vár</span>` : "") : ""}</h3>
            <p class="small">Kezdte: ${esc(r.started_by_name || "")}, ${fmtDateTime(r.started_at)}${r.completed_at ? ` · Lezárta: <b>${esc(r.completed_by_name || "")}</b>, ${fmtDateTime(r.completed_at)}` : ""}${r.checked_at ? ` · Ellenőrizte: <b>${esc(r.checked_by_name || "")}</b>, ${fmtDateTime(r.checked_at)}` : ""}</p>
            <table><tbody>${r.items
              .map(
                (i) => `<tr><td class="tick">${i.done ? "✔" : "✗"}</td><td>${esc(i.text)}${i.note ? `<br><span class="small">Hiányosság / intézkedés: ${esc(i.note)}</span>` : ""}</td>
                <td class="small muted">${i.done ? `${esc(i.done_by_name || (i.link ? "hűtőnapló" : ""))}${i.done_at ? ", " + fmtTime(i.done_at) : ""}` : ""}</td></tr>`,
              )
              .join("")}</tbody></table>
            ${r.note ? `<p class="small"><b>Megjegyzés:</b> ${esc(r.note)}</p>` : ""}
          </div>`,
              )
              .join("")
          : `<p class="muted">Ebben az időszakban nincs kitöltött lista.</p>`
      }
    </div>`;
  main.querySelector("#lf").onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v));
    go(`#/bo/listanaplo?${p}`);
  };
  main.querySelector("#print").onclick = () => window.print();
}

// ---------------- Selejtezés ----------------

const MAIL_TEXT = { nincs: "még nem ment ki", elkuldve: "elküldve", hiba: "hiba", nincs_beallitva: "nincs beállítva" };
const qty = (n) => new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 3 }).format(n);

async function pageScrap(main) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("id")) return scrapDetail(main, q.get("id"));
  const status = q.get("status") || "nyitott";
  const list = await api(`/api/scrap${status === "mind" ? "" : `?status=${status}`}`);
  main.innerHTML = `
    <h1>Selejtezési jegyzőkönyvek</h1>
    <p class="muted small">A pultos vagy a szakács a telefonon rögzíti (az Eltérés bejelentésből vagy a hűtőmérésből). Admin hitelesíti: ekkor sorszámot kap, és PDF-ben e-mailben megy a könyvelésnek. Árat nem rögzítünk, az értéket a könyvelés adja.</p>
    <div class="tabs">${["nyitott", "lezart", "mind"].map((x) => `<a href="#/bo/selejtezes?status=${x}" class="${x === status ? "active" : ""}">${{ nyitott: "Hitelesítésre vár", lezart: "Hitelesített", mind: "Mind" }[x]}</a>`).join("")}</div>
    ${
      list.length
        ? `<section class="card"><table><thead><tr><th>Időpont</th><th>Ok</th><th>Rögzítette</th><th class="num">Tételek</th><th>Állapot</th><th>E-mail</th></tr></thead><tbody>${list
            .map(
              (r) => `<tr><td><a href="#/bo/selejtezes?id=${r.id}">${fmtDateTime(r.occurred_at)}</a></td><td>${esc(r.reason)}${r.location ? `<br><span class="muted small">${esc(r.location)}</span>` : ""}</td>
              <td>${esc(r.created_by_name)}</td><td class="num">${r.item_count}</td>
              <td>${r.status === "lezart" ? `<span class="pill kesz">${esc(r.number)}</span><br><span class="muted small">${esc(r.closed_by_name || "")}</span>` : `<span class="pill esedekes">hitelesítésre vár</span>`}</td>
              <td>${r.status === "lezart" ? `<span class="pill ${r.mail_status === "elkuldve" ? "ok" : r.mail_status === "hiba" ? "bad" : "warn"}">${MAIL_TEXT[r.mail_status]}</span>` : ""}</td></tr>`,
            )
            .join("")}</tbody></table></section>`
        : `<p class="muted">Nincs találat.</p>`
    }`;
}

async function scrapDetail(main, id) {
  const v = await api(`/api/scrap/${id}`);
  const open = v.status === "nyitott";
  main.innerHTML = `
    <p class="no-print"><a href="#/bo/selejtezes">← Selejtezési jegyzőkönyvek</a></p>
    <h1>Selejtezési jegyzőkönyv ${v.number ? esc(v.number) : `<span class="pill esedekes">hitelesítésre vár</span>`}</h1>
    <section class="card">
      <div class="grid2">
        <div>
          <p><span class="muted">Időpont:</span> ${fmtDateTime(v.occurredAt)}</p>
          <p><span class="muted">Hol:</span> ${esc(v.location || "–")}</p>
          <p><span class="muted">Ok:</span> ${esc(v.reason)}</p>
          <p><span class="muted">Megsemmisítés:</span> ${esc(v.method)}</p>
          ${v.note ? `<p><span class="muted">Megjegyzés:</span> ${esc(v.note)}</p>` : ""}
          ${v.deviation ? `<p><span class="muted">Eltérés:</span> <a href="#/bo/elteresek?status=mind">${esc(v.deviation.title)}</a></p>` : ""}
        </div>
        <div>
          <p><span class="muted">Rögzítette:</span> <b>${esc(v.createdBy.name)}</b>, ${fmtDateTime(v.createdAt)}</p>
          <p><span class="muted">Hitelesítette:</span> ${v.closed ? `<b>${esc(v.closed.name)}</b>, ${fmtDateTime(v.closed.at)}` : "–"}</p>
        </div>
      </div>
    </section>
    <section class="card">
      <h2>Tételek</h2>
      <table><thead><tr><th>#</th><th>Termék</th><th class="num">Mennyiség</th><th>Me.</th></tr></thead><tbody>${v.items
        .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.product)}</td><td class="num">${qty(i.quantity)}</td><td>${esc(i.unit)}</td></tr>`)
        .join("")}</tbody></table>
    </section>
    <section class="card">
      <div class="inline-actions">
        ${open ? `<button class="primary auto" id="close">Hitelesítés és küldés a könyvelésnek</button><a class="button auto" href="#/m/selejt/szerkeszt/${v.id}">Szerkesztés</a>` : `<button class="secondary auto" id="resend">E-mail újraküldése</button>`}
        <a class="button auto" href="/api/scrap/${v.id}/pdf" target="_blank" rel="noopener">${open ? "PDF-tervezet" : "PDF megnyitása"}</a>
      </div>
      ${
        !open
          ? `<div class="mailbox ${v.mail.status}"><b>E-mail: ${MAIL_TEXT[v.mail.status]}</b>${v.mail.at ? ` · ${fmtDateTime(v.mail.at)}` : ""}${v.mail.to.length ? `<br><span class="small">${v.mail.to.map(esc).join(", ")}</span>` : ""}${v.mail.error ? `<br><span class="small">${esc(v.mail.error)}</span>` : ""}</div>`
          : !v.mailConfigured
            ? `<p class="muted small">Ezen a példányon az e-mail küldés még nincs beállítva: hitelesítéskor a jegyzőkönyv sorszámot kap, a PDF letölthető, és a küldés később megismételhető.</p>`
            : ""
      }
    </section>`;

  const run = async (btn, path, ok) => {
    btn.disabled = true;
    try {
      const r = await api(path, { body: {} });
      const sent = r.mailResult.status === "elkuldve";
      toast(sent ? ok(r) : `${ok(r)} Az e-mail nem ment ki: ${r.mailResult.error || MAIL_TEXT[r.mailResult.status]}`, sent ? "" : "warn");
      scrapDetail(main, id);
    } catch (ex) {
      btn.disabled = false;
      toast(ex.message, "bad");
    }
  };
  main.querySelector("#close")?.addEventListener("click", (e) => run(e.target, `/api/scrap/${v.id}/close`, (r) => `Hitelesítve: ${r.number}.`));
  main.querySelector("#resend")?.addEventListener("click", (e) => run(e.target, `/api/scrap/${v.id}/send`, () => "Újraküldés."));
}

// ---------------- E-napló ----------------

async function pageJournal(main) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const params = new URLSearchParams();
  for (const k of ["tag", "author", "q", "tasks"]) if (q.get(k)) params.set(k, q.get(k));
  if (q.get("from")) params.set("from", dayStartIso(q.get("from")));
  if (q.get("to")) params.set("to", dayStartIso(addDays(q.get("to"), 1)));
  params.set("limit", "200");
  const [list, people] = await Promise.all([api(`/api/journal?${params}`), api("/api/admin/users")]);
  const active = people.filter((p) => p.active !== false);
  main.innerHTML = `
    <h1 class="no-print">E-napló</h1>
    <form id="jf" class="filters no-print">
      <label>Címke<select name="tag"><option value="">mind</option>${Object.entries(TAG_LABEL).map(([k, t]) => `<option value="${k}" ${q.get("tag") === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Szerző<select name="author"><option value="">mindenki</option>${active.map((p) => `<option value="${p.id}" ${q.get("author") === p.id ? "selected" : ""}>${esc(p.displayName)}</option>`).join("")}</select></label>
      <label>Ettől<input type="date" name="from" value="${esc(q.get("from") || "")}"></label>
      <label>Eddig<input type="date" name="to" value="${esc(q.get("to") || "")}"></label>
      <label>Keresés<input name="q" value="${esc(q.get("q") || "")}"></label>
      <label class="chk"><input type="checkbox" name="tasks" value="1" ${q.get("tasks") ? "checked" : ""}> csak teendők</label>
      <button class="primary" type="submit">Szűrés</button>
    </form>
    <p class="muted small">${list.length} bejegyzés. A kitűzött bejegyzés a megadott napig mindenkinél felül marad. Teendővé alakításkor a felelős a Mai teendőim között látja.</p>
    ${list
      .map((p) =>
        postCard(p, {
          link: false,
          actions: `${p.pinned ? `<button class="secondary small-btn" data-pin="${p.id}" data-days="0">Levétel</button>` : `<button class="secondary small-btn" data-pin="${p.id}" data-days="3">Kitűzés 3 napra</button>`}
            ${!p.task || p.task.doneAt ? `<button class="secondary small-btn" data-task="${p.id}">Teendővé alakítás</button>` : `<button class="secondary small-btn" data-done="${p.id}">Teendő kész</button>`}
            <a class="small" href="#/m/naplo/${p.id}">Hozzászólások (${p.comments}) →</a>`,
        }) + `<form class="card task-form" data-tf="${p.id}" hidden><div class="filters">
            <label>Felelős<select name="assignee">${active.map((u) => `<option value="${u.id}">${esc(u.displayName)}</option>`).join("")}</select></label>
            <label>Határidő<input type="date" name="due" value="${localDay()}" required></label>
            <button class="primary" type="submit">Teendő mentése</button></div></form>`,
      )
      .join("")}`;
  main.querySelector("#jf").onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v));
    go(`#/bo/enaplo?${p}`);
  };
  const reload = () => pageJournal(main);
  bindSeen(main, reload);
  for (const b of main.querySelectorAll("[data-pin]"))
    b.onclick = async () => {
      await api(`/api/journal/${b.dataset.pin}/pin`, { body: { days: Number(b.dataset.days) } }).catch((ex) => toast(ex.message, "bad"));
      reload();
    };
  for (const b of main.querySelectorAll("[data-task]")) b.onclick = () => (main.querySelector(`[data-tf="${b.dataset.task}"]`).hidden = false);
  for (const b of main.querySelectorAll("[data-done]"))
    b.onclick = async () => {
      await api(`/api/journal/${b.dataset.done}/task/done`, { body: {} }).catch((ex) => toast(ex.message, "bad"));
      reload();
    };
  for (const f of main.querySelectorAll("[data-tf]"))
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/journal/${f.dataset.tf}/task`, { body: { assigneeId: f.assignee.value, due: f.due.value } });
        toast("Teendő kiosztva.");
        reload();
      } catch (ex) {
        toast(ex.message, "bad");
      }
    };
}

// ---------------- Jelentések ----------------

async function pageIncidents(main) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("id")) return incidentDetail(main, q.get("id"));
  const meta = await api("/api/incidents/meta");
  const params = new URLSearchParams();
  for (const k of ["kind", "status"]) if (q.get(k)) params.set(k, q.get(k));
  if (!q.has("status")) params.set("status", "nyitott");
  if (q.get("from")) params.set("from", dayStartIso(q.get("from")));
  if (q.get("to")) params.set("to", dayStartIso(addDays(q.get("to"), 1)));
  const list = await api(`/api/incidents?${params}`);
  const st = params.get("status") || "";
  main.innerHTML = `
    <h1>Nem megfelelőségi és incidensjelentések</h1>
    <form id="if" class="filters">
      <label>Fajta<select name="kind"><option value="">mind</option>${Object.entries(meta.kinds).map(([k, t]) => `<option value="${k}" ${q.get("kind") === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Állapot<select name="status"><option value="" ${st === "" ? "selected" : ""}>mind</option><option value="nyitott" ${st === "nyitott" ? "selected" : ""}>nyitott</option><option value="lezart" ${st === "lezart" ? "selected" : ""}>lezárt</option></select></label>
      <label>Ettől<input type="date" name="from" value="${esc(q.get("from") || "")}"></label>
      <label>Eddig<input type="date" name="to" value="${esc(q.get("to") || "")}"></label>
      <button class="primary" type="submit">Szűrés</button>
    </form>
    ${
      list.length
        ? `<section class="card"><table><thead><tr><th>Időpont</th><th>Fajta</th><th>Hol, mi</th><th>Rögzítette</th><th>Felelős, határidő</th><th>Állapot</th></tr></thead><tbody>${list
            .map(
              (r) => `<tr><td><a href="#/bo/jelentesek?id=${r.id}">${fmtDateTime(r.occurred_at)}</a>${r.backdated ? `<br><span class="muted small">utólag rögzítve</span>` : ""}</td>
              <td>${esc(r.label)}${r.repeat_count > 1 ? `<br><span class="repeat">ismétlődő: ${r.repeat_count}× 90 napon belül</span>` : ""}</td>
              <td>${r.location ? `<b>${esc(r.location)}</b><br>` : ""}<span class="small">${esc(String(r.description).slice(0, 140))}</span>${r.photos ? ` <span class="muted small">· ${r.photos} csatolmány</span>` : ""}</td>
              <td>${esc(r.created_by_name)}</td>
              <td>${esc(r.responsible_name || "–")}${r.due_date ? `<br><span class="${r.status === "nyitott" && r.due_date < localDay() ? "repeat" : "muted small"}">${esc(r.due_date)}</span>` : ""}</td>
              <td><span class="pill ${r.status === "nyitott" ? "esedekes" : "kesz"}">${r.status === "nyitott" ? "nyitott" : "lezárt"}</span></td></tr>`,
            )
            .join("")}</tbody></table></section>`
        : `<p class="muted">Nincs találat.</p>`
    }`;
  main.querySelector("#if").onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams([...new FormData(e.target)].filter(([k, v]) => v || k === "status"));
    go(`#/bo/jelentesek?${p}`);
  };
}

async function incidentDetail(main, id) {
  const [v, people] = await Promise.all([api(`/api/incidents/${id}`), api("/api/admin/users")]);
  const open = v.status === "nyitott";
  main.innerHTML = `
    <p><a href="#/bo/jelentesek">← Jelentések</a></p>
    <div class="row-between"><h1>${esc(v.label)}</h1><a class="button auto" href="/api/incidents/${v.id}/pdf" target="_blank" rel="noopener">PDF</a></div>
    <section class="card">
      <div class="grid2">
        <div>
          <p><span class="muted">Időpont:</span> ${fmtDateTime(v.occurredAt)}${v.backdated ? ` <span class="pill warn">utólag rögzítve: ${fmtDateTime(v.createdAt)}</span>` : ""}</p>
          <p><span class="muted">Hol:</span> ${esc(v.location || "–")}</p>
          <p><span class="muted">Mi történt:</span> ${esc(v.description)}</p>
          ${v.fieldList.map((f) => `<p><span class="muted">${esc(f.label)}:</span> ${esc(f.value)}</p>`).join("")}
        </div>
        <div>
          <p><span class="muted">Rögzítette:</span> <b>${esc(v.createdBy.name)}</b>, ${fmtDateTime(v.createdAt)}</p>
          <p><span class="muted">Tanúk, érintettek:</span> ${esc(v.witnesses || "–")}</p>
          <p><span class="muted">Azonnali intézkedés:</span> ${esc(v.immediateAction || "–")}</p>
          ${v.damageEstimate !== null ? `<p><span class="muted">Becsült kár:</span> ${new Intl.NumberFormat("hu-HU").format(v.damageEstimate)} Ft</p>` : ""}
          ${v.notifyStatus ? `<p class="small"><span class="muted">Az ügyvezető értesítése:</span> ${esc({ elkuldve: "e-mail elküldve", nincs_beallitva: "az e-mail küldés nincs beállítva" }[v.notifyStatus] || v.notifyStatus)}</p>` : ""}
        </div>
      </div>
      ${photoStrip(v.photos)}
    </section>
    <form id="inv" class="card">
      <h2>Kivizsgálás</h2>
      ${
        open
          ? `<label>Ok</label><textarea name="cause" rows="2">${esc(v.cause || "")}</textarea>
             <label>Intézkedés</label><textarea name="measure" rows="2">${esc(v.measure || "")}</textarea>
             <div class="filters"><label>Felelős<select name="responsibleId"><option value="">–</option>${people.map((p) => `<option value="${p.id}" ${v.responsible?.id === p.id ? "selected" : ""}>${esc(p.displayName)}</option>`).join("")}</select></label>
             <label>Határidő<input type="date" name="dueDate" value="${esc(v.dueDate || "")}"></label></div>
             <div class="inline-actions"><button class="secondary auto" name="save" value="1">Mentés</button><button class="primary auto" name="close" value="1">Lezárás</button></div>`
          : `<p><span class="muted">Ok:</span> ${esc(v.cause)}</p><p><span class="muted">Intézkedés:</span> ${esc(v.measure)}</p>
             <p><span class="muted">Felelős, határidő:</span> ${esc([v.responsible?.name, v.dueDate].filter(Boolean).join(", ") || "–")}</p>
             <p class="muted small">Lezárta: ${esc(v.closed?.name || "")}, ${fmtDateTime(v.closed?.at)}. Lezárt jelentés nem módosítható, csak kiegészíthető.</p>`
      }
    </form>
    <section class="card">
      <h2>Kiegészítések</h2>
      ${v.additions.map((x) => `<p><b>${esc(x.author)}</b> <span class="muted small">${fmtDateTime(x.created_at)}</span><br>${esc(x.text)}</p>${photoStrip(x.photos)}`).join("") || `<p class="muted">Nincs.</p>`}
      <form id="add"><textarea name="text" rows="2" placeholder="Kiegészítés"></textarea><button class="secondary auto" type="submit">Hozzáadás</button></form>
    </section>`;
  const inv = main.querySelector("#inv");
  if (open)
    inv.onsubmit = async (e) => {
      e.preventDefault();
      const body = { cause: inv.cause.value, measure: inv.measure.value, responsibleId: inv.responsibleId.value || null, dueDate: inv.dueDate.value || null };
      try {
        await api(`/api/incidents/${id}`, { method: "PATCH", body });
        if (e.submitter?.name === "close") {
          await api(`/api/incidents/${id}/close`, { body: {} });
          toast("Jelentés lezárva.");
        } else toast("Mentve.");
        incidentDetail(main, id);
      } catch (ex) {
        toast(ex.message, "bad");
      }
    };
  main.querySelector("#add").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/incidents/${id}/additions`, { body: { text: e.target.text.value } });
      incidentDetail(main, id);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
}

function isoWeekday(day) {
  const w = new Date(day + "T12:00:00Z").getUTCDay();
  return w === 0 ? 7 : w;
}

// ---------------- Hűtőnapló ----------------

async function pageLog(main) {
  const [equipment, people] = await Promise.all([api("/api/fridge/equipment"), api("/api/admin/users")]);
  const today = localDay();
  main.innerHTML = `
    <h1>Hűtő- és fagyasztónapló</h1>
    <form id="flt" class="filters">
      <label>Ettől<input type="date" name="from" value="${addDays(today, -6)}"></label>
      <label>Eddig<input type="date" name="to" value="${today}"></label>
      <label>Berendezés<select name="equipment"><option value="">mind</option>${equipment.map((e) => `<option value="${e.id}">${esc(e.code)} ${esc(e.name || "")}</option>`).join("")}</select></label>
      <label>Dolgozó<select name="user"><option value="">mind</option>${people.map((p) => `<option value="${p.id}">${esc(p.displayName)}</option>`).join("")}</select></label>
      <label>Állapot<select name="status"><option value="">mind</option><option value="megfelelo">megfelelő</option><option value="elteres">eltérés</option><option value="selejt">selejt</option></select></label>
      <button class="primary" type="submit">Szűrés</button>
    </form>
    <div id="res"></div>`;
  const form = main.querySelector("#flt");
  const load = async () => {
    const f = Object.fromEntries(new FormData(form));
    const qs = new URLSearchParams();
    qs.set("from", dayStartIso(f.from));
    qs.set("to", dayStartIso(addDays(f.to, 1)));
    for (const k of ["equipment", "user", "status"]) if (f[k]) qs.set(k, f[k]);
    const rows = await api(`/api/fridge/measurements?${qs}`);
    const res = main.querySelector("#res");
    res.innerHTML = rows.length
      ? `<table class="log"><thead><tr><th>Időpont</th><th>Jel</th><th>Mérés</th><th>°C</th><th>Határ</th><th>Állapot</th><th>Intézkedés</th><th>Rögzítette</th><th></th></tr></thead><tbody>
        ${rows
          .map(
            (m) => `<tr class="${m.corrected_by_id ? "corrected" : ""}">
            <td>${fmtDateTime(m.measured_at)}${m.late ? `<br><span class="pill warn small">utólag rögzítve ${fmtDateTime(m.recorded_at)}</span>` : ""}</td>
            <td><b>${esc(m.equipment_code)}</b></td>
            <td>${SLOT_LABEL[m.slot]}${m.corrects_id ? `<br><span class="small muted">javítás: ${esc(m.correction_reason)}</span>` : ""}</td>
            <td>${fmtC(m.value_c)}</td>
            <td class="small">${m.min_c ?? ""}…${m.max_c ?? ""}</td>
            <td><span class="pill ${m.status}">${STATUS_LABEL[m.status]}</span></td>
            <td class="small">${esc(m.action_taken || "")}</td>
            <td>${esc(m.user_name || "")}</td>
            <td>${m.corrected_by_id ? `<span class="small muted">javítva</span>` : `<button class="secondary small-btn" data-fix="${m.id}" data-v="${m.value_c}">Javítás</button>`}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : `<p class="muted">Nincs találat.</p>`;
    for (const b of res.querySelectorAll("[data-fix]")) b.onclick = () => correct(b.dataset.fix, b.dataset.v, load);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    load().catch((er) => toast(er.message, "bad"));
  };
  await load();
}

async function correct(id, oldValue, reload) {
  const v = prompt(`Javított érték (°C). Eredeti: ${oldValue}`);
  if (v === null) return;
  const value = parseNumber(v);
  if (value === null) return toast("Hibás szám.", "bad");
  const reason = prompt("A javítás indoka (kötelező):");
  if (!reason) return;
  let actionTaken;
  for (;;) {
    try {
      await api(`/api/fridge/measurements/${id}/correct`, { body: { value, reason, actionTaken } });
      toast("Javítás rögzítve; az eredeti bejegyzés látható marad.");
      return reload();
    } catch (e) {
      if (e.data?.needsAction && !actionTaken) {
        actionTaken = prompt(`${e.data.evaluation?.guidance || "Határérték-túllépés."}\n\nMit tettek? (kötelező)`);
        if (!actionTaken) return;
        continue;
      }
      return toast(e.message, "bad");
    }
  }
}

// ---------------- Eltérések ----------------

async function pageDeviations(main) {
  const status = new URLSearchParams(location.hash.split("?")[1] || "").get("status") || "nyitott";
  const list = await api(`/api/deviations${status === "mind" ? "" : `?status=${status}`}`);
  main.innerHTML = `
    <h1>Eltérés- és intézkedésnapló (M11)</h1>
    <div class="tabs">${["nyitott", "lezart", "mind"].map((s) => `<a href="#/bo/elteresek?status=${s}" class="${s === status ? "active" : ""}">${{ nyitott: "Nyitott", lezart: "Lezárt", mind: "Mind" }[s]}</a>`).join("")}</div>
    ${list.length ? "" : `<p class="muted">Nincs találat.</p>`}
    ${list
      .map(
        (d) => `
      <section class="card dev ${d.status}">
        <div class="row-between"><b>${esc(d.title)}</b><span class="pill ${d.status === "nyitott" ? "bad" : "ok"}">${d.status === "nyitott" ? "nyitott" : "lezárt"}</span></div>
        <p class="muted small">${fmtDateTime(d.occurred_at)} · ${d.source_type === "meres" ? "mérésből automatikusan" : "kézi bejelentés"} · ${esc(d.reported_by_name || "")}</p>
        ${d.description ? `<p>${esc(d.description)}</p>` : ""}
        <p class="small">${d.location ? `<b>Hol:</b> ${esc(d.location)} · ` : ""}${d.product ? `<b>Termék:</b> ${esc(d.product)}` : ""}</p>
        <p><b>Azonnali intézkedés:</b> ${esc(d.immediate_action || "–")}</p>
        ${d.scrap_id ? `<p><a href="#/bo/selejtezes?id=${d.scrap_id}">Selejtezési jegyzőkönyv${d.scrap_number ? " " + esc(d.scrap_number) : " (nyitott)"} →</a></p>` : ""}
        ${
          d.status === "nyitott"
            ? `<form data-dev="${d.id}">
                <label>Ok</label><textarea name="cause" rows="2">${esc(d.cause)}</textarea>
                <label>Megelőző intézkedés</label><textarea name="prevention" rows="2">${esc(d.prevention)}</textarea>
                <div class="inline-actions"><button class="secondary" name="save" value="1">Mentés</button><button class="primary" name="close" value="1">Lezárás</button></div>
              </form>`
            : `<p><b>Ok:</b> ${esc(d.cause)}<br><b>Megelőzés:</b> ${esc(d.prevention)}<br><span class="muted small">Lezárta: ${esc(d.closed_by_name)} · ${fmtDateTime(d.closed_at)}</span></p>`
        }
      </section>`,
      )
      .join("")}`;
  for (const f of main.querySelectorAll("form[data-dev]")) {
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { cause: f.cause.value, prevention: f.prevention.value };
      try {
        if (e.submitter?.name === "close") {
          await api(`/api/deviations/${f.dataset.dev}/close`, { body });
          toast("Eltérés lezárva.");
        } else {
          await api(`/api/deviations/${f.dataset.dev}`, { method: "PATCH", body });
          toast("Mentve.");
        }
        renderBackoffice(location.hash);
      } catch (ex) {
        toast(ex.message, "bad");
      }
    };
  }
}

// ---------------- Műszakok ----------------

const SHIFT_STATUS = { nyitott: "nyitott", lezart: "lezárt", utolag_lezart: "utólag lezárva", vezeto_zarta: "vezető zárta le" };

async function pageShifts(main) {
  const list = await api("/api/admin/shifts");
  main.innerHTML = `
    <h1>Műszakok <span class="muted small">(utolsó 7 nap és minden nyitott)</span></h1>
    <table><thead><tr><th>Dolgozó</th><th>Szerep</th><th>Kezdés</th><th>Lezárás</th><th>Állapot</th><th>Megjegyzés</th><th></th></tr></thead><tbody>
    ${list
      .map(
        (s) => `<tr><td>${esc(s.user_name)}</td><td>${s.roles.map((r) => ROLE_LABEL[r]).join(" + ")}</td>
        <td>${fmtDateTime(s.started_at)}</td><td>${fmtDateTime(s.closed_at)}${s.closed_by_name && s.status === "vezeto_zarta" ? `<br><span class="small muted">${esc(s.closed_by_name)}</span>` : ""}</td>
        <td><span class="pill ${s.unclosed ? "bad" : s.status === "nyitott" ? "warn" : "ok"}">${s.unclosed ? "lezáratlan" : SHIFT_STATUS[s.status]}</span>${s.unscheduled ? ` <span class="pill warn" title="Beosztás nélküli kezdés">beugrás</span>` : ""}</td>
        <td class="small">${esc(s.close_note || "")}</td>
        <td>${s.status === "nyitott" ? `<button class="secondary small-btn" data-close="${s.id}">Lezárás</button>` : ""}</td></tr>`,
      )
      .join("")}</tbody></table>`;
  for (const b of main.querySelectorAll("[data-close]")) {
    b.onclick = async () => {
      const note = prompt("A lezárás oka (kötelező):");
      if (!note) return;
      try {
        await api(`/api/shift/${b.dataset.close}/close-by-leader`, { body: { note } });
        toast("Műszak lezárva.");
        renderBackoffice(location.hash);
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  }
}

// ---------------- QR-címkék berendezésenként ----------------

async function pageQr(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const mode = q.get("m") === "a4" ? "a4" : "cimke";
  const list = (await api("/api/fridge/equipment")).filter((e) => e.active);
  main.innerHTML = `
    <div class="row-between no-print"><h1>QR-címkék</h1><span class="inline-actions"><a class="button auto" href="#/bo/berendezesek">← Berendezések</a><button class="primary auto" id="print">Nyomtatás</button></span></div>
    <div class="no-print">
      <p class="muted">Ragaszd a címkét a hűtőre. A dolgozó a telefon kamerájával beolvassa, és rögtön az adott berendezés mérése nyílik meg (műszak közben).</p>
      <div class="seg"><label><input type="radio" name="m" value="cimke" ${mode === "cimke" ? "checked" : ""}><span>Címkenyomtató (egy címke oldalanként)</span></label><label><input type="radio" name="m" value="a4" ${mode === "a4" ? "checked" : ""}><span>A4 lap, több címke</span></label></div>
    </div>
    <div class="qr-sheet ${mode}">${list
      .map(
        (e) => `<div class="qr-label"><img src="/api/fridge/equipment/${e.id}/qr.svg" alt="QR ${esc(e.code)}"><div class="qr-text"><b>${esc(e.code)}</b><span>${esc(e.name || "")}</span><span class="muted">${esc([e.location, e.limitText].filter(Boolean).join(" · "))}</span><span class="small">Beolvasás: mérés rögzítése</span></div></div>`,
      )
      .join("")}</div>`;
  document.getElementById("print").onclick = () => window.print();
  for (const r of main.querySelectorAll("input[name=m]")) r.onchange = () => (location.hash = `#/bo/qr?m=${r.value}`);
}

// ---------------- Jogosultságok ----------------

async function pagePeople(main) {
  const [people, meta] = await Promise.all([api("/api/admin/users"), api("/api/admin/meta")]);
  const me = state.me;
  main.innerHTML = `
    <h1>Jogosultságok</h1>
    <p class="muted">Személyenként: mely munkaszerepekben dolgozhat, milyen kiegészítő jogai vannak. Vezetői szerepet csak a szuperadmin ad.</p>
    <div id="addmember"></div>
    <div class="people">
    ${people
      .map((p) => {
        const isSA = p.isSuperadmin;
        const leaderSel = isSA
          ? `<span class="pill">Szuperadmin</span>`
          : me.leaderRole === "superadmin"
            ? `<select data-f="leaderRole"><option value="">– nincs –</option>${meta.leaderRoles.map((l) => `<option value="${l.id}" ${p.leaderRole === l.id ? "selected" : ""}>${esc(l.label)}</option>`).join("")}</select>`
            : `<span>${esc(meta.leaderRoles.find((l) => l.id === p.leaderRole)?.label || "–")}</span>`;
        return `
        <section class="card person ${p.active ? "" : "inactive"}" data-id="${p.id}">
          <div class="row-between">
            <div><b>${esc(p.displayName)}</b> ${p.active ? "" : `<span class="pill bad">letiltva</span>`}<br>
              <span class="muted small">${p.authMethod === "m365" ? "Microsoft: " + esc(p.email) : "Felhasználónév: " + esc(p.username) + (p.hasPassword ? (p.mustChangePassword ? " · első jelszó kiadva" : "") : " · <b>még nincs jelszava</b>")}
              · aktív munkamenet: ${p.activeSessions}</span></div>
            <div class="inline-actions">
              ${p.authMethod === "password" ? `<button class="secondary small-btn" data-act="pw">${p.hasPassword ? "Új jelszó" : "Első jelszó kiadása"}</button>` : ""}
              ${p.activeSessions ? `<button class="secondary small-btn" data-act="revoke">Kiléptetés minden eszközről</button>` : ""}
              ${p.id !== me.user.id && !isSA ? `<button class="secondary small-btn" data-act="active">${p.active ? "Letiltás" : "Engedélyezés"}</button>` : ""}
            </div>
          </div>
          <div class="grid3">
            <div><h3>Vezetői szerep</h3>${leaderSel}</div>
            <div><h3>Munkaszerepek</h3>${meta.workRoles.map((r) => `<label class="chk"><input type="checkbox" data-f="workRoles" value="${r.id}" ${p.workRoles.includes(r.id) ? "checked" : ""} ${isSA && me.leaderRole !== "superadmin" ? "disabled" : ""}> ${esc(r.label)}</label>`).join("")}</div>
            <div><h3>Kiegészítő jogok</h3>${meta.perms.map((r) => `<label class="chk"><input type="checkbox" data-f="perms" value="${r.id}" ${p.perms.includes(r.id) ? "checked" : ""} ${isSA && me.leaderRole !== "superadmin" ? "disabled" : ""}> ${esc(r.label)}</label>`).join("")}</div>
          </div>
          <label class="inline">Foglalkoztatás formája
            <select data-f="employment"><option value="">– nincs megadva –</option>${meta.employment.map((e) => `<option value="${e.id}" ${p.employment === e.id ? "selected" : ""}>${esc(e.label)}</option>`).join("")}</select>
          </label>
        </section>`;
      })
      .join("")}
    </div>
    <section class="card">
      <h2>Új személy</h2>
      <form id="np" class="filters">
        <label>Név<input name="displayName" required></label>
        <label>Belépés<select name="authMethod"><option value="password">Felhasználónév + jelszó</option><option value="m365">Microsoft-fiók</option></select></label>
        <label>Felhasználónév / e-mail<input name="ident" required></label>
        <button class="primary" type="submit">Felvétel</button>
      </form>
    </section>`;

  const patch = async (id, body) => {
    try {
      await api(`/api/admin/users/${id}`, { method: "PATCH", body });
      toast("Mentve.");
    } catch (e) {
      toast(e.message, "bad");
      renderBackoffice(location.hash);
    }
  };
  for (const card of main.querySelectorAll(".person")) {
    const id = card.dataset.id;
    const p = people.find((x) => x.id === id);
    card.querySelectorAll("input[data-f]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const f = inp.dataset.f;
        const vals = [...card.querySelectorAll(`input[data-f=${f}]:checked`)].map((x) => x.value);
        patch(id, { [f]: vals });
      }),
    );
    card.querySelector("select[data-f=employment]").onchange = (e) => patch(id, { employment: e.target.value || null });
    const ls = card.querySelector("select[data-f=leaderRole]");
    if (ls) ls.onchange = (e) => patch(id, { leaderRole: e.target.value || null });
    card.querySelectorAll("[data-act]").forEach((b) => {
      b.onclick = async () => {
        try {
          if (b.dataset.act === "pw") {
            const pw = prompt(`Első / új jelszó ${p.displayName} számára (legalább 10 karakter). Első belépéskor meg kell változtatnia.`);
            if (!pw) return;
            await api(`/api/admin/users/${id}/password`, { body: { password: pw } });
            toast("Jelszó kiadva; a korábbi munkamenetek megszűntek.");
          } else if (b.dataset.act === "revoke") {
            if (!confirm(`${p.displayName} minden eszközről kiléptetése?`)) return;
            await api(`/api/admin/users/${id}/revoke-sessions`, { method: "POST" });
            toast("Kiléptetve minden eszközről.");
          } else if (b.dataset.act === "active") {
            await api(`/api/admin/users/${id}`, { method: "PATCH", body: { active: !p.active } });
          }
          renderBackoffice(location.hash);
        } catch (e) {
          toast(e.message, "bad");
        }
      };
    });
  }
  main.querySelector("#np").onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const body = { displayName: f.displayName, authMethod: f.authMethod, [f.authMethod === "m365" ? "email" : "username"]: f.ident };
    try {
      await api("/api/admin/users", { body });
      toast("Felvéve. Állítsd be a szerepeit.");
      renderBackoffice(location.hash);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  addMemberBox(main.querySelector("#addmember"), () => pagePeople(main));
}

// ---------------- Berendezések ----------------

async function pageEquipment(main) {
  const list = await api("/api/fridge/equipment");
  const row = (e) => `
    <tr data-id="${e?.id || ""}">
      <td><input name="code" value="${esc(e?.code)}" size="3" required></td>
      <td><select name="kind"><option value="huto" ${e?.kind === "huto" ? "selected" : ""}>hűtő</option><option value="fagyaszto" ${e?.kind === "fagyaszto" ? "selected" : ""}>fagyasztó</option></select></td>
      <td><select name="area"><option value="konyha" ${e?.area === "konyha" ? "selected" : ""}>konyha (szakács)</option><option value="pult" ${e?.area === "pult" ? "selected" : ""}>pult (pultos)</option></select></td>
      <td><input name="location" value="${esc(e?.location)}"></td>
      <td><input name="name" value="${esc(e?.name)}"></td>
      <td><input name="contents" value="${esc(e?.contents)}"></td>
      <td><input name="minC" value="${e?.minC ?? ""}" size="4" inputmode="decimal"></td>
      <td><input name="maxC" value="${e?.maxC ?? ""}" size="4" inputmode="decimal"></td>
      <td><input name="discardAboveC" value="${e?.discardAboveC ?? ""}" size="4" inputmode="decimal"></td>
      <td><input type="checkbox" name="active" ${!e || e.active ? "checked" : ""}></td>
      <td><button class="secondary small-btn" data-save>Mentés</button></td>
    </tr>`;
  // Következő szabad jel (H6, F4 …) javaslatnak.
  const nextCode = (prefix) => {
    const used = list.map((e) => e.code.toUpperCase()).filter((c) => c.startsWith(prefix)).map((c) => Number(c.slice(1)) || 0);
    return prefix + ((used.length ? Math.max(...used) : 0) + 1);
  };
  main.innerHTML = `
    <div class="row-between"><h1>Berendezések (törzsadat)</h1><span class="inline-actions"><a class="button auto" href="#/bo/qr">QR-címkék nyomtatása</a><button id="eq-new-btn" class="primary small-btn">+ Új eszköz</button></span></div>
    <section class="card" id="eq-new" hidden>
      <h2>Új eszköz</h2>
      <form id="eq-new-form">
        <div class="row">
          <label>Típus<select name="type">
            <option value="huto">Hűtő</option>
            <option value="fagyaszto">Fagyasztó</option>
            <option value="kombinalt">Hűtő/Fagyasztó (kombinált)</option>
          </select></label>
          <label>Terület<select name="area"><option value="konyha">konyha (szakács)</option><option value="pult">pult (pultos)</option></select></label>
          <label>Hely<input name="location" placeholder="pl. pult, előkészítő"></label>
        </div>
        <div class="row">
          <label>Megnevezés<input name="name" placeholder="pl. sörhűtő" required></label>
          <label>Tartalom<input name="contents" placeholder="pl. palackos sör"></label>
        </div>
        <fieldset data-part="huto">
          <legend>Hűtő<span data-kombi-only> rész</span></legend>
          <div class="row">
            <label>Jel<input name="h_code" size="4"></label>
            <label>Min °C<input name="h_min" value="0" inputmode="decimal"></label>
            <label>Max °C<input name="h_max" value="5" inputmode="decimal"></label>
            <label>Selejt fölötte °C<input name="h_discard" value="10" inputmode="decimal"></label>
          </div>
        </fieldset>
        <fieldset data-part="fagyaszto">
          <legend>Fagyasztó<span data-kombi-only> rész</span></legend>
          <div class="row">
            <label>Jel<input name="f_code" size="4"></label>
            <label>Max °C<input name="f_max" value="-18" inputmode="decimal"></label>
          </div>
        </fieldset>
        <p class="muted small" data-kombi-only>A kombinált gép két mérési pontként jelenik meg (hűtőrész és fagyasztórész), mindkettőt külön kell mérni.</p>
        <div class="row"><button type="button" class="secondary" id="eq-new-cancel">Mégse</button><button type="submit" class="primary">Felvétel</button></div>
      </form>
    </section>
    <p class="muted">A határérték módosítása naplózódik, és nem írja át a korábbi mérések megfelelőségét. „Selejt fölötte”: e fölött a hűtött termék selejt (hűtő 10 °C, hal 5 °C).</p>
    <div class="scroll"><table class="edit"><thead><tr><th>Jel</th><th>Típus</th><th>Terület</th><th>Hely</th><th>Berendezés</th><th>Tartalom</th><th>Min °C</th><th>Max °C</th><th>Selejt fölötte</th><th>Aktív</th><th></th></tr></thead>
    <tbody>${list.map(row).join("")}</tbody></table></div>`;

  const panel = main.querySelector("#eq-new");
  const form = main.querySelector("#eq-new-form");
  const syncType = () => {
    const t = form.type.value;
    panel.querySelector('[data-part="huto"]').hidden = t === "fagyaszto";
    panel.querySelector('[data-part="fagyaszto"]').hidden = t === "huto";
    for (const el of panel.querySelectorAll("[data-kombi-only]")) el.hidden = t !== "kombinalt";
  };
  form.type.onchange = syncType;
  main.querySelector("#eq-new-btn").onclick = () => {
    form.reset();
    form.h_code.value = nextCode("H");
    form.f_code.value = nextCode("F");
    syncType();
    panel.hidden = false;
    form.name.focus();
  };
  main.querySelector("#eq-new-cancel").onclick = () => (panel.hidden = true);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = (n) => form[n].value.trim();
    const num = (n) => (v(n) === "" ? null : parseNumber(v(n)));
    const common = { area: v("area"), location: v("location"), contents: v("contents"), active: true };
    const huto = { code: v("h_code"), minC: num("h_min"), maxC: num("h_max"), discardAboveC: num("h_discard") };
    const fagy = { code: v("f_code"), maxC: num("f_max") };
    try {
      const t = v("type");
      if (t === "kombinalt") await api("/api/admin/equipment/kombinalt", { body: { ...common, name: v("name"), huto, fagyaszto: fagy } });
      else if (t === "huto") await api("/api/admin/equipment", { body: { ...common, kind: "huto", name: v("name"), ...huto } });
      else await api("/api/admin/equipment", { body: { ...common, kind: "fagyaszto", name: v("name"), code: fagy.code, minC: null, maxC: fagy.maxC, discardAboveC: null } });
      toast("Felvéve.");
      renderBackoffice(location.hash);
    } catch (e) {
      toast(e.message, "bad");
    }
  };

  for (const tr of main.querySelectorAll("tr[data-id]")) {
    tr.querySelector("[data-save]").onclick = async () => {
      const g = (n) => tr.querySelector(`[name=${n}]`);
      const num = (n) => (g(n).value.trim() === "" ? null : parseNumber(g(n).value));
      const body = {
        code: g("code").value,
        kind: g("kind").value,
        area: g("area").value,
        location: g("location").value,
        name: g("name").value,
        contents: g("contents").value,
        minC: num("minC"),
        maxC: num("maxC"),
        discardAboveC: num("discardAboveC"),
        active: g("active").checked,
      };
      try {
        if (tr.dataset.id) await api(`/api/admin/equipment/${tr.dataset.id}`, { method: "PATCH", body });
        else await api("/api/admin/equipment", { body });
        toast("Mentve.");
        renderBackoffice(location.hash);
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  }
}

// ---------------- Beállítások ----------------

const DAYS = ["", "Hétfő", "Kedd", "Szerda", "Csütörtök", "Péntek", "Szombat", "Vasárnap"];

async function pageSettings(main) {
  const data = await api("/api/admin/settings");
  const u = data.unit;
  const s = data.settings;
  main.innerHTML = `
    <h1>Beállítások</h1>
    <form id="unit" class="card">
      <h2>Egység</h2>
      <div class="filters">
        <label>Név<input name="name" value="${esc(u.name)}" required></label>
        <label>Cég<input name="company" value="${esc(u.company)}"></label>
        <label>Cím<input name="address" value="${esc(u.address)}"></label>
        <label>FELIR<input name="felir" value="${esc(u.felir)}"></label>
      </div>
      <h3>Nyitvatartás</h3>
      <table class="hours">${[1, 2, 3, 4, 5, 6, 7]
        .map((d) => {
          const h = u.opening_hours[String(d)];
          return `<tr><td>${DAYS[d]}</td><td><label class="chk"><input type="checkbox" name="open${d}" ${h ? "checked" : ""}> nyitva</label></td>
          <td><input type="time" name="from${d}" value="${h ? h[0] : "12:00"}"></td><td><input type="time" name="to${d}" value="${h ? h[1] : "23:00"}"></td></tr>`;
        })
        .join("")}</table>
      <button class="primary" type="submit">Egység mentése</button>
    </form>
    <section class="card">
      <h2>Rendkívüli zárva tartás</h2>
      <p class="muted small">Ezeken a napokon nincs elvárt rögzítés.</p>
      <ul>${data.closures.map((c) => `<li>${esc(c.day)} – ${esc(c.reason || "")} <button class="link" data-del="${c.day}">törlés</button></li>`).join("") || "<li class='muted'>nincs</li>"}</ul>
      <form id="cl" class="filters"><label>Nap<input type="date" name="day" required></label><label>Ok<input name="reason"></label><button class="secondary" type="submit">Felvétel</button></form>
    </section>
    <form id="st" class="card">
      <h2>Értesítések és műszak</h2>
      <div class="filters">
        <label>Értesítés ismétlése (perc)<input type="number" name="ertesites_ismetles_perc" min="1" max="240" value="${s.ertesites_ismetles_perc ?? 10}"></label>
        <label>Műszak előtti emlékeztetők (óra, vesszővel)<input name="muszak_elotti_emlekezteto_orak" value="${(s.muszak_elotti_emlekezteto_orak ?? [12, 1]).join(", ")}"></label>
        <label>Pultos kezdése nyitás előtt (perc)<input type="number" name="pultos_kezdes_perc_nyitas_elott" min="0" max="240" value="${s.pultos_kezdes_perc_nyitas_elott ?? 30}"></label>
        <label>Szakács kezdése nyitás előtt (perc)<input type="number" name="szakacs_kezdes_perc_nyitas_elott" min="0" max="240" value="${s.szakacs_kezdes_perc_nyitas_elott ?? 60}"></label>
        <label>Hiányzó kezdés jelzése a vezetőnek (perc a beosztott kezdés után)<input type="number" name="hianyzo_kezdes_perc" min="1" max="240" value="${s.hianyzo_kezdes_perc ?? 15}"></label>
        <label>Váltó a kasszában zárás után (Ft)<input type="number" name="kassza_valto" min="0" max="1000000" step="1000" value="${s.kassza_valto ?? 50000}"></label>
        <label>Különleges ital árküszöbe (Ft; efölött az ital kártyát kér)<input type="number" name="kulonleges_ital_arkuszob" min="0" max="1000000" step="100" value="${s.kulonleges_ital_arkuszob ?? 2500}"></label>
        <label>Lejáró irat jelzése ennyi nappal előtte<input type="number" name="irat_lejarat_nap" min="1" max="365" value="${s.irat_lejarat_nap ?? 30}"></label>
        <label>Ottfelejtett műszak emlékeztető zárás után (óra)<input type="number" name="ottfelejtett_muszak_ora_zaras_utan" min="1" max="24" value="${s.ottfelejtett_muszak_ora_zaras_utan ?? 3}"></label>
        <label class="chk"><input type="checkbox" name="reakcioido_kimutatas" ${s.reakcioido_kimutatas ? "checked" : ""}> Reakcióidő-kimutatás (bekapcsolás előtt a dolgozókat írásban tájékoztatni kell)</label>
      </div>
      <p class="muted small">Az értesítések és a beosztás a 4. ütemben indulnak; az értékek már most beállíthatók.</p>
      <button class="primary" type="submit">Mentés</button>
    </form>
    <form id="sj" class="card">
      <h2>Selejtezési jegyzőkönyv</h2>
      <div class="filters">
        <label class="grow">Címzettek (vesszővel)<input name="to" value="${esc((s.selejt_jkv_cimzettek ?? []).join(", "))}"></label>
        <label>Feladó postafiók (Microsoft 365)<input name="from" type="email" value="${esc(s.selejt_jkv_felado ?? "")}"></label>
      </div>
      <p class="muted small">Lezáráskor a jegyzőkönyv PDF-ben megy a címzetteknek a feladó postafiókjából.</p>
      <button class="primary" type="submit">Mentés</button>
    </form>`;
  main.querySelector("#sj").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api("/api/admin/settings", {
        method: "PUT",
        body: { selejt_jkv_cimzettek: f.to.value.split(/[,;\s]+/).filter(Boolean), selejt_jkv_felado: f.from.value.trim() },
      });
      toast("Mentve.");
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };

  main.querySelector("#unit").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const oh = {};
    for (let d = 1; d <= 7; d++) oh[d] = f[`open${d}`].checked ? [f[`from${d}`].value, f[`to${d}`].value] : null;
    try {
      await api("/api/admin/unit", { method: "PATCH", body: { name: f.name.value, company: f.company.value, address: f.address.value, felir: f.felir.value, openingHours: oh } });
      toast("Mentve.");
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  main.querySelector("#cl").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/closures", { body: Object.fromEntries(new FormData(e.target)) });
      renderBackoffice(location.hash);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
  for (const b of main.querySelectorAll("[data-del]")) {
    b.onclick = async () => {
      await api(`/api/admin/closures/${b.dataset.del}`, { method: "DELETE" }).catch((ex) => toast(ex.message, "bad"));
      renderBackoffice(location.hash);
    };
  }
  main.querySelector("#st").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = {
      ertesites_ismetles_perc: Number(f.ertesites_ismetles_perc.value),
      muszak_elotti_emlekezteto_orak: f.muszak_elotti_emlekezteto_orak.value.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x)),
      pultos_kezdes_perc_nyitas_elott: Number(f.pultos_kezdes_perc_nyitas_elott.value),
      szakacs_kezdes_perc_nyitas_elott: Number(f.szakacs_kezdes_perc_nyitas_elott.value),
      hianyzo_kezdes_perc: Number(f.hianyzo_kezdes_perc.value),
      kassza_valto: Number(f.kassza_valto.value),
      kulonleges_ital_arkuszob: Number(f.kulonleges_ital_arkuszob.value),
      irat_lejarat_nap: Number(f.irat_lejarat_nap.value),
      ottfelejtett_muszak_ora_zaras_utan: Number(f.ottfelejtett_muszak_ora_zaras_utan.value),
      reakcioido_kimutatas: f.reakcioido_kimutatas.checked,
    };
    try {
      await api("/api/admin/settings", { method: "PUT", body });
      toast("Mentve.");
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
}

// ---------------- Változásnapló ----------------

const ENTITY_LABEL = { user: "személy", equipment: "berendezés", setting: "beállítás", unit: "egység", closure: "zárva tartás", extra_opening: "rendkívüli nyitvatartás", checklist: "ellenőrző lista", checklist_item: "listatétel", checklist_run: "listakitöltés", keg_change: "hordócsere", scrap_report: "selejtezési jegyzőkönyv", journal_post: "e-napló-bejegyzés", incident_report: "jelentés", shift: "műszak", deviation: "eltérés", measurement: "mérés", report: "kimutatás" };

async function pageChangelog(main) {
  const entity = new URLSearchParams(location.hash.split("?")[1] || "").get("entity") || "";
  const rows = await api(`/api/admin/changelog${entity ? `?entity=${entity}` : ""}`);
  main.innerHTML = `
    <h1>Változásnapló</h1>
    <div class="tabs"><a href="#/bo/valtozasnaplo" class="${entity ? "" : "active"}">Mind</a>${Object.entries(ENTITY_LABEL)
      .map(([k, v]) => `<a href="#/bo/valtozasnaplo?entity=${k}" class="${entity === k ? "active" : ""}">${v}</a>`)
      .join("")}</div>
    <table class="log"><thead><tr><th>Időpont</th><th>Ki</th><th>Művelet</th><th>Mi</th><th>Mező</th><th>Régi</th><th>Új</th><th>Indoklás</th></tr></thead><tbody>
    ${rows
      .map(
        (r) => `<tr><td>${fmtDateTime(r.at)}</td><td>${esc(r.user_name || "rendszer")}</td><td>${esc(r.action)}</td><td>${esc(ENTITY_LABEL[r.entity] || r.entity)}</td>
        <td>${esc(r.field || "")}</td><td class="small">${esc(r.old_value || "")}</td><td class="small">${esc(r.new_value || "")}</td><td class="small">${esc(r.reason || "")}</td></tr>`,
      )
      .join("")}</tbody></table>`;
}

// ---------------- Kimutatás (nyomtatható, PDF-be menthető) ----------------

async function pageReport(main) {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const today = localDay();
  const from = q.get("from") || addDays(today, -30);
  const to = q.get("to") || today;
  main.innerHTML = `
    <h1 class="no-print">Kimutatás</h1>
    <form id="rf" class="filters no-print">
      <label>Ettől<input type="date" name="from" value="${from}"></label>
      <label>Eddig<input type="date" name="to" value="${to}"></label>
      <button class="secondary" type="submit">Frissítés</button>
      <button class="primary" type="button" id="print">Nyomtatás / mentés PDF-ként</button>
    </form>
    <div id="rep" class="report"><p class="muted">Betöltés…</p></div>`;
  main.querySelector("#rf").onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    go(`#/bo/kimutatas?from=${f.from}&to=${f.to}`);
  };
  main.querySelector("#print").onclick = () => window.print();

  const r = await api(`/api/reports/fridge?from=${from}&to=${to}`);
  const byEq = new Map(r.equipment.map((e) => [e.id, []]));
  for (const m of r.measurements) byEq.get(m.equipment_id)?.push(m);
  const corrected = new Set(r.measurements.filter((m) => m.corrected_by_id).map((m) => m.id));

  main.querySelector("#rep").innerHTML = `
    <header class="rep-head">
      <div><b>${esc(r.unit.company || "")}</b><br>${esc(r.unit.address || "")}<br>FELIR: ${esc(r.unit.felir || "")}</div>
      <div class="right"><b>${esc(r.unit.name)}</b><br>Hűtőterek hőmérséklet-ellenőrző lapja (CCP 1)<br>${esc(r.from)} – ${esc(r.to)}</div>
    </header>
    ${r.equipment
      .filter((e) => e.active || byEq.get(e.id).length)
      .map(
        (e) => `
      <section class="rep-eq">
        <h3>${esc(e.code)} · ${esc(e.name || "")} <span class="muted">(${[e.location, e.contents, "határérték: " + e.limitText].filter(Boolean).map(esc).join("; ")})</span></h3>
        ${
          byEq.get(e.id).length
            ? `<table><thead><tr><th>Dátum, idő</th><th>Mérés</th><th>°C</th><th>Megfelelő?</th><th>Intézkedés</th><th>Rögzítette</th></tr></thead><tbody>
              ${byEq
                .get(e.id)
                .map(
                  (m) => `<tr class="${corrected.has(m.id) ? "corrected" : ""}"><td>${fmtDateTime(m.measured_at)}${m.late ? " (utólag rögzítve)" : ""}</td>
                  <td>${SLOT_LABEL[m.slot]}${m.corrects_id ? ` – javítás: ${esc(m.correction_reason)}` : ""}</td><td>${fmtC(m.value_c)}</td>
                  <td>${m.status === "megfelelo" ? "I" : "N – " + STATUS_LABEL[m.status]}</td><td>${esc(m.action_taken || "")}</td><td>${esc(m.user_name || "")}</td></tr>`,
                )
                .join("")}</tbody></table>`
            : `<p class="muted">Nincs mérés az időszakban.</p>`
        }
      </section>`,
      )
      .join("")}
    <section class="rep-eq">
      <h3>Eltérés- és intézkedésnapló (M11)</h3>
      ${
        r.deviations.length
          ? `<table><thead><tr><th>Dátum</th><th>Mi történt</th><th>Azonnali intézkedés</th><th>Észlelte</th><th>Ok és megelőzés</th><th>Lezárva</th></tr></thead><tbody>
            ${r.deviations
              .map(
                (d) => `<tr><td>${fmtDateTime(d.occurred_at)}</td><td>${esc(d.title)}</td><td>${esc(d.immediate_action || "")}</td><td>${esc(d.reported_by_name || "")}</td>
                <td>${esc(d.cause || "")}${d.prevention ? " / " + esc(d.prevention) : ""}</td><td>${d.status === "lezart" ? `${fmtDate(d.closed_at)} ${esc(d.closed_by_name || "")}` : "nyitott"}</td></tr>`,
              )
              .join("")}</tbody></table>`
          : `<p class="muted">Nincs eltérés az időszakban.</p>`
      }
    </section>
    ${r.closedDays.length ? `<p class="small">Rendkívüli zárva tartás: ${r.closedDays.map(esc).join(", ")}</p>` : ""}
    ${r.extraOpenings?.length ? `<p class="small">Rendkívüli nyitvatartás: ${r.extraOpenings.map((x) => `${esc(x.day)} ${esc(x.openTime)}–${esc(x.closeTime)} (${esc(x.reason || "")})`).join(", ")}</p>` : ""}
    <footer class="rep-foot small">Készült: ${fmtDateTime(r.generatedAt)} · ${esc(r.generatedBy)} · Katering. A javított bejegyzések áthúzva, az eredeti értékkel együtt láthatók.</footer>`;
}

// ---------------- HACCP-naplók (5. ütem) ----------------

async function pageHaccp(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  if (q.get("id")) return haccpDetail(main, q.get("id"));
  const [m, open] = await Promise.all([api("/api/haccp/meta"), api("/api/haccp/open")]);
  const today = localDay();
  const kind = q.get("kind") || "";
  main.innerHTML = `
    <div class="row-between no-print"><h1>HACCP-naplók</h1><button class="primary auto" id="print">Nyomtatás / mentés PDF-ként</button></div>
    <div class="kpis no-print">
      <div class="kpi ${open.items.some((e) => dueText(e).over) ? "bad" : open.items.length ? "warn" : "ok"}"><b>${open.items.length}</b><span>folyamatban (időzítővel)</span></div>
      <a class="kpi ${open.thermometer.due ? "warn" : "ok"}" href="#/bo/haccp?kind=homero"><b>${open.thermometer.days ?? "–"}</b><span>napja volt hőmérő-ellenőrzés${open.thermometer.due ? " – esedékes" : ""}</span></a>
    </div>
    ${
      open.items.length
        ? `<section class="card no-print"><h2>Folyamatban</h2><table class="log"><tbody>${open.items
            .map((e) => {
              const d = dueText(e);
              return `<tr><td><a href="#/bo/haccp?id=${e.id}">${esc(e.title)}</a></td><td>${esc(e.kindTitle)}</td><td class="${d.over ? "error" : ""}">${esc(d.text)}</td><td>${esc(e.userName || "")}</td></tr>`;
            })
            .join("")}</tbody></table></section>`
        : ""
    }
    <form id="flt" class="filters no-print">
      <label>Napló<select name="kind"><option value="">mind</option>${m.defs.map((d) => `<option value="${d.kind}" ${d.kind === kind ? "selected" : ""}>${esc(d.title)}</option>`).join("")}</select></label>
      <label>Ettől<input type="date" name="from" value="${addDays(today, -30)}"></label>
      <label>Eddig<input type="date" name="to" value="${today}"></label>
      <label>Állapot<select name="status"><option value="">mind</option><option value="nem_megfelelo">csak eltérés, selejt</option></select></label>
      <button class="primary" type="submit">Szűrés</button>
    </form>
    <div id="res"></div>`;
  const form = main.querySelector("#flt");
  main.querySelector("#print").onclick = () => window.print();
  const load = async () => {
    const f = Object.fromEntries(new FormData(form));
    const qs = new URLSearchParams({ from: dayStartIso(f.from), to: dayStartIso(addDays(f.to, 1)) });
    if (f.kind) qs.set("kind", f.kind);
    if (f.status) qs.set("status", f.status);
    const rows = await api(`/api/haccp?${qs}`);
    const def = m.defs.find((d) => d.kind === f.kind);
    const res = main.querySelector("#res");
    res.innerHTML = `
      <div class="print-only"><h1>${esc(def ? def.title : "HACCP-naplók")}</h1><p>${esc(state.me.unit.name)} · ${esc(f.from)} – ${esc(f.to)}${def ? ` · ${esc(def.form)}` : ""}</p></div>
      ${
        rows.length
          ? `<table class="log hc-table"><thead><tr><th>Időpont</th>${def ? "" : "<th>Napló</th>"}<th>Megnevezés</th><th>Adatok</th><th>Állapot</th><th>Utólagos lépés</th><th>Intézkedés</th><th>Rögzítette</th></tr></thead><tbody>
            ${rows
              .map(
                (e) => `<tr class="${e.correctedById ? "corrected" : ""}">
                <td><a href="#/bo/haccp?id=${e.id}">${fmtDateTime(e.occurredAt)}</a>${e.late ? `<br><span class="pill warn small">utólag rögzítve</span>` : ""}${e.correctsId ? `<br><span class="small muted">javítás: ${esc(e.correctionReason)}</span>` : ""}</td>
                ${def ? "" : `<td class="small">${esc(e.kindTitle)}</td>`}
                <td><b>${esc(e.title)}</b>${e.kind === "halatvetel" && e.rawOk !== null ? `<br><span class="pill ${e.rawOk ? "ok" : "bad"} small">${e.rawOk ? "nyersen adható" : "nyersen nem adható"}</span>` : ""}</td>
                <td class="small hc-data">${e.fields
                  .filter((x) => x.value !== e.title)
                  .map((x) => `${esc(x.label)}: <b>${esc(x.value)}</b>`)
                  .join("<br>")}${e.useBy && e.kind !== "halatvetel" ? `<br>${e.kind === "etelminta" ? "Megőrzés eddig" : e.kind === "fagyasztas" ? "Lejárat" : "Felhasználható eddig"}: <b>${esc(e.useBy.length === 10 ? e.useBy : fmtDateTime(e.useBy))}</b>` : ""}${e.attachments.length ? `<br><span class="muted">${e.attachments.length} csatolmány</span>` : ""}</td>
                <td><span class="pill ${e.status}">${{ megfelelo: "Megfelelő", elteres: "Eltérés", selejt: "Selejt" }[e.status]}</span>${e.problems.length ? `<br><span class="small">${e.problems.map(esc).join("<br>")}</span>` : ""}</td>
                <td class="small">${
                  e.pending
                    ? `<span class="${dueText(e).over ? "error" : "muted"}">${esc(dueText(e).text)}</span>`
                    : e.followupAt
                      ? `${e.followup?.ujrameres ? "újramérve" : e.followupFields.map((x) => `${esc(x.label)}: <b>${esc(x.value)}</b>`).join("<br>")}<br><span class="muted">${esc(e.followupByName || "")}, ${fmtDateTime(e.followupAt)}</span>`
                      : ""
                }</td>
                <td class="small">${esc(e.actionTaken || "")}${e.followup?.intezkedes ? `<br>${esc(e.followup.intezkedes)}` : ""}</td>
                <td>${esc(e.userName || "")}</td></tr>`,
              )
              .join("")}</tbody></table>`
          : `<p class="muted">Nincs találat.</p>`
      }`;
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    load().catch((er) => toast(er.message, "bad"));
  };
  await load();
}

async function haccpDetail(main, id) {
  const e = await api(`/api/haccp/${id}`);
  main.innerHTML = `
    <p class="no-print"><a href="#/bo/haccp">← HACCP-naplók</a></p>
    <h1>${esc(e.title)}</h1>
    <p class="muted">${esc(e.kindTitle)}</p>
    <section class="card">${entryHtml(e, { backoffice: true })}</section>
    ${e.correctedById ? "" : `<p class="no-print"><a class="button auto" href="#/m/haccp/javit/${e.id}">Javítás</a></p>`}`;
}
