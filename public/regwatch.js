// Jogszabályfigyelő (admin, backoffice): jogszabályok hatályos változata a Nemzeti Jogszabálytárban, az MTB ONE mintájára.
import { api, esc, fmtDateTime, toast } from "./lib.js";
import { go } from "./app.js";

const BASE = "#/bo/jogszabalyfigyelo";
const d = (s) => (s ? s.replaceAll("-", ".") : "–");

const FILTERS = [
  ["", "Mind"],
  ["valtozott", "Változott"],
  ["atvezetendo", "Átvezetendő"],
  ["varhato", "Várható módosítás"],
  ["kezi", "Kézi figyelés"],
  ["hiba", "Hiba"],
];
const FLAG_OF = { valtozott: "changed", atvezetendo: "stale", varhato: "planned", kezi: "manual", hiba: "error" };

export async function pageRegwatch(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  if (q.get("uj")) return editPage(main, null);
  if (q.get("id") && q.get("m")) return editPage(main, q.get("id"));
  if (q.get("id")) return detailPage(main, q.get("id"));
  return listPage(main, q);
}

function statusPills(x) {
  const f = x.flags;
  const out = [];
  if (!x.active) out.push(`<span class="pill var">kikapcsolva</span>`);
  if (f.changed) out.push(`<span class="pill bad">változott</span>`);
  if (f.stale) out.push(`<span class="pill warn">átvezetendő</span>`);
  if (f.planned) out.push(`<span class="pill rw-planned">várható: ${x.nextDate ? d(x.nextDate) : "dátum nélkül"}</span>`);
  if (f.error) out.push(`<span class="pill bad" title="${esc(x.lastError)}">hiba</span>`);
  if (f.manual) out.push(`<span class="pill var">kézi</span>`);
  if (!out.length) out.push(`<span class="pill ok">rendben</span>`);
  return out.join(" ");
}

async function listPage(main, q) {
  const r = await api("/api/regwatch");
  const filter = q.get("f") || "";
  const rows = r.rows.filter((x) => (filter ? x.active && x.flags[FLAG_OF[filter]] : true));
  const s = r.stats;
  const byDomain = new Map();
  for (const x of rows) byDomain.set(x.domain, [...(byDomain.get(x.domain) || []), x]);
  main.innerHTML = `
    <div class="row-between">
      <h1>Jogszabályfigyelő</h1>
      <div class="inline-actions"><button class="secondary auto" id="chk">Ellenőrzés most</button><a class="button small-btn" href="${BASE}?uj=1">+ Jogszabály</a></div>
    </div>
    <p class="muted">A bisztróra vonatkozó jogszabályok hatályos változata a <a href="https://njt.jog.gov.hu" target="_blank" rel="noopener">Nemzeti Jogszabálytárban</a>. Naponta egyszer ellenőrizzük (reggel 5 órától). Új hatályos változatnál vagy kihirdetett, várható módosításnál értesítést kapsz. <b>Tudomásul vettem</b>: láttad a változást. <b>Átvezettük</b>: az eljárásrend, a listák és a tudástár már a hatályos változathoz igazodnak.</p>
    <p class="muted small">Utolsó ellenőrzés: ${r.lastChecked ? fmtDateTime(r.lastChecked) : "még nem futott"} · ${s.total} figyelt jogszabály</p>
    <div class="kpis">
      <a class="kpi ${s.valtozott ? "bad" : "ok"}" href="${BASE}?f=valtozott"><b>${s.valtozott}</b><span>változott, nincs tudomásul véve</span></a>
      <a class="kpi ${s.atvezetendo ? "warn" : "ok"}" href="${BASE}?f=atvezetendo"><b>${s.atvezetendo}</b><span>átvezetendő az eljárásrendbe</span></a>
      <a class="kpi" href="${BASE}?f=varhato"><b>${s.varhato}</b><span>várható módosítás</span></a>
      <a class="kpi ${s.hiba ? "bad" : ""}" href="${BASE}?f=hiba"><b>${s.hiba}</b><span>ellenőrzési hiba</span></a>
    </div>
    <nav class="tabs">${FILTERS.map(([k, t]) => `<a href="${BASE}${k ? "?f=" + k : ""}" class="${filter === k ? "active" : ""}">${t}${k && s[k] ? ` <span class="count-in">${s[k]}</span>` : ""}</a>`).join("")}</nav>
    ${
      rows.length
        ? [...byDomain]
            .map(
              ([dom, list]) => `
      <h2 class="rw-domain">${esc(dom)}</h2>
      <div class="table-wrap"><table class="log rw-table">
        <thead><tr><th>Jogszabály</th><th>Mit érint nálunk</th><th>Hatályos ettől</th><th>Átvezetve</th><th>Állapot</th><th></th></tr></thead>
        <tbody>${list.map(rowHtml).join("")}</tbody>
      </table></div>`,
            )
            .join("")
        : `<section class="card"><p class="muted">Nincs ilyen jogszabály.</p></section>`
    }`;
  bindActions(main, () => listPage(main, q));
  document.getElementById("chk").onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Ellenőrzés…";
    try {
      const res = await api("/api/regwatch/check", { body: {} });
      toast(res.errors.length ? `${res.checked} rendben, ${res.errors.length} hiba` : `${res.checked} jogszabály ellenőrizve`, res.errors.length ? "bad" : "ok");
    } catch (err) {
      toast(err.message, "bad");
    }
    await listPage(main, q);
  };
}

