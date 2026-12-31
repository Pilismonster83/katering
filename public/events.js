// Rendezvény és kitelepülés (8. ütem): lista, adatlap, szakaszos listák felelőssel és határidővel, leltárív,
// HACCP-teendők az ételekből, helyszínrajz, lezárás tapasztalatokkal, tanulság a sablonba; sablonszerkesztő (admin).
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { go, state } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

let META = null;
const meta = async (fresh = false) => (fresh || !META ? (META = await api("/api/events/meta")) : META);
const huf = (n) => (n === null || n === undefined ? "–" : `${Math.round(n).toLocaleString("hu-HU")} Ft`);
const num = (n) => (n === null || n === undefined ? "" : String(n).replace(".", ","));
const dayLabel = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("hu-HU", { month: "long", day: "numeric", weekday: "short" }) : "");
const STATUS = { tervezes: ["folyamatban", "var"], lezart: ["lezárva", "ok"], lemondva: ["elmaradt", "bad"] };
const peopleOpts = (m, sel, empty = "—") => `<option value="">${empty}</option>${m.people.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("")}`;

// ---------------- Mai teendőim kártya ----------------

/** Külön kártya a Mai teendőim képernyőn: a rendezvény és a kitelepülés két külön belépővel, alatta a rám eső teendők. */
export function eventsCard(mine) {
  const items = mine?.items || [];
  return `<section class="card" id="evcard">
    <h2>Rendezvények és kitelepülések</h2>
    <div class="ev-entry"><a class="button" href="#/rendezvenyek?fajta=rendezveny">Rendezvények</a><a class="button" href="#/rendezvenyek?fajta=kitelepules">Kitelepülések</a></div>
    ${
      items.length
        ? `<p class="muted small">Rám eső teendők:</p><div class="hc-list">${items
            .slice(0, 6)
            .map(
              (i) => `<a class="hc-row ${i.late ? "over" : ""}" href="#/rendezveny/${i.eventId}"><span class="grow"><b>${esc(i.text)}</b><br>
          <span class="muted small">${esc(i.eventName)} · ${esc(dayLabel(i.eventDay))}${i.dueDay ? ` · határidő: ${i.late ? `<span class="error">${esc(i.dueDay)}</span>` : esc(i.dueDay)}` : ""}</span></span><span class="muted">›</span></a>`,
            )
            .join("")}</div>
    ${items.length > 6 ? `<p class="muted small">és még ${items.length - 6} tétel</p>` : ""}`
        : `<p class="muted small">Most nincs rád eső rendezvény-teendő.</p>`
    }
  </section>`;
}

// ---------------- Lista ----------------

/** #/rendezvenyek[?regi=1] – a backoffice is ezt mutatja a saját keretében. */
export async function renderEventList(route, target = $app) {
  const qs = new URLSearchParams((route || "").split("?")[1] || "");
  const past = qs.get("regi") === "1";
  const kind = ["rendezveny", "kitelepules"].includes(qs.get("fajta")) ? qs.get("fajta") : "";
  target.innerHTML = `<p class="muted">Betöltés…</p>`;
  const [m, r] = await Promise.all([meta(true), api(`/api/events${past ? "?past=1" : ""}`)]);
  const base = target === $app ? "#/rendezvenyek" : "#/bo/rendezvenyek";
  const link = (o) => {
    const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v));
    return p.toString() ? `${base}?${p}` : base;
  };
  const items = kind ? r.items.filter((e) => e.kind === kind) : r.items;
  target.innerHTML = `
    <div class="row-between"><h1 class="page-title">${kind === "kitelepules" ? "Kitelepülések" : kind === "rendezveny" ? "Rendezvények" : "Rendezvények és kitelepülések"}</h1>${m.canManage ? `<button class="primary auto" id="new">${kind === "kitelepules" ? "Új kitelepülés" : kind === "rendezveny" ? "Új rendezvény" : "Új rendezvény vagy kitelepülés"}</button>` : ""}</div>
    <div id="newbox"></div>
    <nav class="tabs">${[["", "Mind"], ["rendezveny", "Rendezvények"], ["kitelepules", "Kitelepülések"]]
      .map(([k, t]) => `<a href="${link({ fajta: k, regi: past ? "1" : "" })}" class="${kind === k ? "active" : ""}">${t}</a>`)
      .join("")}</nav>
    <nav class="tabs sub"><a href="${link({ fajta: kind, regi: "" })}" class="${past ? "" : "active"}">Közelgő</a><a href="${link({ fajta: kind, regi: "1" })}" class="${past ? "active" : ""}">Összes</a></nav>
    ${
      items.length
        ? `<div class="hc-list">${items
            .map(
              (e) => `<a class="hc-row ${e.progress.late ? "over" : ""}" href="#/rendezveny/${e.id}">
                <span class="ev-date"><b>${esc(e.day.slice(8))}</b><span>${esc(new Date(e.day + "T12:00:00").toLocaleDateString("hu-HU", { month: "short" }))}</span></span>
                <span class="grow"><b>${esc(e.name)}</b> <span class="pill ${e.kind === "kitelepules" ? "kb-special" : ""}">${esc(e.kindLabel)}</span><br>
                <span class="muted small">${esc([e.startTime, e.location, e.headcount ? `${e.headcount} fő` : null, e.ownerName ? `felelős: ${e.ownerName}` : null].filter(Boolean).join(" · "))}</span><br>
                <span class="small">${e.progress.done}/${e.progress.all} kész${e.progress.late ? ` · <span class="error">${e.progress.late} lejárt</span>` : ""}</span></span>
                <span class="pill ${STATUS[e.status][1]}">${STATUS[e.status][0]}</span></a>`,
            )
            .join("")}</div>`
        : `<p class="muted">${past ? "Még nincs ilyen." : "Nincs közelgő."}${m.canManage ? " Az „Új” gombbal veheted fel." : ""}</p>`
    }`;
  const nb = target.querySelector("#new");
  if (nb) nb.onclick = () => newForm(target.querySelector("#newbox"), m, kind ? { defaultKind: kind } : {});
}

