// Fejlesztési kérések (az MTB ONE Kérések moduljának mintájára): oszlopos tábla (Kérés / Elfogadva / Folyamatban / Kész),
// keresés, modul- és személyszűrő; „Új kérés” ablak formázott leírással, hivatkozással, képernyőkép-beillesztéssel.
// Bárki beadhat kérést; státuszt és prioritást az admin állít.
// Telefonon: #/fejlesztes, #/fejlesztes/uj, #/fejlesztes/<id>. Backoffice: #/bo/fejlesztes(?id=…|?uj=1).
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

const ST_CLASS = { bekuldve: "esedekes", elfogadva: "dr-accepted", folyamatban: "dr-progress", kesz: "kesz", elutasitva: "var" };
const PRIO_CLASS = { 1: "bad", 2: "", 3: "var" };
const COLS = [
  ["bekuldve", "Kérés"],
  ["elfogadva", "Elfogadva"],
  ["folyamatban", "Folyamatban"],
  ["kesz", "Kész"],
];
const DONE_PAGE = 30;

function links(bo) {
  return bo
    ? { bo, list: "#/bo/fejlesztes", item: (id) => `#/bo/fejlesztes?id=${encodeURIComponent(id)}`, add: "#/bo/fejlesztes?uj=1" }
    : { bo, list: "#/fejlesztes", item: (id) => `#/fejlesztes/${encodeURIComponent(id)}`, add: "#/fejlesztes/uj" };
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
    const isNew = bo ? !!q.get("uj") : path === "#/fejlesztes/uj";
    const id = bo ? q.get("id") : path.startsWith("#/fejlesztes/") && !isNew ? decodeURIComponent(path.split("/").pop()) : null;
    if (id) return await detailPage(el, L, id);
    await boardPage(el, L);
    if (isNew) openNewDialog(L);
  } catch (e) {
    el.innerHTML = `<section class="card"><p class="error">${esc(e.message)}</p></section>`;
  }
}

const pill = (cls, t) => `<span class="pill ${cls || ""}">${esc(t)}</span>`;
const opts = (obj, cur) => Object.entries(obj).map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? "selected" : ""}>${esc(t)}</option>`).join("");

// Szűrők a munkamenet alatt megmaradnak (vissza a részletlapról).
const filters = { q: "", m: "", u: "", rejected: false, doneShown: DONE_PAGE };

async function boardPage(el, L) {
  const r = await api("/api/devreq");
  const people = [...new Map(r.rows.map((x) => [x.author.id, x.author.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], "hu"));
  el.innerHTML = `
    ${L.bo ? `<p class="small"><a href="#/bo">← Kezdőlap</a></p>` : ""}
    <div class="row-between dr-head">
      <div><h1 class="page-title">Kérések</h1><p class="muted small">Fejlesztési kérések, ötletek, hibák a Kateringhez. Bárki beküldhet kérést; az admin elfogadja, és itt követhető, hol tart.</p></div>
      <button class="primary auto dr-new" id="drnew">+ Új kérés</button>
    </div>
    <div class="dr-filters">
      <input id="drq" type="search" placeholder="Keresés a címben, leírásban…" value="${esc(filters.q)}">
      <select id="drm"><option value="">Minden modul</option>${opts(r.modules, filters.m)}</select>
      <select id="dru"><option value="">Mindenki</option><option value="en" ${filters.u === "en" ? "selected" : ""}>Saját kéréseim</option>${people
        .map(([id, n]) => `<option value="${esc(id)}" ${filters.u === id ? "selected" : ""}>${esc(n)}</option>`)
        .join("")}</select>
      <label class="chk dr-rej"><input type="checkbox" id="drr" ${filters.rejected ? "checked" : ""}> Elutasítottak is</label>
    </div>
    <div class="dr-board" id="drboard"></div>`;
  const draw = () => {
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = r.rows.filter((x) => {
      if (filters.m && x.module !== filters.m) return false;
      if (filters.u === "en" ? !x.mine : filters.u && x.author.id !== filters.u) return false;
      const hay = `#${x.number} ${x.title} ${x.excerpt} ${x.author.name} ${x.moduleLabel} ${x.linkRef || ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const cols = filters.rejected ? [...COLS, ["elutasitva", "Elutasítva"]] : COLS;
    document.getElementById("drboard").innerHTML = cols
      .map(([st, label]) => {
        let list = rows.filter((x) => x.status === st);
        if (st === "kesz" || st === "elutasitva") list = list.sort((a, b) => ((b.closedAt || b.updatedAt) > (a.closedAt || a.updatedAt) ? 1 : -1));
        const total = list.length;
        const more = st === "kesz" && total > filters.doneShown;
        if (st === "kesz") list = list.slice(0, filters.doneShown);
        return `<section class="dr-col ${st}">
          <header><b>${label}</b><span class="muted">${total}</span></header>
          <div class="dr-col-body">${list.map((x) => cardHtml(x, L)).join("") || `<p class="muted small dr-empty">Nincs kérés.</p>`}
          ${more ? `<button class="secondary auto small-btn dr-more" id="drmore">Továbbiak (${total - filters.doneShown})</button>` : ""}</div>
        </section>`;
      })
      .join("");
    const more = document.getElementById("drmore");
    if (more)
      more.onclick = () => {
        filters.doneShown += DONE_PAGE;
        draw();
      };
  };
  draw();
  const qEl = document.getElementById("drq");
  qEl.oninput = () => {
    filters.q = qEl.value;
    draw();
  };
  document.getElementById("drm").onchange = (e) => {
    filters.m = e.target.value;
    draw();
  };
  document.getElementById("dru").onchange = (e) => {
    filters.u = e.target.value;
    draw();
  };
  document.getElementById("drr").onchange = (e) => {
    filters.rejected = e.target.checked;
    draw();
  };
  document.getElementById("drnew").onclick = () => openNewDialog(L);
}