function rowHtml(x) {
  const f = x.flags;
  return `<tr class="${f.changed ? "rw-changed" : f.stale ? "rw-stale" : ""} ${x.active ? "" : "rw-off"}">
    <td><a href="${BASE}?id=${encodeURIComponent(x.id)}"><b>${esc(x.shortTitle)}</b></a><br><span class="muted small">${esc(x.title || "")}</span><br><span class="small">${esc(x.priorityLabel)}${x.url ? ` · <a href="${esc(x.url)}" target="_blank" rel="noopener">szöveg ↗</a>` : ""}</span></td>
    <td class="small">${esc(x.activities || "")}</td>
    <td>${x.hataly ? `<b>${d(x.hataly)}</b>` : f.manual ? `<span class="muted small">kézi figyelés</span>` : `<span class="muted small">még nincs adat</span>`}${x.hatalyPrev ? `<br><span class="muted small">előző: ${d(x.hatalyPrev)}</span>` : ""}</td>
    <td>${x.registerDate ? d(x.registerDate) : "–"}</td>
    <td>${statusPills(x)}</td>
    <td class="inline-actions">${f.changed ? `<button class="secondary auto small-btn" data-ack="${x.id}" data-a="seen">Tudomásul vettem</button>` : ""}${f.stale ? `<button class="secondary auto small-btn" data-ack="${x.id}" data-a="register">Átvezettük</button>` : ""}</td>
  </tr>`;
}

function bindActions(root, reload) {
  for (const b of root.querySelectorAll("[data-ack]"))
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/regwatch/${encodeURIComponent(b.dataset.ack)}/ack`, { body: { action: b.dataset.a } });
        toast(b.dataset.a === "register" ? "Átvezetve a hatályos változatra" : "Tudomásul véve");
        await reload();
      } catch (e) {
        toast(e.message, "bad");
        b.disabled = false;
      }
    };
}

const EVENT_LABEL = {
  valtozas: (e) => `Új hatályos változat: ${d(e.to_value)} (előző: ${d(e.from_value)})`,
  varhato: (e) => `Várható módosítás: ${d(e.to_value)}${e.from_value ? ` (korábban: ${d(e.from_value)})` : ""}`,
  tudomasul: (e) => `Tudomásul vették (${d(e.to_value)})`,
  atvezetve: (e) => `Átvezetve a ${d(e.to_value)} óta hatályos változatra${e.from_value ? ` (előtte: ${d(e.from_value)})` : ""}`,
  hiba: (e) => `Ellenőrzési hiba: ${e.to_value}`,
  felvetel: () => "Felvéve a figyelőbe",
  modositas: (e) => `Módosítva: ${e.to_value}`,
};

async function detailPage(main, id) {
  const r = await api(`/api/regwatch/${encodeURIComponent(id)}`);
  const x = r.row;
  const f = x.flags;
  main.innerHTML = `
    <div class="row-between"><h1>${esc(x.shortTitle)}</h1><div class="inline-actions"><a class="button small-btn" href="${BASE}?id=${encodeURIComponent(x.id)}&m=1">Szerkesztés</a></div></div>
    <p>${esc(x.title || "")}</p>
    <p>${statusPills(x)}</p>
    <section class="card">
      <div class="grid2">
        <div>
          <h3>Hatályos változat</h3>
          <p>${x.hataly ? `Hatályos ettől: <b>${d(x.hataly)}</b>` : f.manual ? "Kézi figyelés: az njt nem közli (pl. uniós rendelet), a változást magad nézd meg." : "Még nincs adat, az első ellenőrzés tölti ki."}${x.hatalyPrev ? `<br><span class="muted">Előző változat ettől: ${d(x.hatalyPrev)}</span>` : ""}</p>
          <h3>Várható módosítás</h3>
          <p>${x.nextDate ? `Hatálybalépés: <b>${d(x.nextDate)}</b>` : x.nextUndated ? "Van kihirdetett módosítás, a hatálybalépés napja még nincs megállapítva." : "Nincs ismert, kihirdetett módosítás."}</p>
          <h3>Átvezetve az eljárásrendbe</h3>
          <p>${x.registerDate ? `a ${d(x.registerDate)} óta hatályos változat szerint` : "még nem"}${f.stale ? ` <span class="pill warn">átvezetendő</span>` : ""}</p>
        </div>
        <div>
          <h3>Mit érint nálunk</h3><p>${esc(x.activities || "–")}</p>
          <h3>Terület, fontosság</h3><p>${esc(x.domain)} · ${esc(x.kindLabel)} · ${esc(x.priorityLabel)}</p>
          ${x.note ? `<h3>Megjegyzés</h3><p class="pre">${esc(x.note)}</p>` : ""}
          <h3>Forrás</h3><p>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.url)}</a>` : "–"}<br><span class="muted small">Utolsó ellenőrzés: ${x.lastChecked ? fmtDateTime(x.lastChecked) : "–"}${x.lastError ? ` · <span class="error">${esc(x.lastError)}</span>` : ""}</span></p>
        </div>
      </div>
      <div class="inline-actions">
        ${f.changed ? `<button class="secondary auto" data-ack="${x.id}" data-a="seen">Tudomásul vettem</button>` : ""}
        ${x.hataly && f.stale ? `<button class="primary auto" data-ack="${x.id}" data-a="register">Átvezettük (${d(x.hataly)})</button>` : ""}
        ${x.docId ? `<button class="secondary auto" id="chk1">Ellenőrzés most</button>` : ""}
      </div>
    </section>
    <section class="card">
      <h2>Történet</h2>
      ${r.events.length ? `<ul class="rw-events">${r.events.map((e) => `<li><span class="muted small">${fmtDateTime(e.created_at)}${e.user_name ? " · " + esc(e.user_name) : " · automatikus"}</span><br>${esc((EVENT_LABEL[e.kind] || ((z) => z.kind))(e))}</li>`).join("")}</ul>` : `<p class="muted">Még nincs bejegyzés.</p>`}
    </section>`;
  bindActions(main, () => detailPage(main, id));
  const c1 = document.getElementById("chk1");
  if (c1)
    c1.onclick = async () => {
      c1.disabled = true;
      try {
        const res = await api("/api/regwatch/check", { body: { id } });
        toast(res.errors.length ? res.errors[0] : "Ellenőrizve", res.errors.length ? "bad" : "ok");
      } catch (e) {
        toast(e.message, "bad");
      }
      await detailPage(main, id);
    };
}

