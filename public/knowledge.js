// Tudástár (7. ütem): szabálykártyák, helyzetkártyák, allergénmátrix, termékismeret; „Mi a teendő, ha…” gomb a naplóknál;
// a backoffice-ban a kártyák, ételek és italok szerkesztése.
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

let META = null;
const meta = async () => (META ??= await api("/api/knowledge/meta"));
const huf = (n) => (n === null || n === undefined ? "" : `${Math.round(n).toLocaleString("hu-HU")} Ft`);
const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// ---------------- Egyszerű jelölés: bekezdés, „- ” lista, „1. ” lista, „## ” alcím, **félkövér** ----------------

const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

export function md(text) {
  const out = [];
  let list = null; // { tag, items }
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim();
    const ul = /^[-•]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (!line) {
      flushPara();
      flushList();
    } else if (/^#{2,3}\s+/.test(line)) {
      flushPara();
      flushList();
      out.push(`<h3>${inline(line.replace(/^#+\s+/, ""))}</h3>`);
    } else if (ul || ol) {
      flushPara();
      const tag = ul ? "ul" : "ol";
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push((ul || ol)[1]);
    } else if (list && /^\s{2,}/.test(raw)) {
      list.items[list.items.length - 1] += " " + line; // folytatósor a listaelemben
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return `<div class="kb-body">${out.join("")}</div>`;
}

// ---------------- Allergén-segédek ----------------

const allergenPills = (m, letters) =>
  letters.length ? letters.map((l) => `<span class="alg" title="${esc(m.allergens[l] || "")}"><b>${esc(l)}</b> ${esc(m.allergens[l] || "")}</span>`).join("") : `<span class="muted">nincs jelölt allergén</span>`;

/** Ellenőrzésre váró tételnél a megjegyzésben szereplő betűjelek („dió (H)?”): ezekről kérdezni kell a konyhát. */
const maybeLetters = (d) => (d.allergenChecked ? [] : [...new Set([...(d.allergenNote || "").matchAll(/\(([A-N])\)/g)].map((x) => x[1]))]);

// ---------------- Tudástár (telefon) ----------------

const TABS = [
  ["szabaly", "Szabályok"],
  ["helyzet", "Helyzetek"],
  ["allergen", "Allergének"],
  ["termek", "Termékek"],
];

/** #/m/tudas?t=szabaly|helyzet|allergen|termek&q=… */
export async function renderKnowledge(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const tab = TABS.some(([k]) => k === q.get("t")) ? q.get("t") : "szabaly";
  $app.innerHTML = `
    <h1 class="page-title">Tudástár</h1>
    <nav class="tabs kb-tabs">${TABS.map(([k, t]) => `<a href="#/m/tudas?t=${k}" class="${k === tab ? "active" : ""}">${t}</a>`).join("")}</nav>
    <input type="search" id="kq" class="kb-search" placeholder="${tab === "allergen" || tab === "termek" ? "Étel vagy ital neve…" : "Keresés a kártyákban…"}" value="${esc(q.get("q") || "")}" autocomplete="off">
    <div id="kres"><p class="muted">Betöltés…</p></div>`;
  const box = document.getElementById("kres");
  const input = document.getElementById("kq");
  let m, data;
  try {
    m = await meta();
    data = tab === "szabaly" || tab === "helyzet" ? await api("/api/knowledge/cards") : await api("/api/knowledge/dishes");
  } catch (e) {
    box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const draw = {
    szabaly: () => drawRules(box, data.items, input.value),
    helyzet: () => drawSituations(box, data.items, input.value),
    allergen: () => drawAllergens(box, m, data.items, input.value),
    termek: () => drawProducts(box, m, data.items, input.value),
  }[tab];
  input.oninput = () => {
    history.replaceState(null, "", `#/m/tudas?t=${tab}${input.value ? `&q=${encodeURIComponent(input.value)}` : ""}`);
    draw();
  };
  draw();
}

const cardMatches = (k, s) => !s || norm([k.title, k.body, k.steps.join(" "), k.donts.join(" "), k.tags.join(" ")].join(" ")).includes(norm(s));

function drawRules(box, items, s) {
  const rules = items.filter((k) => k.kind === "szabaly" && cardMatches(k, s));
  const six = rules.find((k) => k.tags.includes("hat szám"));
  const dev = rules.filter((k) => k.tags.includes("eltérés"));
  const rest = rules.filter((k) => k !== six && !dev.includes(k));
  const row = (k) => `<a class="hc-row" href="#/m/tudas/k/${k.id}"><span class="grow"><b>${esc(k.title)}</b>${k.status === "tervezet" ? ' <span class="pill warn">tervezet</span>' : ""}</span><span class="muted">›</span></a>`;
  box.innerHTML = `
    ${six && !s ? `<section class="card kb-six"><div class="row-between"><h2>${esc(six.title)}</h2></div>${md(six.body)}</section>` : six ? `<div class="hc-list">${row(six)}</div>` : ""}
    ${rest.length ? `<section class="card"><h2>Napi gyakorlat</h2><p class="muted small">HACCP-eljárásrend, III. rész</p><div class="hc-list">${rest.map(row).join("")}</div></section>` : ""}
    ${dev.length ? `<section class="card"><h2>Ha valami nincs rendben</h2><p class="muted small">Teendők határérték-túllépéskor (CCP-terv)</p><div class="hc-list">${dev.map(row).join("")}</div></section>` : ""}
    ${!rules.length ? `<p class="muted">Nincs találat.</p>` : ""}`;
}

function drawSituations(box, items, s) {
  const list = items.filter((k) => k.kind === "helyzet" && cardMatches(k, s));
  box.innerHTML = list.length
    ? `<p class="muted small">Ritka, de kényes helyzetek: lépésről lépésre, kit hívj, mit ne tegyél.</p>
       <div class="kb-sit-list">${list
         .map(
           (k) => `<a class="kb-sit" href="#/m/tudas/k/${k.id}"><b>${esc(k.title)}</b>${k.status === "tervezet" ? '<span class="pill warn">tervezet – jóváhagyásra vár</span>' : ""}
             <span class="muted small">${k.phones.map((p) => esc(p.number)).join(" · ")}</span></a>`,
         )
         .join("")}</div>`
    : `<p class="muted">Nincs találat.</p>`;
}

function drawAllergens(box, m, items, s) {
  const avoid = new Set(JSON.parse(sessionStorage.getItem("kb-avoid") || "[]"));
  const list = items.filter((d) => !s || norm(`${d.name} ${d.menuGroup}`).includes(norm(s)));
  const unchecked = items.some((d) => !d.allergenChecked);
  const status = (d) => {
    if (d.allergens.some((l) => avoid.has(l))) return "van";
    if (maybeLetters(d).some((l) => avoid.has(l))) return "kerdes";
    return "nincs";
  };
  const groups = new Map();
  for (const d of list) {
    if (avoid.size && status(d) === "van") continue;
    const g = d.menuGroup || (d.kind === "ital" ? "Italok" : "Egyéb");
    groups.set(g, [...(groups.get(g) || []), d]);
  }
  const hidden = avoid.size ? list.filter((d) => status(d) === "van").length : 0;
  box.innerHTML = `
    <section class="card kb-avoid">
      <b>A vendég nem ehet:</b>
      <div class="alg-pick">${Object.entries(m.allergens)
        .map(([l, t]) => `<button type="button" class="alg-btn ${avoid.has(l) ? "on" : ""}" data-l="${l}" aria-pressed="${avoid.has(l)}"><b>${l}</b> ${esc(t)}</button>`)
        .join("")}</div>
      ${avoid.size ? `<p class="small">${hidden} tétel elrejtve, mert tartalmazza. <button type="button" class="link" id="clr">Szűrés törlése</button></p>` : `<p class="muted small">Koppints az allergénre: elrejtjük, ami tartalmazza.</p>`}
    </section>
    ${unchecked ? `<p class="hc-alert small">Az allergénadat egy része még <b>ellenőrzés alatt</b> (a recept és a címkék alapján). Ahol „kérdezd a konyhát” áll, ott a mátrix nem végleges: kétség esetén mindig kérdezd meg a konyhát, és ne ígérj semmit.</p>` : ""}
    ${
      groups.size
        ? [...groups]
            .map(
              ([g, ds]) => `<section class="card"><h2>${esc(g)}</h2><div class="hc-list">${ds
                .map((d) => {
                  const st = avoid.size ? status(d) : null;
                  const maybe = maybeLetters(d);
                  return `<a class="hc-row kb-dish ${st === "kerdes" ? "maybe" : ""}" href="#/m/tudas/t/${d.id}">
                    <span class="grow"><b>${esc(d.name)}</b>
                      <span class="algs">${allergenPills(m, d.allergens)}</span>
                      ${!d.allergenChecked ? `<span class="small kb-ask">kérdezd a konyhát${maybe.length ? `: lehet benne ${maybe.map((l) => `${l} (${esc(m.allergens[l])})`).join(", ")}` : ""}</span>` : ""}
                    </span><span class="muted">›</span></a>`;
                })
                .join("")}</div></section>`,
            )
            .join("")
        : `<p class="muted">Nincs találat.</p>`
    }`;
  for (const b of box.querySelectorAll(".alg-btn"))
    b.onclick = () => {
      avoid.has(b.dataset.l) ? avoid.delete(b.dataset.l) : avoid.add(b.dataset.l);
      sessionStorage.setItem("kb-avoid", JSON.stringify([...avoid]));
      drawAllergens(box, m, items, document.getElementById("kq")?.value || "");
    };
  const clr = box.querySelector("#clr");
  if (clr)
    clr.onclick = () => {
      sessionStorage.removeItem("kb-avoid");
      drawAllergens(box, m, items, document.getElementById("kq")?.value || "");
    };
}

function drawProducts(box, m, items, s) {
  const list = items.filter((d) => !s || norm(`${d.name} ${d.menuGroup} ${d.description || ""}`).includes(norm(s)));
  const row = (d) => `<a class="hc-row" href="#/m/tudas/t/${d.id}"><span class="grow"><b>${esc(d.name)}</b>
      ${d.isNew ? '<span class="pill ok">új</span>' : ""} ${d.special ? '<span class="pill kb-special">különleges</span>' : ""} ${d.needsAck ? '<span class="pill warn">nyugtázd</span>' : ""}
      <br><span class="muted small">${esc([d.menuGroup, huf(d.price)].filter(Boolean).join(" · "))}${d.hasCard ? "" : " · még nincs kártya"}</span></span><span class="muted">›</span></a>`;
  const news = list.filter((d) => d.isNew);
  const special = list.filter((d) => d.special && !d.isNew);
  const cards = list.filter((d) => d.hasCard && !d.isNew && !d.special);
  const sec = (t, sub, ds) => (ds.length ? `<section class="card"><h2>${t}</h2>${sub ? `<p class="muted small">${sub}</p>` : ""}<div class="hc-list">${ds.map(row).join("")}</div></section>` : "");
  box.innerHTML =
    sec("Új a kínálatban", "", news) +
    sec("Különleges italok", `Az itallap ára alapján (${huf(m.specialThreshold)} fölött), vagy a vezetőség jelölte meg.`, special) +
    sec("Termékkártyák", "", cards) +
    (news.length || special.length || cards.length
      ? ""
      : `<p class="muted">${s ? "Nincs találat." : "Még nincs termékkártya. A vezetőség a backoffice-ban írja meg; addig az Allergének fülön minden étel és ital megtalálható."}</p>`);
}

// ---------------- Kártya ----------------

export async function renderKnowledgeCard(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let k;
  try {
    k = await api(`/api/knowledge/cards/${encodeURIComponent(id)}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/m/tudas">← Tudástár</a>`;
    return;
  }
  const back = `<a href="#/m/tudas?t=${k.kind}">← ${k.kind === "helyzet" ? "Helyzetkártyák" : "Szabályok"}</a>`;
  const draft = k.status === "tervezet" ? `<p class="hc-alert">Tervezet: a dolgozók a vezetőség jóváhagyása után látják.</p>` : "";
  if (k.kind === "szabaly") {
    $app.innerHTML = `
      <h1 class="page-title">${esc(k.title)}</h1>
      ${draft}
      <section class="card">${md(k.body)}${k.source ? `<p class="muted small">Forrás: ${esc(k.source)}</p>` : ""}</section>
      ${back}`;
    return;
  }
  const [kind, subtype] = (k.incident || "").split(":");
  const report = k.incident ? `#/m/jelentes/uj?kind=${kind}&subtype=${subtype}&desc=${encodeURIComponent(k.title + ": ")}` : null;
  $app.innerHTML = `
    <h1 class="page-title">${esc(k.title)}</h1>
    ${draft}
    ${k.phones.length ? `<div class="kb-phones">${k.phones.map((p) => `<a class="button kb-call" href="tel:${esc(p.number)}"><b>${esc(p.number)}</b> <span>${esc(p.label)}</span></a>`).join("")}</div>` : ""}
    ${k.steps.length ? `<section class="card"><h2>Mit tegyél?</h2><ol class="kb-steps">${k.steps.map((s) => `<li>${inline(s)}</li>`).join("")}</ol></section>` : ""}
    ${k.donts.length ? `<section class="card kb-donts"><h2>Mit ne tegyél</h2><ul>${k.donts.map((s) => `<li>${inline(s)}</li>`).join("")}</ul></section>` : ""}
    ${k.body ? `<section class="card">${md(k.body)}</section>` : ""}
    <section class="card">
      <h2>Szólj a vezetőnek${k.notify && k.notify !== "vezető" ? ` (${esc(k.notify)})` : ""}</h2>
      <p class="muted small">Egy gombnyomásra értesítést kap a vezető és az eltérés-riasztás címzettje.</p>
      <textarea id="anote" rows="2" placeholder="Röviden, ha van mit hozzátenni (nem kötelező)"></textarea>
      <button class="primary big" id="alert">Értesítem a vezetőt</button>
      <p class="error" id="aerr"></p>
    </section>
    ${report ? `<a class="button big" href="${report}">Jelentés indítása (${esc(k.incidentLabel)})</a>` : ""}
    ${k.source ? `<p class="muted small">Forrás: ${esc(k.source)}${k.approvedAt ? ` · jóváhagyva ${fmtDate(k.approvedAt)}${k.approvedByName ? ", " + esc(k.approvedByName) : ""}` : ""}</p>` : ""}
    ${back}`;
  const btn = document.getElementById("alert");
  btn.onclick = async () => {
    btn.disabled = true;
    document.getElementById("aerr").textContent = "";
    try {
      const r = await api(`/api/knowledge/cards/${k.id}/alert`, { body: { note: document.getElementById("anote").value } });
      toast(r.already ? "Az előbb már szóltál – a vezető megkapta." : "A vezető értesítést kapott.");
      btn.textContent = "Elküldve";
    } catch (e) {
      document.getElementById("aerr").textContent = e.message;
      btn.disabled = false;
    }
  };
}

// ---------------- Termékkártya ----------------

export async function renderProduct(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, d;
  try {
    [m, d] = await Promise.all([meta(), api(`/api/knowledge/dishes/${encodeURIComponent(id)}`)]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/m/tudas?t=termek">← Termékek</a>`;
    return;
  }
  const maybe = maybeLetters(d);
  const sec = (t, v) => (v ? `<h3>${t}</h3>${md(v)}` : "");
  $app.innerHTML = `
    <h1 class="page-title">${esc(d.name)}</h1>
    <p class="muted">${esc([d.menuGroup, huf(d.price)].filter(Boolean).join(" · "))} ${d.isNew ? '<span class="pill ok">új a kínálatban</span>' : ""} ${d.special ? '<span class="pill kb-special">különleges</span>' : ""}</p>
    ${d.needsAck ? `<section class="card hc-alert"><b>A vezetőség kéri, hogy olvasd el ezt a kártyát.</b><button class="primary big" id="ack">Elolvastam, megismertem</button></section>` : ""}
    ${d.photoId ? photoStrip([{ id: d.photoId, contentType: "image/" }]) : ""}
    ${
      d.hasCard
        ? `<section class="card kb-product">${sec("Mi ez", d.description)}${sec("Honnan jön, mi a története", d.origin)}${sec("Ízvilág és jellemzők", d.taste)}${sec("Hogyan kínáld", d.serving)}</section>`
        : `<p class="muted">Ehhez a tételhez még nincs termékkártya.</p>`
    }
    <section class="card">
      <h2>Allergének</h2>
      <div class="algs">${allergenPills(m, d.allergens)}</div>
      ${
        d.allergenChecked
          ? `<p class="muted small">A recept és a címkék alapján ellenőrizve${d.allergenCheckedAt ? `: ${fmtDate(d.allergenCheckedAt)}` : ""}${d.allergenCheckedByName ? `, ${esc(d.allergenCheckedByName)}` : ""}.</p>`
          : `<p class="hc-alert small"><b>Még nincs ellenőrizve – kérdezd a konyhát.</b>${maybe.length ? ` Lehet benne: ${maybe.map((l) => `${l} (${esc(m.allergens[l])})`).join(", ")}.` : ""}${d.allergenNote ? `<br>${esc(d.allergenNote)}` : ""}</p>`
      }
      ${d.prepMode ? `<h3>Készítési mód (M2)</h3><p><b>${esc(d.prepMode)}</b> – ${esc(d.prepMode.split(/\s*(vagy|\+)\s*/).filter((x) => x && x !== "vagy" && x !== "+").map((x) => m.prepModes[x.trim()] || x).join(d.prepMode.includes("+") ? ", és " : ", vagy "))}${d.prepNote ? `<br><span class="muted small">${esc(d.prepNote)}</span>` : ""}</p>` : ""}
    </section>
    ${d.faq.length ? `<section class="card"><h2>Gyakori vendégkérdések</h2>${d.faq.map((f) => `<details class="kb-faq"><summary>${esc(f.q)}</summary>${md(f.a)}</details>`).join("")}</section>` : ""}
    <a href="#/m/tudas?t=${d.hasCard || d.special || d.isNew ? "termek" : "allergen"}">← Vissza</a>`;
  const ack = document.getElementById("ack");
  if (ack)
    ack.onclick = async () => {
      ack.disabled = true;
      try {
        await api(`/api/knowledge/dishes/${d.id}/ack`, { body: {} });
        toast("Köszönjük, nyugtáztad.");
        renderProduct(id);
      } catch (e) {
        toast(e.message, "err");
        ack.disabled = false;
      }
    };
}

// ---------------- Mai teendőim: nyugtázásra váró termékkártyák ----------------

export function pendingAckCard(p) {
  if (!p?.items?.length) return "";
  return `<a class="card alert" href="${p.items.length === 1 ? `#/m/tudas/t/${p.items[0].id}` : "#/m/tudas?t=termek"}"><b>${p.items.length === 1 ? `Új termékkártya: ${esc(p.items[0].name)}` : `${p.items.length} termékkártya vár nyugtázásra`}</b><span class="muted"> – elolvasom</span></a>`;
}

// ---------------- „Mi a teendő, ha…” ----------------

export const whatIfButton = (logKind, cls = "secondary") => `<button type="button" class="${cls} kb-whatif" data-whatif="${esc(logKind)}">Mi a teendő, ha…?</button>`;

/** A gombok bekötése egy tárolón belül (a CSP miatt nincs beágyazott eseménykezelő). */
export function bindWhatIf(root) {
  for (const b of root.querySelectorAll("[data-whatif]")) b.onclick = () => openWhatIf(b.dataset.whatif);
}

export async function openWhatIf(logKind) {
  let host = document.getElementById("kb-sheet");
  if (!host) {
    host = document.createElement("div");
    host.id = "kb-sheet";
    document.body.appendChild(host);
  }
  const close = () => (host.innerHTML = "");
  host.innerHTML = `<div class="sheet-backdrop kb-top"></div>
    <section class="sheet kb-top kb-whatif-sheet" role="dialog" aria-label="Mi a teendő, ha…">
      <div class="row-between"><h2>Mi a teendő, ha…?</h2><button class="icon" id="kbx" aria-label="Bezárás">✕</button></div>
      <div id="kbw"><p class="muted">Betöltés…</p></div>
    </section>`;
  host.querySelector("#kbx").onclick = close;
  host.querySelector(".sheet-backdrop").onclick = close;
  const box = host.querySelector("#kbw");
  try {
    const r = await api(`/api/knowledge/cards?log=${encodeURIComponent(logKind)}`);
    box.innerHTML = r.items.length
      ? r.items.map((k, i) => `<details class="kb-faq" ${i === 0 ? "open" : ""}><summary>${esc(k.title)}</summary>${md(k.body)}</details>`).join("") +
        `<p><a href="#/m/tudas" id="kball">Tudástár: minden szabály, helyzetkártya, allergén →</a></p>`
      : `<p class="muted">Ehhez a naplóhoz nincs külön kártya.</p><p><a href="#/m/tudas" id="kball">Tudástár →</a></p>`;
    box.querySelector("#kball").onclick = close;
  } catch (e) {
    box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
  }
}

// ======================================================================
// Backoffice: kártyák, ételek és italok
// ======================================================================

const linesOf = (s) => String(s || "").split("\n").map((x) => x.trim()).filter(Boolean);

/** #/bo/tudastar[?id=…|?uj=szabaly|helyzet] */
export async function pageKnowledgeAdmin(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const m = await meta();
  if (q.get("id") || q.get("uj")) return cardEditor(main, m, q.get("id"), q.get("uj"));
  const r = await api("/api/knowledge/cards?all=1");
  const drafts = r.items.filter((k) => k.status === "tervezet");
  const table = (kind) => `<table class="log"><thead><tr><th>Cím</th><th>Naplók</th><th>Állapot</th><th>Módosítva</th></tr></thead><tbody>${r.items
    .filter((k) => k.kind === kind)
    .map(
      (k) => `<tr class="${k.active ? "" : "muted"}"><td><a href="#/bo/tudastar?id=${k.id}">${esc(k.title)}</a></td><td class="small">${k.logKinds.map((l) => esc(m.logKinds[l] || l)).join(", ")}</td>
        <td><span class="pill ${k.status === "tervezet" ? "warn" : "ok"}">${k.status === "tervezet" ? "tervezet" : "jóváhagyva"}</span>${k.active ? "" : ' <span class="badge off">kikapcsolva</span>'}</td>
        <td class="small">${k.updatedAt ? fmtDateTime(k.updatedAt) : "induló tartalom"}</td></tr>`,
    )
    .join("")}</tbody></table>`;
  main.innerHTML = `
    <div class="row-between"><h1>Tudástár – kártyák</h1><span><a class="button auto" href="#/bo/tudastar?uj=szabaly">Új szabálykártya</a> <a class="button auto" href="#/bo/tudastar?uj=helyzet">Új helyzetkártya</a></span></div>
    <p class="muted">A dolgozók csak a jóváhagyott, bekapcsolt kártyákat látják. Szöveg módosítása után a kártya újra jóváhagyásra vár, hacsak a mentéssel együtt jóvá nem hagyod.</p>
    ${drafts.length ? `<p class="hc-alert"><b>${drafts.length} kártya vár jóváhagyásra:</b> ${drafts.map((k) => `<a href="#/bo/tudastar?id=${k.id}">${esc(k.title)}</a>`).join(", ")}</p>` : ""}
    <h2>Helyzetkártyák</h2>${table("helyzet")}
    <h2>Szabálykártyák</h2>${table("szabaly")}`;
}

async function cardEditor(main, m, id, newKind) {
  const k = id
    ? await api(`/api/knowledge/cards/${encodeURIComponent(id)}`)
    : { kind: newKind === "helyzet" ? "helyzet" : "szabaly", title: "", body: "", steps: [], donts: [], notify: newKind === "helyzet" ? "vezető" : "", phones: [], incident: null, tags: [], logKinds: [], source: "", active: true, sort: 0, status: "tervezet" };
  const phonesText = k.phones.map((p) => `${p.number} ${p.label}`).join("\n");
  main.innerHTML = `
    <div class="row-between"><h1>${id ? esc(k.title) : k.kind === "helyzet" ? "Új helyzetkártya" : "Új szabálykártya"}</h1>
      <span class="pill ${k.status === "tervezet" ? "warn" : "ok"}">${k.status === "tervezet" ? "tervezet" : `jóváhagyva${k.approvedAt ? " " + fmtDate(k.approvedAt) : ""}${k.approvedByName ? ", " + esc(k.approvedByName) : ""}`}</span></div>
    <form id="kf" class="card bo-form">
      <label>Fajta<select name="kind">${Object.entries(m.cardKinds).map(([v, t]) => `<option value="${v}" ${v === k.kind ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Cím<input name="title" required maxlength="120" value="${esc(k.title)}"></label>
      <div data-for="helyzet">
        <label>Teendők sorrendben (soronként egy)<textarea name="steps" rows="7">${esc(k.steps.join("\n"))}</textarea></label>
        <label>Mit ne tegyél (soronként egy)<textarea name="donts" rows="3">${esc(k.donts.join("\n"))}</textarea></label>
        <label>Kit értesítsen<input name="notify" value="${esc(k.notify || "")}" placeholder="vezető"></label>
        <label>Hívható számok (soronként: szám, utána a felirat)<textarea name="phones" rows="3" placeholder="112 Általános segélyhívó">${esc(phonesText)}</textarea></label>
        <label>Előre kitöltött jelentés<select name="incident"><option value="">nincs</option>${Object.entries(m.incidents)
          .map(([v, t]) => `<option value="${v}" ${v === k.incident ? "selected" : ""}>${esc(t)}</option>`)
          .join("")}</select></label>
      </div>
      <label>Szöveg <span class="muted small">(üres sor: új bekezdés · „- ” lista · „1. ” számozott lista · **félkövér** · „## ” alcím)</span><textarea name="body" rows="14">${esc(k.body)}</textarea></label>
      <details><summary>Előnézet</summary><div id="prev" class="card"></div></details>
      <fieldset class="chk-grid"><legend>„Mi a teendő, ha…” – mely naplóknál jelenjen meg</legend>${Object.entries(m.logKinds)
        .map(([v, t]) => `<label class="chk"><input type="checkbox" name="log" value="${v}" ${k.logKinds.includes(v) ? "checked" : ""}> ${esc(t)}</label>`)
        .join("")}</fieldset>
      <label>Címkék (vesszővel; „eltérés” = a határérték-túllépés kártyái elöl jelennek meg)<input name="tags" value="${esc(k.tags.join(", "))}"></label>
      <label>Forrás<input name="source" value="${esc(k.source || "")}"></label>
      <label>Sorrend<input type="number" name="sort" min="0" max="10000" value="${k.sort}"></label>
      <label class="chk"><input type="checkbox" name="active" ${k.active ? "checked" : ""}> Bekapcsolva (a dolgozók látják, ha jóváhagyott)</label>
      <div class="inline-actions">
        <button class="secondary" type="submit" data-approve="0">Mentés tervezetként</button>
        <button class="primary" type="submit" data-approve="1">Mentés és jóváhagyás</button>
        ${id ? `<a class="button auto" href="#/m/tudas/k/${id}">Megnézem telefonos nézetben</a>` : ""}
      </div>
      <p class="error" id="kerr"></p>
    </form>
    <a href="#/bo/tudastar">← Kártyák</a>`;
  const f = main.querySelector("#kf");
  const sync = () => (f.querySelector("[data-for=helyzet]").hidden = f.kind.value !== "helyzet");
  f.kind.onchange = sync;
  sync();
  const prev = main.querySelector("#prev");
  const drawPrev = () => (prev.innerHTML = md(f.body.value));
  f.body.oninput = drawPrev;
  drawPrev();
  let approve = false;
  for (const b of f.querySelectorAll("button[type=submit]")) b.onclick = () => (approve = b.dataset.approve === "1");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = {
      kind: f.kind.value,
      title: f.title.value,
      body: f.body.value,
      steps: linesOf(f.steps.value),
      donts: linesOf(f.donts.value),
      notify: f.notify.value,
      phones: linesOf(f.phones.value).map((l) => {
        const mm = /^([+\d][\d\s/-]*)\s*(.*)$/.exec(l);
        return mm ? { number: mm[1].replace(/\s/g, ""), label: mm[2] } : { number: "", label: l };
      }),
      incident: f.incident.value || null,
      tags: f.tags.value.split(",").map((x) => x.trim()).filter(Boolean),
      logKinds: [...f.querySelectorAll("input[name=log]:checked")].map((x) => x.value),
      source: f.source.value,
      sort: Number(f.sort.value) || 0,
      active: f.active.checked,
      approve,
    };
    try {
      if (id) await api(`/api/knowledge/cards/${id}`, { method: "PUT", body });
      else {
        const r = await api("/api/knowledge/cards", { body });
        id = r.id;
      }
      toast(approve ? "Mentve és jóváhagyva." : "Mentve tervezetként.");
      go(`#/bo/tudastar?id=${id}`);
    } catch (e) {
      main.querySelector("#kerr").textContent = e.message;
    }
  };
}

/** #/bo/etelek[?id=…|?uj=etel|ital] – allergénmátrix (M3), készítési mód (M2), termékkártya. */
export async function pageDishesAdmin(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const m = await meta();
  if (q.get("id") || q.get("uj")) return dishEditor(main, m, q.get("id"), q.get("uj"));
  const r = await api("/api/knowledge/dishes?all=1");
  const letters = Object.keys(m.allergens);
  const unchecked = r.items.filter((d) => d.active && !d.allergenChecked).length;
  const needCard = r.items.filter((d) => d.active && d.needsCard);
  let lastGroup = null;
  main.innerHTML = `
    <div class="row-between"><h1>Ételek és italok</h1><span><a class="button auto" href="#/bo/etelek?uj=etel">Új étel</a> <a class="button auto" href="#/bo/etelek?uj=ital">Új ital</a></span></div>
    <p class="muted">Allergénmátrix (M3), készítési mód (M2) és termékkártya. Az allergén csak itt szerkeszthető. Különleges ital: ${huf(r.threshold)} fölött automatikusan (az árküszöb a Beállításokban), tételenként kézzel felülírható.</p>
    ${unchecked ? `<p class="hc-alert">${unchecked} tétel allergénadata még nincs ellenőrizve a recept és a címkék alapján. A dolgozók ezeknél „kérdezd a konyhát” figyelmeztetést látnak.</p>` : ""}
    ${needCard.length ? `<p class="hc-alert">Különleges ital, még kártya nélkül: ${needCard.map((d) => `<a href="#/bo/etelek?id=${d.id}">${esc(d.name)}</a>`).join(", ")}</p>` : ""}
    <div class="table-wrap"><table class="log kb-matrix"><thead><tr><th>Tétel</th>${letters.map((l) => `<th title="${esc(m.allergens[l])}">${l}</th>`).join("")}<th>M2</th><th>Ellenőrizve</th><th>Kártya</th></tr></thead><tbody>
    ${r.items
      .map((d) => {
        const g = d.menuGroup || (d.kind === "ital" ? "Italok" : "Egyéb");
        const head = g !== lastGroup ? `<tr class="grp"><th colspan="${letters.length + 4}">${esc((lastGroup = g))}</th></tr>` : "";
        return `${head}<tr class="${d.active ? "" : "muted"}"><td><a href="#/bo/etelek?id=${d.id}">${esc(d.name)}</a>${d.price ? ` <span class="muted small">${huf(d.price)}</span>` : ""}${d.special ? ' <span class="pill kb-special">különleges</span>' : ""}${d.isNew ? ' <span class="pill ok">új</span>' : ""}</td>
          ${letters.map((l) => `<td class="c">${d.allergens.includes(l) ? "●" : ""}</td>`).join("")}<td>${esc(d.prepMode || "")}</td>
          <td>${d.allergenChecked ? `<span class="pill ok">${fmtDate(d.allergenCheckedAt)}</span>` : `<span class="pill warn" title="${esc(d.allergenNote || "")}">ellenőrizendő</span>`}</td>
          <td>${d.hasCard ? `v${d.cardVersion}${d.ackRequired ? " · nyugtázás" : ""}` : d.needsCard ? '<span class="pill warn">kell</span>' : ""}</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
}

async function dishEditor(main, m, id, newKind) {
  const d = id
    ? await api(`/api/knowledge/dishes/${encodeURIComponent(id)}`)
    : { kind: newKind === "ital" ? "ital" : "etel", menuGroup: "", name: "", price: null, allergens: [], allergenNote: "", allergenChecked: false, prepMode: "", prepNote: "", specialManual: null, description: "", origin: "", taste: "", serving: "", faq: [], photoId: null, isNew: true, ackRequired: false, active: true, sort: 0, cardVersion: 0 };
  const acks = id && d.ackRequired && d.cardVersion > 0 ? await api(`/api/knowledge/dishes/${id}/acks`).catch(() => null) : null;
  const faqText = d.faq.map((x) => `K: ${x.q}\nV: ${x.a}`).join("\n\n");
  main.innerHTML = `
    <div class="row-between"><h1>${id ? esc(d.name) : d.kind === "ital" ? "Új ital" : "Új étel"}</h1>${id ? `<a class="button auto" href="#/m/tudas/t/${id}">Telefonos nézet</a>` : ""}</div>
    <form id="df" class="bo-form">
      <section class="card">
        <h2>Alapadatok</h2>
        <label>Fajta<select name="kind"><option value="etel" ${d.kind === "etel" ? "selected" : ""}>Étel</option><option value="ital" ${d.kind === "ital" ? "selected" : ""}>Ital</option></select></label>
        <label>Név<input name="name" required maxlength="120" value="${esc(d.name)}"></label>
        <label>Étlapcsoport<input name="menuGroup" value="${esc(d.menuGroup || "")}"></label>
        <label>Ár (Ft, az étlap / itallap szerint)<input name="price" inputmode="numeric" value="${d.price ?? ""}"></label>
        <label>Különleges<select name="special">
          <option value="" ${d.specialManual === null ? "selected" : ""}>árküszöb szerint (${huf(m.specialThreshold)})</option>
          <option value="1" ${d.specialManual === 1 ? "selected" : ""}>igen, kézzel megjelölve</option>
          <option value="0" ${d.specialManual === 0 ? "selected" : ""}>nem, kézzel kivéve</option></select></label>
        <label>Sorrend<input type="number" name="sort" min="0" max="10000" value="${d.sort}"></label>
        <label class="chk"><input type="checkbox" name="active" ${d.active ? "checked" : ""}> A kínálatban van (aktív)</label>
      </section>
      <section class="card">
        <h2>Allergének (M3)</h2>
        <div class="alg-pick">${Object.entries(m.allergens)
          .map(([l, t]) => `<label class="alg-btn ${d.allergens.includes(l) ? "on" : ""}"><input type="checkbox" name="alg" value="${l}" ${d.allergens.includes(l) ? "checked" : ""}> <b>${l}</b> ${esc(t)}</label>`)
          .join("")}</div>
        <label>Megjegyzés, ellenőrizendő tételek<textarea name="allergenNote" rows="2">${esc(d.allergenNote || "")}</textarea></label>
        <label class="chk"><input type="checkbox" name="allergenChecked" ${d.allergenChecked ? "checked" : ""}> A recept és az alapanyagok címkéje alapján ellenőriztem${d.allergenChecked && d.allergenCheckedAt ? ` (${fmtDate(d.allergenCheckedAt)}${d.allergenCheckedByName ? ", " + esc(d.allergenCheckedByName) : ""})` : ""}</label>
        <p class="muted small">Ha az allergének változnak, és nem pipálod be újra, a tétel „ellenőrizendő” lesz.</p>
        <h2>Készítési mód (M2)</h2>
        <label>Jel (${Object.keys(m.prepModes).join(", ")}; két lehetőség: „M vagy H”)<input name="prepMode" value="${esc(d.prepMode || "")}" placeholder="R"></label>
        <p class="muted small">${Object.entries(m.prepModes).map(([k, t]) => `<b>${k}</b> ${esc(t)}`).join(" · ")}</p>
        <label>Megjegyzés<input name="prepNote" value="${esc(d.prepNote || "")}"></label>
      </section>
      <section class="card">
        <h2>Termékkártya</h2>
        <p class="muted small">A tartalom változása új változatot jelent; ha nyugtázást kérsz, a dolgozók értesítést kapnak.</p>
        <label>Mi ez (2–3 mondat, ahogy a vendégnek elmondanád)<textarea name="description" rows="3">${esc(d.description || "")}</textarea></label>
        <label>Honnan jön, mi a története<textarea name="origin" rows="3">${esc(d.origin || "")}</textarea></label>
        <label>Ízvilág és jellemzők<textarea name="taste" rows="3">${esc(d.taste || "")}</textarea></label>
        <label>Hogyan kínáld<textarea name="serving" rows="3">${esc(d.serving || "")}</textarea></label>
        <label>Gyakori vendégkérdések (K: kérdés, V: válasz; üres sor a párok között)<textarea name="faq" rows="5">${esc(faqText)}</textarea></label>
        <label>Fénykép</label>
        ${d.photoId ? `<div id="curph">${photoStrip([{ id: d.photoId, contentType: "image/" }])}<label class="chk"><input type="checkbox" name="dropPhoto"> Fénykép eltávolítása</label></div>` : ""}
        <div id="ph"></div>
        <label class="chk"><input type="checkbox" name="isNew" ${d.isNew ? "checked" : ""}> Új a kínálatban</label>
        <label class="chk"><input type="checkbox" name="ackRequired" ${d.ackRequired ? "checked" : ""}> Mindenki nyugtázza (értesítést kapnak)</label>
        ${
          acks
            ? `<details><summary>Nyugtázás (v${acks.version}): ${acks.people.filter((p) => p.at).length} / ${acks.people.length}</summary><ul>${acks.people
                .map((p) => `<li>${esc(p.name)}: ${p.at ? fmtDateTime(p.at) : '<span class="pill warn">még nem</span>'}</li>`)
                .join("")}</ul></details>`
            : ""
        }
      </section>
      <button class="primary" type="submit">Mentés</button>
      <p class="error" id="derr"></p>
    </form>
    <a href="#/bo/etelek">← Ételek és italok</a>`;
  const f = main.querySelector("#df");
  for (const cb of f.querySelectorAll("input[name=alg]")) cb.onchange = () => cb.parentElement.classList.toggle("on", cb.checked);
  const picker = photoPicker(main.querySelector("#ph"), { max: 1 });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (picker.busy()) return (main.querySelector("#derr").textContent = "Várd meg, amíg a fénykép feltöltődik.");
    const faq = f.faq.value
      .split(/\n\s*\n/)
      .map((blk) => {
        const qm = /K:\s*([\s\S]*?)\n\s*V:\s*([\s\S]*)/.exec(blk.trim());
        return qm ? { q: qm[1].trim(), a: qm[2].trim() } : null;
      })
      .filter(Boolean);
    const newPhoto = picker.ids()[0];
    const body = {
      kind: f.kind.value,
      name: f.name.value,
      menuGroup: f.menuGroup.value,
      price: f.price.value,
      special: f.special.value === "" ? null : f.special.value === "1",
      sort: Number(f.sort.value) || 0,
      active: f.active.checked,
      allergens: [...f.querySelectorAll("input[name=alg]:checked")].map((x) => x.value),
      allergenNote: f.allergenNote.value,
      allergenChecked: f.allergenChecked.checked,
      prepMode: f.prepMode.value,
      prepNote: f.prepNote.value,
      description: f.description.value,
      origin: f.origin.value,
      taste: f.taste.value,
      serving: f.serving.value,
      faq,
      photoId: newPhoto || (f.dropPhoto?.checked ? null : d.photoId),
      isNew: f.isNew.checked,
      ackRequired: f.ackRequired.checked,
    };
    try {
      if (id) await api(`/api/knowledge/dishes/${id}`, { method: "PUT", body });
      else id = (await api("/api/knowledge/dishes", { body })).id;
      toast("Mentve.");
      go(`#/bo/etelek?id=${id}`);
    } catch (e) {
      main.querySelector("#derr").textContent = e.message;
    }
  };
}

