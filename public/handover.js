// Kasszaátadás műszakváltáskor: a kimenő pultos átszámolja a fiókot és átadja; a bejövő a saját telefonján veszi át.
import { $app, api, esc, fmtDateTime, fmtTime, toast } from "./lib.js";
import { go, reloadMe } from "./app.js";

const DENOMS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5];
const huf = (n) => (n === null || n === undefined || Number.isNaN(n) ? "–" : `${Math.round(n).toLocaleString("hu-HU")} Ft`);
const VAL_LABEL = { nyito: "Napi nyitó (váltó)", forgalom: "Összes forgalom", kartya_terminal: "Kártya (terminál)", kartya_penztargep: "Kártya (pénztárgép)", kp_penztargep: "Készpénz (pénztárgép)", befizetes: "Befizetés", kifizetes: "Kifizetés", sztorno: "Sztornó" };

/** Címletjegyzék-táblázat élő végösszeggel. */
function denomTable(prefix, values = {}) {
  return `<table class="cash-denoms"><thead><tr><th>Címlet</th><th>Darab</th><th>Összeg</th></tr></thead><tbody>
    ${DENOMS.map((d) => `<tr><td>${d.toLocaleString("hu-HU")} Ft</td><td><input name="${prefix}${d}" inputmode="numeric" value="${values[d] || ""}" aria-label="${d} forintos darabszám"></td><td class="num" data-sub="${prefix}${d}"></td></tr>`).join("")}
    </tbody><tfoot><tr><th colspan="2">A fiók tartalma</th><th class="num" data-total="${prefix}"></th></tr></tfoot></table>`;
}

function readDenoms(form, prefix) {
  const d = {};
  let bad = false;
  for (const x of DENOMS) {
    const v = form[`${prefix}${x}`].value.trim();
    if (!v) continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) bad = true;
    else if (n) d[x] = n;
  }
  return { denoms: d, bad, total: Object.entries(d).reduce((s, [k, n]) => s + Number(k) * n, 0) };
}

function bindDenoms(form, prefix) {
  const upd = () => {
    const r = readDenoms(form, prefix);
    for (const x of DENOMS) form.querySelector(`[data-sub="${prefix}${x}"]`).textContent = r.denoms[x] ? huf(x * r.denoms[x]) : "";
    form.querySelector(`[data-total="${prefix}"]`).textContent = huf(r.total);
    return r;
  };
  form.addEventListener("input", upd);
  upd();
}

/** Átadási űrlap a műszakzárás dobozában. onDone: az átadás után (a műszak zárása folytatódhat). */
export async function handoverForm(box, onDone, onCancel) {
  box.innerHTML = `<p class="muted">Betöltés…</p>`;
  let c;
  try {
    c = await api("/api/handover/candidates");
  } catch (e) {
    box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  box.innerHTML = `
    <form id="hof" class="closeform">
      <h3>Kasszaátadás</h3>
      <p class="muted small">Számold át a fiókot, és add át a következő pultosnak. Ő a saját telefonján veszi át: a napi zárólap az eddigi adatokkal együtt az övé lesz, és ő zár a nap végén.</p>
      <label>Kinek adod át?</label>
      <select name="to">
        <option value="">Bármelyik pultos (aki elsőként átveszi)</option>
        ${c.people.map((p) => `<option value="${p.id}">${esc(p.name)}${p.inShift ? " (műszakban)" : ""}</option>`).join("")}
      </select>
      <label>Címletjegyzék (a fiók tartalma most)</label>
      ${denomTable("h_")}
      <p class="muted small">A váltó (${huf(c.float)}) is a fiókban marad: a teljes tartalmat számold.</p>
      <label>Megjegyzés (nem kötelező)</label>
      <textarea name="note" rows="2" placeholder="pl. a 2-es asztal még nem fizetett"></textarea>
      <div class="inline-actions"><button class="primary" type="submit">Átadom</button><button class="secondary" type="button" id="hox">Mégse</button></div>
      <p class="error" id="hoerr"></p>
    </form>`;
  const f = box.querySelector("#hof");
  bindDenoms(f, "h_");
  box.querySelector("#hox").onclick = onCancel;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const r = readDenoms(f, "h_");
    const err = box.querySelector("#hoerr");
    if (r.bad) return (err.textContent = "A darabszám csak egész szám lehet.");
    if (!r.total) return (err.textContent = "Számold át a fiókot: add meg a címletjegyzéket.");
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await api("/api/handover", { body: { toUserId: f.to.value || null, denoms: r.denoms, note: f.note.value } });
      toast("A kasszát átadtad. Most lezárhatod a műszakot.");
      onDone();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  };
}