function newForm(box, m, preset = {}) {
  const kind = preset.kind || preset.defaultKind || "rendezveny";
  box.innerHTML = `
    <form id="nf" class="card bo-form">
      <h2>${preset.parentId ? "Kitelepülési lista a rendezvényhez" : "Új rendezvény vagy kitelepülés"}</h2>
      ${preset.parentId ? "" : `<div class="seg">${Object.entries(m.kinds).map(([k, t]) => `<label><input type="radio" name="kind" value="${k}" ${k === kind ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>`}
      <label>Sablon<select name="templateId"></select></label>
      <label>Név<input name="name" required maxlength="120" value="${esc(preset.name || "")}" placeholder="pl. Kovács-szülinap, Majális 2027"></label>
      <div class="g2">
        <label>Nap<input type="date" name="day" required value="${esc(preset.day || "")}"></label>
        <label>Kezdés<input type="time" name="startTime"></label>
      </div>
      <label>Felelős<select name="ownerId">${peopleOpts(m, preset.ownerId)}</select></label>
      <p class="muted small">A sablon tételei a rendezvény saját listájává válnak; a többi adatot a létrehozás után az adatlapon adhatod meg.</p>
      <div class="inline-actions"><button class="primary" type="submit">Létrehozás</button><button type="button" class="secondary" id="nx">Mégse</button></div>
      <p class="error" id="nerr"></p>
    </form>`;
  const f = box.querySelector("#nf");
  const curKind = () => preset.kind || f.querySelector("input[name=kind]:checked")?.value || "rendezveny";
  const fill = () =>
    (f.templateId.innerHTML =
      m.templates.filter((t) => t.kind === curKind()).map((t) => `<option value="${t.id}">${esc(t.name)}${t.jelleg ? ` (${esc(t.jelleg)})` : ""}</option>`).join("") + `<option value="">üres lista</option>`);
  for (const r of f.querySelectorAll("input[name=kind]")) r.onchange = fill;
  fill();
  box.querySelector("#nx").onclick = () => (box.innerHTML = "");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const r = await api("/api/events", {
        body: { kind: curKind(), templateId: f.templateId.value || null, name: f.name.value, day: f.day.value, startTime: f.startTime.value, ownerId: f.ownerId.value || null, parentId: preset.parentId || null, location: preset.location || null, withFood: !!preset.withFood },
      });
      go(`#/rendezveny/${r.id}`);
    } catch (e) {
      box.querySelector("#nerr").textContent = e.message;
    }
  };
}

// ---------------- Egy rendezvény ----------------

export async function renderEvent(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, e;
  try {
    [m, e] = await Promise.all([meta(), api(`/api/events/${encodeURIComponent(id)}`)]);
  } catch (err) {
    $app.innerHTML = `<p class="error">${esc(err.message)}</p><a href="#/rendezvenyek">← Rendezvények</a>`;
    return;
  }
  const open = e.status === "tervezes";
  const manage = e.canManage && open;
  const byPhase = new Map();
  for (const i of e.items) byPhase.set(i.phase, [...(byPhase.get(i.phase) || []), i]);
  const tasks = e.items.filter((i) => i.kind === "teendo" || i.kind === "haccp");
  const done = tasks.filter((i) => i.doneAt).length;
  const info = [
    ["Időpont", `${dayLabel(e.day)}${e.endDay ? ` – ${dayLabel(e.endDay)}` : ""}${e.startTime ? `, ${e.startTime}${e.endTime ? "–" + e.endTime : ""}` : ""}`],
    ["Helyszín", `${e.locationType === "kitelepules" ? "Kitelepülés" : "Házon belül"}${e.location ? ": " + e.location : ""}`],
    ["Megrendelő", [e.clientName, e.clientContact].filter(Boolean).join(" · ")],
    ["Létszám", e.headcount ? `${e.headcount} fő` : ""],
    ["Jelleg", e.jelleg],
    ["Étel- és italkínálat", e.offer],
    ["Különleges kérések", e.specialRequests],
    ["Ár, előleg", e.price !== null || e.deposit !== null ? `${huf(e.price)} · előleg ${huf(e.deposit)}${e.depositPaid ? " (befizetve)" : e.deposit ? " (még nincs befizetve)" : ""}` : ""],
    ["Felelős", e.ownerName],
    ["Személyzet", e.staffNames.join(", ")],
  ].filter(([, v]) => v);

  $app.innerHTML = `
    <h1 class="page-title">${esc(e.name)}</h1>
    <p><span class="pill ${e.kind === "kitelepules" ? "kb-special" : ""}">${esc(e.kindLabel)}</span> <span class="pill ${STATUS[e.status][1]}">${STATUS[e.status][0]}</span>
      <span class="muted">${done}/${tasks.length} teendő kész</span></p>
    ${e.parent ? `<p>Rendezvény: <a href="#/rendezveny/${e.parent.id}">${esc(e.parent.name)}</a></p>` : ""}
    ${e.children.length ? `<p>Kitelepülési lista: ${e.children.map((x) => `<a href="#/rendezveny/${x.id}">${esc(x.name)}</a>`).join(", ")}</p>` : ""}
    <section class="card" id="sheetcard">
      <div class="row-between"><h2>Adatlap</h2>${manage ? `<button class="secondary auto" id="edit">Szerkesztés</button>` : ""}</div>
      <dl class="ev-info">${info.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      <div id="editbox"></div>
      ${manage && e.kind === "rendezveny" && e.locationType === "kitelepules" && !e.children.length ? `<button class="secondary" id="addout">Kitelepülési lista hozzáadása</button><div id="outbox"></div>` : ""}
    </section>
    ${mealsCard(m, e, manage)}
    ${e.phases.map((p) => phaseCard(m, e, p, byPhase.get(p.key) || [], manage)).join("")}
    ${e.inventory ? inventoryCard(e) : ""}
    <section class="card"><h2>Helyszínrajz, fényképek</h2>${photoStrip(e.attachments) || `<p class="muted small">Még nincs csatolva.</p>`}
      ${open && (e.canManage || e.ownerId === state.me?.user.id) ? `<div id="ph"></div><button class="secondary" id="attach">Csatolás</button>` : ""}</section>
    ${closingCard(m, e)}
    <a href="#/rendezvenyek">← Rendezvények</a>`;
  bindEvent(m, e);
}