async function editPage(main, id) {
  const r = id ? await api(`/api/regwatch/${encodeURIComponent(id)}`) : await api("/api/regwatch");
  const x = id ? r.row : { domain: "Élelmiszer-higiénia", kind: "rendelet", priority: "fontos", active: true };
  const opt = (obj, cur) => Object.entries(obj).map(([k, t]) => `<option value="${esc(k)}" ${k === cur ? "selected" : ""}>${esc(t)}</option>`).join("");
  main.innerHTML = `
    <h1>${id ? "Jogszabály szerkesztése" : "Új jogszabály a figyelőbe"}</h1>
    <section class="card">
      <form id="rwf">
        <label>Link (njt.jog.gov.hu, vagy uniós rendeletnél EUR-Lex)<input name="url" value="${esc(x.url || "")}" placeholder="https://njt.jog.gov.hu/jogszabaly/2007-68-20-82"></label>
        <p class="muted small">Az njt-linkből automatikusan figyeljük a hatályos változatot. Más link esetén kézi figyelés.</p>
        <label>Szám, kibocsátó<input name="shortTitle" required maxlength="200" value="${esc(x.shortTitle || "")}" placeholder="68/2007. (VII. 26.) FVM–EüM–SZMM együttes rendelet"></label>
        <label>Cím<input name="title" maxlength="500" value="${esc(x.title || "")}" placeholder="az élelmiszer-előállítás és forgalomba hozatal …"></label>
        <div class="row">
          <label>Terület<select name="domain">${opt(Object.fromEntries(r.domains.map((v) => [v, v])), x.domain)}</select></label>
          <label>Fajta<select name="kind">${opt(r.kinds, x.kind)}</select></label>
          <label>Fontosság<select name="priority">${opt(r.priorities, x.priority)}</select></label>
        </div>
        <label>Mit érint nálunk (HACCP-pont, lista, folyamat)<input name="activities" maxlength="500" value="${esc(x.activities || "")}"></label>
        <label>Megjegyzés<textarea name="note" rows="3" maxlength="2000">${esc(x.note || "")}</textarea></label>
        ${id ? `<label class="chk"><input type="checkbox" name="active" ${x.active ? "checked" : ""}> Figyelés bekapcsolva</label>` : ""}
        <div class="inline-actions"><button class="primary auto" type="submit">Mentés</button><a class="button small-btn" href="${id ? `${BASE}?id=${encodeURIComponent(id)}` : BASE}">Mégse</a></div>
        <p class="error" id="rwerr"></p>
      </form>
    </section>`;
  const form = document.getElementById("rwf");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.active = id ? form.active.checked : true;
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      if (id) {
        await api(`/api/regwatch/${encodeURIComponent(id)}`, { method: "PUT", body });
        go(`${BASE}?id=${encodeURIComponent(id)}`);
      } else {
        const res = await api("/api/regwatch", { body });
        if (res.checked) toast(`Felvéve, de az első ellenőrzés nem sikerült: ${res.checked}`, "bad");
        go(`${BASE}?id=${encodeURIComponent(res.id)}`);
      }
    } catch (err) {
      document.getElementById("rwerr").textContent = err.message;
      btn.disabled = false;
    }
  };
}
