// A többi HACCP-napló a telefonon (5. ütem): naplóválasztó, űrlapok, folyamatban lévő tételek időzítővel,
// utólagos lépés (lehűtés 2 órás mérése, maradék sorsa, minta megsemmisítése) és javítás.
import { $app, api, enqueue, esc, fmtDate, fmtDateTime, fmtTime, toast, uuid } from "./lib.js";
import { go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";
import { whatIfButton, bindWhatIf } from "./knowledge.js";

let META = null;
const meta = async (fresh = false) => (fresh || !META ? (META = await api("/api/haccp/meta")) : META);
const defOf = (m, kind) => m.defs.find((d) => d.kind === kind);

const STATUS_TEXT = { megfelelo: "Megfelelő", elteres: "Eltérés", selejt: "Selejt" };
const KIND_ICON = {
  hokezeles: "🔥",
  lehutes: "❄️",
  halatvetel: "🐟",
  halbontas: "🔪",
  sushirizs: "🍙",
  fagyasztas: "🧊",
  olajcsere: "🛢️",
  etelminta: "🥣",
  homero: "🌡️",
  aruatvetel: "📦",
};

function localInput(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const useByText = (s) => (!s ? "" : s.length === 10 ? fmtDate(s + "T12:00:00Z") : sameDay(s) ? fmtTime(s) : fmtDateTime(s));
const sameDay = (iso) => new Date(iso).toDateString() === new Date().toDateString();

/** Mit mutasson a folyamatban lévő tételnél (időzítő szövege). */
export function dueText(e) {
  const over = e.dueAt && Date.parse(e.dueAt) < Date.now();
  const t = e.dueAt ? (sameDay(e.dueAt) ? fmtTime(e.dueAt) : fmtDateTime(e.dueAt)) : "";
  const map = {
    "lehutes:meres": over ? `2 órás mérés KÉSIK (${t})` : `2 órás mérés: ${t}`,
    "hokezeles:ujrameres": over ? `Újramérés KÉSIK (${t})` : `Újramérés: ${t}`,
    "sushirizs:lejarat": over ? `Letelt a 3 óra (${t}) – a maradék kuka` : `Felhasználható ${t}-ig`,
    "halbontas:lejarat": over ? `Letelt a 24 óra (${t}) – nyersen már nem adható` : `Nyersen ${t}-ig`,
    "etelminta:megsemmisites": over ? `Megsemmisíthető (${t} óta)` : `Megőrzés ${t}-ig`,
  };
  return { text: map[`${e.kind}:${e.dueKind}`] || t, over };
}

/** Kártya a Mai teendőim képernyőre: folyamatban lévő tételek és a havi hőmérő-ellenőrzés. */
export function haccpCard(open) {
  if (!open || !open.canRecord?.length) return "";
  const rows = open.items
    .map((e) => {
      const d = dueText(e);
      return `<a class="hc-row ${d.over ? "over" : ""}" href="#/m/haccp/${e.id}"><span class="hc-ic">${KIND_ICON[e.kind]}</span><span><b>${esc(e.title)}</b> <span class="muted small">${esc(e.kindTitle.split(",")[0])}</span><br><span class="${d.over ? "error" : "muted"} small">${esc(d.text)}</span></span></a>`;
    })
    .join("");
  const th = open.canRecord.includes("homero") && open.thermometer.due;
  return `
    <section class="card" id="haccp">
      <div class="row-between"><h2>HACCP-naplók</h2><a href="#/m/haccp" class="small">Összes napló →</a></div>
      ${rows ? `<div class="hc-list">${rows}</div>` : `<p class="muted small">Nincs folyamatban lévő tétel.</p>`}
      ${th ? `<p class="small"><a href="#/m/haccp/uj/homero">Esedékes a havi hőmérő-ellenőrzés${open.thermometer.days !== null ? ` (utoljára ${open.thermometer.days} napja)` : ""} →</a></p>` : ""}
      <div class="hc-quick">${["hokezeles", "lehutes", "sushirizs", "halbontas"]
        .filter((k) => open.canRecord.includes(k))
        .map((k) => `<a class="button" href="#/m/haccp/uj/${k}">${KIND_ICON[k]} ${esc({ hokezeles: "Hőkezelés", lehutes: "Lehűtés", sushirizs: "Sushi-rizs", halbontas: "Hal felbontása" }[k])}</a>`)
        .join("")}</div>
    </section>`;
}

/** #/m/haccp – naplóválasztó, folyamatban lévők, legutóbbi bejegyzések. */
export async function renderHaccpHome() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, open, recent;
  try {
    [m, open, recent] = await Promise.all([meta(true), api("/api/haccp/open"), api("/api/haccp")]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const can = new Set(m.canRecord);
  $app.innerHTML = `
    <h1 class="page-title">HACCP-naplók</h1>
    ${can.size ? "" : `<section class="card"><p class="muted">A naplókat műszakban rögzítheted. Kezdd el a műszakot a <a href="#/">Mai teendőim</a> képernyőn.</p></section>`}
    ${open.items.length ? haccpCard(open).replace(/<div class="hc-quick">[\s\S]*?<\/div>/, "").replace("Összes napló →", "") : ""}
    <section class="card">
      <h2>Új bejegyzés</h2>
      <div class="hc-tiles">${m.defs
        .map((d) =>
          can.has(d.kind)
            ? `<a class="hc-tile" href="#/m/haccp/uj/${d.kind}"><span class="hc-ic">${KIND_ICON[d.kind]}</span><b>${esc(d.title)}</b><span class="muted small">${esc(d.form)}</span></a>`
            : "",
        )
        .join("")}</div>
    </section>
    <section class="card">
      <h2>Az elmúlt 7 nap</h2>
      ${recent.length ? `<div class="hc-list">${recent.slice(0, 60).map(entryRow).join("")}</div>` : `<p class="muted">Még nincs bejegyzés.</p>`}
    </section>
    <a href="#/">← Vissza</a>`;
}

function entryRow(e) {
  return `<a class="hc-row" href="#/m/haccp/${e.id}"><span class="hc-ic">${KIND_ICON[e.kind]}</span>
    <span class="grow"><b>${esc(e.title)}</b> <span class="muted small">${esc(e.kindTitle.split(",")[0])}</span><br>
    <span class="muted small">${fmtDateTime(e.occurredAt)}${e.userName ? ` · ${esc(e.userName)}` : ""}${e.correctedById ? " · javítva" : ""}${e.correctsId ? " · javítás" : ""}</span></span>
    <span class="pill ${e.status}">${STATUS_TEXT[e.status]}</span></a>`;
}

function fieldHtml(f, v, opts) {
  const name = `f_${f.key}`;
  const show = f.showIf ? `data-show-key="f_${f.showIf.key}" data-show-val="${esc(String(f.showIf.value))}" ${f.showIf.not ? "data-show-not" : ""}` : "";
  const req = f.required ? "" : ` <span class="muted small">(nem kötelező)</span>`;
  const hint = f.hint ? `<span class="muted small">${esc(f.hint)}</span>` : "";
  if (f.type === "photos") return `<div ${show} data-photos="${f.key}"><label>${esc(f.label)}${req}</label><div class="ph"></div></div>`;
  if (f.type === "bool") {
    const checked = v === undefined ? f.default === true : !!v;
    return `<label class="chk" ${show}><input type="checkbox" name="${name}" ${checked ? "checked" : ""}> ${esc(f.label)}</label>`;
  }
  const lab = `<label for="${name}">${esc(f.label)}${f.unit ? ` (${esc(f.unit)})` : ""}${req}</label>`;
  if (f.type === "select") {
    const entries = Object.entries(f.options);
    if (entries.length <= 3 && entries.every(([, t]) => t.length <= 14))
      return `<div ${show}>${lab}<div class="seg">${entries
        .map(([k, t]) => `<label><input type="radio" name="${name}" value="${k}" ${v === k ? "checked" : ""}><span>${esc(t)}</span></label>`)
        .join("")}</div>${hint}</div>`;
    return `<div ${show}>${lab}<select id="${name}" name="${name}"><option value="">Válassz…</option>${entries
      .map(([k, t]) => `<option value="${k}" ${v === k ? "selected" : ""}>${esc(t)}</option>`)
      .join("")}</select>${hint}</div>`;
  }
  if (f.type === "freezer")
    return `<div ${show}>${lab}<select id="${name}" name="${name}"><option value="">Válassz…</option>${opts.freezers
      .map((x) => `<option value="${esc(x.label.split(" · ")[0])}" ${v === x.label.split(" · ")[0] ? "selected" : ""}>${esc(x.label)}</option>`)
      .join("")}</select></div>`;
  if (f.type === "fish")
    return `<div ${show}>${lab}<select id="${name}" name="${name}"><option value="">Nincs a listában</option>${opts.fish
      .map(
        (x) =>
          `<option value="${x.id}" ${v === x.id ? "selected" : ""}>${esc(x.title)} · ${fmtDate(x.occurredAt)}${x.beszallito ? " · " + esc(x.beszallito) : ""}${x.rawOk === false ? " · NYERSEN NEM" : ""}</option>`,
      )
      .join("")}</select>${hint}</div>`;
  if (f.type === "textarea") return `<div ${show}>${lab}<textarea id="${name}" name="${name}" rows="2">${esc(v || "")}</textarea></div>`;
  if (f.type === "number")
    return `<div ${show}>${lab}<input id="${name}" name="${name}" inputmode="decimal" value="${v === undefined || v === null ? "" : esc(String(v).replace(".", ","))}" ${f.key === "mert_c" ? `class="big-num"` : ""}>${hint}</div>`;
  if (f.type === "datetime") return `<div ${show}>${lab}<input type="datetime-local" id="${name}" name="${name}" value="${v ? localInput(new Date(v)) : ""}">${hint}</div>`;
  if (f.type === "date") return `<div ${show}>${lab}<input type="date" id="${name}" name="${name}" value="${esc(v || "")}">${hint}</div>`;
  return `<div ${show}>${lab}<input id="${name}" name="${name}" value="${esc(v || "")}" autocomplete="off">${hint}</div>`;
}

function readFields(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === "photos") continue;
    const el = form.elements[`f_${f.key}`];
    if (!el) continue;
    if (f.type === "bool") out[f.key] = el.checked;
    else if (f.type === "datetime") out[f.key] = el.value ? new Date(el.value).toISOString() : "";
    else out[f.key] = el.value;
  }
  return out;
}

function bindShowIf(form) {
  const sync = () => {
    for (const el of form.querySelectorAll("[data-show-key]")) {
      const ctl = form.elements[el.dataset.showKey];
      const val = ctl ? String(ctl.type === "checkbox" ? ctl.checked : ctl.value) : "";
      const eq = val === el.dataset.showVal;
      el.hidden = el.hasAttribute("data-show-not") ? eq || val === "" : !eq;
    }
  };
  form.addEventListener("change", sync);
  sync();
}

function resultBox(r) {
  const lines = [...(r.problems || []).map((p) => `<li>${esc(p)}</li>`)];
  return `${lines.length ? `<ul class="hc-problems">${lines.join("")}</ul>` : ""}${r.guidance ? `<p class="hc-guide"><b>Teendő:</b> ${esc(r.guidance)}</p>` : ""}`;
}

/** #/m/haccp/uj/<kind>[?parent=<id>&etel=…] és javítás: #/m/haccp/javit/<id> */
export async function renderHaccpForm(route) {
  const [path, qs] = route.split("?");
  const q = new URLSearchParams(qs || "");
  const correcting = path.startsWith("#/m/haccp/javit/") ? path.split("/").pop() : null;
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, opts, orig = null;
  try {
    [m, opts] = await Promise.all([meta(), api("/api/haccp/options")]);
    if (correcting) orig = await api(`/api/haccp/${correcting}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const kind = orig ? orig.kind : path.split("/").pop();
  const def = defOf(m, kind);
  if (!def) return ($app.innerHTML = `<p class="error">Ismeretlen napló.</p>`);
  const draftKey = `haccp-uj-${kind}`;
  let d = orig ? { ...orig.data } : {};
  if (!orig) {
    try {
      d = JSON.parse(localStorage.getItem(draftKey) || "{}");
    } catch {
      /* */
    }
    for (const [k, v] of q) if (k !== "parent") d[k] = v;
  }
  const parent = q.get("parent");
  $app.innerHTML = `
    <h1 class="page-title">${KIND_ICON[kind]} ${esc(def.title)}</h1>
    ${orig ? `<p class="muted">Javítás – az eredeti bejegyzés (${fmtDateTime(orig.occurredAt)}) látható marad.</p>` : ""}
    <p class="hc-rule">${esc(def.rule)} <span class="muted small">(${esc(def.form)})</span></p>
    <div class="kb-whatif-row">${whatIfButton(kind)}</div>
    <form id="hf" class="card" novalidate>
      ${def.fields.map((f) => fieldHtml(f, d[f.key], opts)).join("")}
      ${orig ? "" : `<label for="occ">${esc(def.timeLabel)}</label><input type="datetime-local" id="occ" name="occurredAt" value="${localInput()}"><span class="muted small">Ha most történt, hagyd így. Utólag 48 órán belül rögzíthető.</span>`}
      ${orig ? `<label for="reason">Miért javítod? (kötelező)</label><textarea id="reason" name="reason" rows="2" required></textarea>` : ""}
      <div id="res"></div>
      <div id="actbox" hidden><label for="act">Mit tettél? (kötelező)</label><textarea id="act" name="actionTaken" rows="2"></textarea></div>
      <button class="primary big" type="submit">${orig ? "Javítás mentése" : "Rögzítés"}</button>
      <p class="error" id="herr"></p>
    </form>
    <a href="${orig ? `#/m/haccp/${orig.id}` : "#/m/haccp"}">← Vissza</a>`;
  const form = document.getElementById("hf");
  bindWhatIf($app);
  bindShowIf(form);
  const phBox = form.querySelector("[data-photos] .ph");
  const photos = phBox ? photoPicker(phBox, { max: 4 }) : null;
  // Hal felbontásánál a tétel kiválasztása kitölti a hal nevét.
  const tetel = form.elements.f_tetel;
  if (tetel)
    tetel.onchange = () => {
      const f = opts.fish.find((x) => x.id === tetel.value);
      if (f) {
        form.elements.f_hal.value = f.title;
        const want = f.allapot === "fagyasztott" ? "felengedes" : "felbontas";
        const r = form.querySelector(`input[name=f_esemeny][value=${want}]`);
        if (r) r.checked = true;
        if (f.rawOk === false) toast("Ez a tétel nyersen nem adható: csak átsütve használható.", "warn");
      }
    };
  form.oninput = () => {
    if (orig) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(readFields(form, def.fields)));
    } catch {
      /* */
    }
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (photos?.busy()) return toast("Várd meg, amíg a fénykép feltöltődik.", "warn");
    const btn = form.querySelector("button[type=submit]");
    const err = document.getElementById("herr");
    err.textContent = "";
    btn.disabled = true;
    const body = {
      kind,
      data: readFields(form, def.fields),
      actionTaken: form.actionTaken.value,
      attachmentIds: photos ? photos.ids() : [],
      clientId: uuid(),
    };
    if (parent) body.parentId = parent;
    try {
      let r;
      if (orig) r = await api(`/api/haccp/${orig.id}/correct`, { body: { ...body, reason: form.reason.value } });
      else {
        body.occurredAt = form.occurredAt.value ? new Date(form.occurredAt.value).toISOString() : undefined;
        try {
          r = await api("/api/haccp", { body });
        } catch (e) {
          // Nincs kapcsolat: a telefon tárolja és később elküldi (fénykép nélkül; a fényképhez internet kell).
          if ((e.status === 0 || e.status >= 500) && !body.attachmentIds.length) {
            enqueue("/api/haccp", { ...body, occurredAt: body.occurredAt || new Date().toISOString() });
            r = { queued: true };
          } else throw e;
        }
      }
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* */
      }
      if (r.queued) {
        toast("Nincs kapcsolat: a bejegyzést a telefon tárolja, és elküldi, amint lehet.", "warn");
        return go("#/");
      }
      if (r.status !== "megfelelo") toast("Rögzítve. Eltérést nyitottunk, a vezető értesítést kapott.", "warn");
      else toast(r.notice || "Rögzítve.");
      go(`#/m/haccp/${r.id}`);
    } catch (e) {
      btn.disabled = false;
      if (e.data?.needsAction) {
        document.getElementById("res").innerHTML = `<div class="hc-alert">${resultBox(e.data)}</div>`;
        document.getElementById("actbox").hidden = false;
        form.actionTaken.focus();
        err.textContent = e.message;
      } else err.textContent = e.message;
    }
  };
}