function mealsCard(m, e, manage) {
  if (!manage && !e.meals.length) return "";
  const rows = (e.meals.length ? e.meals : [{ name: "", portions: "", service: "meleg" }])
    .map(
      (x) => `<div class="ev-meal" data-id="${esc(x.id || "")}"><input name="mn" placeholder="Étel" value="${esc(x.name)}" ${manage ? "" : "disabled"}>
        <input name="mp" inputmode="numeric" placeholder="adag" value="${esc(x.portions ?? "")}" ${manage ? "" : "disabled"}>
        <select name="ms" ${manage ? "" : "disabled"}>${Object.entries(m.service).map(([k, t]) => `<option value="${k}" ${k === x.service ? "selected" : ""}>${t}</option>`).join("")}</select></div>`,
    )
    .join("");
  return `<section class="card" id="meals"><h2>Ételek</h2>
    <p class="muted small">Ezekből a HACCP-teendők maguktól felkerülnek: melegen tartás mérése félóránként, lehűtés és újramelegítés, ételminta 29 adag fölött.</p>
    <div id="mrows">${rows}</div>
    ${manage ? `<div class="inline-actions"><button type="button" class="secondary" id="madd">+ Étel</button><button type="button" class="primary" id="msave">Ételek mentése</button></div>` : ""}</section>`;
}

function itemRow(m, e, i, manage) {
  const inv = (i.kind === "termek" || i.kind === "eszkoz") && e.kind === "kitelepules";
  const can = i.canWork;
  const meta = [
    i.ownerName ? `👤 ${esc(i.ownerName)}` : "",
    i.dueDay && !i.doneAt ? `<span class="${i.late ? "error" : ""}">határidő: ${esc(i.dueDay)}</span>` : "",
    i.doneAt ? `kész: ${fmtDateTime(i.doneAt)}${i.doneByName ? ", " + esc(i.doneByName) : ""}` : "",
    i.custom ? "egyedi" : "",
  ].filter(Boolean);
  const lessons = i.lessons?.length ? `<ul class="ev-lessons">${i.lessons.map((l) => `<li>💡 ${esc(l.text)} <span class="muted">(${esc(l.source)})</span></li>`).join("")}</ul>` : "";
  if (inv)
    return `<div class="ev-inv-row" data-item="${i.id}">
      <span class="grow">${esc(i.text)}${i.price ? ` <span class="muted small">${huf(i.price)}/${esc(i.unit || "db")}</span>` : ""}${lessons}</span>
      <label class="small">ki<input name="qo" inputmode="decimal" value="${num(i.qtyOut)}" ${can ? "" : "disabled"}></label>
      <label class="small">vissza<input name="qb" inputmode="decimal" value="${num(i.qtyBack)}" ${can ? "" : "disabled"}></label>
      <span class="small muted">${esc(i.unit || "")}</span>
      ${manage ? `<button type="button" class="icon" data-edit="${i.id}" title="Szerkesztés">⋯</button>` : ""}
      <div class="ev-edit" data-editbox="${i.id}" hidden></div></div>`;
  return `<div class="ev-item ${i.doneAt ? "done" : ""} ${i.late ? "late" : ""}" data-item="${i.id}">
    <label class="ev-check"><input type="checkbox" ${i.doneAt ? "checked" : ""} ${can ? "" : "disabled"}><span>${esc(i.text)}</span></label>
    ${i.link ? `<a class="button secondary auto small" href="${esc(i.link)}">Napló megnyitása</a>` : ""}
    ${meta.length ? `<div class="small muted">${meta.join(" · ")}</div>` : ""}
    ${i.note ? `<div class="small">📝 ${esc(i.note)}</div>` : ""}
    ${lessons}
    ${manage ? `<button type="button" class="icon" data-edit="${i.id}" title="Szerkesztés">⋯</button>` : can ? `<button type="button" class="icon" data-note="${i.id}" title="Megjegyzés">📝</button>` : ""}
    <div class="ev-edit" data-editbox="${i.id}" hidden></div></div>`;
}

