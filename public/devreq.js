// Fejlesztési kérések: bárki beadhat kérést (telefonon is), az admin állítja a státuszt; hozzászólás, képernyőfotó.
// Telefonon: #/fejlesztes, #/fejlesztes/uj, #/fejlesztes/<id>. Backoffice: #/bo/fejlesztes(?id=…|?uj=1).
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

const ST_CLASS = { bekuldve: "esedekes", elfogadva: "dr-accepted", folyamatban: "dr-progress", kesz: "kesz", elutasitva: "var" };
const PRIO_CLASS = { 1: "bad", 2: "", 3: "var" };

function links(bo) {
  return bo
    ? { list: "#/bo/fejlesztes", item: (id) => `#/bo/fejlesztes?id=${encodeURIComponent(id)}`, add: "#/bo/fejlesztes?uj=1" }
    : { list: "#/fejlesztes", item: (id) => `#/fejlesztes/${encodeURIComponent(id)}`, add: "#/fejlesztes/uj" };
}

/** Belépési pont. host: a backoffice fő területe, vagy telefonon az egész oldal. */
export async function renderDevRequests(route, host) {
  const bo = route.startsWith("#/bo/");
  const el = host || $app;
  const L = links(bo);
  const [path, qs] = route.split("?");
  const q = new URLSearchParams(qs || "");
  el.innerHTML = `<p class="muted">Betöltés…</p>`;
  try {
    if (bo ? q.get("uj") : path === "#/fejlesztes/uj") return await newPage(el, L);
    const id = bo ? q.get("id") : path.startsWith("#/fejlesztes/") ? decodeURIComponent(path.split("/").pop()) : null;
    if (id) return await detailPage(el, L, id);
    return await listPage(el, L, q);
  } catch (e) {
    el.innerHTML = `<section class="card"><p class="error">${esc(e.message)}</p></section>`;
  }
}

const pill = (cls, t) => `<span class="pill ${cls || ""}">${esc(t)}</span>`;

async function listPage(el, L, q) {
  const r = await api("/api/devreq");
  const f = q.get("f") || "nyitott";
  const rows = r.rows.filter((x) => (f === "nyitott" ? x.open : f === "sajat" ? x.mine : f === "mind" ? true : x.status === f));
  const tab = (k, t, n) => `<a href="${L.list}?f=${k}" class="${f === k ? "active" : ""}">${t}${n ? ` <span class="count-in">${n}</span>` : ""}</a>`;
  el.innerHTML = `
    <div class="row-between"><h1 class="page-title">Fejlesztési kérések</h1><a class="button small-btn" href="${L.add}">+ Új kérés</a></div>
    <p class="muted">Ha valami hiányzik, nehézkes vagy hibás a Kateringben, írd meg itt. Képernyőfotót is csatolhatsz. Az admin elfogadja vagy elutasítja, és itt látod, hol tart.</p>
    <nav class="tabs">
      ${tab("nyitott", "Nyitott", r.open)}
      ${tab("sajat", "Saját", r.mine)}
      ${tab("kesz", "Kész", r.counts.kesz)}
      ${tab("elutasitva", "Elutasítva", r.counts.elutasitva)}
      ${tab("mind", "Mind", r.rows.length)}
    </nav>
    ${
      rows.length
        ? `<div class="dr-list">${rows
            .map(
              (x) => `<a class="card dr-card ${x.status}" href="${L.item(x.id)}">
        <div class="row-between"><span><span class="muted">#${x.number}</span> <b>${esc(x.title)}</b></span><span>${pill(ST_CLASS[x.status], x.statusLabel)}</span></div>
        <div class="muted small">${esc(x.moduleLabel)} · ${esc(x.author.name)} · ${fmtDate(x.createdAt)}${x.comments ? ` · ${x.comments} hozzászólás` : ""}${x.priority !== 2 ? ` · ${pill(PRIO_CLASS[x.priority], x.priorityLabel)}` : ""}</div>
      </a>`,
            )
            .join("")}</div>`
        : `<section class="card"><p class="muted">${f === "nyitott" ? "Nincs nyitott kérés." : "Nincs ilyen kérés."}</p></section>`
    }`;
}

const opts = (obj, cur) => Object.entries(obj).map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? "selected" : ""}>${esc(t)}</option>`).join("");

async function newPage(el, L) {
  const r = await api("/api/devreq");
  el.innerHTML = `
    <h1 class="page-title">Új fejlesztési kérés</h1>
    <section class="card">
      <form id="drf">
        <label>Mit szeretnél? (egy mondatban)<input name="title" required maxlength="200" placeholder="pl. A hűtőmérésnél legyen gyorsgomb az előző értékre"></label>
        <label>Részletek<textarea name="description" rows="6" maxlength="8000" placeholder="Mi a gond most, mit csinálnál másképp, hol fordul elő (melyik menü, melyik gomb)?"></textarea></label>
        <div class="row">
          <label>Melyik részét érinti?<select name="module">${opts(r.modules, "egyeb")}</select></label>
          <label>Mennyire sürgős?<select name="priority">${opts(r.priorities, 2)}</select></label>
        </div>
        <label>Képernyőfotó, kép (nem kötelező)</label>
        <div id="drph"></div>
        <div class="inline-actions"><button class="primary auto" type="submit">Beküldés</button><a class="button small-btn" href="${L.list}">Mégse</a></div>
        <p class="error" id="drerr"></p>
      </form>
    </section>`;
  const photos = photoPicker(document.getElementById("drph"));
  const form = document.getElementById("drf");
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (photos.busy()) return toast("Várd meg, amíg a kép feltöltődik.", "bad");
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await api("/api/devreq", {
        body: { title: form.elements.title.value, description: form.description.value, module: form.module.value, priority: Number(form.priority.value), attachmentIds: photos.ids() },
      });
      toast(`Beküldve (#${res.number}). Köszönjük!`);
      go(L.item(res.id));
    } catch (err) {
      document.getElementById("drerr").textContent = err.message;
      btn.disabled = false;
    }
  };
}

