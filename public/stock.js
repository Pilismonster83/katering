// Standolás és készlet (az iBar mintájára): telefonon vonalkód-olvasás, teli darab + nyitott üveg grammban;
// backoffice-ban készletcikkek, receptek, bevételezés a ONE-számlákból, eladás betöltése, eltéréskimutatás.
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { go } from "./app.js";

const nf = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "–" : Number(v).toLocaleString("hu-HU", { maximumFractionDigits: d }));
const huf = (n) => (n === null || n === undefined ? "–" : `${Math.round(n).toLocaleString("hu-HU")} Ft`);
const num = (s) => {
  const t = String(s ?? "").replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
};

/** Olvasható mennyiség (ugyanaz, mint a kiszolgálón a src/stock.ts fmtQty). */
export function fmtQty(qty, it) {
  if (qty === null || qty === undefined) return "–";
  const base =
    it.base_unit === "ml" ? (Math.abs(qty) >= 1000 ? `${nf(qty / 1000, 2)} l` : `${nf(qty, 0)} ml`) : it.base_unit === "g" ? (Math.abs(qty) >= 1000 ? `${nf(qty / 1000, 2)} kg` : `${nf(qty, 0)} g`) : `${nf(qty, 1)} db`;
  if (it.pack_size > 1 && it.base_unit !== "db") return `${nf(qty / it.pack_size, 2)} ${esc(it.pack_label || "tároló")} <span class="muted small">(${base})</span>`;
  return base;
}
const unitLabel = { ml: "ml", g: "g", db: "db" };

function openFromWeight(w, it) {
  if (it.tare_g == null || it.full_g == null || !(it.full_g > it.tare_g)) return null;
  return Math.min(1, Math.max(0, (w - it.tare_g) / (it.full_g - it.tare_g))) * it.pack_size;
}

let META = null;
async function meta(force = false) {
  if (!META || force) META = await api("/api/stock/meta");
  return META;
}

// ======================= Telefon: standolás =======================

export async function renderStockHome() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  const [m, open, closed] = await Promise.all([meta(true), api("/api/stock/counts?status=nyitott"), api("/api/stock/counts?status=lezart")]);
  const locName = (id) => m.locations.find((l) => l.id === id)?.name ?? id;
  if (!m.items.length) {
    $app.innerHTML = `<h1>Standolás</h1><section class="card"><p>Még nincs felvéve készletcikk. ${m.isAdmin ? `A backoffice <a href="#/bo/keszlet/javaslat">Készlet → Javaslat</a> fülén az árrés-figyelő párosításaiból egy gombnyomással elkészülnek.` : "Szólj az adminnak."}</p></section>`;
    return;
  }
  const kinds = Object.entries(m.countKinds).filter(([k]) => m.isAdmin || k === "napi" || k === "reszleges");
  const pult = m.locations.find((l) => l.kind === "pult");
  $app.innerHTML = `
    <h1>Standolás</h1>
    ${open.counts
      .map(
        (s) => `<a class="card alert-warn st-open" href="#/standolas/${esc(s.id)}"><b>Folyamatban: ${fmtDate(s.day)} · ${esc(m.countKinds[s.kind] || s.kind)}</b><br>
        <span class="muted small">${s.locations.map((l) => esc(locName(l))).join(", ")} · ${s.line_count} tétel · indította ${esc(s.started_name || "")}</span></a>`,
      )
      .join("")}
    <section class="card">
      <h2>Új standolás</h2>
      <form id="stnew">
        <label>Melyik nap végi állapot?</label>
        <input type="date" name="day" value="${m.today}" max="${m.today}" required>
        <label>Fajta</label>
        <select name="kind">${kinds.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("")}</select>
        <label>Raktárhely</label>
        <div class="st-checks">${m.locations.map((l) => `<label class="chk"><input type="checkbox" name="loc" value="${esc(l.id)}" ${pult && l.id === pult.id ? "checked" : ""}> ${esc(l.name)}</label>`).join("")}</div>
        <label>Mit számolunk?</label>
        <select name="scope">
          <option value="ital">Italok és rágcsák</option>
          <option value="alap">Alapanyagok (konyha)</option>
          <option value="">Minden készletcikk</option>
        </select>
        <button class="primary" type="submit">Standolás indítása</button>
      </form>
    </section>
    <section class="card">
      <h2>Feltöltés a raktárból</h2>
      <p class="muted small">Ha a raktárból hozol fel a pultra, itt rögzítsd, hogy a pult elméleti készlete stimmeljen.</p>
      <button class="secondary" id="sttransfer" type="button">Áttárolás rögzítése</button>
    </section>
    ${
      closed.counts.length
        ? `<section class="card"><h2>Lezárt standolások</h2>${closed.counts
            .slice(0, 8)
            .map((s) => `<p class="small"><a href="#/standolas/${esc(s.id)}">${fmtDate(s.day)} · ${esc(m.countKinds[s.kind] || s.kind)}</a> <span class="muted">· ${s.locations.map((l) => esc(locName(l))).join(", ")} · ${s.line_count} tétel · ${esc(s.closed_name || "")}</span></p>`)
            .join("")}</section>`
        : ""
    }
    <div id="sheet"></div>`;
  $app.querySelector("#stnew").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const scopeSel = f.get("scope");
    const scope = scopeSel === "ital" ? m.drinkCategories : scopeSel === "alap" ? Object.keys(m.categories).filter((k) => !m.drinkCategories.includes(k)) : [];
    try {
      const r = await api("/api/stock/counts", { body: { day: f.get("day"), kind: f.get("kind"), locations: f.getAll("loc"), scope } });
      go(`#/standolas/${r.id}`);
    } catch (err) {
      if (err.data?.id) return go(`#/standolas/${err.data.id}`);
      toast(err.message, "bad");
    }
  };
  $app.querySelector("#sttransfer").onclick = () => transferSheet(m);
}

function transferSheet(m) {
  const host = document.getElementById("sheet");
  const raktar = m.locations.find((l) => l.kind === "raktar");
  const pult = m.locations.find((l) => l.kind === "pult");
  const opts = (sel) => m.locations.map((l) => `<option value="${esc(l.id)}" ${sel && l.id === sel.id ? "selected" : ""}>${esc(l.name)}</option>`).join("");
  host.innerHTML = `<div class="sheet-backdrop"></div><section class="sheet" role="dialog" aria-label="Áttárolás">
    <h2>Áttárolás</h2>
    <form id="trf">
      <label>Termék</label>
      <input list="stitems" name="item" placeholder="Kezdd el gépelni…" autocomplete="off" required>
      <datalist id="stitems">${m.items.map((i) => `<option value="${esc(i.name)}">`).join("")}</datalist>
      <div class="grid2"><div><label>Honnan</label><select name="from">${opts(raktar)}</select></div><div><label>Hová</label><select name="to">${opts(pult)}</select></div></div>
      <label>Mennyiség (teli darab: üveg, doboz, csomag)</label>
      <input name="qty" inputmode="decimal" required>
      <button class="primary" type="submit">Rögzítés</button>
      <button class="secondary" type="button" id="trclose">Mégse</button>
    </form></section>`;
  const close = () => (host.innerHTML = "");
  host.querySelector(".sheet-backdrop").onclick = close;
  host.querySelector("#trclose").onclick = close;
  host.querySelector("#trf").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const it = m.items.find((i) => i.name === f.get("item"));
    if (!it) return toast("Válassz a listából.", "bad");
    const q = num(f.get("qty"));
    if (!(q > 0)) return toast("Hibás mennyiség.", "bad");
    try {
      await api("/api/stock/moves", { body: { kind: "attarolas", item_id: it.id, from_location: f.get("from"), to_location: f.get("to"), qty: q * it.pack_size } });
      toast("Rögzítve");
      close();
    } catch (err) {
      toast(err.message, "bad");
    }
  };
}