function phaseCard(m, e, p, items, manage) {
  const n = items.filter((i) => i.kind === "teendo" || i.kind === "haccp");
  const d = n.filter((i) => i.doneAt).length;
  const body = `${items.map((i) => itemRow(m, e, i, manage)).join("") || `<p class="muted small">Nincs tétel.</p>`}
    ${manage ? `<details class="ev-add"><summary>+ Tétel hozzáadása</summary><form class="bo-form" data-add="${p.key}">
      <input name="text" placeholder="Mi a teendő?" required maxlength="500">
      <div class="g2"><label>Felelős<select name="ownerId">${peopleOpts(m, null, "a rendezvény felelőse")}</select></label><label>Határidő<input type="date" name="dueDay"></label></div>
      ${e.kind === "kitelepules" ? `<label>Fajta<select name="kind"><option value="teendo">Teendő</option><option value="termek">Termék (leltárív)</option><option value="eszkoz">Eszköz (leltárív)</option></select></label>` : ""}
      <button class="secondary" type="submit">Hozzáadás</button></form></details>` : ""}`;
  if (!p.open)
    return `<details class="card ev-phase closed"><summary><b>${esc(p.label)}</b> <span class="muted small">megnyílik: ${esc(dayLabel(p.opensOn))} · ${items.length} tétel</span></summary>${body}</details>`;
  return `<section class="card ev-phase"><div class="row-between"><h2>${esc(p.label)}</h2><span class="muted small">${n.length ? `${d}/${n.length}` : ""}</span></div>${body}</section>`;
}

function inventoryCard(e) {
  const inv = e.inventory;
  const cashSum = e.cash?.reduce((s, x) => s + (x.forgalom || 0), 0);
  return `<section class="card"><h2>Leltárív – összesítés</h2>
    ${inv.sold.length ? `<table class="log"><thead><tr><th>Termék</th><th class="num">Ki</th><th class="num">Vissza</th><th class="num">Fogyott</th><th class="num">Bevétel</th></tr></thead><tbody>
      ${inv.sold.map((l) => `<tr><td>${esc(l.text)}</td><td class="num">${num(l.out)}</td><td class="num">${l.back === null ? "–" : num(l.back)}</td><td class="num">${l.used === null ? "–" : num(l.used) + " " + esc(l.unit || "")}</td><td class="num">${l.revenue === null ? "–" : huf(l.revenue)}</td></tr>`).join("")}
      </tbody><tfoot><tr><th colspan="4">Várható bevétel (fogyás × ár)</th><th class="num">${huf(inv.expectedRevenue)}</th></tr></tfoot></table>` : `<p class="muted small">Írd be a kivitt mennyiségeket a Termékek listán (indulás előtt), és a visszahozottakat visszaérkezéskor.</p>`}
    ${inv.notBack && e.today >= e.day ? `<p class="hc-alert small">${inv.notBack} tételnél még nincs beírva a visszahozott mennyiség.</p>` : ""}
    ${inv.missing.length ? `<p class="error"><b>Eszközhiány:</b> ${inv.missing.map((x) => `${esc(x.text)} (${num(x.missing)} ${esc(x.unit || "")})`).join(", ")}</p>` : ""}
    ${
      e.cash
        ? e.cash.length
          ? `<p>Kasszazárás (Kitelepülés): ${e.cash.map((x) => `<a href="#/kassza/${x.id}">${esc(x.day)}${x.placeName ? " " + esc(x.placeName) : ""}</a>: forgalom ${huf(x.forgalom)}`).join("; ")}
             · eltérés a várhatótól: <b class="${cashSum - inv.expectedRevenue ? "error" : ""}">${huf(cashSum - inv.expectedRevenue)}</b></p>`
          : `<p class="muted small">Erre a napra még nincs kitelepülési kasszazárás.</p>`
        : ""
    }</section>`;
}

function closingCard(m, e) {
  if (e.status === "lemondva") return `<section class="card"><h2>Elmaradt</h2>${e.canManage && m.canTemplates ? `<button class="secondary" id="reopen">Újranyitás</button>` : ""}</section>`;
  if (e.status === "lezart")
    return `<section class="card"><h2>Tapasztalatok</h2>
      ${Object.entries(m.lessonLabels).map(([k, t]) => `<h3>${t}</h3><p>${esc(e.lessons?.[k] || "")}</p>${m.canTemplates ? `<button class="secondary auto small" data-lift="${k}">Sablonba emelés</button><div data-liftbox="${k}"></div>` : ""}`).join("")}
      <p class="muted small">Lezárta: ${esc(e.closedByName || "")}, ${fmtDateTime(e.closedAt)}</p>
      ${m.canTemplates ? `<button class="secondary" id="reopen">Újranyitás</button>` : ""}</section>`;
  if (!e.canManage) return "";
  return `<section class="card"><h2>Lezárás</h2>
    <p class="muted small">A lezáráshoz kötelező kitölteni a tapasztalatokat. A tanulságot a vezető egy gombbal a sablonba emelheti, így a következő listán már szerepel.</p>
    <form id="cf">${Object.entries(m.lessonLabels).map(([k, t]) => `<label>${t}<textarea name="${k}" rows="2" required></textarea></label>`).join("")}
      <div class="inline-actions"><button class="primary" type="submit">Lezárás</button><button type="button" class="secondary" id="cancel">Elmarad…</button></div>
      <p class="error" id="cerr"></p></form></section>`;
}

