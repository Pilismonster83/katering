// Katering – build nélküli kliens: telefonos nézet és backoffice egy alkalmazásban.
import { $app, api, esc, flushOutbox, outboxCount } from "./lib.js";
import { renderToday, renderDeviationsMobile, renderNewDeviation, renderChecklist } from "./mobile.js";
import { renderBackoffice } from "./backoffice.js";
import { renderScrapForm, renderScrapView } from "./scrap.js";
import { renderJournal, renderNewPost, renderPost } from "./journal.js";
import { renderNewIncident, renderIncidentsMobile, renderIncidentMobile } from "./incidents.js";
import { renderRosterMobile } from "./roster.js";
import { renderNotifications, pushSetup } from "./notifs.js";
import { renderHaccpHome, renderHaccpForm, renderHaccpEntry } from "./haccp.js";
import { renderCashList, renderCashForm } from "./cash.js";
import { renderKnowledge, renderKnowledgeCard, renderProduct } from "./knowledge.js";
import { renderEventList, renderEvent } from "./events.js";
import { renderHandover } from "./handover.js";
import { renderAuthority, renderInspectionForm, renderInspection, renderInspectionList, renderDoc, myDocsBox } from "./authority.js";
import { renderReview, renderTraining, myTrainingsBox } from "./leader.js";
import { renderAvailability, renderSwaps, renderCalendar, calendarBox } from "./planning.js";
import { renderDevRequests, devreqBox } from "./devreq.js";
import { renderStockHome, renderCount } from "./stock.js";

const $nav = document.getElementById("nav");
const $topbar = document.querySelector(".topbar");

export const state = { me: null };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js")
    .then((reg) => setInterval(() => reg.update().catch(() => {}), 30 * 60_000))
    .catch(() => {});
  // Új változat telepítésekor (az új service worker átveszi a vezérlést) a nyitott alkalmazás egyszer újratölt,
  // így a telefonon nem marad a régi felület. Az első telepítéskor nincs előző vezérlő, ott nem töltünk újra.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return (hadController = true);
    location.reload();
  });
  // Értesítésre koppintva a már nyitott alkalmazás a megfelelő oldalra lép.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "open" && typeof e.data.hash === "string" && e.data.hash.startsWith("#/")) location.hash = e.data.hash;
  });
}

export async function reloadMe() {
  try {
    state.me = await api("/api/me");
  } catch {
    state.me = null;
  }
  return state.me;
}

export function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

window.addEventListener("hashchange", render);
document.addEventListener("outbox-changed", renderNavBadge);
document.addEventListener("notifs-changed", refreshUnread);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refreshUnread());

function canWork(me) {
  return me.workRoles.length > 0 || me.isAdmin;
}