export async function renderCount(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  const [m, r] = await Promise.all([meta(), api(`/api/stock/counts/${encodeURIComponent(id)}`)]);
  const s = r.count;
  const locs = m.locations.filter((l) => s.locations.includes(l.id));
  let loc = sessionStorage.getItem(`st.loc.${id}`) || locs[0]?.id;
  if (!locs.some((l) => l.id === loc)) loc = locs[0]?.id;
  const scoped = m.items.filter((i) => !s.scope.length || s.scope.includes(i.category));
  const lineOf = (itemId, locId) => r.lines.find((l) => l.item_id === itemId && l.location_id === locId);
  const prevOf = (itemId, locId) => r.prev.find((p) => p.item_id === itemId && p.location_id === locId);
  const editable = s.status === "nyitott";
  let filter = "";

  const draw = () => {
    const f = filter.toLowerCase();
    const list = scoped.filter((i) => !f || i.name.toLowerCase().includes(f));
    const done = scoped.filter((i) => lineOf(i.id, loc)).length;
    const groups = Object.entries(m.categories)
      .map(([k, t]) => [t, list.filter((i) => i.category === k)])
      .filter(([, l]) => l.length);
    $app.innerHTML = `
      <div class="row-between"><h1>Standolás</h1><span class="pill ${editable ? "warn" : "ok"}">${editable ? "folyamatban" : "lezárva"}</span></div>
      <p class="muted">${fmtDate(s.day)} végi állapot · ${esc(m.countKinds[s.kind] || s.kind)}${s.note ? ` · ${esc(s.note)}` : ""}</p>
      ${locs.length > 1 ? `<nav class="tabs">${locs.map((l) => `<a href="#" data-loc="${esc(l.id)}" class="${l.id === loc ? "active" : ""}">${esc(l.name)}</a>`).join("")}</nav>` : ""}
      ${
        editable
          ? `<section class="card st-scan">
        <form id="scanf" class="st-scanrow">
          <input id="scanin" name="code" inputmode="search" autocomplete="off" placeholder="Vonalkód vagy név…" enterkeyhint="search">
          <button class="primary" type="button" id="cam" title="Vonalkód beolvasása kamerával">📷 Kamera</button>
        </form>
        <p class="muted small">Olvasd be az üveg gyári vonalkódját (kamera vagy kézi vonalkódolvasó), vagy írd be a nevét.</p>
      </section>`
          : ""
      }
      <p class="muted small">${done} / ${scoped.length} tétel számolva ezen a helyen</p>
      ${groups
        .map(
          ([t, l]) => `<section class="card st-group"><h2>${esc(t)}</h2>${l
            .map((i) => {
              const ln = lineOf(i.id, loc);
              const pv = prevOf(i.id, loc);
              return `<button class="st-row ${ln ? "done" : ""}" data-item="${esc(i.id)}" type="button" ${editable ? "" : "disabled"}>
                <span class="st-name">${esc(i.name)}</span>
                <span class="st-qty">${ln ? fmtQty(ln.qty, i) : `<span class="muted small">${pv ? `előző: ${fmtQty(pv.qty, i)}` : "–"}</span>`}</span>
              </button>`;
            })
            .join("")}</section>`,
        )
        .join("") || `<p class="muted">Nincs találat.</p>`}
      ${
        editable && r.canClose
          ? `<section class="card"><h2>Lezárás</h2><p class="muted small">Lezárás után a mennyiségek az eltéréskimutatás alapjai; módosítani csak az admin tudja (újranyitással).</p>
             <button class="primary" id="stclose" type="button">Standolás lezárása</button></section>`
          : ""
      }
      <div id="sheet"></div>`;
    $app.querySelectorAll("[data-loc]").forEach(
      (a) =>
        (a.onclick = (e) => {
          e.preventDefault();
          loc = a.dataset.loc;
          sessionStorage.setItem(`st.loc.${id}`, loc);
          draw();
        }),
    );
    $app.querySelectorAll(".st-row").forEach((b) => (b.onclick = () => entrySheet(m.items.find((i) => i.id === b.dataset.item), "lista")));
    const inp = $app.querySelector("#scanin");
    if (inp) {
      inp.value = filter;
      inp.oninput = () => {
        // Kézi vonalkódolvasó: számjegyek + Enter jön, ezt a submit kezeli; névnél szűrünk.
        if (/^\d+$/.test(inp.value)) return;
        filter = inp.value;
        const pos = inp.selectionStart;
        draw();
        const i2 = $app.querySelector("#scanin");
        i2.focus();
        i2.setSelectionRange(pos, pos);
      };
      $app.querySelector("#scanf").onsubmit = (e) => {
        e.preventDefault();
        const v = inp.value.trim();
        if (/^\d{6,14}$/.test(v)) {
          inp.value = "";
          onCode(v);
        } else if (list.length === 1) entrySheet(list[0], "kereses");
      };
      $app.querySelector("#cam").onclick = () => scanCamera(onCode);
    }
    const cl = $app.querySelector("#stclose");
    if (cl)
      cl.onclick = async () => {
        if (cl.dataset.sure !== "1") {
          cl.dataset.sure = "1";
          cl.textContent = `Biztosan lezárod? (${r.lines.length} sor)`;
          return;
        }
        cl.disabled = true;
        try {
          const x = await api(`/api/stock/counts/${encodeURIComponent(id)}/close`, { body: {} });
          toast(x.summary.alarms ? `Lezárva. ${x.summary.alarms} tételnél jelentős eltérés van; az admin látja.` : "Lezárva.");
          go("#/standolas");
        } catch (err) {
          cl.disabled = false;
          toast(err.message, "bad");
        }
      };
  };

  async function onCode(code) {
    try {
      const x = await api(`/api/stock/lookup?code=${encodeURIComponent(code)}`);
      if (x.item) {
        const it = m.items.find((i) => i.id === x.item.id) || x.item;
        if (s.scope.length && !s.scope.includes(it.category)) toast(`${it.name}: nem tartozik ebbe a standolásba, de rögzíthető.`, "bad");
        return entrySheet(it, "vonalkod");
      }
      unknownCodeSheet(code, x.hint);
    } catch (err) {
      toast(err.message, "bad");
    }
  }

  function unknownCodeSheet(code, hint) {
    const host = document.getElementById("sheet");
    host.innerHTML = `<div class="sheet-backdrop"></div><section class="sheet" role="dialog" aria-label="Ismeretlen vonalkód">
      <h2>Ismeretlen vonalkód</h2>
      <p class="muted">${esc(code)} — melyik termék ez? Egyszer kell megadni, utána felismeri.</p>
      ${hint ? `<p><button class="primary" id="uchint" type="button">${esc(m.items.find((i) => i.id === hint.item_id)?.name || hint.product)}</button></p><p class="muted small">a ONE-számla alapján</p>` : ""}
      <input type="search" id="ucq" placeholder="Keresés név szerint">
      <div id="ucl" class="st-pick"></div>
      <button class="secondary" type="button" id="ucx">Mégse</button></section>`;
    const close = () => (host.innerHTML = "");
    host.querySelector(".sheet-backdrop").onclick = close;
    host.querySelector("#ucx").onclick = close;
    const assign = async (itemId) => {
      try {
        await api("/api/stock/codes", { body: { code, item_id: itemId } });
        META = null;
        await meta();
        entrySheet(m.items.find((i) => i.id === itemId), "vonalkod");
      } catch (err) {
        toast(err.message, "bad");
      }
    };
    if (hint) host.querySelector("#uchint").onclick = () => assign(hint.item_id);
    const q = host.querySelector("#ucq");
    const list = () => {
      const f = q.value.toLowerCase();
      host.querySelector("#ucl").innerHTML = scoped
        .concat(m.items.filter((i) => !scoped.includes(i)))
        .filter((i) => !f || i.name.toLowerCase().includes(f))
        .slice(0, 30)
        .map((i) => `<button class="st-row" type="button" data-id="${esc(i.id)}"><span class="st-name">${esc(i.name)}</span></button>`)
        .join("");
      host.querySelectorAll("#ucl [data-id]").forEach((b) => (b.onclick = () => assign(b.dataset.id)));
    };
    q.oninput = list;
    list();
  }

  function entrySheet(it, method) {
    if (!it) return;
    const host = document.getElementById("sheet");
    const ln = lineOf(it.id, loc);
    const pv = prevOf(it.id, loc);
    const canWeigh = it.tare_g != null && it.full_g != null;
    let full = ln ? ln.full_qty : 0;
    let weights = ln ? [...ln.open_weights] : [];
    let parts = ln ? [...ln.open_parts] : [];
    let loose = ln ? ln.loose_qty : 0;
    const isBulk = it.base_unit !== "db" && it.pack_size <= 1;
    const total = () => full * it.pack_size + weights.reduce((s2, w) => s2 + (openFromWeight(w, it) ?? 0), 0) + parts.reduce((s2, p) => s2 + p * it.pack_size, 0) + (loose || 0);
    const paint = () => {
      host.innerHTML = `<div class="sheet-backdrop"></div><section class="sheet st-sheet" role="dialog" aria-label="${esc(it.name)}">
        <h2>${esc(it.name)}</h2>
        <p class="muted small">${esc(m.locations.find((l) => l.id === loc)?.name || "")} · kiszerelés: ${it.base_unit === "db" ? "db" : `${nf(it.pack_size, 0)} ${unitLabel[it.base_unit]}${it.pack_label ? ` / ${esc(it.pack_label)}` : ""}`}${pv ? ` · előző: ${fmtQty(pv.qty, it)}` : ""}</p>
        ${
          isBulk
            ? ""
            : `<label>Teli, bontatlan ${esc(it.pack_label || (it.base_unit === "db" ? "darab" : "tároló"))}</label>
        <div class="st-stepper"><button type="button" data-d="-1">−</button><input id="stfull" inputmode="decimal" value="${nf(full, 2)}"><button type="button" data-d="1">+</button></div>`
        }
        ${
          it.count_open
            ? `<label>Nyitott ${esc(it.pack_label || "tároló")}</label>
          ${weights.map((w, i) => `<div class="st-open-row"><input data-w="${i}" inputmode="decimal" value="${nf(w, 0)}"> g <span class="muted small">= ${fmtQty(openFromWeight(w, it), { ...it, pack_size: 1 })}</span><button type="button" class="link" data-wx="${i}">törlés</button></div>`).join("")}
          ${parts.map((p, i) => `<div class="st-open-row"><span>${nf(p * 10, 1)}/10 tele</span> <span class="muted small">= ${fmtQty(p * it.pack_size, { ...it, pack_size: 1 })}</span><button type="button" class="link" data-px="${i}">törlés</button></div>`).join("")}
          <div class="st-open-add">
            ${canWeigh ? `<input id="stw" inputmode="decimal" placeholder="Mért tömeg (g)"><button type="button" class="secondary small-btn" id="stwadd">+ mért üveg</button>` : `<p class="muted small">Mérleghez az adminnak meg kell adnia az üres és a teli üveg tömegét; addig becsüld a töltöttséget:</p>`}
            <div class="st-parts">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => `<button type="button" data-part="${x}">${x}/10</button>`).join("")}</div>
          </div>`
            : ""
        }
        ${it.base_unit !== "db" ? `<label>${isBulk ? "Mennyiség" : "Laza mennyiség (bontott, nem tárolóban)"} (${unitLabel[it.base_unit]})</label><input id="stloose" inputmode="decimal" value="${loose ? nf(loose, 1) : ""}">` : ""}
        <p class="st-total">Összesen: <b>${fmtQty(total(), it)}</b></p>
        <button class="primary" type="button" id="stsave">Mentés</button>
        ${ln ? `<button class="secondary" type="button" id="stdel">Sor törlése</button>` : ""}
        <button class="secondary" type="button" id="stx">Mégse</button>
      </section>`;
      const close = () => (host.innerHTML = "");
      host.querySelector(".sheet-backdrop").onclick = close;
      host.querySelector("#stx").onclick = close;
      const fi = host.querySelector("#stfull");
      const li = host.querySelector("#stloose");
      const wi = host.querySelector("#stw");
      // A beírt értékeket újrarajzolás előtt mindig átvesszük, hogy egy másik mező ne vesszen el.
      const sync = () => {
        if (fi) full = Math.max(0, num(fi.value) || 0);
        if (li) loose = Math.max(0, num(li.value) || 0);
        host.querySelectorAll("[data-w]").forEach((inp) => (weights[Number(inp.dataset.w)] = num(inp.value) || 0));
      };
      const repaint = () => {
        const pendingW = wi ? wi.value : "";
        sync();
        paint();
        const w2 = host.querySelector("#stw");
        if (w2) w2.value = pendingW;
      };
      const showTotal = () => {
        sync();
        host.querySelector(".st-total b").innerHTML = fmtQty(total(), it);
      };
      fi?.addEventListener("input", showTotal);
      li?.addEventListener("input", showTotal);
      host.querySelectorAll("[data-w]").forEach((inp) => inp.addEventListener("change", repaint));
      host.querySelectorAll("[data-d]").forEach(
        (b) =>
          (b.onclick = () => {
            fi.value = nf(Math.max(0, (num(fi.value) || 0) + Number(b.dataset.d)), 2);
            showTotal();
          }),
      );
      host.querySelectorAll("[data-wx]").forEach((b) => (b.onclick = () => (sync(), weights.splice(Number(b.dataset.wx), 1), repaint())));
      host.querySelectorAll("[data-px]").forEach((b) => (b.onclick = () => (sync(), parts.splice(Number(b.dataset.px), 1), repaint())));
      host.querySelectorAll("[data-part]").forEach((b) => (b.onclick = () => (sync(), parts.push(Number(b.dataset.part) / 10), repaint())));
      const wadd = host.querySelector("#stwadd");
      if (wadd)
        wadd.onclick = () => {
          const w = num(wi.value);
          if (!(w > 0)) return toast("Add meg a mért tömeget grammban.", "bad");
          if (it.full_g && w > it.full_g * 1.1) toast("A mért tömeg nagyobb, mint a teli üvegé; ellenőrizd.", "bad");
          sync();
          weights.push(w);
          wi.value = "";
          repaint();
        };
      host.querySelector("#stsave").onclick = async () => {
        sync();
        const pending = host.querySelector("#stw");
        if (pending && num(pending.value) > 0) weights.push(num(pending.value));
        try {
          const x = await api(`/api/stock/counts/${encodeURIComponent(id)}/lines`, {
            method: "PUT",
            body: { item_id: it.id, location_id: loc, full_qty: full, open_weights: weights, open_parts: parts, loose_qty: loose, method },
          });
          const existing = lineOf(it.id, loc);
          const row = { item_id: it.id, location_id: loc, full_qty: full, open_weights: weights, open_parts: parts, loose_qty: loose, qty: x.qty };
          if (existing) Object.assign(existing, row);
          else r.lines.push(row);
          close();
          toast(`${it.name}: ${x.qty.toLocaleString("hu-HU")} ${unitLabel[it.base_unit]}`);
          draw();
          $app.querySelector("#scanin")?.focus();
        } catch (err) {
          toast(err.message, "bad");
        }
      };
      const del = host.querySelector("#stdel");
      if (del)
        del.onclick = async () => {
          try {
            await api(`/api/stock/counts/${encodeURIComponent(id)}/lines/${encodeURIComponent(it.id)}/${encodeURIComponent(loc)}`, { method: "DELETE" });
            r.lines = r.lines.filter((l) => !(l.item_id === it.id && l.location_id === loc));
            close();
            draw();
          } catch (err) {
            toast(err.message, "bad");
          }
        };
    };
    paint();
  }

  draw();
}