function editForm(m, e) {
  return `<form id="ef" class="bo-form">
    <label>Név<input name="name" required value="${esc(e.name)}"></label>
    <div class="g2"><label>Nap<input type="date" name="day" required value="${esc(e.day)}"></label><label>Utolsó nap (ha több napos)<input type="date" name="endDay" value="${esc(e.endDay || "")}"></label></div>
    <div class="g2"><label>Kezdés<input type="time" name="startTime" value="${esc(e.startTime || "")}"></label><label>Vége<input type="time" name="endTime" value="${esc(e.endTime || "")}"></label></div>
    ${e.kind === "rendezveny" ? `<label>Helyszín fajtája<select name="locationType"><option value="haz">Házon belül</option><option value="kitelepules" ${e.locationType === "kitelepules" ? "selected" : ""}>Kitelepülés</option></select></label>` : `<label class="chk"><input type="checkbox" name="withFood" ${e.withFood ? "checked" : ""}> Ételt is viszünk (élelmiszer-biztonsági lista)</label>`}
    <label>Helyszín<input name="location" value="${esc(e.location || "")}"></label>
    <div class="g2"><label>Megrendelő<input name="clientName" value="${esc(e.clientName || "")}"></label><label>Elérhetősége<input name="clientContact" value="${esc(e.clientContact || "")}"></label></div>
    <div class="g2"><label>Létszám<input name="headcount" inputmode="numeric" value="${esc(e.headcount ?? "")}"></label><label>Jelleg<input name="jelleg" value="${esc(e.jelleg || "")}" placeholder="születésnap, céges vacsora…"></label></div>
    <label>Étel- és italkínálat<textarea name="offer" rows="3">${esc(e.offer || "")}</textarea></label>
    <label>Különleges kérések (allergia, diéta)<textarea name="specialRequests" rows="2">${esc(e.specialRequests || "")}</textarea></label>
    <div class="g2"><label>Ár (Ft)<input name="price" inputmode="numeric" value="${esc(e.price ?? "")}"></label><label>Előleg (Ft)<input name="deposit" inputmode="numeric" value="${esc(e.deposit ?? "")}"></label></div>
    <label class="chk"><input type="checkbox" name="depositPaid" ${e.depositPaid ? "checked" : ""}> Az előleg befizetve</label>
    <label>Felelős<select name="ownerId">${peopleOpts(m, e.ownerId)}</select></label>
    <fieldset class="chk-grid"><legend>Személyzet</legend>${m.people.map((p) => `<label class="chk"><input type="checkbox" name="staff" value="${p.id}" ${e.staff.includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}</fieldset>
    <div class="inline-actions"><button class="primary" type="submit">Mentés</button><button type="button" class="secondary" id="ex">Mégse</button></div>
    <p class="error" id="eerr"></p></form>`;
}

function bindEvent(m, e) {
  const reload = () => renderEvent(e.id);
  const q = (s) => $app.querySelector(s);
  // Adatlap szerkesztése
  const eb = q("#edit");
  if (eb)
    eb.onclick = () => {
      const box = q("#editbox");
      box.innerHTML = editForm(m, e);
      box.querySelector("#ex").onclick = () => (box.innerHTML = "");
      const f = box.querySelector("#ef");
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const body = Object.fromEntries(["name", "day", "endDay", "startTime", "endTime", "location", "clientName", "clientContact", "headcount", "jelleg", "offer", "specialRequests", "price", "deposit", "ownerId"].map((k) => [k, f[k].value]));
        body.locationType = e.kind === "kitelepules" ? "kitelepules" : f.locationType.value;
        body.withFood = e.kind === "kitelepules" ? f.withFood.checked : e.withFood;
        body.depositPaid = f.depositPaid.checked;
        body.staff = [...f.querySelectorAll("input[name=staff]:checked")].map((x) => x.value);
        try {
          await api(`/api/events/${e.id}`, { method: "PUT", body });
          toast("Mentve.");
          reload();
        } catch (err) {
          box.querySelector("#eerr").textContent = err.message;
        }
      };
    };
  const ob = q("#addout");
  if (ob) ob.onclick = () => newForm(q("#outbox"), m, { kind: "kitelepules", parentId: e.id, name: `${e.name} – kitelepülés`, day: e.day, ownerId: e.ownerId, location: e.location });
  // Ételek
  const madd = q("#madd");
  if (madd)
    madd.onclick = () => {
      const rows = q("#mrows");
      rows.insertAdjacentHTML("beforeend", rows.lastElementChild.outerHTML);
      const last = rows.lastElementChild;
      last.dataset.id = "";
      for (const inp of last.querySelectorAll("input")) inp.value = "";
    };
  const ms = q("#msave");
  if (ms)
    ms.onclick = async () => {
      const meals = [...q("#mrows").children].map((r) => ({ id: r.dataset.id || undefined, name: r.querySelector("[name=mn]").value, portions: r.querySelector("[name=mp]").value, service: r.querySelector("[name=ms]").value }));
      try {
        const r = await api(`/api/events/${e.id}/meals`, { method: "PUT", body: { meals } });
        toast(`Mentve; ${r.haccp} HACCP-teendő a listán.`);
        reload();
      } catch (err) {
        toast(err.message, "err");
      }
    };
  // Tételek: pipa, mennyiség, megjegyzés, szerkesztés
  const patch = async (itemId, body, again = true) => {
    try {
      await api(`/api/events/items/${itemId}`, { method: "PATCH", body });
      if (again) reload();
    } catch (err) {
      toast(err.message, "err");
      reload();
    }
  };
  for (const row of $app.querySelectorAll("[data-item]")) {
    const id = row.dataset.item;
    const cb = row.querySelector(".ev-check input");
    if (cb) cb.onchange = () => patch(id, { done: cb.checked });
    for (const [n, k] of [["qo", "qtyOut"], ["qb", "qtyBack"]]) {
      const inp = row.querySelector(`input[name=${n}]`);
      if (inp) inp.onchange = () => patch(id, { [k]: inp.value.replace(",", ".") }, false).then(() => toast("Mentve."));
    }
  }
  for (const b of $app.querySelectorAll("[data-note]"))
    b.onclick = () => {
      const i = e.items.find((x) => x.id === b.dataset.note);
      const box = $app.querySelector(`[data-editbox="${i.id}"]`);
      box.hidden = !box.hidden;
      box.innerHTML = `<input name="note" value="${esc(i.note || "")}" placeholder="Megjegyzés"><button class="secondary auto">Mentés</button>`;
      box.querySelector("button").onclick = () => patch(i.id, { note: box.querySelector("input").value });
    };
  for (const b of $app.querySelectorAll("[data-edit]"))
    b.onclick = () => {
      const i = e.items.find((x) => x.id === b.dataset.edit);
      const box = $app.querySelector(`[data-editbox="${i.id}"]`);
      box.hidden = !box.hidden;
      const inv = i.kind === "termek" || i.kind === "eszkoz";
      box.innerHTML = `<div class="bo-form">
        ${i.auto ? "" : `<label>Szöveg<input name="text" value="${esc(i.text)}"></label>`}
        <div class="g2"><label>Felelős<select name="ownerId">${peopleOpts(m, i.ownerId, "a rendezvény felelőse")}</select></label><label>Határidő<input type="date" name="dueDay" value="${esc(i.dueDay || "")}"></label></div>
        ${inv ? `<div class="g2"><label>Mértékegység<input name="unit" value="${esc(i.unit || "")}"></label>${i.kind === "termek" ? `<label>Ár (Ft)<input name="price" inputmode="numeric" value="${esc(i.price ?? "")}"></label>` : ""}</div>` : ""}
        <label>Megjegyzés<input name="note" value="${esc(i.note || "")}"></label>
        <div class="inline-actions"><button class="primary auto" data-s>Mentés</button>${i.auto ? "" : `<button class="link" data-r>Tétel törlése</button>`}</div></div>`;
      box.querySelector("[data-s]").onclick = () => {
        const v = (n) => box.querySelector(`[name=${n}]`);
        const body = { ownerId: v("ownerId").value || null, dueDay: v("dueDay").value || null, note: v("note").value };
        if (v("text")) body.text = v("text").value;
        if (v("unit")) body.unit = v("unit").value;
        if (v("price")) body.price = v("price").value;
        patch(i.id, body);
      };
      const rb = box.querySelector("[data-r]");
      if (rb) rb.onclick = () => patch(i.id, { remove: true });
    };
  for (const f of $app.querySelectorAll("form[data-add]"))
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api(`/api/events/${e.id}/items`, { body: { phase: f.dataset.add, text: f.text.value, ownerId: f.ownerId.value || null, dueDay: f.dueDay.value || null, kind: f.kind?.value || "teendo" } });
        reload();
      } catch (err) {
        toast(err.message, "err");
      }
    };
  // Csatolmány
  const phBox = q("#ph");
  if (phBox) {
    const picker = photoPicker(phBox, { max: 6 });
    q("#attach").onclick = async () => {
      if (picker.busy()) return toast("Várd meg a feltöltést.", "err");
      if (!picker.ids().length) return toast("Előbb válassz fájlt.", "err");
      await api(`/api/events/${e.id}/attachments`, { body: { ids: picker.ids() } });
      reload();
    };
  }
  // Lezárás, lemondás, újranyitás
  const cf = q("#cf");
  if (cf)
    cf.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api(`/api/events/${e.id}/close`, { body: { jol: cf.jol.value, hianyzott: cf.hianyzott.value, maskepp: cf.maskepp.value } });
        toast("Lezárva.");
        reload();
      } catch (err) {
        q("#cerr").textContent = err.message;
      }
    };
  const cancel = q("#cancel");
  if (cancel)
    cancel.onclick = async () => {
      q("#cerr").innerHTML = "";
      cf.insertAdjacentHTML("beforeend", `<div class="guidance" id="cbox"><label>Miért marad el?<input id="creason"></label><button type="button" class="primary auto" id="cgo">Elmarad</button></div>`);
      cancel.disabled = true;
      q("#cgo").onclick = async () => {
        try {
          await api(`/api/events/${e.id}/cancel`, { body: { reason: q("#creason").value } });
          reload();
        } catch (err) {
          q("#cerr").textContent = err.message;
        }
      };
    };
  const ro = q("#reopen");
  if (ro)
    ro.onclick = () => {
      ro.insertAdjacentHTML("afterend", `<div class="guidance"><label>Miért nyitod újra?<input id="rreason"></label><button type="button" class="primary auto" id="rgo">Újranyitás</button></div>`);
      ro.disabled = true;
      q("#rgo").onclick = async () => {
        try {
          await api(`/api/events/${e.id}/reopen`, { body: { reason: q("#rreason").value } });
          reload();
        } catch (err) {
          toast(err.message, "err");
        }
      };
    };
  // Tanulság a sablonba
  for (const b of $app.querySelectorAll("[data-lift]"))
    b.onclick = async () => {
      const box = $app.querySelector(`[data-liftbox="${b.dataset.lift}"]`);
      if (box.innerHTML) return (box.innerHTML = "");
      const tpls = m.templates.filter((t) => t.kind === e.kind);
      const tplId = e.templateId && tpls.some((t) => t.id === e.templateId) ? e.templateId : tpls[0]?.id;
      box.innerHTML = `<form class="bo-form ev-lift">
        <label>A tanulság a sablonban (röviden, teendőként)<textarea name="text" rows="2" required>${esc(e.lessons?.[b.dataset.lift] || "")}</textarea></label>
        <label>Sablon<select name="templateId">${tpls.map((t) => `<option value="${t.id}" ${t.id === tplId ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label>
        <div class="seg"><label><input type="radio" name="mode" value="uj" checked><span>Új tétel</span></label><label><input type="radio" name="mode" value="megj"><span>Megjegyzés egy tételhez</span></label></div>
        <label data-m="uj">Szakasz<select name="phase">${m.phases[e.kind].map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join("")}</select></label>
        <label data-m="megj" hidden>Melyik tételhez<select name="templateItemId"></select></label>
        <button class="primary auto" type="submit">Sablonba emelés</button></form>`;
      const f = box.querySelector("form");
      const loadItems = async () => {
        const t = await api(`/api/events/templates/${f.templateId.value}`);
        f.templateItemId.innerHTML = t.items.filter((x) => x.active).map((x) => `<option value="${x.id}">${esc((t.phases.find((p) => p.key === x.phase) || {}).label || x.phase)}: ${esc(x.text.slice(0, 80))}</option>`).join("");
      };
      const sync = () => {
        const megj = f.mode.value === "megj";
        f.querySelector("[data-m=uj]").hidden = megj;
        f.querySelector("[data-m=megj]").hidden = !megj;
        if (megj) loadItems();
      };
      for (const r of f.querySelectorAll("input[name=mode]")) r.onchange = sync;
      f.templateId.onchange = sync;
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const body = { text: f.text.value, templateId: f.templateId.value };
        if (f.mode.value === "megj") body.templateItemId = f.templateItemId.value;
        else body.phase = f.phase.value;
        try {
          await api(`/api/events/${e.id}/lift`, { body });
          toast("A tanulság bekerült a sablonba.");
          box.innerHTML = `<p class="muted small">✓ Bekerült a sablonba.</p>`;
        } catch (err) {
          toast(err.message, "err");
        }
      };
    };
}

