// Katering – build nélküli kliens: telefonos nézet és backoffice egy alkalmazásban.
import { $app, api, esc, flushOutbox, outboxCount } from "./lib.js";
import { renderToday, renderDeviationsMobile, renderNewDeviation, renderChecklist } from "./mobile.js";
import { renderBackoffice } from "./backoffice.js";
import { renderScrapForm, renderScrapView } from "./scrap.js";
import { renderJournal, renderNewPost, renderPost } from "./journal.js";
import { renderNewIncident, renderIncidentsMobile, renderIncidentMobile } from "./incidents.js";
import { renderRosterMobile } from "./roster.js";
import { renderNotifications, pushSetup } from "./notifs.js";

const $nav = document.getElementById("nav");
const $topbar = document.querySelector(".topbar");

export const state = { me: null };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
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

function renderNav(route) {
  const me = state.me;
  if (!me) {
    $topbar.hidden = true;
    return;
  }
  $topbar.hidden = false;
  const links = [];
  if (canWork(me)) links.push(["#/", "Mai teendőim"]);
  links.push(["#/m/naplo", "E-napló"]);
  if (canWork(me)) links.push(["#/m/beosztas", "Beosztás"]);
  links.push(["#/m/ertesitesek", "Értesítések"]);
  if (me.isLeader) links.push(["#/bo", "Backoffice"]);
  links.push(["#/fiok", "Fiókom"]);
  $nav.innerHTML =
    links
      .map(([h, t]) => {
        const own = ["#/m/naplo", "#/m/beosztas", "#/m/ertesitesek"];
        const active = h === "#/" ? route === "#/" || (route.startsWith("#/m/") && !own.some((o) => route.startsWith(o))) : route.startsWith(h);
        return `<a href="${h}" class="${active ? "active" : ""}">${t}${h === "#/m/ertesitesek" ? ` <span id="unread" class="count" hidden></span>` : ""}</a>`;
      })
      .join("") + `<span id="outbox" class="badge warn" hidden></span>`;
  renderNavBadge();
  refreshUnread();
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
  if (route.startsWith("#/m/beosztas")) return renderRosterMobile(route);
  if (route.startsWith("#/m/meres/")) return renderToday({ openEq: route.split("/").pop() });
  if (route === "#/m/ertesitesek") return renderNotifications();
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
    <div id="pushbox"></div>
    <div id="pwbox"></div>`;
  pushSetup(document.getElementById("pushbox"));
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

(async () => {
  await reloadMe();
  render();
  flushOutbox();
})();