// ---------------- Kamera: vonalkód-olvasás ----------------

let zxingLoading = null;
function loadZxing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  zxingLoading ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "/vendor/zxing.min.js";
    s.onload = () => res(window.ZXing);
    s.onerror = () => rej(new Error("A vonalkód-olvasó nem töltődött be."));
    document.head.appendChild(s);
  });
  return zxingLoading;
}

/** Kamerás olvasás: a böngésző saját BarcodeDetectorja (Android Chrome), különben ZXing (iPhone Safari). */
export async function scanCamera(onCode) {
  const host = document.createElement("div");
  host.className = "st-cam";
  host.innerHTML = `<video playsinline muted></video><div class="st-cam-frame"></div><p class="st-cam-hint">Tartsd a vonalkódot a keretbe</p><button class="secondary" type="button">Bezárás</button>`;
  document.body.appendChild(host);
  const video = host.querySelector("video");
  let stream = null;
  let stopped = false;
  const stop = () => {
    stopped = true;
    stream?.getTracks().forEach((t) => t.stop());
    host.remove();
  };
  host.querySelector("button").onclick = stop;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch {
    stop();
    return toast("A kamera nem érhető el. Engedélyezd a böngészőben, vagy írd be a kódot.", "bad");
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  const found = (code) => {
    if (stopped) return;
    navigator.vibrate?.(80);
    stop();
    onCode(String(code).trim());
  };
  const formats = ["ean_13", "ean_8", "upc_a", "upc_e", "qr_code", "code_128"];
  if ("BarcodeDetector" in window) {
    let det;
    try {
      const sup = await window.BarcodeDetector.getSupportedFormats();
      det = new window.BarcodeDetector({ formats: formats.filter((f) => sup.includes(f)) });
    } catch {
      det = null;
    }
    if (det) {
      const tick = async () => {
        if (stopped) return;
        try {
          const r = await det.detect(video);
          if (r.length) return found(r[0].rawValue);
        } catch {
          /* következő képkocka */
        }
        setTimeout(tick, 150);
      };
      return tick();
    }
  }
  let Z;
  try {
    Z = await loadZxing();
  } catch (e) {
    stop();
    return toast(e.message, "bad");
  }
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.CODE_128]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader();
  reader.setHints(hints);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const tick = () => {
    if (stopped) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w && h) {
      // A keret közepe (vízszintes sáv): gyorsabb és pontosabb.
      const cw = Math.round(w * 0.8);
      const ch = Math.round(h * 0.5);
      canvas.width = cw;
      canvas.height = ch;
      ctx.drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
      try {
        const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
        const res = reader.decodeWithState(bmp);
        if (res) return found(res.getText());
      } catch {
        /* nincs kód a képen */
      }
    }
    setTimeout(tick, 200);
  };
  tick();
}

// ======================= Backoffice =======================

const TABS = [
  ["#/bo/keszlet", "Áttekintés"],
  ["#/bo/keszlet/standolasok", "Standolások"],
  ["#/bo/keszlet/cikkek", "Készletcikkek"],
  ["#/bo/keszlet/receptek", "Receptek"],
  ["#/bo/keszlet/bevetel", "Bevételezés"],
  ["#/bo/keszlet/eladas", "Eladások"],
  ["#/bo/keszlet/mozgasok", "Mozgások"],
  ["#/bo/keszlet/javaslat", "Javaslat"],
  ["#/bo/keszlet/beallitas", "Beállítás"],
];
const tabs = (page) => `<nav class="tabs">${TABS.map(([h, t]) => `<a href="${h}" class="${h === page ? "active" : ""}">${t}</a>`).join("")}</nav>`;

export async function pageStock(main, route) {
  const [page, qs] = route.split("?");
  const q = new URLSearchParams(qs || "");
  const m = await meta(true);
  const P = {
    "#/bo/keszlet": () => boOverview(main, page, m),
    "#/bo/keszlet/standolasok": () => (q.get("id") ? boVariance(main, page, m, q.get("id")) : boCounts(main, page, m)),
    "#/bo/keszlet/cikkek": () => (q.get("id") || q.get("uj") ? boItem(main, page, m, q.get("id"), q.get("kod")) : boItems(main, page, m, q)),
    "#/bo/keszlet/receptek": () => (q.get("id") || q.get("uj") ? boRecipe(main, page, m, q.get("id")) : boRecipes(main, page, m, q)),
    "#/bo/keszlet/bevetel": () => (q.get("nezet") === "szamlatetelek" ? boLinks(main, page, m) : boReceipts(main, page, m, q)),
    "#/bo/keszlet/eladas": () => boSales(main, page, m),
    "#/bo/keszlet/mozgasok": () => boMoves(main, page, m),
    "#/bo/keszlet/javaslat": () => boSuggest(main, page, m),
    "#/bo/keszlet/beallitas": () => boSettings(main, page, m),
  };
  return (P[page] || P["#/bo/keszlet"])();
}