// ---------------- Sablonok (backoffice, admin) ----------------

/** #/bo/sablonok[?id=…] */
export async function pageTemplates(main, route) {
  const id = new URLSearchParams(route.split("?")[1] || "").get("id");
  const m = await meta(true);
  if (id) return templateEditor(main, m, id);
  const r = await api("/api/events/templates/all");
  main.innerHTML = `
    <div class="row-between"><h1>Rendezvény-sablonok</h1></div>
    <p class="muted">Jellegenként több sablon lehet (pl. születésnap, céges vacsora, koncertest). Új rendezvény mindig a sablon akkori tételeivel indul; a sablon későbbi módosítása a már létrehozott rendezvényt nem írja át.</p>
    <table class="log"><thead><tr><th>Sablon</th><th>Fajta</th><th>Jelleg</th><th class="num">Tétel</th><th></th></tr></thead><tbody>
      ${r.items.map((t) => `<tr class="${t.active ? "" : "muted"}"><td><a href="#/bo/sablonok?id=${t.id}">${esc(t.name)}</a></td><td>${esc(m.kinds[t.kind])}</td><td>${esc(t.jelleg || "")}</td><td class="num">${t.n}</td><td>${t.active ? "" : '<span class="badge off">kikapcsolva</span>'}</td></tr>`).join("")}
    </tbody></table>
    <form id="tf" class="card bo-form"><h2>Új sablon</h2>
      <label>Név<input name="name" required placeholder="pl. Születésnap"></label>
      <label>Jelleg<input name="jelleg" placeholder="születésnap"></label>
      <label>Kiindulás<select name="copyFrom">${r.items.map((t) => `<option value="${t.id}">${esc(t.name)} másolata</option>`).join("")}<option value="">üres rendezvénysablon</option><option value="!k">üres kitelepülési sablon</option></select></label>
      <button class="primary" type="submit">Létrehozás</button><p class="error" id="terr"></p></form>`;
  const f = main.querySelector("#tf");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const cf = f.copyFrom.value;
    try {
      const x = await api("/api/events/templates", { body: { name: f.name.value, jelleg: f.jelleg.value, copyFrom: cf && cf !== "!k" ? cf : null, kind: cf === "!k" ? "kitelepules" : "rendezveny" } });
      go(`#/bo/sablonok?id=${x.id}`);
    } catch (err) {
      main.querySelector("#terr").textContent = err.message;
    }
  };
}

