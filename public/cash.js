// Kasszazárás (6. ütem): napi zárólap a Bisztróra vagy kitelepülésre, címletjegyzékkel, egyeztetéssel,
// bizonylatfotókkal; lezárás után csak indoklással javítható, a változásnapló a zárás mellett látható.
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { state, go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

const huf = (n) => (n === null || n === undefined || Number.isNaN(n) ? "–" : `${Math.round(n).toLocaleString("hu-HU")} Ft`);
const signed = (n) => (n === null ? "–" : n === 0 ? "0 Ft" : `${n > 0 ? "+" : "−"}${huf(Math.abs(n))}`);
const parseFt = (s) => {
  const t = String(s ?? "").replace(/[\s. ]/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

/** Ugyanaz a számítás, mint a kiszolgálón (src/cash.ts summarize), az élő kijelzéshez. */
export function summarize(m, vals, denoms) {
  const lines = m.denoms.map((d) => ({ denom: d, count: denoms[d] || 0, amount: d * (denoms[d] || 0) }));
  const counted = lines.reduce((s, l) => s + l.amount, 0);
  const has = (k) => typeof vals[k] === "number" && !Number.isNaN(vals[k]);
  const v = (k) => (has(k) ? vals[k] : 0);
  const cardDiff = has("kartya_terminal") && has("kartya_penztargep") ? v("kartya_terminal") - v("kartya_penztargep") : null;
  const expectedCash = has("nyito") && has("kp_penztargep") ? v("nyito") + v("kp_penztargep") + v("befizetes") - v("kifizetes") : null;
  const cashDiff = expectedCash === null ? null : counted - expectedCash;
  const turnoverDiff = has("forgalom") && has("kp_penztargep") && has("kartya_penztargep") ? v("forgalom") - (v("kp_penztargep") + v("kartya_penztargep")) : null;
  return { lines, counted, cardDiff, expectedCash, cashDiff, turnoverDiff, envelope: Math.max(0, counted - m.float), hasDifference: !!cardDiff || !!cashDiff || !!turnoverDiff };
}

let META = null;
const meta = async () => (META ??= await api("/api/cash/meta"));

/** Kártya a Mai teendőim képernyőre (akinél a Kasszazárás jog be van kapcsolva). */
export function cashCard(today) {
  if (!today?.canRecord) return "";
  const b = today.items.find((x) => x.place === "bisztro");
  const others = today.items.filter((x) => x.place !== "bisztro");
  return `
    <section class="card" id="cashcard">
      <div class="row-between"><h2>Kasszazárás</h2><a href="#/kassza" class="small">Zárásaim →</a></div>
      ${
        !b
          ? `<p class="muted small">Záráskor töltsd ki a napi zárólapot: forgalom, kártya, címletjegyzék, bizonylatfotók.</p><button class="primary" id="cash-new">Mai kasszazárás</button>`
          : b.status === "lezart"
            ? `<p><span class="pill megfelelo">Lezárva</span> <a href="#/kassza/${b.id}">A mai zárás →</a></p>`
            : `<p><span class="pill warn">Piszkozat</span> A mai zárás még nincs lezárva.</p><a class="button primary" href="#/kassza/${b.id}">Folytatom</a>`
      }
      ${others.map((x) => `<p class="small"><a href="#/kassza/${x.id}">Kitelepülés: ${esc(x.placeName)}</a> · ${x.status === "lezart" ? "lezárva" : "piszkozat"}</p>`).join("")}
    </section>`;
}

export function bindCashCard() {
  const b = document.getElementById("cash-new");
  if (b)
    b.onclick = async () => {
      b.disabled = true;
      try {
        const r = await api("/api/cash", { body: { place: "bisztro" } });
        go(`#/kassza/${r.id}`);
      } catch (e) {
        b.disabled = false;
        toast(e.message, "bad");
      }
    };
}

/** #/kassza – saját zárások (vezetőnek a backoffice-ban a teljes lista). */
export async function renderCashList() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, list;
  try {
    [m, list] = await Promise.all([meta(), api("/api/cash")]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $app.innerHTML = `
    <h1 class="page-title">Kasszazárás</h1>
    ${
      m.canRecord
        ? `<section class="card"><h2>Új zárás</h2>
            <form id="cn" class="cash-new">
              <label for="cn-day">Nap</label><input type="date" id="cn-day" name="day" value="${m.today}" max="${m.today}">
              <div class="seg"><label><input type="radio" name="place" value="bisztro" checked><span>Bisztró</span></label><label><input type="radio" name="place" value="kitelepules"><span>Kitelepülés</span></label></div>
              <div id="cn-name" hidden><label for="cn-pn">Kitelepülés helyszíne</label><input id="cn-pn" name="placeName" placeholder="pl. Szentendrei borfesztivál"></div>
              <button class="primary" type="submit">Zárólap megnyitása</button>
              <p class="error" id="cn-err"></p>
            </form></section>`
        : ""
    }
    <section class="card"><h2>Zárások (elmúlt 31 nap)</h2>
      ${list.items.length ? `<div class="hc-list">${list.items.map(row).join("")}</div>` : `<p class="muted">Még nincs zárás.</p>`}
    </section>
    <a href="#/">← Vissza</a>`;
  const f = document.getElementById("cn");
  if (f) {
    f.onchange = () => (document.getElementById("cn-name").hidden = f.place.value !== "kitelepules");
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api("/api/cash", { body: { day: f.day.value, place: f.place.value, placeName: f.placeName.value } });
        go(`#/kassza/${r.id}`);
      } catch (ex) {
        document.getElementById("cn-err").textContent = ex.message;
      }
    };
  }
}

function row(x) {
  const s = x.summary;
  return `<a class="hc-row" href="#/kassza/${x.id}"><span class="hc-ic">🧾</span>
    <span class="grow"><b>${fmtDate(x.day + "T12:00:00Z")}</b> · ${esc(x.placeLabel)}<br>
    <span class="muted small">${esc(x.cashierName || "")} · forgalom ${huf(x.vals.forgalom)}${s.cashDiff ? ` · készpénz ${signed(s.cashDiff)}` : ""}${s.cardDiff ? ` · kártya ${signed(s.cardDiff)}` : ""}</span></span>
    <span class="pill ${x.status === "lezart" ? (s.hasDifference ? "elteres" : "megfelelo") : "var"}">${x.status === "lezart" ? (s.hasDifference ? "Eltéréssel" : "Lezárva") : "Piszkozat"}</span></a>`;
}

/** #/kassza/<id> – zárólap kitöltése, lezárása, javítása. */
export async function renderCashForm(id, { correcting = false } = {}) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let m, c;
  try {
    [m, c] = await Promise.all([meta(), api(`/api/cash/${id}`)]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const closed = c.status === "lezart";
  const editable = (!closed && c.canEdit) || correcting;
  const dis = editable ? "" : "disabled";
  const draftKey = `kassza-${id}`;
  let draft = null;
  if (!closed) {
    try {
      draft = JSON.parse(localStorage.getItem(draftKey) || "null");
    } catch {
      /* */
    }
  }
  const vals = { ...c.vals, ...(draft?.vals || {}) };
  const denoms = { ...c.denoms, ...(draft?.denoms || {}) };
  const corrected = new Set(c.log.filter((l) => l.action === "correct").map((l) => l.field));
  const people = m.people.length ? m.people : c.cashierId ? [{ id: c.cashierId, name: c.cashierName }] : [];
  const fieldRow = (f) => {
    const v = vals[f.key];
    return `<div class="cash-f"><label for="v_${f.key}">${esc(f.label)}${f.required ? "" : ` <span class="muted small">(ha volt)</span>`}${corrected.has(f.label) ? ` <span class="pill warn small">javítva</span>` : ""}</label>
      <div class="ft"><input id="v_${f.key}" name="v_${f.key}" inputmode="numeric" value="${v === undefined || v === null ? "" : Number(v).toLocaleString("hu-HU")}" ${dis}><span>Ft</span></div></div>`;
  };
  const group = (g, title) => `<section class="card"><h2>${title}</h2>${m.fields.filter((f) => f.group === g).map(fieldRow).join("")}<div class="cash-calc" data-calc="${g}"></div></section>`;
  const kindOf = (aid) => m.attKinds[c.attKinds[aid]] || "Bizonylat";
  $app.innerHTML = `
    <h1 class="page-title">Kasszazárás</h1>
    <section class="card">
      <div class="row-between"><div><b>${fmtDate(c.day + "T12:00:00Z")}</b> · ${esc(c.placeLabel)}</div>
      <span class="pill ${closed ? "megfelelo" : "var"}">${closed ? "Lezárva" : "Piszkozat"}</span></div>
      ${closed ? `<p class="muted small">Lezárta ${esc(c.closedByName || "")}, ${fmtDateTime(c.closedAt)}${c.version > 1 ? ` · ${c.version - 1}× javítva` : ""}</p>` : ""}
      <label for="cashier">(Fő)pultos</label>
      <select id="cashier" name="cashier" ${dis}>${people.map((p) => `<option value="${p.id}" ${p.id === c.cashierId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
    </section>
    <form id="cf" novalidate>
      ${group("forgalom", "Forgalom")}
      ${group("kartya", "Kártya")}
      ${group("keszpenz", "Készpénz")}
      <section class="card"><h2>Címletjegyzék <span class="muted small">(a fiók tartalma)</span></h2>
        <table class="cash-denoms"><thead><tr><th>Címlet</th><th>Darab</th><th>Összeg</th></tr></thead><tbody>
        ${m.denoms
          .map(
            (d) => `<tr><td>${d.toLocaleString("hu-HU")} Ft</td><td><input name="d_${d}" inputmode="numeric" value="${denoms[d] || ""}" ${dis} aria-label="${d} forintos darabszám"></td><td class="num" data-sub="${d}"></td></tr>`,
          )
          .join("")}
        </tbody><tfoot><tr><th colspan="2">Végösszeg</th><th class="num" id="d-total"></th></tr></tfoot></table>
      </section>
      <section class="card" id="recon"></section>
      <section class="card"><h2>Megjegyzés</h2>
        <textarea name="note" rows="3" ${dis} placeholder="Eltérésnél kötelező: mi lehet az oka?">${esc((draft?.note ?? c.note) || "")}</textarea>
      </section>
      <section class="card"><h2>Bizonylatok fényképe</h2>
        ${c.attachments.length ? `<div class="cash-att">${c.attachments.map((a) => `<div><span class="muted small">${esc(kindOf(a.id))}</span>${photoStrip([a])}</div>`).join("")}</div>` : ""}
        ${
          editable
            ? Object.entries(m.attKinds)
                .map(([k, t]) => `<details class="cash-ph"><summary>+ ${esc(t)}</summary><div data-ph="${k}"></div></details>`)
                .join("")
            : c.attachments.length
              ? ""
              : `<p class="muted">Nincs csatolt bizonylat.</p>`
        }
      </section>
      ${correcting ? `<section class="card"><h2>A javítás indoka (kötelező)</h2><textarea name="reason" rows="2" required></textarea><p class="muted small">Minden módosított mező régi és új értéke a változásnaplóba kerül.</p></section>` : ""}
      <p class="error" id="cerr"></p>
      ${
        editable
          ? correcting
            ? `<div class="inline-actions"><button class="primary big" type="submit" data-act="correct">Javítás mentése</button><a class="button" href="#/kassza/${id}">Mégse</a></div>`
            : `<div class="inline-actions"><button class="secondary big" type="submit" data-act="save">Mentés (piszkozat)</button><button class="primary big" type="submit" data-act="close">Lezárás</button></div>
               <p class="muted small">Lezárás után a zárás csak indoklással javítható. A beírt értékeket a telefon megőrzi, amíg nem mented.</p>`
          : closed && c.canEdit
            ? `<a class="button" href="#/kassza/${id}?javit=1">Javítás indoklással</a>`
            : ""
      }
    </form>
    <section class="card"><div class="row-between"><h2>Változásnapló</h2><a class="small" href="/api/cash/export.xlsx?from=${c.day}&to=${c.day}">Letöltés Excelben</a></div>
      ${
        c.log.length
          ? `<ul class="cash-log">${c.log
              .map((l) => {
                const o = fmtVal(l.old_value);
                const n = fmtVal(l.new_value);
                return `<li><span class="muted small">${fmtDateTime(l.at)} · ${esc(l.user_name || "")}</span><br><b>${esc(ACTION[l.action] || l.action)}${l.field ? `: ${esc(l.field)}` : ""}</b>${
                  o || n ? `<br>${o ? `<s>${esc(o)}</s> → ` : ""}${esc(n)}` : ""
                }${l.reason ? `<br><span class="small">Indoklás: ${esc(l.reason)}</span>` : ""}</li>`;
              })
              .join("")}</ul>`
          : `<p class="muted">Nincs bejegyzés.</p>`
      }
    </section>
    <a href="${state.me.isLeader ? "#/bo/kassza" : "#/kassza"}">← Kasszazárások</a>`;

  const form = document.getElementById("cf");
  const pickers = {};
  for (const el of form.querySelectorAll("[data-ph]")) pickers[el.dataset.ph] = photoPicker(el, { max: 3 });
  const read = () => {
    const v = {};
    for (const f of m.fields) {
      const n = parseFt(form.elements[`v_${f.key}`].value);
      if (n !== null) v[f.key] = n;
    }
    const d = {};
    for (const x of m.denoms) {
      const n = parseFt(form.elements[`d_${x}`].value);
      if (n) d[x] = n;
    }
    return { vals: v, denoms: d, note: form.note.value };
  };
  const draw = () => {
    const r = read();
    const s = summarize(m, r.vals, r.denoms);
    for (const l of s.lines) form.querySelector(`[data-sub="${l.denom}"]`).textContent = l.count ? huf(l.amount) : "";
    document.getElementById("d-total").textContent = huf(s.counted);
    const bad = (n) => (n ? "bad" : n === 0 ? "ok" : "");
    form.querySelector('[data-calc="kartya"]').innerHTML = `<div class="cash-line ${bad(s.cardDiff)}"><span>Különbözet (terminál − pénztárgép)</span><b>${signed(s.cardDiff)}</b></div>`;
    form.querySelector('[data-calc="keszpenz"]').innerHTML = `<div class="cash-line"><span>Elvárt fióktartalom (nyitó + készpénz + befizetés − kifizetés)</span><b>${huf(s.expectedCash)}</b></div>`;
    document.getElementById("recon").innerHTML = `
      <h2>Egyeztetés</h2>
      <div class="cash-line"><span>A fiók tartalma (címletjegyzék)</span><b>${huf(s.counted)}</b></div>
      <div class="cash-line"><span>Elvárt</span><b>${huf(s.expectedCash)}</b></div>
      <div class="cash-line ${bad(s.cashDiff)}"><span>Készpénz-különbözet</span><b>${signed(s.cashDiff)}</b></div>
      <div class="cash-line ${bad(s.cardDiff)}"><span>Kártya-különbözet</span><b>${signed(s.cardDiff)}</b></div>
      <div class="cash-line ${bad(s.turnoverDiff)}"><span>Forgalom − (készpénz + kártya a pénztárgép szerint)</span><b>${signed(s.turnoverDiff)}</b></div>
      ${s.hasDifference ? `<p class="hc-alert">Eltérés van: a megjegyzésben írd le, mi lehet az oka.</p>` : ""}
      <p class="cash-env">Záráskor: <b>${huf(s.envelope)}</b> borítékban a széfbe, a fiókban <b>${huf(m.float)}</b> váltó marad.</p>`;
  };
  form.addEventListener("input", () => {
    draw();
    if (!closed)
      try {
        localStorage.setItem(draftKey, JSON.stringify(read()));
      } catch {
        /* */
      }
  });
  draw();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const act = e.submitter?.dataset.act || "save";
    if (Object.values(pickers).some((p) => p.busy())) return toast("Várd meg, amíg a fénykép feltöltődik.", "warn");
    const r = read();
    if ([...Object.values(r.vals), ...Object.values(r.denoms)].some((n) => Number.isNaN(n))) return (document.getElementById("cerr").textContent = "Csak számot írj a mezőkbe.");
    const body = {
      ...r,
      cashierId: document.getElementById("cashier").value,
      attachments: Object.entries(pickers).flatMap(([kind, p]) => p.ids().map((aid) => ({ id: aid, kind }))),
    };
    const btns = form.querySelectorAll("button[type=submit]");
    btns.forEach((b) => (b.disabled = true));
    try {
      if (act === "correct") {
        await api(`/api/cash/${id}/correct`, { body: { ...body, reason: form.reason.value } });
        toast("Javítás mentve, a változásnaplóban látszik.");
        return go(`#/kassza/${id}`);
      }
      if (act === "close") {
        const res = await api(`/api/cash/${id}/close`, { body });
        clearDraft();
        alertEnvelope(res);
        return renderCashForm(id);
      }
      await api(`/api/cash/${id}`, { method: "PUT", body });
      clearDraft();
      toast("Mentve (piszkozat).");
      renderCashForm(id);
    } catch (ex) {
      btns.forEach((b) => (b.disabled = false));
      document.getElementById("cerr").textContent = ex.message;
      if (ex.data?.needsNote) form.note.focus();
    }
  };
  function clearDraft() {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* */
    }
  }
}

function alertEnvelope(res) {
  const box = document.createElement("div");
  box.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-label="Lezárva"><h2>Lezárva</h2>
    <p class="cash-env big">Tedd <b>${esc(res.envelopeText)}</b>-ot borítékban a széfbe.</p>
    <p>A fiókban <b>${huf(res.float)}</b> váltó marad.</p>
    <button class="primary big" id="env-ok">Rendben, betettem</button></div>`;
  document.body.appendChild(box);
  box.querySelector("#env-ok").onclick = () => box.remove();
}

const ACTION = { create: "Létrehozás", update: "Mentés", close: "Lezárás", correct: "Javítás", export: "Letöltés" };
function fmtVal(s) {
  if (s === null || s === undefined) return "";
  if (/^-?\d+$/.test(s)) return Number(s).toLocaleString("hu-HU");
  if (s.startsWith("{")) {
    try {
      const o = JSON.parse(s);
      if ("boritekba" in o) return `fiók ${huf(o.fiok)}, borítékba ${huf(o.boritekba)}, különbözet: készpénz ${signed(o.keszpenzKulonbozet)}, kártya ${signed(o.kartyaKulonbozet)}`;
      if ("place" in o) return `${o.day}, ${o.place === "kitelepules" ? "kitelepülés: " + o.placeName : "Bisztró"}`;
    } catch {
      /* */
    }
  }
  return s === "null" ? "" : s;
}

/** Backoffice: #/bo/kassza – minden zárás (szuperadmin, könyvelő, külön joggal), Excel-letöltés. */
export async function pageCash(main) {
  const today = new Date().toISOString().slice(0, 10);
  const first = today.slice(0, 8) + "01";
  main.innerHTML = `
    <div class="row-between"><h1>Kasszazárások</h1></div>
    <form id="flt" class="filters">
      <label>Ettől<input type="date" name="from" value="${first}"></label>
      <label>Eddig<input type="date" name="to" value="${today}"></label>
      <label>Hely<select name="place"><option value="">mind</option><option value="bisztro">Bisztró</option><option value="kitelepules">Kitelepülés</option></select></label>
      <button class="primary" type="submit">Szűrés</button>
      <a class="button auto" id="xl" href="#">Letöltés Excelben</a>
    </form>
    <div id="res"></div>`;
  const form = main.querySelector("#flt");
  const load = async () => {
    const f = Object.fromEntries(new FormData(form));
    const qs = new URLSearchParams({ from: f.from, to: f.to });
    if (f.place) qs.set("place", f.place);
    main.querySelector("#xl").href = `/api/cash/export.xlsx?from=${f.from}&to=${f.to}`;
    const r = await api(`/api/cash?${qs}`);
    const tot = r.items.reduce((s, x) => ({ forgalom: s.forgalom + (x.vals.forgalom || 0), env: s.env + (x.status === "lezart" ? x.summary.envelope : 0) }), { forgalom: 0, env: 0 });
    main.querySelector("#res").innerHTML = r.items.length
      ? `<table class="log"><thead><tr><th>Nap</th><th>Hely</th><th>Pultos</th><th class="num">Forgalom</th><th class="num">Kártya-különbözet</th><th class="num">Készpénz-különbözet</th><th class="num">Borítékba</th><th>Állapot</th></tr></thead><tbody>
        ${r.items
          .map(
            (x) => `<tr><td><a href="#/kassza/${x.id}">${esc(x.day)}</a></td><td>${esc(x.placeLabel)}</td><td>${esc(x.cashierName || "")}</td>
            <td class="num">${huf(x.vals.forgalom)}</td><td class="num ${x.summary.cardDiff ? "error" : ""}">${signed(x.summary.cardDiff)}</td>
            <td class="num ${x.summary.cashDiff ? "error" : ""}">${signed(x.summary.cashDiff)}</td><td class="num">${huf(x.summary.envelope)}</td>
            <td><span class="pill ${x.status === "lezart" ? (x.summary.hasDifference ? "elteres" : "megfelelo") : "var"}">${x.status === "lezart" ? (x.summary.hasDifference ? "eltéréssel" : "lezárva") : "piszkozat"}</span>${x.version > 1 ? ` <span class="small muted">${x.version - 1}× javítva</span>` : ""}</td></tr>`,
          )
          .join("")}</tbody><tfoot><tr><th colspan="3">Összesen</th><th class="num">${huf(tot.forgalom)}</th><th></th><th></th><th class="num">${huf(tot.env)}</th><th></th></tr></tfoot></table>`
      : `<p class="muted">Nincs zárás az időszakban.</p>`;
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    load().catch((er) => toast(er.message, "bad"));
  };
  await load();
}