function cardHtml(x, L) {
  return `<a class="dr-card" href="${L.item(x.id)}">
    <div class="dr-title"><span class="dr-dot p${x.priority}" title="${esc(x.priorityLabel)}"></span>${esc(x.title)}</div>
    <div class="dr-meta"><span class="dr-mod">${esc(x.moduleLabel)}</span> <b>#${x.number}</b> · ${esc(x.author.name)} · ${esc(x.createdAt.slice(0, 10))}${x.status === "kesz" && x.closedAt ? ` · kész ${esc(x.closedAt.slice(0, 10))}` : ""}</div>
    ${x.comments || x.files || x.linkRef ? `<div class="dr-meta2">${x.comments ? `<span title="hozzászólás">💬 ${x.comments}</span>` : ""}${x.files ? `<span title="melléklet">📎 ${x.files}</span>` : ""}${x.linkRef ? `<code class="dr-ref">${esc(x.linkRef)}</code>` : ""}</div>` : ""}
  </a>`;
}

// ---------------- Formázott szövegszerkesztő ----------------

const TOOLS = [
  ["bold", "<b>B</b>", "Félkövér"],
  ["italic", "<i>I</i>", "Dőlt"],
  ["underline", "<u>U</u>", "Aláhúzott"],
  ["insertUnorderedList", "• —", "Felsorolás"],
  ["insertOrderedList", "1. —", "Számozott lista"],
  ["createLink", "🔗", "Hivatkozás"],
  ["undo", "↶", "Visszavonás"],
  ["redo", "↷", "Újra"],
  ["removeFormat", "T̸", "Formázás törlése"],
];

function richEditor(host, html = "") {
  host.innerHTML = `<div class="rte">
    <div class="rte-bar">${TOOLS.map(([c, l, t]) => `<button type="button" data-cmd="${c}" title="${t}" aria-label="${t}">${l}</button>`).join("")}</div>
    <div class="rte-area" contenteditable="true" role="textbox" aria-multiline="true"></div>
  </div>`;
  const area = host.querySelector(".rte-area");
  area.innerHTML = html; // a kiszolgálótól jövő, már szűrt HTML
  for (const b of host.querySelectorAll("[data-cmd]"))
    b.onmousedown = (e) => {
      e.preventDefault(); // a kijelölés maradjon a szerkesztőben
      const c = b.dataset.cmd;
      if (c === "createLink") {
        const url = window.prompt("Hivatkozás címe (https://…)", "https://");
        if (url && /^(https?:\/\/|mailto:)/i.test(url.trim())) document.execCommand("createLink", false, url.trim());
        return;
      }
      document.execCommand(c, false, null);
    };
  // Beillesztett szöveg: a forrás formázása helyett tiszta szöveg (a kép a melléklet-mezőbe megy, lásd photos.js).
  area.addEventListener("paste", (e) => {
    if (e.clipboardData?.files?.length) return;
    const t = e.clipboardData?.getData("text/plain");
    if (t === undefined) return;
    e.preventDefault();
    document.execCommand("insertText", false, t);
  });
  return { html: () => area.innerHTML, text: () => area.innerText.trim(), focus: () => area.focus() };
}

// ---------------- Új kérés ablak ----------------