async function templateEditor(main, m, id) {
  const t = await api(`/api/events/templates/${encodeURIComponent(id)}`);
  const isOut = t.kind === "kitelepules";
  const row = (i) => `<tr class="${i.active ? "" : "muted"}" data-ti="${i.id}">
      <td>${esc(i.text)}${i.food_only ? ' <span class="pill">ha ételt is viszünk</span>' : ""}${i.notes.length ? `<ul class="ev-lessons">${i.notes.map((n) => `<li>💡 ${esc(n.text)} <span class="muted">(${esc(n.source)})</span></li>`).join("")}</ul>` : ""}</td>
      <td>${esc(m.itemKinds[i.kind])}${i.qty !== null ? ` · ${num(i.qty)} ${esc(i.unit || "")}` : ""}${i.price ? ` · ${huf(i.price)}` : ""}</td>
      <td class="small muted">${esc(i.source || "")}</td>
      <td><button class="secondary auto small" data-tedit="${i.id}">Szerkesztés</button></td></tr>
      <tr data-tbox="${i.id}" hidden><td colspan="4"></td></tr>`;
  main.innerHTML = `
    <div class="row-between"><h1>${esc(t.name)}</h1><span class="pill">${esc(m.kinds[t.kind])}</span></div>
    <form id="th" class="filters"><label>Név<input name="name" value="${esc(t.name)}"></label><label>Jelleg<input name="jelleg" value="${esc(t.jelleg || "")}"></label>
      <label class="chk"><input type="checkbox" name="active" ${t.active ? "checked" : ""}> aktív</label><button class="secondary" type="submit">Mentés</button></form>
    ${t.phases
      .map((p) => {
        const items = t.items.filter((i) => i.phase === p.key);
        return `<section class="card"><h2>${esc(p.label)}</h2>
          ${items.length ? `<table class="log"><tbody>${items.map(row).join("")}</tbody></table>` : `<p class="muted small">Nincs tétel.</p>`}
          <details class="ev-add"><summary>+ Tétel</summary><form class="bo-form" data-tadd="${p.key}">${tplFields(m, isOut, { phase: p.key })}<button class="secondary" type="submit">Hozzáadás</button></form></details></section>`;
      })
      .join("")}
    <a href="#/bo/sablonok">← Sablonok</a>`;
  const val = (f) => ({ phase: f.phase.value, text: f.text.value, kind: f.kind?.value || "teendo", qty: f.qty?.value ?? "", unit: f.unit?.value ?? "", price: f.price?.value ?? "", foodOnly: !!f.foodOnly?.checked, active: f.active ? f.active.checked : true });
  main.querySelector("#th").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    await api(`/api/events/templates/${t.id}`, { method: "PUT", body: { name: f.name.value, jelleg: f.jelleg.value, active: f.active.checked } }).then(() => toast("Mentve."), (err) => toast(err.message, "err"));
  };
  for (const f of main.querySelectorAll("form[data-tadd]"))
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api(`/api/events/templates/${t.id}/items`, { body: val(f) });
        templateEditor(main, m, id);
      } catch (err) {
        toast(err.message, "err");
      }
    };
  for (const b of main.querySelectorAll("[data-tedit]"))
    b.onclick = () => {
      const i = t.items.find((x) => x.id === b.dataset.tedit);
      const tr = main.querySelector(`[data-tbox="${i.id}"]`);
      tr.hidden = !tr.hidden;
      tr.firstElementChild.innerHTML = `<form class="bo-form">${tplFields(m, isOut, i, t.phases)}
        ${i.notes.length ? `<fieldset><legend>Tanulságok (pipáld ki, ami maradjon)</legend>${i.notes.map((n, k) => `<label class="chk"><input type="checkbox" name="keep" value="${k}" checked> ${esc(n.text)}</label>`).join("")}</fieldset>` : ""}
        <label class="chk"><input type="checkbox" name="active" ${i.active ? "checked" : ""}> aktív (kikapcsolva az új rendezvényekre nem kerül fel)</label>
        <button class="primary auto" type="submit">Mentés</button></form>`;
      const f = tr.querySelector("form");
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const body = val(f);
        if (i.notes.length) body.notes = [...f.querySelectorAll("input[name=keep]:checked")].map((x) => Number(x.value));
        try {
          await api(`/api/events/template-items/${i.id}`, { method: "PUT", body });
          templateEditor(main, m, id);
        } catch (err) {
          toast(err.message, "err");
        }
      };
    };
}

function tplFields(m, isOut, i, phases) {
  return `${phases ? `<label>Szakasz<select name="phase">${phases.map((p) => `<option value="${p.key}" ${p.key === i.phase ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></label>` : `<input type="hidden" name="phase" value="${esc(i.phase)}">`}
    <label>Tétel<input name="text" required maxlength="500" value="${esc(i.text || "")}"></label>
    ${
      isOut
        ? `<div class="g2"><label>Fajta<select name="kind">${["teendo", "termek", "eszkoz"].map((k) => `<option value="${k}" ${k === (i.kind || "teendo") ? "selected" : ""}>${m.itemKinds[k]}</option>`).join("")}</select></label>
           <label>Javasolt mennyiség<input name="qty" inputmode="decimal" value="${num(i.qty)}"></label></div>
           <div class="g2"><label>Mértékegység<input name="unit" value="${esc(i.unit || "")}"></label><label>Ár (Ft, terméknél)<input name="price" inputmode="numeric" value="${esc(i.price ?? "")}"></label></div>
           <label class="chk"><input type="checkbox" name="foodOnly" ${i.food_only ? "checked" : ""}> Csak ha ételt is viszünk</label>`
        : ""
    }`;
}