async function boOverview(main, page, m) {
  const r = await api("/api/stock/overview");
  const its = new Map(m.items.map((i) => [i.id, i]));
  const totals = r.totals.map((t) => ({ ...t, it: its.get(t.item_id) })).filter((t) => t.it);
  const value = totals.reduce((s, t) => s + (t.value || 0), 0);
  const low = totals.filter((t) => t.low);
  main.innerHTML = `
    <h1>Készlet és standolás</h1>${tabs(page)}
    <div class="kpis">
      <div class="kpi"><b>${m.items.length}</b><span>készletcikk</span></div>
      <div class="kpi"><b>${r.meta.lastCount ? fmtDate(r.meta.lastCount) : "–"}</b><span>utolsó lezárt standolás</span></div>
      <div class="kpi ${r.meta.lastSales ? "" : "warn"}"><b>${r.meta.lastSales ? fmtDate(r.meta.lastSales) : "–"}</b><span>eladás betöltve eddig</span></div>
      <a class="kpi ${r.meta.noRecipe ? "warn" : "ok"}" href="#/bo/keszlet/receptek?nezet=nincs"><b>${r.meta.noRecipe}</b><span>menütétel recept nélkül</span></a>
      <div class="kpi"><b>${huf(value)}</b><span>elméleti készletérték (nettó)</span></div>
      <div class="kpi ${low.length ? "bad" : ""}"><b>${low.length}</b><span>minimum alatt</span></div>
    </div>
    ${!m.items.length ? `<section class="card"><p>Első lépésként a <a href="#/bo/keszlet/javaslat">Javaslat</a> fülön hozd létre a készletcikkeket és az ital-recepteket az árrés-figyelő párosításaiból, utána a telefonon indíts egy <b>nyitókészlet</b>-standolást (Mai teendőim → Standolás).</p></section>` : ""}
    ${r.warnings.length ? `<section class="card alert-warn">${r.warnings.map((w) => `<p class="small">${esc(w)}</p>`).join("")}</section>` : ""}
    <p class="muted small">Elméleti készlet = a legutóbbi standolás + bevételezés ± áttárolás − selejt − eladás a recept szerint. A készletérték az utolsó beszerzési nettó áron számol.</p>
    <div class="table-wrap"><table class="log">
      <thead><tr><th>Készletcikk</th><th>Hely</th><th class="r">Standolva</th><th class="r">+ Bevét</th><th class="r">± Áttár.</th><th class="r">− Eladás</th><th class="r">Elméleti most</th></tr></thead>
      <tbody>${
        r.rows
          .map((x) => `<tr><td><a href="#/bo/keszlet/cikkek?id=${esc(x.item_id)}">${esc(x.name)}</a>${totals.find((t) => t.item_id === x.item_id && t.low) ? ` <span class="pill bad">min. alatt</span>` : ""}</td><td>${esc(x.location)}</td>
            <td class="r">${x.opening != null ? `${fmtQty(x.opening, x)}<br><span class="muted small">${fmtDate(x.openingDay)}</span>` : "–"}</td>
            <td class="r">${x.receipts ? fmtQty(x.receipts, x) : ""}</td><td class="r">${x.transfers ? fmtQty(x.transfers, x) : ""}</td><td class="r">${x.sales ? fmtQty(x.sales, x) : ""}</td>
            <td class="r"><b>${fmtQty(x.expected, x)}</b></td></tr>`)
          .join("") || `<tr><td colspan="7" class="muted">Még nincs adat.</td></tr>`
      }</tbody></table></div>`;
}

async function boCounts(main, page, m) {
  const r = await api("/api/stock/counts");
  const locName = (id) => m.locations.find((l) => l.id === id)?.name ?? id;
  main.innerHTML = `<h1>Standolások</h1>${tabs(page)}
    <p class="muted small">Standolást a telefonon indítanak (Mai teendőim → Standolás). Heti, havi és nyitó leltárt csak admin indíthat.</p>
    <div class="table-wrap"><table class="log"><thead><tr><th>Nap</th><th>Fajta</th><th>Hely</th><th class="r">Tétel</th><th>Állapot</th><th>Ki</th></tr></thead>
    <tbody>${
      r.counts
        .map(
          (s) => `<tr><td><a href="#/bo/keszlet/standolasok?id=${esc(s.id)}">${fmtDate(s.day)}</a></td><td>${esc(m.countKinds[s.kind] || s.kind)}</td><td>${s.locations.map((l) => esc(locName(l))).join(", ")}</td>
          <td class="r">${s.line_count}</td><td>${s.status === "lezart" ? `<span class="pill ok">lezárva</span>` : `<span class="pill warn">folyamatban</span>`}</td><td>${esc(s.closed_name || s.started_name || "")}</td></tr>`,
        )
        .join("") || `<tr><td colspan="6" class="muted">Még nincs standolás.</td></tr>`
    }</tbody></table></div>`;
}