async function openNewDialog(L) {
  const r = await api("/api/devreq");
  const wrap = document.createElement("div");
  wrap.className = "dr-modal-wrap";
  wrap.innerHTML = `
    <div class="dr-modal" role="dialog" aria-modal="true" aria-labelledby="drmt">
      <header><h2 id="drmt">Új kérés</h2><button type="button" class="icon" id="drx" aria-label="Bezárás">✕</button></header>
      <form id="drf">
        <div class="dr-modal-body">
          <label>Cím<input name="title" required maxlength="200" placeholder="Egy mondatban, mit szeretnél"></label>
          <div class="row">
            <label>Modul<select name="module">${opts(r.modules, "egyeb")}</select></label>
            <label>Prioritás<select name="priority">${opts(r.priorities, 2)}</select></label>
          </div>
          <label>Leírás (mi, miért, példa)</label>
          <div id="drrte"></div>
          <label>Kapcsolódó hivatkozás (link, dokumentum, menü)<input name="linkRef" maxlength="500" placeholder="pl. https://… vagy Beosztás → Havi nézet"></label>
          <label class="dr-att-label">📎 Képernyőképek / mellékletek</label>
          <div id="drph"></div>
          <p class="error" id="drerr"></p>
        </div>
        <footer><button type="button" class="secondary auto" id="drcancel">Mégse</button><button class="primary auto" type="submit">Mentés</button></footer>
      </form>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add("modal-open");
  const ed = richEditor(document.getElementById("drrte"));
  const photos = photoPicker(document.getElementById("drph"));
  const form = document.getElementById("drf");
  form.elements.title.focus();
  const close = () => {
    wrap.remove();
    document.body.classList.remove("modal-open");
    document.removeEventListener("keydown", onKey);
    // a #/…/uj címről vissza a táblára, újrarajzolás nélkül
    if (/[?&]uj=1|\/uj$/.test(location.hash)) history.replaceState(null, "", L.list);
  };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  document.getElementById("drx").onclick = close;
  document.getElementById("drcancel").onclick = close;
  wrap.addEventListener("mousedown", (e) => e.target === wrap && close());
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (photos.busy()) return toast("Várd meg, amíg a kép feltöltődik.", "bad");
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await api("/api/devreq", {
        body: {
          title: form.elements.title.value,
          descriptionHtml: ed.text() ? ed.html() : "",
          linkRef: form.elements.linkRef.value,
          module: form.elements.module.value,
          priority: Number(form.elements.priority.value),
          attachmentIds: photos.ids(),
        },
      });
      close();
      toast(`Beküldve (#${res.number}). Köszönjük!`);
      go(L.item(res.id));
    } catch (err) {
      document.getElementById("drerr").textContent = err.message;
      btn.disabled = false;
    }
  };
}

// ---------------- Részletlap ----------------

const linkHtml = (s) => (/^https?:\/\/\S+$/i.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(s)}</a>` : `<code>${esc(s)}</code>`);

async function detailPage(el, L, id) {
  const r = await api(`/api/devreq/${encodeURIComponent(id)}`);
  const x = r.request;
  el.innerHTML = `
    <p><a href="${L.list}">← Kérések</a></p>
    <div class="row-between"><h1 class="page-title"><span class="muted">#${x.number}</span> ${esc(x.title)}</h1><span>${pill(ST_CLASS[x.status], x.statusLabel)}</span></div>
    <p class="muted small">${esc(x.moduleLabel)} · ${pill(PRIO_CLASS[x.priority], x.priorityLabel)} · beküldte ${esc(x.author.name)}, ${fmtDateTime(x.createdAt)}${x.closedAt ? ` · lezárva ${fmtDate(x.closedAt)}` : ""}</p>
    <section class="card">
      <div id="drdesc">
        ${x.descriptionHtml ? `<div class="dr-desc">${x.descriptionHtml}</div>` : x.description ? `<p class="pre">${esc(x.description)}</p>` : `<p class="muted">Nincs részletes leírás.</p>`}
        ${x.linkRef ? `<p class="small"><b>Kapcsolódó hivatkozás:</b> ${linkHtml(x.linkRef)}</p>` : ""}
        ${photoStrip(x.attachments)}
        ${r.canEdit ? `<button class="secondary auto small-btn" id="dredit">Szerkesztés</button>` : ""}
      </div>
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
    </section>`;
  const reload = () => detailPage(el, L, id);
  const cph = photoPicker(document.getElementById("drcph"), { max: 3 });
  const cf = document.getElementById("drc");
  cf.onsubmit = async (e) => {
    e.preventDefault();
    if (cph.busy()) return toast("Várd meg, amíg a kép feltöltődik.", "bad");
    const btn = cf.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await api(`/api/devreq/${encodeURIComponent(id)}/comments`, { body: { body: cf.elements.body.value, attachmentIds: cph.ids() } });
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
  const edBtn = document.getElementById("dredit");
  if (edBtn)
    edBtn.onclick = () => {
      document.getElementById("drdesc").hidden = true;
      document.getElementById("dreditbox").innerHTML = `
        <form id="dref">
          <label>Cím<input name="title" required maxlength="200" value="${esc(x.title)}"></label>
          <label>Modul<select name="module">${opts(r.modules, x.module)}</select></label>
          <label>Leírás</label><div id="drerte"></div>
          <label>Kapcsolódó hivatkozás<input name="linkRef" maxlength="500" value="${esc(x.linkRef || "")}"></label>
          <div class="inline-actions"><button class="primary auto" type="submit">Mentés</button><button class="secondary auto" type="button" id="drecancel">Mégse</button></div>
        </form>`;
      const ed = richEditor(document.getElementById("drerte"), x.descriptionHtml ?? (x.description ? esc(x.description).replace(/\n/g, "<br>") : ""));
      document.getElementById("drecancel").onclick = reload;
      const f = document.getElementById("dref");
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/devreq/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: { title: f.elements.title.value, module: f.elements.module.value, descriptionHtml: ed.text() ? ed.html() : "", linkRef: f.elements.linkRef.value },
          });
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
