// Katering HACCP – egyszerű, build nélküli kliens (mobil + back-office).
const $app = document.getElementById("app");
const $nav = document.getElementById("nav");
const $topbar = document.querySelector(".topbar");

let session = null; // { user, canBackoffice, canManageUsers }

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: opts.body ? { "content-type": "application/json" } : {},
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Hiba (${res.status})`), { status: res.status });
  return data;
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

window.addEventListener("hashchange", render);

async function boot() {
  try {
    session = await api("/api/me");
  } catch {
    session = null;
  }
  render();
}

function renderNav(active) {
  if (!session) { $topbar.hidden = true; return; }
  $topbar.hidden = false;
  const links = [["#/", "Főoldal"]];
  if (session.canManageUsers) links.push(["#/felhasznalok", "Felhasználók"]);
  links.push(["#/fiok", "Fiókom"]);
  $nav.innerHTML =
    links.map(([h, t]) => `<a href="${h}" class="${h === active ? "active" : ""}">${t}</a>`).join("") +
    `<button id="logout" type="button">Kilépés</button>`;
  document.getElementById("logout").onclick = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    session = null;
    go("#/");
  };
}

function render() {
  const route = location.hash || "#/";
  if (!session) return renderLogin();
  if (session.user.mustChangePassword) return renderChangePassword(true);
  if (route === "#/felhasznalok" && session.canManageUsers) return renderUsers();
  if (route === "#/fiok") return renderAccount();
  return renderHome();
}

// --- Belépés ---

function renderLogin() {
  renderNav();
  const params = new URLSearchParams(location.search);
  const loginError = params.get("loginError");
  if (loginError) history.replaceState(null, "", location.pathname + location.hash);
  $app.innerHTML = `
    <section class="card login">
      <h1>Katering</h1>
      <p class="muted center">Kiskopár HACCP napló</p>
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
      await api("/auth/login/password", { method: "POST", body: { username: form.username.value, password: form.password.value } });
      await boot();
    } catch (err) {
      document.getElementById("err").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };
}

// --- Főoldal ---

function renderHome() {
  renderNav("#/");
  const u = session.user;
  // A HACCP-modulok az ütemek szerint kerülnek ide; addig jelölve „hamarosan”.
  const modules = [
    ["Hűtők", "CCP 1 · napi kétszer"],
    ["Hőkezelés", "CCP 2, 4 · M4"],
    ["Lehűtés", "CCP 3 · M5"],
    ["Halátvétel", "CCP 5 · M6"],
    ["Sushi-rizs", "CCP 6 · M7"],
    ["Eltérések", "M11"],
  ];
  $app.innerHTML = `
    <h1>Szia, ${esc(u.displayName)}!</h1>
    <p class="muted">${esc(u.roleLabel)}${session.canBackoffice ? " · back-office hozzáférés" : ""}</p>
    <div class="tiles">
      ${modules.map(([t, s]) => `<div class="tile soon"><b>${t}</b><span class="muted">${s}</span><br><small class="muted">hamarosan</small></div>`).join("")}
    </div>`;
}

// --- Fiókom / jelszócsere ---

function renderAccount() {
  renderNav("#/fiok");
  const u = session.user;
  $app.innerHTML = `
    <section class="card">
      <h2>Fiókom</h2>
      <p><b>${esc(u.displayName)}</b><br>
      <span class="muted">${esc(u.roleLabel)} · ${u.authMethod === "m365" ? "Microsoft-fiók: " + esc(u.email) : "Felhasználónév: " + esc(u.username)}</span></p>
    </section>
    <div id="pwbox"></div>`;
  if (u.authMethod === "password") renderChangePassword(false, document.getElementById("pwbox"));
}

function renderChangePassword(forced, target) {
  if (forced) renderNav();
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
    if (form.next.value !== form.next2.value) { err.textContent = "A két új jelszó nem egyezik."; return; }
    try {
      await api("/api/me/password", { method: "POST", body: { current: form.current.value, next: form.next.value } });
      session.user.mustChangePassword = false;
      err.className = "success";
      err.textContent = "A jelszó megváltozott.";
      if (forced) go("#/");
      else form.reset();
    } catch (ex) {
      err.className = "error";
      err.textContent = ex.message;
    }
  };
}