async function boVariance(main, page, m, id) {
  const r = await api(`/api/stock/counts/${encodeURIComponent(id)}/variance`);
  const s = r.count;
  const locName = (x) => m.locations.find((l) => l.id === x)?.name ?? x;
  const rows = [...r.rows].sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
  const many = s.locations.length > 1;
  main.innerHTML = `<h1>Standolás: ${fmtDate(s.day)}</h1>${tabs("#/bo/keszlet/standolasok")}
    <p class="muted">${esc(m.countKinds[s.kind] || s.kind)} · ${s.locations.map((l) => esc(locName(l))).join(", ")} · ${s.status === "lezart" ? `lezárva ${fmtDateTime(s.closed_at)}` : "folyamatban"} · <a href="#/standolas/${esc(s.id)}">megnyitás a telefonos nézetben</a></p>
    <div class="kpis">
      <div class="kpi ${r.summary.alarms ? "bad" : "ok"}"><b>${r.summary.alarms}</b><span>jelentős hiány (&gt; ${nf(r.threshold.pct)} % és ${huf(r.threshold.ft)})</span></div>
      <div class="kpi"><b>${huf(r.summary.shortageFt)}</b><span>hiány értéke (nettó)</span></div>
      <div class="kpi"><b>${huf(r.summary.surplusFt)}</b><span>többlet értéke</span></div>
      <div class="kpi ${r.summary.notCounted ? "warn" : ""}"><b>${r.summary.notCounted}</b><span>nem standolt (de volt nyitó)</span></div>
      <div class="kpi"><b>${r.summary.noBaseline}</b><span>nincs nyitókészlet</span></div>
    </div>
    ${r.warnings.length ? `<section class="card alert-warn">${r.warnings.map((w) => `<p class="small">${esc(w)}</p>`).join("")}</section>` : ""}
    <p class="muted small">Elméleti = nyitó + bevét ± áttárolás − selejt − eladás (recept szerint). Eltérés = standolt − elméleti; a % az elméleti fogyáshoz képest. Ahol nincs nyitókészlet, ott ez a standolás lesz a következő nyitója.</p>
    <div class="table-wrap"><table class="log">
      <thead><tr><th>Készletcikk</th>${many ? "<th>Hely</th>" : ""}<th class="r">Nyitó</th><th class="r">+ Bevét</th><th class="r">± Egyéb</th><th class="r">− Eladás</th><th class="r">Elméleti</th><th class="r">Standolt</th><th class="r">Eltérés</th><th class="r">%</th><th class="r">Ft</th></tr></thead>
      <tbody>${
        rows
          .map(
            (x) => `<tr class="${x.alarm ? "st-alarm" : ""}"><td><a href="#/bo/keszlet/cikkek?id=${esc(x.item_id)}">${esc(x.name)}</a></td>${many ? `<td>${esc(x.location)}</td>` : ""}
            <td class="r">${x.opening != null ? fmtQty(x.opening, x) : "–"}</td><td class="r">${x.receipts ? fmtQty(x.receipts, x) : ""}</td>
            <td class="r">${x.transfers + x.scrap + x.other ? fmtQty(x.transfers + x.scrap + x.other, x) : ""}</td><td class="r">${x.sales ? fmtQty(x.sales, x) : ""}</td>
            <td class="r">${x.opening != null ? fmtQty(x.expected, x) : "–"}</td><td class="r"><b>${x.counted != null ? fmtQty(x.counted, x) : `<span class="muted">nem standolt</span>`}</b></td>
            <td class="r">${x.diff != null ? fmtQty(x.diff, x) : "–"}</td><td class="r">${x.pct != null ? `${nf(x.pct)} %` : "–"}</td><td class="r">${x.value != null ? huf(x.value) : "–"}</td></tr>`,
          )
          .join("") || `<tr><td colspan="11" class="muted">Nincs sor.</td></tr>`
      }</tbody></table></div>
    <section class="card"><h2>Javítás</h2>
      <p class="muted small">Lezárt standolás újranyitása vagy törlése indoklással (változásnaplóba kerül).</p>
      <input id="rsn" placeholder="Indoklás">
      <button class="secondary" id="reopen" type="button" ${s.status === "lezart" ? "" : "disabled"}>Újranyitás</button>
      <button class="secondary" id="remove" type="button">Törlés</button>
    </section>`;
  const act = (remove) => async () => {
    try {
      await api(`/api/stock/counts/${encodeURIComponent(id)}/reopen`, { body: { reason: main.querySelector("#rsn").value, remove } });
      toast("Kész");
      go(remove ? "#/bo/keszlet/standolasok" : `#/bo/keszlet/standolasok?id=${id}`);
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  main.querySelector("#reopen").onclick = act(false);
  main.querySelector("#remove").onclick = act(true);
}

async function boItems(main, page, m, q) {
  const cat = q.get("kat") || "";
  const f = (q.get("q") || "").toLowerCase();
  const codes = new Map();
  m.codes.forEach((c) => codes.set(c.item_id, (codes.get(c.item_id) || 0) + 1));
  const list = m.items.filter((i) => (!cat || i.category === cat) && (!f || i.name.toLowerCase().includes(f)));
  main.innerHTML = `<div class="row-between"><h1>Készletcikkek</h1><a class="button primary" href="#/bo/keszlet/cikkek?uj=1">+ Új cikk</a></div>${tabs(page)}
    <div class="tabs"><a href="#/bo/keszlet/cikkek" class="${cat ? "" : "active"}">Mind</a>${Object.entries(m.categories)
      .map(([k, t]) => `<a href="#/bo/keszlet/cikkek?kat=${k}" class="${cat === k ? "active" : ""}">${esc(t)}</a>`)
      .join("")}</div>
    <form id="sf"><input type="search" name="q" placeholder="Keresés" value="${esc(q.get("q") || "")}"></form>
    <div class="table-wrap"><table class="log"><thead><tr><th>Név</th><th>Kategória</th><th class="r">Kiszerelés</th><th>Nyitott üveg</th><th>Mérleg</th><th class="r">Vonalkód</th></tr></thead><tbody>${
      list
        .map(
          (i) => `<tr><td><a href="#/bo/keszlet/cikkek?id=${esc(i.id)}">${esc(i.name)}</a></td><td>${esc(m.categories[i.category] || i.category)}</td>
          <td class="r">${nf(i.pack_size, 1)} ${unitLabel[i.base_unit]}${i.pack_label ? ` / ${esc(i.pack_label)}` : ""}</td><td>${i.count_open ? "igen" : ""}</td>
          <td>${i.tare_g != null && i.full_g != null ? `<span class="pill ok">kész</span>` : i.count_open ? `<span class="pill warn">tömeg hiányzik</span>` : ""}</td><td class="r">${codes.get(i.id) || `<span class="muted">–</span>`}</td></tr>`,
        )
        .join("") || `<tr><td colspan="6" class="muted">Nincs ilyen cikk.</td></tr>`
    }</tbody></table></div>`;
  main.querySelector("#sf").onsubmit = (e) => {
    e.preventDefault();
    const p = new URLSearchParams({ kat: cat, q: new FormData(e.target).get("q") });
    [...p.keys()].forEach((k) => !p.get(k) && p.delete(k));
    go(`#/bo/keszlet/cikkek?${p}`);
  };
}

async function boItem(main, page, m, id, kod) {
  const r = id ? await api(`/api/stock/items/${encodeURIComponent(id)}`) : { item: { name: "", category: "tomeny", base_unit: "ml", pack_size: 700, pack_label: "üveg", count_open: 1 }, codes: [], recipes: [], links: [], cost: null };
  const it = r.item;
  const locOpts = (sel) => `<option value="">alapértelmezett</option>${m.locations.map((l) => `<option value="${esc(l.id)}" ${sel === l.id ? "selected" : ""}>${esc(l.name)}</option>`).join("")}`;
  main.innerHTML = `<h1>${id ? esc(it.name) : "Új készletcikk"}</h1>${tabs(page)}
    <section class="card"><form id="itf">
      <label>Név</label><input name="name" value="${esc(it.name)}" required>
      <div class="grid2">
        <div><label>Kategória</label><select name="category">${Object.entries(m.categories).map(([k, t]) => `<option value="${k}" ${it.category === k ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
        <div><label>Alapegység</label><select name="base_unit">${["ml", "g", "db"].map((u) => `<option ${it.base_unit === u ? "selected" : ""}>${u}</option>`).join("")}</select></div>
        <div><label>Kiszerelés (egy teli tároló, alapegységben)</label><input name="pack_size" inputmode="decimal" value="${nf(it.pack_size, 2)}"></div>
        <div><label>Tároló neve</label><input name="pack_label" value="${esc(it.pack_label || "")}" placeholder="üveg, hordó, doboz"></div>
        <div><label>Üres tároló tömege (g)</label><input name="tare_g" inputmode="decimal" value="${it.tare_g != null ? nf(it.tare_g, 1) : ""}"></div>
        <div><label>Teli tároló tömege (g)</label><input name="full_g" inputmode="decimal" value="${it.full_g != null ? nf(it.full_g, 1) : ""}"></div>
        <div><label>Honnan fogy az eladás</label><select name="sale_location_id">${locOpts(it.sale_location_id)}</select></div>
        <div><label>Hová érkezik a bevét</label><select name="receive_location_id">${locOpts(it.receive_location_id)}</select></div>
        <div><label>Minimum készlet (alapegység)</label><input name="min_qty" inputmode="decimal" value="${it.min_qty != null ? nf(it.min_qty, 1) : ""}"></div>
        <div><label>Kézi nettó ár / alapegység (ha nincs számla)</label><input name="cost_override" inputmode="decimal" value="${it.cost_override != null ? nf(it.cost_override, 4) : ""}"></div>
      </div>
      <label class="chk"><input type="checkbox" name="count_open" ${it.count_open ? "checked" : ""}> Nyitott tároló is számít (tömény, bor, szörp, hordó)</label>
      ${id ? `<label class="chk"><input type="checkbox" name="active" ${it.active ? "checked" : ""}> Aktív</label>` : `<label>Vonalkód (nem kötelező)</label><input name="code" value="${esc(kod || "")}" inputmode="numeric">`}
      <label>Megjegyzés</label><input name="note" value="${esc(it.note || "")}">
      <p class="muted small">Mérleghez: mérd meg egyszer az üres és a teli üveget (a teli tömeg a címkén lévő űrtartalom × sűrűség + üveg is lehet). Standoláskor a nyitott üveg tömegéből a maradék mennyiséget az app számolja.</p>
      <button class="primary" type="submit">Mentés</button>
    </form></section>
    ${
      id
        ? `<section class="card"><h2>Vonalkódok</h2>
        ${r.codes.map((c) => `<p>${esc(c.code)} <button class="link" data-code="${esc(c.code)}" type="button">törlés</button></p>`).join("") || `<p class="muted">Nincs vonalkód. Standoláskor az ismeretlen kódot a dolgozó is hozzárendelheti.</p>`}
        <form id="cf" class="st-scanrow"><input name="code" placeholder="Új vonalkód" inputmode="numeric"><button class="secondary small-btn" type="button" id="cfcam">📷</button><button class="secondary small-btn" type="submit">Hozzáad</button></form></section>
      <section class="card"><h2>Ár</h2><p>${r.cost ? `${nf(r.cost.cost, 3)} Ft / ${unitLabel[it.base_unit]} nettó <span class="muted small">(${esc(r.cost.source)}${r.cost.date ? ", " + fmtDate(r.cost.date) : ""})</span> · teli ${esc(it.pack_label || "tároló")}: ${huf(r.cost.cost * it.pack_size)}` : `<span class="muted">Nincs beszerzési ár: köss hozzá számlatételt a <a href="#/bo/keszlet/bevetel?nezet=szamlatetelek">Bevételezés → Számlatételek</a> oldalon, vagy adj meg kézi árat.</span>`}</p>
        ${r.links.length ? `<p class="muted small">Számlatételek: ${r.links.map((l) => `${esc(l.product_key)} (× ${nf(l.factor, 2)})`).join(", ")}</p>` : ""}</section>
      <section class="card"><h2>Ezekben a receptekben</h2>${r.recipes.map((x) => `<p><a href="#/bo/keszlet/receptek?id=${esc(x.sale_item_id)}">${esc(x.sale_name)}</a> · ${nf(x.qty, 1)} ${unitLabel[it.base_unit]}</p>`).join("") || `<p class="muted">Egyik menütétel receptjében sem szerepel.</p>`}</section>
      <section class="card"><h2>Összevonás</h2><p class="muted small">Ha ugyanaz a termék kétszer szerepel (pl. két beszállítótól), ezt vond össze a másikba: a kódok, receptek, mozgások és standolások átkerülnek.</p>
        <select id="mi"><option value="">Válassz…</option>${m.items.filter((x) => x.id !== id && x.base_unit === it.base_unit).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select>
        <button class="secondary" id="mb" type="button">Összevonás ebbe</button></section>`
        : ""
    }`;
  main.querySelector("#itf").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = Object.fromEntries(["name", "category", "base_unit", "pack_size", "pack_label", "tare_g", "full_g", "sale_location_id", "receive_location_id", "min_qty", "cost_override", "note", "code"].map((k) => [k, f.get(k)]));
    body.count_open = f.get("count_open") === "on";
    if (id) body.active = f.get("active") === "on";
    try {
      const x = await api(id ? `/api/stock/items/${encodeURIComponent(id)}` : "/api/stock/items", { method: id ? "PUT" : "POST", body });
      toast("Mentve");
      META = null;
      go(`#/bo/keszlet/cikkek?id=${id || x.id}`);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  if (!id) return;
  main.querySelectorAll("[data-code]").forEach(
    (b) =>
      (b.onclick = async () => {
        await api(`/api/stock/codes/${encodeURIComponent(b.dataset.code)}`, { method: "DELETE" });
        boItem(main, page, m, id);
      }),
  );
  const addCode = async (code) => {
    try {
      await api("/api/stock/codes", { body: { code, item_id: id } });
      boItem(main, page, m, id);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  main.querySelector("#cf").onsubmit = (e) => {
    e.preventDefault();
    addCode(new FormData(e.target).get("code"));
  };
  main.querySelector("#cfcam").onclick = () => scanCamera(addCode);
  main.querySelector("#mb").onclick = async () => {
    const into = main.querySelector("#mi").value;
    if (!into) return toast("Válassz cikket.", "bad");
    try {
      await api(`/api/stock/items/${encodeURIComponent(id)}/merge`, { body: { into } });
      toast("Összevonva");
      META = null;
      go(`#/bo/keszlet/cikkek?id=${into}`);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
}

async function boRecipes(main, page, m, q) {
  const r = await api("/api/stock/recipes");
  const view = q.get("nezet") || "";
  const f = (q.get("q") || "").toLowerCase();
  const its = new Map(m.items.map((i) => [i.id, i]));
  const list = r.sales.filter((s) => (!view || (view === "nincs" ? !s.lines.length : s.lines.length > 1)) && (!f || s.name.toLowerCase().includes(f)));
  main.innerHTML = `<div class="row-between"><h1>Receptek</h1><a class="button primary" href="#/bo/keszlet/receptek?uj=1">+ Új koktél / étel</a></div>${tabs(page)}
    <p class="muted small">Minden eladott tétel recept szerint fogyaszt készletet. Italnál ez egy sor (4 cl Jäger = 40 ml Jäger), koktélnál és ételnél több. Az anyagköltség az utolsó beszerzési nettó áron számol; az árrés a bruttó menüár nettó részéhez képest.</p>
    <div class="tabs"><a href="#/bo/keszlet/receptek" class="${view ? "" : "active"}">Mind</a><a href="#/bo/keszlet/receptek?nezet=nincs" class="${view === "nincs" ? "active" : ""}">Recept nélkül</a><a href="#/bo/keszlet/receptek?nezet=tobb" class="${view === "tobb" ? "active" : ""}">Többsoros (koktél, étel)</a></div>
    <p><button class="secondary small-btn" id="fc" type="button">Fruit-koktélreceptek betöltése (Long Island, Aperol spricc, Tequila Sunrise)</button></p>
    <form id="sf"><input type="search" name="q" placeholder="Keresés" value="${esc(q.get("q") || "")}"></form>
    <div class="table-wrap"><table class="log"><thead><tr><th>Menütétel</th><th>Recept</th><th class="r">Menüár</th><th class="r">Anyagköltség<br><span class="muted small">nettó</span></th><th class="r">Árrés</th></tr></thead><tbody>${
      list
        .map((s) => {
          const net = s.price ? s.price / (1 + (s.vat_rate ?? 27) / 100) : null;
          const mp = net && s.cost != null ? Math.round(((net - s.cost) / net) * 1000) / 10 : null;
          return `<tr><td><a href="#/bo/keszlet/receptek?id=${esc(s.id)}">${esc(s.name)}</a></td>
            <td class="small">${s.lines.map((l) => `${esc(its.get(l.stock_item_id)?.name || "?")} ${nf(l.qty, 1)} ${unitLabel[its.get(l.stock_item_id)?.base_unit] || ""}`).join("<br>") || `<span class="pill warn">nincs</span>`}</td>
            <td class="r">${huf(s.price)}</td><td class="r">${s.cost != null ? huf(s.cost) : "–"}</td><td class="r">${mp != null ? `${nf(mp)} %` : "–"}</td></tr>`;
        })
        .join("") || `<tr><td colspan="5" class="muted">Nincs ilyen tétel.</td></tr>`
    }</tbody></table></div>`;
  main.querySelector("#fc").onclick = async () => {
    try {
      const x = await api("/api/stock/recipes/fruit-cocktails", { body: {} });
      toast(x.report.map((y) => `${y.name}: ${y.status}${y.created.length ? ` (új cikk: ${y.created.join(", ")})` : ""}`).join(" · "));
      META = null;
      boRecipes(main, page, await meta(true), q);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  main.querySelector("#sf").onsubmit = (e) => {
    e.preventDefault();
    go(`#/bo/keszlet/receptek?${new URLSearchParams({ ...(view ? { nezet: view } : {}), q: new FormData(e.target).get("q") })}`);
  };
}

async function boRecipe(main, page, m, id) {
  if (!id) {
    main.innerHTML = `<h1>Új koktél vagy étel</h1>${tabs(page)}<section class="card"><form id="nf">
      <label>Név</label><input name="name" required placeholder="pl. Mojito">
      <div class="grid2"><div><label>Csoport</label><select name="category"><option value="koktel">Koktél</option><option value="etel">Étel</option><option value="egyeb">Egyéb</option></select></div>
      <div><label>Bruttó menüár (Ft)</label><input name="price" inputmode="numeric"></div></div>
      <p class="muted small">Ha a tétel a Fruitban is szerepel, inkább a Fruit-menüárak betöltésével vedd fel (Árrés-figyelő → Adatok betöltése), hogy az eladások párosuljanak.</p>
      <button class="primary" type="submit">Tovább a recepthez</button></form></section>`;
    main.querySelector("#nf").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const x = await api("/api/stock/sale-items", { body: { name: f.get("name"), category: f.get("category"), price: num(f.get("price")) } });
        go(`#/bo/keszlet/receptek?id=${x.id}`);
      } catch (err) {
        toast(err.message, "bad");
      }
    };
    return;
  }
  const r = await api("/api/stock/recipes");
  const s = r.sales.find((x) => x.id === id);
  if (!s) return (main.innerHTML = `<p class="error">Nincs ilyen menütétel.</p>`);
  let lines = s.lines.map((l) => ({ stock_item_id: l.stock_item_id, qty: l.qty, note: l.note || "" }));
  const its = new Map(m.items.map((i) => [i.id, i]));
  const draw = () => {
    main.innerHTML = `<h1>${esc(s.name)}</h1>${tabs(page)}
      <p class="muted">${s.sale_unit ? esc(s.sale_unit) + " · " : ""}menüár ${huf(s.price)}</p>
      <section class="card"><h2>Recept (1 eladott egységre)</h2>
        <datalist id="stl">${m.items.map((i) => `<option value="${esc(i.name)}">`).join("")}</datalist>
        <table class="log"><thead><tr><th>Készletcikk</th><th class="r">Mennyiség</th><th>Megjegyzés</th><th></th></tr></thead><tbody>
        ${lines
          .map((l, i) => `<tr><td><input list="stl" data-n="${i}" value="${esc(its.get(l.stock_item_id)?.name || "")}"></td><td class="r"><input class="st-num" data-q="${i}" inputmode="decimal" value="${nf(l.qty, 2)}"> ${unitLabel[its.get(l.stock_item_id)?.base_unit] || ""}</td><td><input data-no="${i}" value="${esc(l.note)}"></td><td><button class="link" data-x="${i}" type="button">törlés</button></td></tr>`)
          .join("")}
        </tbody></table>
        <button class="secondary small-btn" id="add" type="button">+ sor</button>
        <p class="muted small">A mennyiség a készletcikk alapegységében: ml, g vagy db. Ha egy alapanyag nincs még a listában, vedd fel a <a href="#/bo/keszlet/cikkek?uj=1">Készletcikkek</a> fülön.</p>
        <button class="primary" id="save" type="button">Mentés</button>
      </section>`;
    main.querySelectorAll("[data-n]").forEach(
      (inp) =>
        (inp.onchange = () => {
          const it = m.items.find((x) => x.name === inp.value);
          if (!it) return toast("Válassz a listából.", "bad");
          lines[Number(inp.dataset.n)].stock_item_id = it.id;
          draw();
        }),
    );
    main.querySelectorAll("[data-q]").forEach((inp) => (inp.onchange = () => (lines[Number(inp.dataset.q)].qty = num(inp.value))));
    main.querySelectorAll("[data-no]").forEach((inp) => (inp.onchange = () => (lines[Number(inp.dataset.no)].note = inp.value)));
    main.querySelectorAll("[data-x]").forEach((b) => (b.onclick = () => (lines.splice(Number(b.dataset.x), 1), draw())));
    main.querySelector("#add").onclick = () => (lines.push({ stock_item_id: "", qty: null, note: "" }), draw());
    main.querySelector("#save").onclick = async () => {
      try {
        await api(`/api/stock/recipes/${encodeURIComponent(id)}`, { method: "PUT", body: { lines: lines.filter((l) => l.stock_item_id) } });
        toast("Mentve");
        go("#/bo/keszlet/receptek");
      } catch (err) {
        toast(err.message, "bad");
      }
    };
  };
  draw();
}

async function boSuggest(main, page) {
  const r = await api("/api/stock/suggest");
  main.innerHTML = `<h1>Javaslat az árrés-párosításból</h1>${tabs(page)}
    <p class="muted">Az árrés-figyelőben összekötött számlatételekből (ONE) készletcikket és receptet javaslok: a számlán lévő termék lesz a készletcikk (kiszereléssel és vonalkóddal, ha a számlán van), a hozzá párosított menütételek a receptjei. Ellenőrizd a kiszerelést, utána vedd fel. Később bármit átírhatsz, és két azonos terméket összevonhatsz.</p>
    ${
      r.suggestions.length
        ? `<p><label class="chk"><input type="checkbox" id="all" checked> mind</label> <button class="primary" id="apply" type="button">Kijelöltek felvétele (${r.suggestions.length})</button></p>
      <div class="table-wrap"><table class="log"><thead><tr><th></th><th>Készletcikk</th><th class="r">Kiszerelés</th><th>Vonalkód</th><th>Receptek</th></tr></thead><tbody>${r.suggestions
        .map(
          (s) => `<tr><td><input type="checkbox" class="sg" value="${esc(s.key)}" checked></td><td>${esc(s.name)}<br><span class="muted small">${esc(s.key)}</span></td>
          <td class="r">${nf(s.pack_size, 1)} ${s.base_unit} / ${esc(s.pack_label)}${s.count_open ? `<br><span class="muted small">nyitott is</span>` : ""}<br><span class="muted small">1 számlázott egység = ${nf(s.factor, 1)} ${s.base_unit}</span></td>
          <td>${esc(s.ean || "")}</td>
          <td class="small">${s.recipes.map((x) => `${esc(x.sale_name)}: ${nf(x.qty, 1)} ${s.base_unit}${x.exists ? ` <span class="muted">(már van receptje)</span>` : ""}`).join("<br>")}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
        : `<section class="card"><p class="muted">Nincs új javaslat. Vagy már minden párosított számlatétel készletcikk, vagy az árrés-figyelőben még nincs párosítás (Árrés-figyelő → Párosítás).</p></section>`
    }`;
  const all = main.querySelector("#all");
  if (!all) return;
  all.onchange = () => main.querySelectorAll(".sg").forEach((c) => (c.checked = all.checked));
  main.querySelector("#apply").onclick = async (e) => {
    const keys = [...main.querySelectorAll(".sg:checked")].map((c) => c.value);
    if (!keys.length) return toast("Nincs kijelölve semmi.", "bad");
    e.target.disabled = true;
    try {
      const x = await api("/api/stock/suggest/apply", { body: { keys } });
      toast(`${x.created} készletcikk felvéve`);
      META = null;
      go("#/bo/keszlet/cikkek");
    } catch (err) {
      e.target.disabled = false;
      toast(err.message, "bad");
    }
  };
}

async function boReceipts(main, page, m, q) {
  const r = await api(`/api/stock/receipts${q.get("from") ? `?from=${encodeURIComponent(q.get("from"))}` : ""}`);
  main.innerHTML = `<h1>Bevételezés</h1>${tabs(page)}
    <p class="muted">A ONE-ból betöltött beszállítói számlák (Árrés-figyelő → Adatok betöltése) készletcikkhez kötött sorai. Bevételezéskor a mennyiség a cikk bevételezési helyére (alapból a raktár) kerül, a számla napjára. A jóváírás csökkenti a készletet.</p>
    <form id="ff" class="st-scanrow"><label>Ettől a naptól: <input type="date" name="from" value="${esc(r.from || "")}"></label><button class="secondary small-btn" type="submit">Szűrés</button></form>
    ${!r.from ? `<p class="muted small">Alapból az első lezárt standolás napjától számol; még nincs lezárt standolás.</p>` : ""}
    ${r.unlinked ? `<p><a href="#/bo/keszlet/bevetel?nezet=szamlatetelek">${r.unlinked} számlatétel nincs készletcikkhez kötve →</a></p>` : ""}
    ${
      r.pending.length
        ? `<p><button class="primary" id="post" type="button">${r.pending.length} sor bevételezése</button></p>
      <div class="table-wrap"><table class="log"><thead><tr><th>Dátum</th><th>Beszállító</th><th>Számlatétel</th><th class="r">Menny.</th><th>Készletcikk</th><th class="r">Bevét</th></tr></thead><tbody>${r.pending
        .map((p) => `<tr><td>${fmtDate(p.issue_date)}</td><td class="small">${esc(p.supplier)}<br>${esc(p.invoice_number)}</td><td>${esc(p.product)}</td><td class="r">${nf(p.quantity, 2)} ${esc((p.unit || "").replace("PIECE", "db"))}</td><td>${esc(p.item_name)}</td><td class="r">${fmtQty(p.quantity * p.factor, p)}</td></tr>`)
        .join("")}</tbody></table></div>`
        : `<section class="card"><p class="muted">Nincs bevételezésre váró számlasor.</p></section>`
    }`;
  main.querySelector("#ff").onsubmit = (e) => {
    e.preventDefault();
    go(`#/bo/keszlet/bevetel?from=${encodeURIComponent(new FormData(e.target).get("from"))}`);
  };
  const b = main.querySelector("#post");
  if (b)
    b.onclick = async () => {
      b.disabled = true;
      try {
        const x = await api("/api/stock/receipts/post", { body: { from: r.from } });
        toast(`${x.posted} sor bevételezve`);
        boReceipts(main, page, m, q);
      } catch (err) {
        b.disabled = false;
        toast(err.message, "bad");
      }
    };
}

async function boLinks(main, page, m) {
  const r = await api("/api/stock/links");
  let filter = "";
  let showAll = false;
  const draw = () => {
    const f = filter.toLowerCase();
    const list = r.links.filter((l) => (showAll || (!l.stock_item_id && !l.ignored)) && (!f || l.product.toLowerCase().includes(f) || (l.supplier || "").toLowerCase().includes(f))).slice(0, 300);
    main.innerHTML = `<h1>Számlatételek ↔ készletcikkek</h1>${tabs("#/bo/keszlet/bevetel")}
      <p class="muted small">Melyik számlatétel melyik készletcikk, és 1 számlázott egység hány alapegység (pl. 0,7 l-es üveg = 700 ml; 24-es karton 0,33 l = 7920 ml; 1 kg = 1000 g). A nem készletezett tételeket (szolgáltatás, tisztítószer) rejtsd el.</p>
      <p><input type="search" id="lf" placeholder="Keresés" value="${esc(filter)}"> <label class="chk"><input type="checkbox" id="la" ${showAll ? "checked" : ""}> a kötötteket is mutasd</label></p>
      <datalist id="stl">${m.items.map((i) => `<option value="${esc(i.name)}">`).join("")}</datalist>
      <div class="table-wrap"><table class="log"><thead><tr><th>Számlatétel</th><th>Készletcikk</th><th class="r">× alapegység</th><th></th></tr></thead><tbody>${list
        .map(
          (l) => `<tr data-k="${esc(l.product_key)}"><td>${esc(l.product)}<br><span class="muted small">${esc(l.supplier || "")} · ${fmtDate(l.last_date)} · ${l.n} sor · ${esc((l.unit || "").replace("PIECE", "db"))}</span></td>
          <td><input list="stl" class="li" value="${esc(l.item_name || "")}" placeholder="${l.ignored ? "elrejtve" : "készletcikk…"}"></td><td class="r"><input class="st-num lf" inputmode="decimal" value="${l.factor ? nf(l.factor, 2) : ""}"></td>
          <td><button class="secondary small-btn" data-a="save" type="button">Mentés</button> <button class="link" data-a="ign" type="button">elrejt</button></td></tr>`,
        )
        .join("") || `<tr><td colspan="4" class="muted">Nincs kötetlen számlatétel.</td></tr>`}</tbody></table></div>`;
    const lf = main.querySelector("#lf");
    lf.oninput = () => {
      filter = lf.value;
      draw();
      const x = main.querySelector("#lf");
      x.focus();
      x.setSelectionRange(filter.length, filter.length);
    };
    main.querySelector("#la").onchange = (e) => ((showAll = e.target.checked), draw());
    main.querySelectorAll("tr[data-k]").forEach((tr) => {
      tr.querySelectorAll("[data-a]").forEach(
        (b) =>
          (b.onclick = async () => {
            const it = m.items.find((x) => x.name === tr.querySelector(".li").value);
            try {
              if (b.dataset.a === "ign") await api("/api/stock/links", { method: "PUT", body: { product_key: tr.dataset.k, ignored: true } });
              else {
                if (!it) return toast("Válassz készletcikket a listából.", "bad");
                await api("/api/stock/links", { method: "PUT", body: { product_key: tr.dataset.k, stock_item_id: it.id, factor: tr.querySelector(".lf").value || it.pack_size } });
              }
              const l = r.links.find((x) => x.product_key === tr.dataset.k);
              if (b.dataset.a === "ign") l.ignored = 1;
              else Object.assign(l, { stock_item_id: it.id, item_name: it.name, factor: num(tr.querySelector(".lf").value) || it.pack_size });
              toast("Mentve");
              draw();
            } catch (err) {
              toast(err.message, "bad");
            }
          }),
      );
    });
  };
  draw();
}

async function boSales(main, page, m) {
  const r = await api("/api/stock/sales");
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  main.innerHTML = `<h1>Eladások</h1>${tabs(page)}
    <section class="card"><h2>Eladás betöltése (Fruit)</h2>
      <p class="muted small">A Fruitból töltsd le a <b>Termékforgalom</b> kimutatást (.xls) az időszakra, nyisd meg Excelben, jelöld ki a táblázatot (Ctrl+A, Ctrl+C), és illeszd be ide. A termék neve és kiszerelése alapján párosítom a menütételekkel; a fogyást a receptek adják. Az időszak illeszkedjen a standolásokhoz (pl. két standolás közti napok).</p>
      <form id="slf">
        <div class="grid2"><div><label>Időszak kezdete</label><input type="date" name="day_from" value="${yesterday}" required></div><div><label>Vége</label><input type="date" name="day_to" value="${yesterday}" required></div></div>
        <textarea name="text" rows="8" placeholder="Termék	Mennyiség	Összeg"></textarea>
        <button class="secondary" type="button" id="prev">Előnézet</button> <button class="primary" type="submit">Betöltés</button>
      </form>
      <div id="pv"></div>
    </section>
    <section class="card"><h2>Betöltött időszakok</h2>${
      r.imports.length
        ? `<table class="log"><thead><tr><th>Időszak</th><th class="r">Sor</th><th class="r">Párosítva</th><th>Ki</th><th></th></tr></thead><tbody>${r.imports
            .map((i) => `<tr><td>${fmtDate(i.day_from)} – ${fmtDate(i.day_to)}</td><td class="r">${i.rows_total}</td><td class="r">${i.rows_matched}</td><td>${esc(i.created_name || "")}</td><td><button class="link" data-del="${esc(i.id)}" type="button">törlés</button></td></tr>`)
            .join("")}</tbody></table>`
        : `<p class="muted">Még nincs betöltött eladás.</p>`
    }</section>
    ${
      r.unmatched.length
        ? `<section class="card"><h2>Nem párosított eladások</h2><p class="muted small">Ezeket a neveket nem találtam a menütételek között. Válaszd ki, melyik tétel.</p>
      <datalist id="sil">${[]}</datalist><div id="um"></div></section>`
        : ""
    }
    ${r.noRecipe.length ? `<section class="card alert-warn"><h2>Eladott, de nincs receptje</h2><p class="muted small">Ezek fogyása nem jelenik meg a készletben.</p>${r.noRecipe.map((x) => `<p class="small"><a href="#/bo/keszlet/receptek?id=${esc(x.id)}">${esc(x.name)}</a> · ${nf(x.qty, 1)} db</p>`).join("")}</section>` : ""}`;
  const form = main.querySelector("#slf");
  const send = async (preview) => {
    const f = new FormData(form);
    try {
      const x = await api("/api/stock/sales/import", { body: { day_from: f.get("day_from"), day_to: f.get("day_to"), text: f.get("text"), preview } });
      if (preview) {
        main.querySelector("#pv").innerHTML = `<p>${x.total} sor, ebből ${x.matched} párosítva a cikktörzzsel; ${x.newItems.length} új tétel kerül a cikktörzsbe (koktél, étel, új ital), ezekhez utána receptet adhatsz.${x.overlap ? ` <b class="error">Erre az időszakra már van betöltés (${fmtDate(x.overlap.day_from)} – ${fmtDate(x.overlap.day_to)}).</b>` : ""}${x.header ? "" : " Fejlécet nem találtam: 1. oszlop név, 2. mennyiség, 3. összeg."}</p>
          <div class="table-wrap"><table class="log"><thead><tr><th>Név</th><th class="r">Mennyiség</th><th class="r">Összeg</th><th>Párosítva</th></tr></thead><tbody>${x.rows
            .slice(0, 60)
            .map((y) => `<tr><td>${esc(y.name)}</td><td class="r">${nf(y.qty, 2)}</td><td class="r">${y.amount != null ? huf(y.amount) : ""}</td><td>${y.sale_item_id ? "✓" : `<span class="pill warn">nem</span>`}</td></tr>`)
            .join("")}</tbody></table></div>`;
      } else {
        toast(`${x.total} sor betöltve, ${x.created} új tétel a cikktörzsben`);
        boSales(main, page, m);
      }
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  main.querySelector("#prev").onclick = () => send(true);
  form.onsubmit = (e) => {
    e.preventDefault();
    send(false);
  };
  main.querySelectorAll("[data-del]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.sure !== "1") return ((b.dataset.sure = "1"), (b.textContent = "biztosan?"));
        await api(`/api/stock/sales/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" });
        boSales(main, page, m);
      }),
  );
  const um = main.querySelector("#um");
  if (um) {
    const rec = await api("/api/stock/recipes");
    um.innerHTML = `<datalist id="sal">${rec.sales.map((s) => `<option value="${esc(s.name)}">`).join("")}</datalist>${r.unmatched
      .map((u, i) => `<p class="st-scanrow"><span>${esc(u.name)} <span class="muted small">(${nf(u.qty, 1)} db)</span></span><input list="sal" data-u="${i}" placeholder="menütétel…"><button class="secondary small-btn" data-ub="${i}" type="button">Párosít</button></p>`)
      .join("")}`;
    um.querySelectorAll("[data-ub]").forEach(
      (b) =>
        (b.onclick = async () => {
          const u = r.unmatched[Number(b.dataset.ub)];
          const s = rec.sales.find((x) => x.name === um.querySelector(`[data-u="${b.dataset.ub}"]`).value);
          if (!s) return toast("Válassz a listából.", "bad");
          try {
            const x = await api("/api/stock/sales/match", { body: { name: u.name, sale_item_id: s.id } });
            toast(`${x.updated} sor párosítva`);
            boSales(main, page, m);
          } catch (err) {
            toast(err.message, "bad");
          }
        }),
    );
  }
}

async function boMoves(main, page, m) {
  const r = await api("/api/stock/moves");
  const opts = m.locations.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  main.innerHTML = `<h1>Készletmozgások</h1>${tabs(page)}
    <section class="card"><h2>Kézi mozgás</h2>
      <form id="mf">
        <datalist id="stl">${m.items.map((i) => `<option value="${esc(i.name)}">`).join("")}</datalist>
        <div class="grid2">
          <div><label>Fajta</label><select name="kind">${Object.entries(m.moveKinds).filter(([k]) => k !== "bevet").map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("")}</select></div>
          <div><label>Készletcikk</label><input list="stl" name="item" required></div>
          <div><label>Hely (áttárolásnál: honnan)</label><select name="loc">${opts}</select></div>
          <div><label>Áttárolásnál: hová</label><select name="to">${opts}</select></div>
          <div><label>Mennyiség (alapegység; korrekciónál előjeles)</label><input name="qty" inputmode="decimal" required></div>
          <div><label>Nap</label><input type="date" name="day" value="${m.today}"></div>
        </div>
        <label>Megjegyzés / indoklás</label><input name="note">
        <p class="muted small">A selejtezési jegyzőkönyv (HACCP) külön marad; itt csak a készletből vezetjük ki.</p>
        <button class="primary" type="submit">Rögzítés</button>
      </form></section>
    <div class="table-wrap"><table class="log"><thead><tr><th>Nap</th><th>Fajta</th><th>Készletcikk</th><th>Hely</th><th class="r">Mennyiség</th><th>Megjegyzés</th><th>Ki</th><th></th></tr></thead><tbody>${
      r.moves
        .map(
          (x) => `<tr><td>${fmtDate(x.day)}</td><td>${esc(m.moveKinds[x.kind] || x.kind)}</td><td>${esc(x.item_name)}</td><td>${esc(x.location_name)}</td><td class="r">${fmtQty(x.qty, x)}</td><td class="small">${esc(x.note || "")}</td><td class="small">${esc(x.created_name || "")}</td>
          <td>${x.kind === "bevet" ? "" : `<button class="link" data-del="${esc(x.id)}" type="button">törlés</button>`}</td></tr>`,
        )
        .join("") || `<tr><td colspan="8" class="muted">Nincs mozgás.</td></tr>`
    }</tbody></table></div>`;
  main.querySelector("#mf").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const it = m.items.find((i) => i.name === f.get("item"));
    if (!it) return toast("Válassz készletcikket a listából.", "bad");
    try {
      await api("/api/stock/moves", { body: { kind: f.get("kind"), item_id: it.id, location_id: f.get("loc"), from_location: f.get("loc"), to_location: f.get("to"), qty: num(f.get("qty")), day: f.get("day"), note: f.get("note") } });
      toast("Rögzítve");
      boMoves(main, page, m);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  main.querySelectorAll("[data-del]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.sure !== "1") return ((b.dataset.sure = "1"), (b.textContent = "biztosan?"));
        await api(`/api/stock/moves/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" });
        boMoves(main, page, m);
      }),
  );
}

async function boSettings(main, page, m) {
  const [r, st] = await Promise.all([api("/api/stock/locations"), api("/api/stock/settings")]);
  main.innerHTML = `<h1>Készlet beállítások</h1>${tabs(page)}
    <section class="card"><h2>Raktárhelyek</h2>
      <table class="log"><thead><tr><th>Név</th><th>Fajta</th><th class="r">Sorrend</th><th>Aktív</th><th></th></tr></thead><tbody>${r.locations
        .map(
          (l) => `<tr data-id="${esc(l.id)}"><td><input name="name" value="${esc(l.name)}"></td><td><select name="kind">${["pult", "raktar", "konyha"].map((k) => `<option ${l.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></td>
          <td class="r"><input class="st-num" name="sort" value="${l.sort}"></td><td><input type="checkbox" name="active" ${l.active ? "checked" : ""}></td><td><button class="secondary small-btn" type="button">Mentés</button></td></tr>`,
        )
        .join("")}
        <tr data-id=""><td><input name="name" placeholder="Új hely, pl. Pince"></td><td><select name="kind"><option>raktar</option><option>pult</option><option>konyha</option></select></td><td class="r"><input class="st-num" name="sort" value="10"></td><td></td><td><button class="primary small-btn" type="button">Hozzáad</button></td></tr>
      </tbody></table>
      <p class="muted small">Az ital eladása alapból az első „pult” fajtájú helyről, az alapanyagé a „konyha” helyről fogy; a bevét a „raktar” helyre érkezik. Cikkenként felülírható.</p>
    </section>
    <section class="card"><h2>Eltérés-küszöb</h2>
      <form id="tf"><div class="grid2"><div><label>Hiány %-ban (a fogyáshoz képest)</label><input name="pct" inputmode="decimal" value="${nf(st.threshold.pct)}"></div><div><label>és forintban legalább</label><input name="ft" inputmode="numeric" value="${st.threshold.ft}"></div></div>
      <button class="primary" type="submit">Mentés</button></form>
    </section>`;
  main.querySelectorAll("tr[data-id] button").forEach(
    (b) =>
      (b.onclick = async () => {
        const tr = b.closest("tr");
        const v = (n) => tr.querySelector(`[name="${n}"]`);
        try {
          await api("/api/stock/locations", { body: { id: tr.dataset.id || undefined, name: v("name").value, kind: v("kind").value, sort: Number(v("sort").value), active: v("active") ? v("active").checked : true } });
          toast("Mentve");
          META = null;
          boSettings(main, page, await meta(true));
        } catch (err) {
          toast(err.message, "bad");
        }
      }),
  );
  main.querySelector("#tf").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api("/api/stock/settings", { method: "PUT", body: { pct: num(f.get("pct")), ft: num(f.get("ft")) } });
      toast("Mentve");
    } catch (err) {
      toast(err.message, "bad");
    }
  };
}
