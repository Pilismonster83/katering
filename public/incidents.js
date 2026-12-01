// Nem megfelelőségi és incidensjelentés a telefonon: rögzítés fényképpel, saját jelentések, kiegészítés.
import { $app, api, esc, fmtDateTime, toast } from "./lib.js";
import { state, go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

let META = null;
const meta = async () => (META ??= await api("/api/incidents/meta"));

function localInput(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fieldHtml(f, v) {
  const name = `f_${f.key}`;
  const show = f.showIf ? `data-show-key="f_${f.showIf.key}" data-show-val="${esc(String(f.showIf.value))}"` : "";
  if (f.type === "bool") return `<label class="chk" ${show}><input type="checkbox" name="${name}" ${v ? "checked" : ""}> ${esc(f.label)}</label>`;
  const req = f.required ? " (kötelező)" : "";
  if (f.type === "select")
    return `<div ${show}><label>${esc(f.label)}${req}</label><select name="${name}"><option value="">Válassz…</option>${Object.entries(f.options)
      .map(([k, t]) => `<option value="${k}" ${v === k ? "selected" : ""}>${esc(t)}</option>`)
      .join("")}</select></div>`;
  if (f.type === "textarea") return `<div ${show}><label>${esc(f.label)}${req}</label><textarea name="${name}" rows="2">${esc(v || "")}</textarea></div>`;
  return `<div ${show}><label>${esc(f.label)}${req}</label><input name="${name}" value="${esc(v || "")}"></div>`;
}

/** #/m/jelentes/uj?kind=…&subtype=… */
export async function renderNewIncident(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  const m = await meta().catch((e) => ($app.innerHTML = `<p class="error">${esc(e.message)}</p>`));
  if (!m?.kinds) return;
  const key = "jelentes-uj";
  let d = {};
  try {
    d = JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    /* */
  }
  let kind = q.get("kind") || d.kind || "nem_megfeleloseg";
  $app.innerHTML = `
    <h1 class="page-title">Jelentés</h1>
    <form id="jf">
      <section class="card">
        <div class="seg">${Object.entries(m.kinds)
          .map(([k, t]) => `<label><input type="radio" name="kind" value="${k}" ${k === kind ? "checked" : ""}><span>${k === "incidens" ? "Incidens" : "Nem megfelelőség"}</span></label>`)
          .join("")}</div>
        <p class="muted small" id="kind-hint"></p>
        <label>Mi történt?</label>
        <select name="subtype" required></select>
        <div id="extra"></div>
      </section>
      <section class="card">
        <label>Rövid leírás</label>
        <textarea name="description" rows="3" required>${esc(d.description || q.get("desc") || "")}</textarea>
        <label>Hol? (helyiség, berendezés)</label>
        <input name="location" value="${esc(d.location || "")}">
        <label>Mikor?</label>
        <input type="datetime-local" name="occurredAt" value="${localInput()}">
        <label>Tanúk, érintettek</label>
        <input name="witnesses" value="${esc(d.witnesses || "")}">
        <label>Azonnali intézkedés</label>
        <textarea name="immediateAction" rows="2">${esc(d.immediateAction || "")}</textarea>
        <div id="dmg"><label>Becsült kár (Ft, ha tudható)</label><input name="damageEstimate" inputmode="numeric" value="${esc(d.damageEstimate || "")}"></div>
      </section>
      <section class="card"><h2>Fényképek, dokumentumok</h2><div id="ph"></div></section>
      <button class="primary big" type="submit">Jelentés beküldése</button>
      <p class="muted small">A vezető azonnal látja. A szöveget a telefon megőrzi, amíg be nem küldöd; a csatolmányokhoz internet kell.</p>
      <p class="error" id="jerr"></p>
    </form>
    <a href="#/">← Vissza</a>`;
  const form = document.getElementById("jf");
  const photos = photoPicker(document.getElementById("ph"));
  const drawKind = () => {
    kind = form.kind.value;
    const subs = m.subtypes[kind];
    const want = q.get("subtype") || d.subtype;
    form.subtype.innerHTML = `<option value="">Válassz…</option>` + Object.entries(subs).map(([k, t]) => `<option value="${k}" ${k === want ? "selected" : ""}>${esc(t)}</option>`).join("");
    document.getElementById("kind-hint").textContent =
      kind === "incidens" ? "Baleset, szomszéd vagy vendég panasza, rendőrségi kiszállás." : "Valami eltört, elromlott, hiányzik vagy nem tiszta.";
    document.getElementById("dmg").hidden = kind !== "nem_megfeleloseg";
    drawExtra();
  };
  const drawExtra = () => {
    const defs = m.fields[`${kind}:${form.subtype.value}`] || [];
    const box = document.getElementById("extra");
    box.innerHTML = defs.map((f) => fieldHtml(f, d.fields?.[f.key])).join("");
    const sync = () => {
      for (const el of box.querySelectorAll("[data-show-key]")) {
        const ctl = form[el.dataset.showKey];
        el.hidden = !(ctl && String(ctl.type === "checkbox" ? ctl.checked : ctl.value) === el.dataset.showVal);
      }
    };
    box.onchange = sync;
    sync();
  };
  for (const r of form.querySelectorAll("input[name=kind]")) r.onchange = () => ((d.subtype = ""), drawKind());
  form.subtype.onchange = drawExtra;
  drawKind();

  const read = () => {
    const defs = m.fields[`${kind}:${form.subtype.value}`] || [];
    const fields = {};
    for (const f of defs) {
      const el = form[`f_${f.key}`];
      if (!el) continue;
      fields[f.key] = f.type === "bool" ? el.checked : el.value;
    }
    return {
      kind,
      subtype: form.subtype.value,
      description: form.description.value,
      location: form.location.value,
      witnesses: form.witnesses.value,
      immediateAction: form.immediateAction.value,
      damageEstimate: kind === "nem_megfeleloseg" ? form.damageEstimate.value : "",
      fields,
    };
  };
  form.oninput = () => {
    try {
      localStorage.setItem(key, JSON.stringify(read()));
    } catch {
      /* */
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (photos.busy()) return toast("Várd meg, amíg a fénykép feltöltődik.", "warn");
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const body = { ...read(), occurredAt: new Date(form.occurredAt.value).toISOString(), attachmentIds: photos.ids() };
      const r = await api("/api/incidents", { body });
      try {
        localStorage.removeItem(key);
      } catch {
        /* */
      }
      toast(r.notify === "elkuldve" ? "Jelentés beküldve; az ügyvezető e-mailt kapott." : "Jelentés beküldve; a vezető látja.");
      go(`#/m/jelentes/${r.id}`);
    } catch (ex) {
      btn.disabled = false;
      document.getElementById("jerr").textContent = ex.message;
    }
  };
}

export async function renderIncidentsMobile() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let list;
  try {
    list = await api("/api/incidents");
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $app.innerHTML = `
    <div class="row-between"><h1 class="page-title">${state.me.isLeader ? "Jelentések" : "Jelentéseim"}</h1><a class="button auto" href="#/m/jelentes/uj">+ Új jelentés</a></div>
    ${list.length ? "" : `<p class="muted">Még nincs jelentés.</p>`}
    <div class="task-list">${list
      .map(
        (r) => `<a class="task-row ${r.status === "nyitott" ? "esedekes" : "kesz"}" href="#/m/jelentes/${r.id}">
          <span class="task-main"><b>${esc(r.label)}</b><br><span class="muted small">${fmtDateTime(r.occurred_at)}${r.location ? " · " + esc(r.location) : ""}</span></span>
          <span class="pill ${r.status === "nyitott" ? "esedekes" : "kesz"}">${r.status === "nyitott" ? "nyitott" : "lezárva"}</span></a>`,
      )
      .join("")}</div>
    <a href="#/">← Vissza</a>`;
}

export async function renderIncidentMobile(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let v;
  try {
    v = await api(`/api/incidents/${id}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/">← Vissza</a>`;
    return;
  }
  $app.innerHTML = `
    <h1 class="page-title">${esc(v.label)}</h1>
    <p><span class="pill ${v.status === "nyitott" ? "esedekes" : "kesz"}">${v.status === "nyitott" ? "nyitott – a vezető kivizsgálja" : "lezárva"}</span></p>
    <section class="card">
      <p class="muted small">${fmtDateTime(v.occurredAt)}${v.backdated ? ` · utólag rögzítve (${fmtDateTime(v.createdAt)})` : ""} · ${esc(v.createdBy.name)}</p>
      ${v.location ? `<p><span class="muted">Hol:</span> ${esc(v.location)}</p>` : ""}
      <p>${esc(v.description)}</p>
      ${v.fieldList.map((f) => `<p><span class="muted">${esc(f.label)}:</span> ${esc(f.value)}</p>`).join("")}
      ${v.witnesses ? `<p><span class="muted">Tanúk:</span> ${esc(v.witnesses)}</p>` : ""}
      ${v.immediateAction ? `<p><span class="muted">Azonnali intézkedés:</span> ${esc(v.immediateAction)}</p>` : ""}
      ${photoStrip(v.photos)}
    </section>
    ${
      v.cause || v.measure
        ? `<section class="card"><h2>Kivizsgálás</h2>${v.cause ? `<p><span class="muted">Ok:</span> ${esc(v.cause)}</p>` : ""}${v.measure ? `<p><span class="muted">Intézkedés:</span> ${esc(v.measure)}</p>` : ""}${
            v.responsible ? `<p><span class="muted">Felelős:</span> ${esc(v.responsible.name)}${v.dueDate ? `, ${esc(v.dueDate)}` : ""}</p>` : ""
          }</section>`
        : ""
    }
    <section class="card">
      <h2>Kiegészítések</h2>
      ${v.additions.map((x) => `<p><b>${esc(x.author)}</b> <span class="muted small">${fmtDateTime(x.created_at)}</span><br>${esc(x.text)}</p>${photoStrip(x.photos)}`).join("") || `<p class="muted">Nincs.</p>`}
      <form id="af"><textarea name="text" rows="2" placeholder="Kiegészítés (pl. utólag kiderült…)"></textarea><div id="aph"></div><button class="secondary" type="submit">Kiegészítés hozzáadása</button></form>
    </section>
    <a href="#/m/jelentesek">← Jelentések</a>`;
  const ph = photoPicker(document.getElementById("aph"));
  document.getElementById("af").onsubmit = async (e) => {
    e.preventDefault();
    if (ph.busy()) return toast("Várd meg, amíg a fénykép feltöltődik.", "warn");
    try {
      await api(`/api/incidents/${id}/additions`, { body: { text: e.target.text.value, attachmentIds: ph.ids() } });
      renderIncidentMobile(id);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
}