/** Egy bejegyzés részletei (a telefonon és a backoffice-ban is). */
export function entryHtml(e, { backoffice = false } = {}) {
  const kv = (label, value) => `<div class="hc-kv"><span class="muted">${esc(label)}</span><b>${value}</b></div>`;
  const due = e.pending ? dueText(e) : null;
  return `
    <div class="row-between"><span class="pill ${e.status}">${STATUS_TEXT[e.status]}</span><span class="muted small">${esc(e.form)}</span></div>
    ${e.correctedById ? `<p class="hc-alert">Ezt a bejegyzést javították. <a href="${backoffice ? `#/bo/haccp?id=${e.correctedById}` : `#/m/haccp/${e.correctedById}`}">A javítás →</a></p>` : ""}
    ${e.correctsId ? `<p class="muted small">Javítás. Indoklás: ${esc(e.correctionReason)} · <a href="${backoffice ? `#/bo/haccp?id=${e.correctsId}` : `#/m/haccp/${e.correctsId}`}">az eredeti</a></p>` : ""}
    ${e.kind === "halatvetel" && e.rawOk !== null ? `<p class="hc-raw ${e.rawOk ? "ok" : "bad"}">${e.rawOk ? "Nyersen adható" : "NYERSEN NEM ADHATÓ – csak átsütve (≥ 75 °C) vagy visszaküldjük"}</p>` : ""}
    ${due ? `<p class="hc-due ${due.over ? "over" : ""}">${esc(due.text)}</p>` : ""}
    <div class="hc-kvs">
      ${kv("Időpont", `${fmtDateTime(e.occurredAt)}${e.late ? ` <span class="muted small">(utólag rögzítve: ${fmtDateTime(e.recordedAt)})</span>` : ""}`)}
      ${e.fields.map((f) => kv(f.label, esc(f.value))).join("")}
      ${e.useBy && !e.pending ? kv(e.kind === "etelminta" ? "Megőrzés eddig" : e.kind === "fagyasztas" || e.kind === "halatvetel" ? "Lejárat" : "Felhasználható eddig", esc(useByText(e.useBy))) : ""}
      ${kv("Rögzítette", esc(e.userName || "–"))}
    </div>
    ${e.problems.length ? `<ul class="hc-problems">${e.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
    ${e.actionTaken ? `<p><span class="muted">Intézkedés:</span> ${esc(e.actionTaken)}</p>` : ""}
    ${e.attachments.length ? photoStrip(e.attachments) : ""}
    ${
      e.followupAt
        ? `<div class="hc-follow"><h3>${e.followup?.ujrameres ? "Újramérve" : "Utólagos lépés"}</h3>
            ${e.followup?.ujrameres ? `<p><a href="${backoffice ? `#/bo/haccp?id=${e.followup.ujrameres}` : `#/m/haccp/${e.followup.ujrameres}`}">Az új mérés →</a></p>` : ""}
            <div class="hc-kvs">${e.followupFields.map((f) => kv(f.label, esc(f.value))).join("")}${kv("Rögzítette", `${esc(e.followupByName || "–")}, ${fmtDateTime(e.followupAt)}`)}</div>
            ${e.followup?.intezkedes ? `<p><span class="muted">Intézkedés:</span> ${esc(e.followup.intezkedes)}</p>` : ""}</div>`
        : ""
    }
    ${e.deviationId ? `<p><a href="${backoffice ? "#/bo/elteresek?status=mind" : "#/m/elteresek"}">Eltérés nyílt erről →</a></p>` : ""}`;
}

/** #/m/haccp/<id> – részletek, utólagos lépés, javítás. */
export async function renderHaccpEntry(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let e, m;
  try {
    [e, m] = await Promise.all([api(`/api/haccp/${id}`), meta()]);
  } catch (ex) {
    $app.innerHTML = `<p class="error">${esc(ex.message)}</p>`;
    return;
  }
  const def = defOf(m, e.kind);
  const fu = e.canFollowup ? def.followup : null;
  const remeasure = e.canFollowup && e.kind === "hokezeles";
  const now = new Date();
  $app.innerHTML = `
    <h1 class="page-title">${KIND_ICON[e.kind]} ${esc(e.title)}</h1>
    <p class="muted">${esc(e.kindTitle)}</p>
    <section class="card">${entryHtml(e)}</section>
    ${
      remeasure
        ? `<section class="card"><h2>Melegen tartás</h2><p class="muted small">Óránként mérd újra. Ha elfogyott vagy kidobtad, zárd le.</p>
            <a class="button primary" href="#/m/haccp/uj/hokezeles?parent=${e.id}&etel=${encodeURIComponent(e.data.etel || "")}&muvelet=melegen_tartas">Újramérés</a></section>`
        : ""
    }
    ${
      fu
        ? `<form id="ff" class="card" novalidate><h2>${esc(fu.title)}</h2>
            ${fu.fields.map((f) => fieldHtml(f, f.type === "datetime" ? now.toISOString() : undefined, { freezers: [], fish: [] })).join("")}
            <div id="fres"></div>
            <div id="factbox" hidden><label for="fact">Mit tettél? (kötelező)</label><textarea id="fact" name="actionTaken" rows="2"></textarea></div>
            <button class="primary big" type="submit">${esc(fu.button)}</button>
            <p class="error" id="ferr"></p></form>`
        : ""
    }
    ${e.status === "selejt" || e.followup?.sors === "selejt" || e.followup?.vege === "selejt" ? `<a class="button" href="#/m/selejt/uj${e.deviationId ? `?dev=${e.deviationId}` : ""}">Selejtezési jegyzőkönyv</a>` : ""}
    ${!e.correctedById ? `<a class="button" href="#/m/haccp/javit/${e.id}">Javítás</a>` : ""}
    <a href="#/m/haccp">← HACCP-naplók</a>`;
  const form = document.getElementById("ff");
  if (!form) return;
  bindShowIf(form);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const r = await api(`/api/haccp/${e.id}/followup`, { body: { data: readFields(form, fu.fields), actionTaken: form.actionTaken.value } });
      toast(r.status === "megfelelo" ? "Rögzítve." : "Rögzítve. Eltérést nyitottunk, a vezető értesítést kapott.", r.status === "megfelelo" ? "ok" : "warn");
      renderHaccpEntry(e.id);
    } catch (ex) {
      btn.disabled = false;
      if (ex.data?.needsAction) {
        document.getElementById("fres").innerHTML = `<div class="hc-alert">${resultBox(ex.data)}</div>`;
        document.getElementById("factbox").hidden = false;
        form.actionTaken.focus();
      }
      document.getElementById("ferr").textContent = ex.message;
    }
  };
}