/** Kártya a Mai teendőim tetejére: rám váró átvétel, vagy a saját, még át nem vett átadásom. */
export function pendingHandoverCard(p) {
  if (!p?.items?.length) return "";
  return p.items
    .map((h) =>
      h.mine
        ? `<section class="card ho-card"><b>Kasszaátadás: átvételre vár</b><br><span class="muted small">${h.toName ? esc(h.toName) : "bármelyik pultos"} · ${fmtTime(h.createdAt)} · a fiókban ${esc(h.countedText)}</span>
            <div class="inline-actions"><a class="button" href="#/atadas/${h.id}">Megnézem</a>${h.canCancel ? `<button class="secondary" data-hocancel="${h.id}">Visszavonom</button>` : ""}</div></section>`
        : `<a class="card alert ho-card" href="#/atadas/${h.id}"><b>${esc(h.fromName)} átadja neked a kasszát</b><br><span class="muted small">${fmtTime(h.createdAt)} · a fiókban ${esc(h.countedText)} · koppints az átvételhez</span></a>`,
    )
    .join("");
}

export function bindPendingHandover(rerender) {
  for (const b of document.querySelectorAll("[data-hocancel]"))
    b.onclick = async () => {
      if (!confirm("Visszavonod a kasszaátadást?")) return;
      try {
        await api(`/api/handover/${b.dataset.hocancel}/cancel`, { method: "POST" });
        toast("Visszavontad az átadást.");
        rerender();
      } catch (e) {
        toast(e.message, "bad");
      }
    };
}

const STATUS = { var: ["Átvételre vár", "warn"], atvett: ["Átvéve", "megfelelo"], visszavont: ["Visszavonva", "muted"] };