async function detailPage(el, L, id) {
  const r = await api(`/api/devreq/${encodeURIComponent(id)}`);
  const x = r.request;
  el.innerHTML = `
    <div class="row-between"><h1 class="page-title"><span class="muted">#${x.number}</span> ${esc(x.title)}</h1><span>${pill(ST_CLASS[x.status], x.statusLabel)}</span></div>
    <p class="muted small">${esc(x.moduleLabel)} · ${pill(PRIO_CLASS[x.priority], x.priorityLabel)} · beküldte ${esc(x.author.name)}, ${fmtDateTime(x.createdAt)}${x.closedAt ? ` · lezárva ${fmtDate(x.closedAt)}` : ""}</p>
    <section class="card">
      ${x.description ? `<p class="pre">${esc(x.description)}</p>` : `<p class="muted">Nincs részletes leírás.</p>`}
      ${photoStrip(x.attachments)}
      ${r.canEdit ? `<button class="secondary auto small-btn" id="dredit">Szerkesztés</button>` : ""}
      <div id="dreditbox"></div>
    </section>
    ${
      r.isAdmin
        ? `<section class="card dr-admin">
      <h2>Döntés (admin)</h2>
      <div class="row">
        <label>Státusz<select id="drst">${opts(r.statuses, x.status)}</select></label>
        <label>Prioritás<select id="drpr">${opts(r.priorities, x.priority)}</select></label>
      </div>
      <label>Indoklás, üzenet a beküldőnek (nem kötelező)<input id="drnote" maxlength="4000" placeholder="pl. jövő heti frissítésben jön"></label>
      <button class="primary auto" id="drsave">Mentés</button>
    </section>`
        : ""
    }
    <section class="card">
      <h2>Hozzászólások</h2>
      ${
        r.comments.length
          ? `<ul class="dr-comments">${r.comments
              .map((c) =>
                c.kind === "statusz"
                  ? `<li class="dr-status"><span class="muted small">${fmtDateTime(c.createdAt)} · ${esc(c.user.name)}</span><br><b>Státusz:</b> <span class="pre">${esc(c.body)}</span></li>`
                  : `<li><span class="muted small">${fmtDateTime(c.createdAt)} · <b>${esc(c.user.name)}</b></span><div class="pre">${esc(c.body)}</div>${photoStrip(c.attachments)}</li>`,
              )
              .join("")}</ul>`
          : `<p class="muted">Még nincs hozzászólás.</p>`
      }
      <form id="drc">
        <label>Hozzászólás<textarea name="body" rows="3" maxlength="4000" placeholder="Kérdés, pontosítás, visszajelzés…"></textarea></label>
        <div id="drcph"></div>
        <button class="primary auto" type="submit">Küldés</button>
        <p class="error" id="drcerr"></p>
      </form>
    </section>
    <p><a href="${L.list}">← Vissza a kérésekhez</a></p>`;
  const reload = () => detailPage(el, L, id);
  const cph = photoPicker(document.getElementById("drcph"), { max: 3 });
  const cf = document.getElementById("drc");
  cf.onsubmit = async (e) => {
    e.preventDefault();
    if (cph.busy()) return toast("Várd meg, amíg a kép feltöltődik.", "bad");
    const btn = cf.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await api(`/api/devreq/${encodeURIComponent(id)}/comments`, { body: { body: cf.body.value, attachmentIds: cph.ids() } });
      await reload();
    } catch (err) {
      document.getElementById("drcerr").textContent = err.message;
      btn.disabled = false;
    }
  };
  const save = document.getElementById("drsave");
  if (save)
    save.onclick = async () => {
      save.disabled = true;
      try {
        await api(`/api/devreq/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: { status: document.getElementById("drst").value, priority: Number(document.getElementById("drpr").value), note: document.getElementById("drnote").value },
        });
        toast("Mentve");
        await reload();
      } catch (err) {
        toast(err.message, "bad");
        save.disabled = false;
      }
    };
  const ed = document.getElementById("dredit");
  if (ed)
    ed.onclick = () => {
      ed.hidden = true;
      document.getElementById("dreditbox").innerHTML = `
        <form id="dref">
          <label>Cím<input name="title" required maxlength="200" value="${esc(x.title)}"></label>
          <label>Részletek<textarea name="description" rows="6" maxlength="8000">${esc(x.description || "")}</textarea></label>
          <label>Melyik részét érinti?<select name="module">${opts(r.modules, x.module)}</select></label>
          <div class="inline-actions"><button class="primary auto" type="submit">Mentés</button><button class="secondary auto" type="button" id="drecancel">Mégse</button></div>
        </form>`;
      document.getElementById("drecancel").onclick = reload;
      const f = document.getElementById("dref");
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/devreq/${encodeURIComponent(id)}`, { method: "PUT", body: { title: f.elements.title.value, description: f.description.value, module: f.module.value } });
          await reload();
        } catch (err) {
          toast(err.message, "bad");
        }
      };
    };
}

/** Fiókom oldalon: rövid doboz a fejlesztési kérésekhez. */
export function devreqBox(host) {
  host.innerHTML = `<section class="card"><h2>Fejlesztési kérés</h2><p class="muted small">Hiányzik valami, vagy nehézkes valami a Kateringben? Írd meg, és kövesd, hol tart.</p>
    <div class="inline-actions"><a class="button small-btn" href="#/fejlesztes/uj">+ Új kérés</a><a class="button small-btn" href="#/fejlesztes">Kérések</a></div></section>`;
}