// --- Felhasználók (back-office) ---

async function renderUsers() {
  renderNav("#/felhasznalok");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let users, roles;
  try {
    [users, roles] = await Promise.all([api("/api/users"), api("/api/roles")]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const isAdmin = session.user.role === "admin";
  const roleOptions = (sel) =>
    roles.filter((r) => isAdmin || r.id !== "admin")
      .map((r) => `<option value="${r.id}" ${r.id === sel ? "selected" : ""}>${esc(r.label)}</option>`).join("");

  $app.innerHTML = `
    <section class="card">
      <h2>Új felhasználó</h2>
      <form id="nu">
        <div class="row">
          <div><label>Név</label><input name="displayName" required></div>
          <div><label>Szerepkör</label><select name="role">${roleOptions("dolgozo")}</select></div>
          <div><label>Belépés</label>
            <select name="authMethod">
              <option value="password">Felhasználónév + jelszó</option>
              <option value="m365">Microsoft-fiók</option>
            </select></div>
        </div>
        <div class="row" id="pwfields">
          <div><label>Felhasználónév</label><input name="username" autocapitalize="none"></div>
          <div><label>Kezdő jelszó (min. 10 karakter)</label><input name="password" type="text" autocomplete="off"></div>
        </div>
        <div class="row" id="m365fields" hidden>
          <div><label>Microsoft e-mail cím (mtb.group vagy kiskopar.hu)</label><input name="email" type="email"></div>
        </div>
        <button class="primary" type="submit">Felvétel</button>
        <p class="error" id="nuerr"></p>
      </form>
    </section>
    <section class="card">
      <h2>Felhasználók (${users.length})</h2>
      <table class="users-table">
        <thead><tr><th>Név</th><th>Belépés</th><th>Szerepkör</th><th>Állapot</th><th></th></tr></thead>
        <tbody>
          ${users.map((u) => `
            <tr data-id="${u.id}">
              <td><b>${esc(u.displayName)}</b></td>
              <td class="muted">${u.authMethod === "m365" ? esc(u.email) : esc(u.username)}</td>
              <td>${((u.role === "admin" && !isAdmin) || u.id === session.user.id) ? esc(u.roleLabel) : `<select class="role">${roleOptions(u.role)}</select>`}</td>
              <td>${u.active ? `<span class="badge">aktív</span>` : `<span class="badge off">letiltva</span>`}</td>
              <td class="inline-actions">
                ${u.id === session.user.id ? "" : `<button class="secondary toggle">${u.active ? "Letiltás" : "Engedélyezés"}</button>`}
                ${u.authMethod === "password" ? `<button class="secondary reset">Új jelszó</button>` : ""}
              </td>
            </tr>`).join("")}
        </tbody>
      </table>
      <p class="error" id="uerr"></p>
    </section>`;

  const form = document.getElementById("nu");
  form.authMethod.onchange = () => {
    const m = form.authMethod.value === "m365";
    document.getElementById("m365fields").hidden = !m;
    document.getElementById("pwfields").hidden = m;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    try {
      await api("/api/users", { method: "POST", body });
      renderUsers();
    } catch (ex) {
      document.getElementById("nuerr").textContent = ex.message;
    }
  };

  const uerr = document.getElementById("uerr");
  const patch = async (id, body) => {
    try { await api(`/api/users/${id}`, { method: "PATCH", body }); renderUsers(); }
    catch (ex) { uerr.textContent = ex.message; }
  };
  for (const tr of $app.querySelectorAll("tr[data-id]")) {
    const id = tr.dataset.id;
    const u = users.find((x) => x.id === id);
    tr.querySelector(".role")?.addEventListener("change", (e) => patch(id, { role: e.target.value }));
    tr.querySelector(".toggle")?.addEventListener("click", () => patch(id, { active: !u.active }));
    tr.querySelector(".reset")?.addEventListener("click", () => {
      const pw = prompt(`Új kezdő jelszó ${u.displayName} számára (min. 10 karakter). Első belépéskor cserélnie kell.`);
      if (pw) patch(id, { password: pw });
    });
  }
}

boot();
