// 9. ütem: hatósági ellenőrzés (teendőlap, vezető értesítése, rögzítés, határidők) és dokumentumtár (céges és dolgozói iratok,
// bemutatás, letöltés, nyomtatás naplózva).
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { state, go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

const VALID = { lejart: ["lejárt", "bad"], hamarosan: ["hamarosan lejár", "warn"], ervenyes: ["érvényes", "megfelelo"] };
const validPill = (d) => (d.validity ? `<span class="pill ${VALID[d.validity][1]}">${VALID[d.validity][0]}${d.validUntil ? ` · ${esc(d.validUntil)}` : ""}</span>` : "");
// Hatóságonként ikon és szín (az induló hatóságok azonosítója szerint; új hatóságnál a névből, végül általános).
const AU_ICON = {
  "auth-nav": ["🧾", "nav"],
  "auth-nebih": ["🍽️", "nebih"],
  "auth-rendorseg": ["🚓", "rendorseg"],
  "auth-munkaugy": ["👷", "munkaugy"],
  "auth-fogyved": ["🛒", "fogyved"],
  "auth-nepeu": ["🩺", "nepeu"],
  "auth-katved": ["🧯", "katved"],
  "auth-jegyzo": ["🏛️", "jegyzo"],
};
const AU_WORDS = [[/nav|adó/i, "🧾"], [/nébih|élelmiszer/i, "🍽️"], [/rendőr/i, "🚓"], [/munka|foglalkoztat/i, "👷"], [/fogyaszt/i, "🛒"], [/egészség|tisztiorvos/i, "🩺"], [/tűz|katasztróf/i, "🧯"], [/jegyző|önkormányzat/i, "🏛️"]];
export const auIcon = (a) => AU_ICON[a.id] || AU_ICON[a.id.slice(a.id.indexOf("auth-"))] || [AU_WORDS.find(([re]) => re.test(a.name))?.[1] || "📋", "egyeb"];
const localInput = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// ---------------- Mai teendőim kártya ----------------

/** Kártya a Mai teendőim képernyőre: a „Hatósági ellenőrzés érkezik” gomb, vezetőnél a nyitott hatósági határidők. */
export function authorityCard(tasks) {
  const items = tasks?.items || [];
  return `<section class="card au-card">
    <a class="button au-big" href="#/hatosag">Hatósági ellenőrzés érkezik</a>
    ${
      items.length
        ? `<p class="small"><b>Hatósági határidők</b></p><div class="hc-list">${items
            .slice(0, 5)
            .map(
              (t) => `<a class="hc-row ${t.late ? "over" : ""}" href="#/hatosag/e/${t.inspectionId}"><span class="grow"><b>${esc(t.text)}</b><br>
                <span class="muted small">${esc(t.authorityName)} · határidő: ${t.late ? `<span class="error">${esc(t.dueDay)}</span>` : esc(t.dueDay)}</span></span><span class="muted">›</span></a>`,
            )
            .join("")}</div>`
        : ""
    }
  </section>`;
}

// ---------------- Teendőlap ----------------

/** #/hatosag[?h=<hatóság>] */
export async function renderAuthority(route) {
  const h = new URLSearchParams(route.split("?")[1] || "").get("h");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let d;
  try {
    d = await api("/api/authority");
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const cur = d.authorities.find((x) => x.id === h) || null;
  const docBtn = (x) => `<a class="button small-btn" href="#/irat/${x.id}">${esc(x.scope === "dolgozoi" ? `Saját: ${x.title}` : x.title)}</a>${x.validity === "lejart" ? ` <span class="pill bad">lejárt</span>` : ""}`;
  $app.innerHTML = `
    <h1 class="page-title">Hatósági ellenőrzés</h1>
    <section class="card">
      <h2>Először mindig</h2>
      <ol class="au-steps">${d.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      <button class="primary big" id="alert">Vezető értesítése most</button>
      <p class="muted small" id="alertmsg"></p>
    </section>
    <section class="card">
      <h2>Melyik hatóság jött?</h2>
      <div class="au-grid">${d.authorities
        .map((x) => {
          const [ic, col] = auIcon(x);
          return `<a class="au-tile au-${col} ${cur?.id === x.id ? "active" : ""}" href="#/hatosag?h=${x.id}" lang="hu"><span class="au-ic" aria-hidden="true">${ic}</span><span class="au-nm">${esc(x.name)}</span></a>`;
        })
        .join("")}</div>
    </section>
    ${
      cur
        ? `<section class="card" id="aulist">
            <h2><span aria-hidden="true">${auIcon(cur)[0]}</span> ${esc(cur.name)}: mit szoktak kérni</h2>
            <ul class="au-items">${cur.items
              .map(
                (i) => `<li><span>${esc(i.text)}</span><span class="au-acts">${i.link ? `<a class="button small-btn" href="${esc(i.link)}">Megnyitás</a>` : ""}${i.docs.map(docBtn).join("")}${
                  i.docKind && !i.docs.length ? `<span class="muted small">${d.isLeader ? "nincs feltöltve" : d.inShift ? "a vezető mutatja be" : "műszakban látható"}</span>` : ""
                }</span></li>`,
              )
              .join("")}</ul>
            ${cur.docs.length ? `<p class="small"><b>További iratok ehhez a hatósághoz:</b></p><div class="au-acts">${cur.docs.map(docBtn).join("")}</div>` : ""}
            ${!d.inShift && !d.isLeader ? `<p class="muted small">A céges iratokat műszakban nyithatod meg.</p>` : ""}
          </section>`
        : `<p class="muted">Válaszd ki a hatóságot: megjelenik, mit szoktak kérni, és a bemutatható iratok.</p>`
    }
    ${
      d.myDocs.length
        ? `<section class="card"><h2>Saját irataim</h2><p class="muted small">Ezeket csak te, az ügyvezető és a könyvelő látja. Ha kérik, mutasd be vagy nyomtasd ki.</p><div class="au-acts">${d.myDocs.map(docBtn).join("")}</div></section>`
        : ""
    }
    <section class="card">
      <a class="button primary" href="#/hatosag/uj${cur ? `?h=${cur.id}` : ""}">Ellenőrzés rögzítése</a>
      <a class="button" href="#/hatosag/lista">${d.isLeader ? "Ellenőrzések" : "Általam rögzített ellenőrzések"}</a>
    </section>`;
  document.getElementById("alert").onclick = async (e) => {
    e.target.disabled = true;
    try {
      const r = await api("/api/authority/alert", { body: { authorityId: cur?.id || null } });
      document.getElementById("alertmsg").textContent = r.already ? "A vezetőt az elmúlt percekben már értesítetted." : `Értesítést kapott: ${r.sent} vezető.`;
      toast("A vezetőt értesítetted.");
    } catch (ex) {
      toast(ex.message, "bad");
      e.target.disabled = false;
    }
  };
}

// ---------------- Ellenőrzés rögzítése ----------------

function taskRow(t = {}) {
  return `<div class="au-task"><input name="tt" placeholder="Teendő (pl. kártevőirtási munkalap pótlása)" value="${esc(t.text || "")}"><input type="date" name="td" value="${esc(t.dueDay || "")}"><button type="button" class="link" data-rm>×</button></div>`;
}

/** #/hatosag/uj[?h=…] vagy #/hatosag/uj?id=… (szerkesztés) */
export async function renderInspectionForm(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const editId = q.get("id");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let d, r;
  try {
    [d, r] = await Promise.all([api("/api/authority"), editId ? api(`/api/authority/inspections/${encodeURIComponent(editId)}`) : null]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const sel = r?.authorityId || q.get("h") || "";
  $app.innerHTML = `
    <h1 class="page-title">${r ? "Ellenőrzés módosítása" : "Ellenőrzés rögzítése"}</h1>
    <form id="inf" class="card">
      <label>Hatóság
        ${
          r
            ? `<input value="${esc(r.authorityName)}" disabled>`
            : `<select name="authorityId" required><option value="">Válassz…</option>${d.authorities.map((x) => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join("")}<option value="egyeb">Más hatóság…</option></select>`
        }</label>
      <label id="othr" hidden>A hatóság neve<input name="authorityName" maxlength="160"></label>
      <label>Az ellenőr neve<input name="inspector" required maxlength="160" value="${esc(r?.inspector || "")}"></label>
      <label>Igazolvány, megbízólevél (szám, kiállító)<input name="inspectorDoc" maxlength="200" value="${esc(r?.inspectorDoc || "")}"></label>
      <label>Időpont<input type="datetime-local" name="startedAt" required value="${localInput(r ? new Date(r.startedAt) : new Date())}"></label>
      <label>Mit kértek, mit néztek meg?<textarea name="requested" rows="3">${esc(r?.requested || "")}</textarea></label>
      <label>Megállapítások<textarea name="findings" rows="3">${esc(r?.findings || "")}</textarea></label>
      ${
        r
          ? ""
          : `<label>Határidős teendők <span class="muted small">(a vezetőnek feladatként megjelennek)</span></label>
             <div id="tasks">${taskRow()}</div><button type="button" class="secondary" id="addt">+ Újabb teendő</button>`
      }
      <label>Megjegyzés<textarea name="note" rows="2">${esc(r?.note || "")}</textarea></label>
      <label>A jegyzőkönyv fényképe vagy PDF-je</label>
      ${r?.attachments?.length ? photoStrip(r.attachments) : ""}
      <div id="ph"></div>
      <div class="inline-actions"><button class="primary big" type="submit">Mentés</button></div>
      <p class="error" id="ierr"></p>
    </form>`;
  const f = document.getElementById("inf");
  const picker = photoPicker(document.getElementById("ph"), { max: 6 });
  if (!r) {
    const othr = document.getElementById("othr");
    f.authorityId.onchange = () => (othr.hidden = f.authorityId.value !== "egyeb");
    const tasks = document.getElementById("tasks");
    document.getElementById("addt").onclick = () => tasks.insertAdjacentHTML("beforeend", taskRow());
    tasks.addEventListener("click", (e) => e.target.matches("[data-rm]") && e.target.closest(".au-task").remove());
  }
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (picker.busy()) return (document.getElementById("ierr").textContent = "Várd meg, amíg a fájl feltöltődik.");
    const body = {
      inspector: f.inspector.value,
      inspectorDoc: f.inspectorDoc.value,
      startedAt: new Date(f.startedAt.value).toISOString(),
      requested: f.requested.value,
      findings: f.findings.value,
      note: f.note.value,
      attachments: picker.ids(),
    };
    if (!r) {
      body.authorityId = f.authorityId.value === "egyeb" ? null : f.authorityId.value;
      body.authorityName = f.authorityName.value;
      body.tasks = [...f.querySelectorAll(".au-task")].map((x) => ({ text: x.querySelector("[name=tt]").value, dueDay: x.querySelector("[name=td]").value }));
    }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = r ? await api(`/api/authority/inspections/${r.id}`, { method: "PUT", body }) : await api("/api/authority/inspections", { body });
      toast("Az ellenőrzést rögzítetted.");
      go(`#/hatosag/e/${r ? r.id : res.id}`);
    } catch (ex) {
      document.getElementById("ierr").textContent = ex.message;
      btn.disabled = false;
    }
  };
}

// ---------------- Egy ellenőrzés ----------------

export async function renderInspection(id, target = $app) {
  target.innerHTML = `<p class="muted">Betöltés…</p>`;
  let r;
  try {
    r = await api(`/api/authority/inspections/${encodeURIComponent(id)}`);
  } catch (e) {
    target.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const people = (sel) => `<option value="">bármelyik admin</option>${r.people.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("")}`;
  target.innerHTML = `
    <h1 class="page-title">${esc(r.authorityName)}</h1>
    <section class="card">
      <div class="row-between"><div><b>${fmtDateTime(r.startedAt)}</b> · ellenőr: <b>${esc(r.inspector)}</b>${r.inspectorDoc ? `<br><span class="muted small">${esc(r.inspectorDoc)}</span>` : ""}</div>
        <span class="pill ${r.status === "lezart" ? "megfelelo" : "var"}">${r.status === "lezart" ? "Lezárva" : "Nyitott"}</span></div>
      ${r.requested ? `<p><b>Mit kértek:</b><br>${esc(r.requested)}</p>` : ""}
      ${r.findings ? `<p><b>Megállapítások:</b><br>${esc(r.findings)}</p>` : ""}
      ${r.note ? `<p><b>Megjegyzés:</b> ${esc(r.note)}</p>` : ""}
      ${photoStrip(r.attachments)}
      <p class="muted small">Rögzítette ${esc(r.createdByName || "")}, ${fmtDateTime(r.createdAt)}${r.closedAt ? ` · lezárta ${esc(r.closedByName || "")}, ${fmtDateTime(r.closedAt)}` : ""}</p>
      ${r.canEdit ? `<a class="button" href="#/hatosag/uj?id=${r.id}">Módosítás</a>` : ""}
    </section>
    <section class="card">
      <h2>Határidős teendők</h2>
      ${
        r.tasks.length
          ? `<ul class="au-tasks">${r.tasks
              .map(
                (t) => `<li class="${t.late ? "over" : ""}">
                  <label class="chk"><input type="checkbox" data-done="${t.id}" ${t.doneAt ? "checked" : ""} ${state.me.isLeader ? "" : "disabled"}> <span><b>${esc(t.text)}</b><br>
                  <span class="muted small">határidő: ${t.late ? `<span class="error">${esc(t.dueDay)}</span>` : esc(t.dueDay)} · felelős: ${esc(t.ownerName || "admin")}${t.doneAt ? ` · kész: ${esc(t.doneByName || "")}, ${fmtDate(t.doneAt)}` : ""}</span></span></label>
                  ${r.canManage && !t.doneAt ? `<select data-owner="${t.id}" aria-label="Felelős">${people(t.ownerId)}</select>` : ""}
                </li>`,
              )
              .join("")}</ul>`
          : `<p class="muted">Nincs határidős teendő.</p>`
      }
      ${
        r.canManage
          ? `<form id="addtask" class="au-task"><input name="text" placeholder="Új teendő"><input type="date" name="dueDay"><select name="ownerId">${people("")}</select><button class="secondary" type="submit">Hozzáadás</button></form>`
          : ""
      }
    </section>
    ${r.canManage ? `<button class="secondary" id="close">${r.status === "lezart" ? "Újranyitás" : "Ellenőrzés lezárása"}</button>` : ""}
    <p class="error" id="xerr"></p>`;
  const rerender = () => renderInspection(id, target);
  for (const cb of target.querySelectorAll("[data-done]"))
    cb.onchange = async () => {
      try {
        await api(`/api/authority/tasks/${cb.dataset.done}`, { method: "PATCH", body: { done: cb.checked } });
        rerender();
      } catch (e) {
        toast(e.message, "bad");
        cb.checked = !cb.checked;
      }
    };
  for (const s of target.querySelectorAll("[data-owner]"))
    s.onchange = async () => {
      try {
        await api(`/api/authority/tasks/${s.dataset.owner}`, { method: "PATCH", body: { ownerId: s.value || null } });
        toast("Felelős beállítva.");
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  const at = target.querySelector("#addtask");
  if (at)
    at.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/authority/inspections/${r.id}/tasks`, { body: { text: at.text.value, dueDay: at.dueDay.value, ownerId: at.ownerId.value || null } });
        rerender();
      } catch (ex) {
        target.querySelector("#xerr").textContent = ex.message;
      }
    };
  const cl = target.querySelector("#close");
  if (cl)
    cl.onclick = async () => {
      try {
        await api(`/api/authority/inspections/${r.id}/close`, { body: { reopen: r.status === "lezart" } });
        rerender();
      } catch (e) {
        target.querySelector("#xerr").textContent = e.message;
      }
    };
}

export async function renderInspectionList(target = $app, base = "#/hatosag/e/") {
  target.innerHTML = `<p class="muted">Betöltés…</p>`;
  const r = await api("/api/authority/inspections");
  target.innerHTML = `
    <h1 class="page-title">Hatósági ellenőrzések</h1>
    ${
      r.items.length
        ? `<div class="hc-list">${r.items
            .map(
              (x) => `<a class="hc-row ${x.nextDue && x.nextDue < r.today ? "over" : ""}" href="${base}${x.id}"><span class="grow"><b>${esc(x.authorityName)}</b> · ${esc(x.inspector)}<br>
                <span class="muted small">${fmtDateTime(x.startedAt)} · rögzítette ${esc(x.createdByName || "")}${x.openTasks ? ` · ${x.openTasks} nyitott teendő, legközelebb ${esc(x.nextDue)}` : ""}</span></span>
                <span class="pill ${x.status === "lezart" ? "megfelelo" : "var"}">${x.status === "lezart" ? "lezárva" : "nyitott"}</span></a>`,
            )
            .join("")}</div>`
        : `<p class="muted">Még nincs rögzített ellenőrzés.</p>`
    }`;
}

// ---------------- Irat: bemutatás, letöltés, nyomtatás ----------------

const isImg = (f) => f.contentType.startsWith("image/");
const fileUrl = (d, f, dl) => `/api/docs/${d.id}/file/${f.id}${dl ? "?dl=1" : ""}`;

/** #/irat/<id> – bemutatás nézet. Megnyitás, letöltés, nyomtatás és bemutatás naplózva. */
export async function renderDoc(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let d;
  try {
    d = await api(`/api/docs/${encodeURIComponent(id)}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $app.innerHTML = `
    <div class="doc-view">
      <div class="doc-head no-print">
        <div><h1 class="page-title">${esc(d.title)}</h1>
          <p class="muted small">${esc(d.kindLabel)}${d.ownerName ? ` · ${esc(d.ownerName)}` : ""} ${validPill(d)}</p></div>
        <div class="inline-actions">
          <button class="primary" id="present">Bemutatás</button>
          <button class="secondary" id="print">Nyomtatás</button>
        </div>
      </div>
      ${d.validity === "lejart" ? `<p class="error no-print">Az irat érvényessége lejárt (${esc(d.validUntil)}).</p>` : ""}
      <div class="doc-pages">${d.files
        .map((f) =>
          isImg(f)
            ? `<figure class="doc-page"><img src="${fileUrl(d, f)}" alt="${esc(d.title)}"><figcaption class="no-print"><a href="${fileUrl(d, f, true)}" data-dl="${f.id}">Letöltés</a></figcaption></figure>`
            : `<div class="doc-pdf card no-print"><b>PDF:</b> ${esc(f.name || d.title)}<div class="inline-actions"><a class="button primary" href="${fileUrl(d, f)}" target="_blank" rel="noopener" data-open="${f.id}">Megnyitás teljes képernyőn</a><a class="button" href="${fileUrl(d, f, true)}" data-dl="${f.id}">Letöltés</a></div><p class="muted small">A PDF a telefon vagy a böngésző saját nézőjében nyílik meg; onnan nyomtatható is.</p></div>`,
        )
        .join("")}</div>
      <p class="muted small no-print">Minden megnyitás, letöltés és nyomtatás naplózódik.</p>
      <button class="secondary doc-exit" id="exit" hidden>Bemutatás vége</button>
    </div>`;
  const log = (action, fileId) => api(`/api/docs/${d.id}/log`, { body: { action, fileId } }).catch(() => {});
  document.getElementById("present").onclick = async () => {
    await log("bemutatas");
    document.body.classList.add("presenting");
    document.getElementById("exit").hidden = false;
    document.documentElement.requestFullscreen?.().catch(() => {});
    const pdf = d.files.find((f) => !isImg(f));
    if (pdf && !d.files.some(isImg)) window.open(fileUrl(d, pdf), "_blank", "noopener");
  };
  const exit = () => {
    document.body.classList.remove("presenting");
    document.getElementById("exit").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  document.getElementById("exit").onclick = exit;
  document.addEventListener("fullscreenchange", () => !document.fullscreenElement && document.body.classList.contains("presenting") && exit(), { once: false });
  document.getElementById("print").onclick = async () => {
    await log("nyomtatas");
    const pdf = d.files.find((f) => !isImg(f));
    // A kép az oldalról nyomtatódik; a PDF-et a böngésző nézője nyomtatja.
    if (d.files.some(isImg)) window.print();
    else if (pdf) window.open(fileUrl(d, pdf), "_blank", "noopener");
  };
}

/** Saját iratok a Fiókom oldalon. */
export async function myDocsBox(host) {
  try {
    const r = await api("/api/docs/mine");
    if (!r.items.length) return;
    host.innerHTML = `<section class="card"><h2>Saját irataim</h2><p class="muted small">Csak te, az ügyvezető és a könyvelő-bérszámfejtő látja.</p>
      <div class="hc-list">${r.items.map((d) => `<a class="hc-row" href="#/irat/${d.id}"><span class="grow"><b>${esc(d.title)}</b><br><span class="muted small">${esc(d.kindLabel)}</span></span>${validPill(d)}</a>`).join("")}</div></section>`;
  } catch {
    /* nincs kapcsolat */
  }
}

// ---------------- Backoffice: iratok ----------------

/** #/bo/iratok és #/bo/dolgozoi-iratok */
export async function pageDocs(main, route, scope) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const archiv = q.get("archiv") === "1";
  const r = await api(`/api/docs?scope=${scope}${archiv ? "&archiv=1" : ""}`);
  const base = scope === "dolgozoi" ? "#/bo/dolgozoi-iratok" : "#/bo/iratok";
  const editId = q.get("id");
  const editing = editId === "uj" ? {} : editId ? r.items.find((x) => x.id === editId) : null;
  const rows = r.items
    .map(
      (d) => `<tr>
        <td><a href="${base}?id=${d.id}${archiv ? "&archiv=1" : ""}"><b>${esc(d.title)}</b></a><br><span class="muted small">${esc(d.kindLabel)}${d.shiftVisible ? " · műszakban bemutatható" : ""}</span></td>
        ${scope === "dolgozoi" ? `<td>${esc(d.ownerName || "")}</td>` : `<td class="small">${d.authorities.map((x) => esc(r.authorities.find((y) => y.id === x)?.name || "")).filter(Boolean).join(", ")}</td>`}
        <td>${validPill(d) || `<span class="muted small">nincs megadva</span>`}</td>
        <td>${d.files.length} fájl</td>
        <td><a href="#/irat/${d.id}">Megnyitás</a></td></tr>`,
    )
    .join("");
  main.innerHTML = `
    <div class="row-between"><h1>${scope === "dolgozoi" ? "Dolgozói iratok" : "Céges iratok"}</h1><a class="button primary auto" href="${base}?id=uj">Új irat</a></div>
    <p class="muted">${
      scope === "dolgozoi"
        ? "Csak te (ügyvezető vagy könyvelő-bérszámfejtő) és maga a dolgozó látja; az üzletvezető és a többi szerep nem. Megőrzési idő egyelőre nincs."
        : `A „műszakban bemutatható” iratot a műszakban lévő dolgozó is megnyithatja ellenőrzéskor; a többit csak vezető. Lejárat előtt ${r.leadDays} nappal emlékeztető megy.`
    }</p>
    <nav class="tabs"><a href="${base}" class="${archiv ? "" : "active"}">Érvényes</a><a href="${base}?archiv=1" class="${archiv ? "active" : ""}">Archivált</a></nav>
    <div id="docform"></div>
    ${r.items.length ? `<table class="log"><thead><tr><th>Irat</th><th>${scope === "dolgozoi" ? "Dolgozó" : "Hatóság"}</th><th>Érvényes</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted">Nincs irat.</p>`}`;
  if (editing) docForm(main.querySelector("#docform"), r, scope, editing.id ? editing : null, base, archiv);
}

function docForm(box, r, scope, d, base, archiv) {
  box.innerHTML = `
    <form id="df" class="card bo-form">
      <h2>${d ? "Irat módosítása" : "Új irat"}</h2>
      ${scope === "dolgozoi" ? `<label>Dolgozó<select name="ownerUserId" required><option value="">Válassz…</option>${r.people.map((p) => `<option value="${p.id}" ${d?.ownerUserId === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>` : ""}
      <label>Fajta<select name="kind" required>${Object.entries(r.kinds).map(([k, t]) => `<option value="${k}" ${d?.kind === k ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label>Megnevezés<input name="title" maxlength="160" value="${esc(d?.title || "")}" placeholder="ha üres, a fajta neve"></label>
      <label>Érvényesség vége<input type="date" name="validUntil" value="${esc(d?.validUntil || "")}"></label>
      ${
        scope === "ceges"
          ? `<label class="chk"><input type="checkbox" name="shiftVisible" ${d?.shiftVisible ? "checked" : ""}> Műszakban bemutatható (a műszakban lévő dolgozó is megnyithatja)</label>
             <fieldset><legend>Melyik hatóság listájához tartozik?</legend>${r.authorities.map((x) => `<label class="chk"><input type="checkbox" name="auth" value="${x.id}" ${d?.authorities.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`).join("")}</fieldset>`
          : ""
      }
      <label>Megjegyzés<textarea name="note" rows="2">${esc(d?.note || "")}</textarea></label>
      ${
        d?.files.length
          ? `<p><b>Fájlok</b></p><ul>${d.files.map((f) => `<li><a href="/api/docs/${d.id}/file/${f.id}" target="_blank" rel="noopener">${esc(f.name || "fájl")}</a> <label class="chk inline"><input type="checkbox" name="rm" value="${f.id}"> levétel</label></li>`).join("")}</ul>`
          : ""
      }
      <label>${d ? "További fájl" : "Az irat (kép vagy PDF)"}</label>
      <div id="dph"></div>
      <div class="inline-actions"><button class="primary" type="submit">Mentés</button><a class="button" href="${base}${archiv ? "?archiv=1" : ""}">Mégse</a>
        ${d ? `<button class="secondary" type="button" id="arch">${d.active ? "Archiválás" : "Visszaállítás"}</button><button class="secondary" type="button" id="acc">Hozzáférési napló</button>` : ""}</div>
      <p class="error" id="derr"></p>
      <div id="accbox"></div>
    </form>`;
  const f = box.querySelector("#df");
  const picker = photoPicker(box.querySelector("#dph"), { max: 6 });
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (picker.busy()) return (box.querySelector("#derr").textContent = "Várd meg, amíg a fájl feltöltődik.");
    const body = {
      kind: f.kind.value,
      title: f.title.value,
      validUntil: f.validUntil.value,
      note: f.note.value,
      ownerUserId: f.ownerUserId?.value,
      shiftVisible: !!f.shiftVisible?.checked,
      authorities: [...f.querySelectorAll("[name=auth]:checked")].map((x) => x.value),
      attachments: picker.ids(),
      removeFiles: [...f.querySelectorAll("[name=rm]:checked")].map((x) => x.value),
    };
    try {
      if (d) await api(`/api/docs/${d.id}`, { method: "PUT", body });
      else await api("/api/docs", { body });
      toast("Mentve.");
      go(base + (archiv ? "?archiv=1" : ""));
    } catch (ex) {
      box.querySelector("#derr").textContent = ex.message;
    }
  };
  box.querySelector("#arch")?.addEventListener("click", async () => {
    try {
      await api(`/api/docs/${d.id}/archive`, { body: { restore: !d.active } });
      toast(d.active ? "Archiválva." : "Visszaállítva.");
      go(base);
    } catch (ex) {
      box.querySelector("#derr").textContent = ex.message;
    }
  });
  box.querySelector("#acc")?.addEventListener("click", async () => {
    const l = await api(`/api/docs/${d.id}/access`);
    box.querySelector("#accbox").innerHTML = l.items.length
      ? `<table class="log"><thead><tr><th>Időpont</th><th>Ki</th><th>Mit tett</th></tr></thead><tbody>${l.items.map((x) => `<tr><td>${fmtDateTime(x.at)}</td><td>${esc(x.userName || "")}</td><td>${esc(x.actionLabel)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">Még senki nem nyitotta meg.</p>`;
  });
}

// ---------------- Backoffice: hatóságok és ellenőrzések ----------------

/** #/bo/hatosagok[?id=<ellenőrzés>|?lista=1] */
export async function pageAuthorities(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  if (q.get("id")) return renderInspection(q.get("id"), main);
  const edit = q.get("lista") === "1";
  if (!edit) {
    await renderInspectionList(main, "#/bo/hatosagok?id=");
    main.querySelector("h1").insertAdjacentHTML("afterend", `<p><a class="button auto" href="#/bo/hatosagok?lista=1">Hatóságok és listáik szerkesztése</a></p>`);
    return;
  }
  const d = await api("/api/authority?all=1");
  const kinds = { ...d.kinds.ceges, ...d.kinds.dolgozoi };
  const kindOpts = (sel) => `<option value="">– nincs irat –</option>${Object.entries(kinds).map(([k, t]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(t)}</option>`).join("")}`;
  main.innerHTML = `
    <div class="row-between"><h1>Hatóságok és listáik</h1><a class="button auto" href="#/bo/hatosagok">← Ellenőrzések</a></div>
    <p class="muted">Kiinduló vázlat: hatóságonként pontosítandó a könyvelővel, munkajogásszal és élelmiszerbiztonsági szakértővel. A tételhez irat fajta (a feltöltött ilyen iratok gombként jelennek meg) és az alkalmazás egy oldala (pl. #/m/haccp) rendelhető.</p>
    ${d.authorities
      .map(
        (a) => `<section class="card ${a.active ? "" : "muted"}" data-auth="${a.id}">
          <div class="row-between"><input class="au-name" value="${esc(a.name)}" data-aname="${a.id}"><label class="chk"><input type="checkbox" data-aact="${a.id}" ${a.active ? "checked" : ""}> aktív</label></div>
          <table class="log"><tbody>${a.items
            .map(
              (i) => `<tr data-item="${i.id}"><td><input name="text" value="${esc(i.text)}"></td><td><select name="docKind">${kindOpts(i.docKind)}</select></td><td><input name="link" value="${esc(i.link || "")}" placeholder="#/m/haccp"></td>
                <td><label class="chk"><input type="checkbox" name="active" ${i.active ? "checked" : ""}> aktív</label></td><td><button class="secondary" data-save="${i.id}">Mentés</button></td></tr>`,
            )
            .join("")}
            <tr data-new="${a.id}"><td><input name="text" placeholder="Új tétel: mit szoktak kérni"></td><td><select name="docKind">${kindOpts("")}</select></td><td><input name="link" placeholder="#/…"></td><td></td><td><button class="primary" data-add="${a.id}">Hozzáadás</button></td></tr>
          </tbody></table>
        </section>`,
      )
      .join("")}
    <form id="newauth" class="card bo-form"><h2>Új hatóság</h2><input name="name" placeholder="A hatóság neve"><button class="primary" type="submit">Felvétel</button></form>`;
  const reload = () => pageAuthorities(main, route);
  const val = (tr) => ({ text: tr.querySelector("[name=text]").value, docKind: tr.querySelector("[name=docKind]").value || null, link: tr.querySelector("[name=link]").value || null });
  for (const b of main.querySelectorAll("[data-save]"))
    b.onclick = async () => {
      const tr = b.closest("tr");
      try {
        await api(`/api/authority/items/${b.dataset.save}`, { method: "PUT", body: { ...val(tr), active: tr.querySelector("[name=active]").checked } });
        toast("Mentve.");
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  for (const b of main.querySelectorAll("[data-add]"))
    b.onclick = async () => {
      try {
        await api(`/api/authority/authorities/${b.dataset.add}/items`, { body: val(b.closest("tr")) });
        reload();
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  for (const i of main.querySelectorAll("[data-aname]"))
    i.onchange = async () => {
      try {
        await api(`/api/authority/authorities/${i.dataset.aname}`, { method: "PUT", body: { name: i.value } });
        toast("Átnevezve.");
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  for (const c of main.querySelectorAll("[data-aact]"))
    c.onchange = async () => {
      await api(`/api/authority/authorities/${c.dataset.aact}`, { method: "PUT", body: { active: c.checked } }).catch((e) => toast(e.message, "bad"));
      reload();
    };
  main.querySelector("#newauth").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/authority/authorities", { body: { name: e.target.name.value } });
      reload();
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
}