/** #/atadas/<id> – az átadás részletei és az átvétel. */
export async function renderHandover(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let h;
  try {
    h = await api(`/api/handover/${encodeURIComponent(id)}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const st = STATUS[h.status];
  const vals = h.cash ? Object.entries(h.cash.vals).filter(([k]) => VAL_LABEL[k]) : [];
  const diff = h.acceptCounted === null ? null : h.acceptCounted - h.counted;
  $app.innerHTML = `
    <h1 class="page-title">Kasszaátadás</h1>
    <section class="card">
      <div class="row-between"><div><b>${esc(h.fromName)}</b> → <b>${h.toName ? esc(h.toName) : "bármelyik pultos"}</b><br>
        <span class="muted small">Átadva: ${fmtDateTime(h.createdAt)}</span></div><span class="pill ${st[1]}">${st[0]}</span></div>
      ${h.shift ? `<p class="small">Az átadott műszak: ${fmtDateTime(h.shift.startedAt)} óta. Hűtőmérés: ${h.done.measurements} db.${h.done.runs.length ? ` Listák: ${h.done.runs.map((r) => `<a href="#/m/kitoltes/${r.id}">${esc(r.name)}</a> (${r.status === "kesz" ? "kész" : "folyamatban"})`).join(", ")}.` : ""}</p>` : ""}
      ${h.note ? `<p><b>Megjegyzés:</b> ${esc(h.note)}</p>` : ""}
      ${h.status === "atvett" ? `<p>Átvette: <b>${esc(h.acceptedName)}</b>, ${fmtDateTime(h.acceptedAt)}. ${diff ? `<span class="error">Eltérés: ${diff > 0 ? "+" : "−"}${huf(Math.abs(diff))}</span>` : "A fiók tartalma egyezett."}${h.acceptNote ? `<br>${esc(h.acceptNote)}` : ""}</p>` : ""}
    </section>
    <section class="card">
      <h2>A fiók tartalma átadáskor: ${huf(h.counted)}</h2>
      <table class="cash-denoms"><tbody>${Object.entries(h.denoms)
        .sort((x, y) => Number(y[0]) - Number(x[0]))
        .map(([d, n]) => `<tr><td>${Number(d).toLocaleString("hu-HU")} Ft</td><td class="num">${n} db</td><td class="num">${huf(Number(d) * n)}</td></tr>`)
        .join("")}</tbody></table>
    </section>
    ${
      h.openTasks.length
        ? `<section class="card"><h2>Nyitva maradt pult-feladatok</h2><ul>${h.openTasks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul><p class="muted small">Ezek a Mai teendőim listán is ott vannak.</p></section>`
        : `<section class="card"><p class="muted">Átadáskor nem maradt nyitott pult-feladat.</p></section>`
    }
    ${
      h.cash
        ? `<section class="card"><div class="row-between"><h2>Napi zárólap</h2><span class="pill ${h.cash.status === "lezart" ? "megfelelo" : "var"}">${h.cash.status === "lezart" ? "Lezárva" : "Piszkozat"}</span></div>
            ${vals.length ? `<table class="cash-denoms"><tbody>${vals.map(([k, v]) => `<tr><td>${esc(VAL_LABEL[k])}</td><td class="num">${huf(v)}</td></tr>`).join("")}</tbody></table>` : ""}
            <p class="muted small">Pultos: ${esc(h.cash.cashierName || "–")}${h.status === "var" ? ". Átvétel után a zárólap a tiéd, a nap végén te zárod le." : ""}</p>
            ${h.status === "atvett" && h.cash.status !== "lezart" ? `<a class="button" href="#/kassza/${h.cash.id}">A zárólap megnyitása</a>` : ""}</section>`
        : ""
    }
    <div id="acceptbox"></div>
    ${h.canCancel ? `<button class="secondary" id="cancel">Átadás visszavonása</button>` : ""}`;

  document.getElementById("cancel")?.addEventListener("click", async () => {
    if (!confirm("Visszavonod a kasszaátadást?")) return;
    try {
      await api(`/api/handover/${h.id}/cancel`, { method: "POST" });
      toast("Visszavontad az átadást.");
      renderHandover(id);
    } catch (e) {
      toast(e.message, "bad");
    }
  });
  if (!h.canAccept) return;
  const box = document.getElementById("acceptbox");
  box.innerHTML = `
    <form id="acf" class="card">
      <h2>Átvétel</h2>
      <p>Számold meg a fiókot. Egyezik az átadáskori ${huf(h.counted)}-tal?</p>
      <div class="seg"><label><input type="radio" name="match" value="1" checked><span>Igen, egyezik</span></label><label><input type="radio" name="match" value="0"><span>Nem, mást számoltam</span></label></div>
      <div id="own" hidden>${denomTable("a_", h.denoms)}<p class="small" id="adiff"></p></div>
      <label>Megjegyzés <span class="muted small">(eltérésnél kötelező)</span></label>
      <textarea name="note" rows="2"></textarea>
      <p class="muted small">Ha még nem kezdted el a műszakot, az átvétellel pultosként elindul.</p>
      <button class="primary big" type="submit">Átveszem a kasszát</button>
      <p class="error" id="acerr"></p>
    </form>`;
  const f = box.querySelector("#acf");
  const own = f.querySelector("#own");
  bindDenoms(f, "a_");
  const showDiff = () => {
    const r = readDenoms(f, "a_");
    const d = r.total - h.counted;
    f.querySelector("#adiff").innerHTML = d ? `<span class="error">Eltérés: ${d > 0 ? "+" : "−"}${huf(Math.abs(d))}</span>` : "Egyezik.";
  };
  f.addEventListener("input", showDiff);
  for (const r of f.querySelectorAll("input[name=match]"))
    r.onchange = () => {
      own.hidden = f.match.value === "1";
      showDiff();
    };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const match = f.match.value === "1";
    const r = readDenoms(f, "a_");
    const err = f.querySelector("#acerr");
    if (!match && r.bad) return (err.textContent = "A darabszám csak egész szám lehet.");
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await api(`/api/handover/${h.id}/accept`, { body: { match, denoms: match ? undefined : r.denoms, note: f.note.value } });
      toast(res.started ? "Átvetted a kasszát, a pultos műszakod elindult." : "Átvetted a kasszát.");
      await reloadMe();
      go("#/");
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  };
}