// Menüikonok (egyszerű vonalas SVG; a stíluslap színezi).
const ICON = {
  home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
  book: '<path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  therm: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" class="ic" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
const initials = (n) => String(n || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

/** Egységváltás: a választás sütiben marad (a képek és az értesítések is ehhez az egységhez tartoznak). */
export function setUnit(id) {
  document.cookie = `katering_unit=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

function renderBrand() {
  const me = state.me;
  const u = me.unit;
  const many = (me.units || []).length > 1;
  const brand = document.getElementById("brand");
  brand.innerHTML = `
    <a href="#/" class="brand" id="home" title="Kezdőoldal">
      <span class="wordmark">Katering</span>
      <span class="unit">${u.logo ? `<img class="unit-logo" src="${esc(u.logo)}" alt="${esc(u.name)}">` : ""}<span class="unit-name" ${u.logo ? "hidden" : ""}>${esc(u.name)}</span></span>
    </a>
    ${many ? `<button class="unit-switch" id="unitsw" aria-haspopup="true" aria-expanded="false" title="Egység váltása">▾</button><div class="unit-menu" id="unitmenu" hidden>${me.units
      .map((x) => `<button data-unit="${esc(x.id)}" class="${x.id === u.id ? "current" : ""}">${esc(x.name)}${x.id === u.id ? " ✓" : ""}</button>`)
      .join("")}</div>` : ""}`;
  // Ha a logó nem töltődik be, az egység neve látszik.
  const img = brand.querySelector(".unit-logo");
  img?.addEventListener("error", () => {
    img.remove();
    brand.querySelector(".unit-name").hidden = false;
  });
  // A kezdőoldalra visz akkor is, ha már ott vagyunk (frissít).
  document.getElementById("home").onclick = (e) => {
    e.preventDefault();
    go("#/");
  };
  const sw = document.getElementById("unitsw");
  if (sw) {
    const menu = document.getElementById("unitmenu");
    sw.onclick = (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      sw.setAttribute("aria-expanded", String(!menu.hidden));
    };
    document.addEventListener("click", () => (menu.hidden = true), { once: true });
    for (const b of menu.querySelectorAll("[data-unit]"))
      b.onclick = async () => {
        if (b.dataset.unit === u.id) return (menu.hidden = true);
        setUnit(b.dataset.unit);
        await reloadMe();
        location.hash = "#/";
        render();
      };
  }
}

function renderNav(route) {
  const me = state.me;
  if (!me) {
    $topbar.hidden = true;
    document.body.classList.remove("has-tabs");
    return;
  }
  $topbar.hidden = false;
  document.body.classList.add("has-tabs");
  renderBrand();
  const links = [];
  if (canWork(me)) links.push(["#/", "Mai teendőim", "Mai", "home"]);
  if (canWork(me)) links.push(["#/m/haccp", "HACCP-naplók", "HACCP", "therm"]);
  links.push(["#/m/naplo", "E-napló", "E-napló", "book"]);
  links.push(["#/m/tudas", "Tudástár", "Tudás", "bulb"]);
  if (canWork(me)) links.push(["#/rendezveny", "Rendezvények", "Esemény", "flag"]);
  if (canWork(me)) links.push(["#/m/beosztas", "Beosztás", "Beosztás", "cal"]);
  links.push(["#/m/ertesitesek", "Értesítések", "Értesítés", "bell"]);
  // A backoffice a széles képernyőn menüpont; telefonon a fejlécben ikon, hogy az alsó fülsorban elférjen a többi.
  if (me.isLeader) links.push(["#/bo", "Backoffice", "Backoffice", "grid", "wide-only"]);
  const own = ["#/m/haccp", "#/m/naplo", "#/m/tudas", "#/m/beosztas", "#/m/ertesitesek"];
  renderBack(route);
  $nav.innerHTML = links
    .map(([h, t, short, ic, cls = ""]) => {
      const active = h === "#/" ? route === "#/" || (route.startsWith("#/m/") && !own.some((o) => route.startsWith(o))) : route.startsWith(h);
      const href = h === "#/rendezveny" ? "#/rendezvenyek" : h;
      return `<a href="${href}" class="${[active ? "active" : "", cls].join(" ").trim()}" ${active ? 'aria-current="page"' : ""}>${icon(ic)}<span class="lbl-long">${t}</span><span class="lbl-short">${short}</span>${
        h === "#/m/ertesitesek" ? `<span id="unread" class="count" hidden></span>` : ""
      }</a>`;
    })
    .join("");
  document.getElementById("topright").innerHTML = `<span id="outbox" class="badge warn" hidden></span>
    ${me.isLeader ? `<a href="#/bo" class="bo-icon ${route.startsWith("#/bo") ? "active" : ""}" title="Backoffice" aria-label="Backoffice">${icon("grid")}</a>` : ""}
    <a href="#/fiok" class="avatar ${route === "#/fiok" ? "active" : ""}" title="Fiókom: ${esc(me.user.displayName)}">${esc(initials(me.user.displayName))}</a>`;
  renderNavBadge();
  refreshUnread();
}

// ---------------- Vissza gomb ----------------

/** A főmenü oldalai (és a backoffice menüpontjai): ezeken nincs vissza gomb. */
const ROOTS = ["#/", "#/m/haccp", "#/m/naplo", "#/m/tudas", "#/m/beosztas", "#/m/ertesitesek", "#/rendezvenyek", "#/bo"];

/** Hová visz a vissza gomb, ha az alkalmazáson belül nincs hova visszalépni. null: gyökéroldal, nincs gomb. */
export function parentOf(route) {
  const [path, query = ""] = route.split("?");
  const q = new URLSearchParams(query);
  if (path.startsWith("#/bo")) {
    const parts = path.split("/"); // ["#", "bo", oldal, ...]
    if (parts.length > 3) return parts.slice(0, 3).join("/");
    if (parts.length === 3 && (q.has("id") || q.has("uj") || q.has("m"))) return path;
    return null;
  }
  if (ROOTS.includes(path)) return null;
  if (path.startsWith("#/m/haccp/")) return "#/m/haccp";
  if (path.startsWith("#/m/naplo/")) return "#/m/naplo";
  if (path.startsWith("#/m/tudas/")) return "#/m/tudas";
  if (path.startsWith("#/m/beosztas/")) return "#/m/beosztas";
  if (path.startsWith("#/rendezveny/")) return "#/rendezvenyek";
  if (path.startsWith("#/kassza/")) return "#/kassza";
  if (path.startsWith("#/standolas/")) return "#/standolas";
  if (path.startsWith("#/hatosag/")) return "#/hatosag";
  if (path.startsWith("#/irat/")) return "#/hatosag";
  if (path.startsWith("#/fejlesztes/")) return "#/fejlesztes";
  if (path === "#/fejlesztes") return "#/fiok";
  if (path.startsWith("#/m/jelentes/") && path !== "#/m/jelentes/uj") return "#/m/jelentesek";
  return "#/";
}

// Az alkalmazáson belüli lépések: ha van előző, a gomb oda lép vissza (mint a böngésző), különben a szülőoldalra.
const trail = [];
function track(route) {
  if (trail.length >= 2 && trail[trail.length - 2] === route) trail.pop();
  else if (trail[trail.length - 1] !== route) trail.push(route);
  if (trail.length > 50) trail.shift();
}

function renderBack(route) {
  const b = document.getElementById("back");
  if (!b) return;
  const parent = parentOf(route);
  b.hidden = parent === null;
  b.onclick = () => {
    if (trail.length >= 2) history.back();
    else go(parent || "#/");
  };
}

let unreadTimer = 0;
async function refreshUnread() {
  clearTimeout(unreadTimer);
  if (!state.me) return;
  try {
    const s = await api("/api/notifications/summary");
    const el = document.getElementById("unread");
    if (el) {
      el.hidden = !s.unread;
      el.textContent = s.unread > 99 ? "99+" : String(s.unread);
    }
    if (navigator.setAppBadge) (s.unread ? navigator.setAppBadge(s.unread) : navigator.clearAppBadge()).catch(() => {});
  } catch {
    /* nincs kapcsolat */
  }
  // Nyitott alkalmazásban percenként frissül (a push csak jelez, nem mérvadó).
  unreadTimer = setTimeout(refreshUnread, 60_000);
}

function renderNavBadge() {
  const el = document.getElementById("outbox");
  if (!el) return;
  const n = outboxCount();
  el.hidden = n === 0;
  el.textContent = `${n} küldésre vár`;
}

export async function render() {
  const route = location.hash || "#/";
  track(route);
  const me = state.me;
  if (!me) {
    renderNav(route);
    return renderLogin();
  }
  if (me.user.mustChangePassword) {
    renderNav(route);
    return renderChangePassword(true);
  }
  renderNav(route);
  if (route === "#/fiok") return renderAccount();
  if (route.startsWith("#/bo") && me.isLeader) return renderBackoffice(route);
  if (route === "#/m/elteresek") return renderDeviationsMobile();
  if (route === "#/m/uj-elteres") return renderNewDeviation();
  if (route === "#/m/naplo" || route.startsWith("#/m/naplo?")) return renderJournal(route);
  if (route === "#/m/naplo/uj") return renderNewPost();
  if (route.startsWith("#/m/naplo/")) return renderPost(route.split("/").pop());
  if (route.startsWith("#/m/jelentes/uj")) return renderNewIncident(route);
  if (route === "#/m/jelentesek") return renderIncidentsMobile();
  if (route.startsWith("#/m/jelentes/")) return renderIncidentMobile(route.split("/").pop());
  if (route.startsWith("#/m/selejt/uj") || route.startsWith("#/m/selejt/szerkeszt/")) return renderScrapForm(route);
  if (route.startsWith("#/m/selejt/")) return renderScrapView(route.split("/").pop());
  if (route === "#/m/beosztas/elerhetoseg") return renderAvailability();
  if (route.startsWith("#/m/beosztas/naptar")) return renderCalendar(route);
  if (route.startsWith("#/m/beosztas/csere")) return renderSwaps(route);
  if (route.startsWith("#/m/beosztas")) return renderRosterMobile(route);
  if (route.startsWith("#/m/meres/")) return renderToday({ openEq: route.split("/").pop() });
  if (route === "#/m/ertesitesek") return renderNotifications();
  if (route === "#/standolas") return renderStockHome();
  if (route.startsWith("#/standolas/")) return renderCount(route.split("/").pop().split("?")[0]);
  if (route === "#/kassza") return renderCashList();
  if (route.startsWith("#/kassza/")) return renderCashForm(route.split("/").pop().split("?")[0], { correcting: route.includes("javit=1") });
  if (route === "#/rendezvenyek" || route.startsWith("#/rendezvenyek?")) return renderEventList(route);
  if (route.startsWith("#/rendezveny/")) return renderEvent(route.split("/").pop().split("?")[0]);
  if (route === "#/hatosag" || route.startsWith("#/hatosag?")) return renderAuthority(route);
  if (route.startsWith("#/hatosag/uj")) return renderInspectionForm(route);
  if (route === "#/hatosag/lista") return renderInspectionList();
  if (route.startsWith("#/hatosag/e/")) return renderInspection(route.split("/").pop().split("?")[0]);
  if (route.startsWith("#/irat/")) return renderDoc(route.split("/").pop().split("?")[0]);
  if (route === "#/fejlesztes" || route.startsWith("#/fejlesztes?") || route.startsWith("#/fejlesztes/")) return renderDevRequests(route);
  if (route === "#/atnezes") return renderReview();
  if (route.startsWith("#/oktatas/")) return renderTraining(route.split("/").pop().split("?")[0]);
  if (route.startsWith("#/atadas/")) return renderHandover(route.split("/").pop().split("?")[0]);
  if (route === "#/m/tudas" || route.startsWith("#/m/tudas?")) return renderKnowledge(route);
  if (route.startsWith("#/m/tudas/k/")) return renderKnowledgeCard(route.split("/").pop());
  if (route.startsWith("#/m/tudas/t/")) return renderProduct(route.split("/").pop());
  if (route === "#/m/haccp") return renderHaccpHome();
  if (route.startsWith("#/m/haccp/uj/") || route.startsWith("#/m/haccp/javit/")) return renderHaccpForm(route);
  if (route.startsWith("#/m/haccp/")) return renderHaccpEntry(route.split("/").pop().split("?")[0]);
  if (route.startsWith("#/m/lista?") || route.startsWith("#/m/kitoltes/")) return renderChecklist(route);
  if (!canWork(me)) return go(me.isLeader ? "#/bo" : "#/fiok");
  return renderToday();
}

// ---------------- Belépés ----------------

function renderLogin() {
  const params = new URLSearchParams(location.search);
  const loginError = params.get("loginError");
  if (loginError) history.replaceState(null, "", location.pathname + location.hash);
  $app.innerHTML = `
    <section class="card login">
      <h1>Katering</h1>
      <p class="muted center">HACCP- és üzemeltetési napló</p>
      <form id="pw">
        <label for="u">Felhasználónév</label>
        <input id="u" name="username" autocomplete="username" autocapitalize="none" required>
        <label for="p">Jelszó</label>
        <input id="p" name="password" type="password" autocomplete="current-password" required>
        <button class="primary" type="submit">Belépés</button>
      </form>
      <p class="or">vagy</p>
      <a class="button" href="/auth/login/m365?returnTo=${encodeURIComponent("/" + (location.hash || ""))}">Bejelentkezés Microsoft-fiókkal</a>
      <p class="error" id="err">${esc(loginError || "")}</p>
    </section>`;
  const form = document.getElementById("pw");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button");
    btn.disabled = true;
    try {
      await api("/auth/login/password", { body: { username: form.username.value, password: form.password.value } });
      await reloadMe();
      landing();
      render();
    } catch (err) {
      document.getElementById("err").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}

// ---------------- Fiókom ----------------

function renderAccount() {
  const me = state.me;
  const roles = [...(me.leaderLabel ? [me.leaderLabel] : []), ...me.workRoles.map((r) => r.label)].join(", ") || "–";
  $app.innerHTML = `
    <section class="card">
      <h2>Fiókom</h2>
      <p><b>${esc(me.user.displayName)}</b><br>
      <span class="muted">${esc(me.unit.name)} · ${esc(roles)}</span><br>
      <span class="muted">${me.user.authMethod === "m365" ? "Microsoft-fiók: " + esc(me.user.email) : "Felhasználónév: " + esc(me.user.username)}</span></p>
      ${me.perms.length ? `<p class="muted">Kiegészítő jogok: ${me.perms.map((p) => esc(p.label)).join(", ")}</p>` : ""}
      <button class="secondary" id="logout">Kijelentkezés</button>
      <p class="muted small">A kijelentkezés nem zárja le a műszakot.</p>
    </section>
    <div id="mydev"></div>
    <div id="mytrain"></div>
    <div id="mycal"></div>
    <div id="mydocs"></div>
    <div id="pushbox"></div>
    <div id="pwbox"></div>`;
  pushSetup(document.getElementById("pushbox"));
  devreqBox(document.getElementById("mydev"));
  myDocsBox(document.getElementById("mydocs"));
  myTrainingsBox(document.getElementById("mytrain"));
  if (me.workRoles.length) calendarBox(document.getElementById("mycal"));
  document.getElementById("logout").onclick = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    state.me = null;
    go("#/");
  };
  if (me.user.authMethod === "password") renderChangePassword(false, document.getElementById("pwbox"));
}

function renderChangePassword(forced, target) {
  const host = target || $app;
  host.innerHTML = `
    <section class="card ${forced ? "login" : ""}">
      <h2>${forced ? "Új jelszó beállítása" : "Jelszó módosítása"}</h2>
      ${forced ? `<p class="muted">Első belépés vagy jelszó-visszaállítás után saját jelszót kell megadnod.</p>` : ""}
      <form id="cpw">
        <label for="cur">Jelenlegi jelszó</label>
        <input id="cur" name="current" type="password" autocomplete="current-password" required>
        <label for="nw">Új jelszó (legalább 10 karakter)</label>
        <input id="nw" name="next" type="password" autocomplete="new-password" minlength="10" required>
        <label for="nw2">Új jelszó még egyszer</label>
        <input id="nw2" name="next2" type="password" autocomplete="new-password" minlength="10" required>
        <button class="primary" type="submit">Mentés</button>
      </form>
      <p class="error" id="cerr"></p>
    </section>`;
  const form = host.querySelector("#cpw");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const err = host.querySelector("#cerr");
    if (form.next.value !== form.next2.value) {
      err.textContent = "A két új jelszó nem egyezik.";
      return;
    }
    try {
      await api("/api/me/password", { body: { current: form.current.value, next: form.next.value } });
      state.me.user.mustChangePassword = false;
      if (forced) go("#/");
      else {
        form.reset();
        err.className = "success";
        err.textContent = "A jelszó megváltozott.";
      }
    } catch (ex) {
      err.className = "error";
      err.textContent = ex.message;
    }
  };
}

/** Számítógépen a vezető a backoffice-kezdőlapon nyit (telefonon a Mai teendőim marad). */
function landing() {
  const me = state.me;
  if (me?.isLeader && (!location.hash || location.hash === "#/") && matchMedia("(min-width: 900px)").matches) history.replaceState(null, "", location.pathname + location.search + "#/bo");
}

(async () => {
  await reloadMe();
  landing();
  render();
  flushOutbox();
})();
