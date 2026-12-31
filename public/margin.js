// Árrés-figyelő (admin): utolsó beszerzési egységár a ONE-ból, összevetve a menüárral; párosítás; menüárak (Fruit); betöltés.
import { api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";

const huf = (n, dec = 0) =>
  n === null || n === undefined ? "–" : `${Number(n).toLocaleString("hu-HU", { minimumFractionDigits: dec, maximumFractionDigits: dec })} Ft`;
const pct = (n) => (n === null || n === undefined ? "–" : `${Number(n).toLocaleString("hu-HU", { maximumFractionDigits: 1 })} %`);
const num = (s) => {
  const v = Number(String(s ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(v) ? v : NaN;
};

const TABS = [
  ["#/bo/arres", "Árrés"],
  ["#/bo/arres/parositas", "Párosítás"],
  ["#/bo/arres/menu", "Menüárak"],
  ["#/bo/arres/betoltes", "Adatok betöltése"],
];
const tabs = (page, extra = {}) =>
  `<nav class="tabs">${TABS.map(([h, t]) => `<a href="${h}" class="${h === page ? "active" : ""}">${t}${extra[h] ? ` <span class="pill bad">${extra[h]}</span>` : ""}</a>`).join("")}</nav>`;

const LEVEL_LABEL = { piros: "elolvadt", sarga: "figyelni", zold: "rendben" };

export async function pageMargin(main, route) {
  const [page, qs] = route.split("?");
  const q = new URLSearchParams(qs || "");
  if (page === "#/bo/arres/parositas") return q.get("nezet") === "kesz" ? pagePaired(main, page) : pagePairing(main, page);
  if (page === "#/bo/arres/menu") return q.get("id") ? itemPage(main, q.get("id")) : pageMenu(main, page, q);
  if (page === "#/bo/arres/betoltes") return pageImport(main, page);
  if (q.get("id")) return itemPage(main, q.get("id"));
  return pageOverview(main, page, q);
}

// ---------------- Áttekintés ----------------

async function pageOverview(main, page, q) {
  const r = await api("/api/margin/overview");
  const cat = q.get("kat") || "";
  const view = q.get("nezet") || "parositott";
  const sort = q.get("rend") || "arres";
  let rows = r.rows.filter((x) => (!cat || x.category === cat) && (view === "mind" || (view === "parositott" ? x.last : !x.last)));
  const key = { arres: (x) => (x.margin ? x.margin.pct : 999), nev: (x) => x.name.toLowerCase(), valtozas: (x) => -(x.change?.pct ?? -999) };
  rows = rows.sort((a, b) => (key[sort](a) < key[sort](b) ? -1 : key[sort](a) > key[sort](b) ? 1 : 0));
  const counts = { piros: 0, sarga: 0, zold: 0 };
  r.rows.forEach((x) => x.margin && counts[x.margin.level]++);
  const noCost = r.rows.filter((x) => !x.last).length;
  const link = (patch) => {
    const p = new URLSearchParams({ kat: cat, nezet: view, rend: sort, ...patch });
    [...p.keys()].forEach((k) => !p.get(k) && p.delete(k));
    return `${page}?${p}`;
  };
  if (!r.rows.length) {
    main.innerHTML = `<h1>Árrés-figyelő</h1>${tabs(page)}
      <section class="card"><p>Még nincs menütétel. Első lépésként töltsd be a Fruit menüárait és a ONE beszállítói számláit az <a href="#/bo/arres/betoltes">Adatok betöltése</a> fülön, utána a <a href="#/bo/arres/parositas">Párosítás</a> fülön kösd össze a számlatételeket a menütételekkel.</p></section>`;
    return;
  }
  main.innerHTML = `
    <div class="row-between"><h1>Árrés-figyelő</h1><span class="muted small">Utolsó számla: ${r.meta.lastInvoice ? fmtDate(r.meta.lastInvoice) : "–"} · betöltve: ${r.meta.importedAt ? fmtDateTime(r.meta.importedAt) : "–"}</span></div>
    ${tabs(page, { "#/bo/arres/parositas": r.meta.unpaired || "" })}
    <p class="muted">Minden ár <b>bruttó</b> (ÁFÁ-val). Beszerzési ár: az utolsó beszállítói számla (ONE) nettó egységára a számlán szereplő ÁFA-kulccsal bruttósítva, eladási egységre vetítve (karton, hordó, palackméret szerint). Árrés: bruttó menüár − bruttó beszerzési ár, a bruttó menüár %-ában. Ha a számla és a menü ÁFA-kulcsa azonos (italoknál 27 %), a % ugyanannyi, mintha nettóban számolnánk. Töményitaloknál az üveges eladási ár az alap.</p>
    <div class="kpis mg-kpis">
      <a class="kpi bad" href="${link({ rend: "arres" })}"><b>${counts.piros}</b><span>elolvadt árrés</span></a>
      <a class="kpi warn" href="${link({ rend: "arres" })}"><b>${counts.sarga}</b><span>figyelendő</span></a>
      <a class="kpi ok" href="${link({ rend: "arres" })}"><b>${counts.zold}</b><span>rendben</span></a>
      <a class="kpi" href="${link({ nezet: "nincs" })}"><b>${noCost}</b><span>nincs beszerzési ár</span></a>
    </div>
    <div class="tabs mg-filter">
      <a href="${link({ kat: "" })}" class="${cat ? "" : "active"}">Mind</a>
      ${Object.entries(r.categories).map(([k, t]) => `<a href="${link({ kat: k })}" class="${cat === k ? "active" : ""}">${esc(t)}</a>`).join("")}
    </div>
    <div class="tabs mg-filter">
      <a href="${link({ nezet: "parositott" })}" class="${view === "parositott" ? "active" : ""}">Van beszerzési ár</a>
      <a href="${link({ nezet: "nincs" })}" class="${view === "nincs" ? "active" : ""}">Nincs párosítva</a>
      <a href="${link({ nezet: "mind" })}" class="${view === "mind" ? "active" : ""}">Mind</a>
      <span class="muted small mg-sort">Rendezés: <a href="${link({ rend: "arres" })}">árrés</a> · <a href="${link({ rend: "valtozas" })}">áremelés</a> · <a href="${link({ rend: "nev" })}">név</a></span>
    </div>
    <div class="table-wrap"><table class="log mg-table">
      <thead><tr><th>Termék</th><th class="r">Menüár<br><span class="muted small">bruttó</span></th><th class="r">Utolsó beszerzés<br><span class="muted small">bruttó / eladási egység</span></th><th>Forrás</th><th class="r">Változás<br><span class="muted small">bruttó, előzőhöz képest</span></th><th class="r">Árrés<br><span class="muted small">bruttó Ft</span></th><th class="r">Árrés<br><span class="muted small">% a bruttó menüárból</span></th></tr></thead>
      <tbody>${rows.map(rowHtml).join("") || `<tr><td colspan="7" class="muted">Nincs ilyen tétel.</td></tr>`}</tbody>
    </table></div>
    <p class="muted small">Színek: piros = az árrés a ${pct(r.thresholds.piros)} alatt van (elolvadt), sárga = ${pct(r.thresholds.sarga)} alatt. A küszöb kategóriánként a <a href="#/bo/arres/betoltes">Adatok betöltése</a> fül alján állítható.</p>`;
}

function rowHtml(x) {
  const lv = x.margin?.level || "";
  const ch = x.change;
  const arrow = ch && Math.abs(ch.ft) >= 0.5 ? (ch.ft > 0 ? `<span class="mg-up">▲ ${huf(ch.ft)}${ch.pct !== null ? ` (+${pct(ch.pct)})` : ""}</span>` : `<span class="mg-down">▼ ${huf(-ch.ft)}${ch.pct !== null ? ` (${pct(ch.pct)})` : ""}</span>`) : ch ? `<span class="muted">nem változott</span>` : `<span class="muted small">–</span>`;
  return `<tr class="mg-row ${lv}">
    <td><a href="#/bo/arres?id=${encodeURIComponent(x.id)}">${esc(x.name)}</a><br><span class="muted small">${esc(x.categoryLabel)}${x.saleUnit ? " · " + esc(x.saleUnit) : ""}</span></td>
    <td class="r">${huf(x.price)}</td>
    <td class="r">${x.last ? `<b>${huf(x.last.grossCost, x.last.grossCost < 100 ? 1 : 0)}</b><br><span class="muted small">nettó ${huf(x.last.unitCost, x.last.unitCost < 100 ? 1 : 0)} + ${x.last.vat ?? 27} % ÁFA</span>${x.last.packQty !== 1 ? `<br><span class="muted small">${huf(x.last.grossCost * x.last.packQty)} / ${fmtQty(x.last.packQty)}</span>` : ""}` : `<a class="muted small" href="#/bo/arres/parositas">párosítás kell</a>`}</td>
    <td class="mg-src">${x.last ? `<a href="#/bo/arres?id=${encodeURIComponent(x.id)}&forras=1" title="Beszerzési források, párosítás javítása">${esc(shortSupplier(x.last.supplier))}</a><br><span class="muted small">${fmtDate(x.last.date)}</span>` : ""}</td>
    <td class="r">${arrow}</td>
    <td class="r">${x.margin ? huf(x.margin.nominal) : "–"}</td>
    <td class="r">${x.margin ? `<span class="pill mg-${lv}" title="${LEVEL_LABEL[lv]}">${pct(x.margin.pct)}</span>${x.margin.vatMismatch ? `<br><span class="mg-vat small" title="A számla ÁFA-kulcsa (${x.last.vat ?? 27} %) eltér a menüárétól (${x.vat} %). A levonható ÁFA miatt a valós, nettó árrés: ${pct(x.margin.netPct)}">eltérő ÁFA · nettó ${pct(x.margin.netPct)}</span>` : ""}${x.marginChange ? `<br><span class="muted small">${x.marginChange > 0 ? "+" : ""}${pct(x.marginChange)} pont</span>` : ""}` : x.price ? "–" : `<span class="muted small">nincs menüár</span>`}</td>
  </tr>`;
}

const shortSupplier = (s) => s.replace(/\s+(KERESKEDELMI\s+)?(KFT|ZRT|BT)\.?$/i, "").replace(/ KERESKEDELMI.*$/i, "");
const fmtQty = (n) => `${Number(n).toLocaleString("hu-HU", { maximumFractionDigits: 4 })} egység`;

// ---------------- Tétel ----------------

async function itemPage(main, id) {
  const r = await api(`/api/margin/items/${encodeURIComponent(id)}`);
  const it = r.item;
  main.innerHTML = `
    <div class="row-between"><h1>${esc(it.name)}</h1><a class="button auto" href="#/bo/arres">Vissza az árréshez</a></div>
    <form id="mf" class="bo-form"><section class="card">
      <h2>Menütétel</h2>
      <label>Név<input name="name" required maxlength="160" value="${esc(it.name)}"></label>
      <label>Kategória<select name="category">${Object.entries(r.categories).map(([k, t]) => `<option value="${k}" ${k === it.category ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label>Kiszerelés (pl. „0,7 l”, „db”, „5dl”)<input name="saleUnit" maxlength="40" value="${esc(it.saleUnit || "")}"></label>
      <label>Bruttó menüár (Ft)<input name="price" inputmode="numeric" value="${it.price ?? ""}"></label>
      <label>ÁFA (helyben fogyasztás)<select name="vat">${[27, 18, 5, 0].map((v) => `<option value="${v}" ${v === it.vat ? "selected" : ""}>${v} %</option>`).join("")}</select></label>
      <label class="chk"><input type="checkbox" name="active" ${it.active ? "checked" : ""}> A kínálatban van</label>
      <p class="muted small">Forrás: ${it.source === "fruit" ? "Fruit-import" : it.source === "kassza" ? "kassza" : "kézi"}${it.code ? ` · Fruit-kód: ${esc(it.code)}` : ""}. Az árváltozás dátummal kerül a történetbe, a régi ár megmarad.</p>
      <button class="primary auto">Mentés</button>
    </section></form>
    <section class="card" id="forrasok"><h2>Beszerzési források</h2>
      <p class="muted small">Az összes beszállító számláiból: a bejelölt számlatételek közül mindig a legfrissebb számla adja a beszerzési árat. Itt pontosíthatod a párosítást: másik beszállítót vehetsz hozzá, javíthatod a „×” szorzót (1 beszerzési egységből hány eladási egység), vagy leválaszthatsz egy rossz párosítást.</p>
      <div id="cands"><p class="muted">Betöltés…</p></div>
    </section>
    <section class="card"><h2>Beszerzések</h2>
      ${
        r.purchases.length
          ? `<div class="table-wrap"><table class="log"><thead><tr><th>Dátum</th><th>Beszállító</th><th>Számlatétel</th><th class="r">Nettó / eladási egység</th><th class="r">ÁFA</th><th class="r">Bruttó / eladási egység</th></tr></thead><tbody>${r.purchases
              .map((p) => `<tr><td>${fmtDate(p.date)}</td><td>${esc(shortSupplier(p.supplier))}<br><span class="muted small">${esc(p.invoice)}</span></td><td>${esc(p.product)}</td><td class="r">${huf(p.unitCost, p.unitCost < 100 ? 1 : 0)}</td><td class="r">${p.vat ?? 27} %</td><td class="r"><b>${huf(p.grossCost, p.grossCost < 100 ? 1 : 0)}</b></td></tr>`)
              .join("")}</tbody></table></div>`
          : `<p class="muted">Nincs beszerzés.</p>`
      }
    </section>
    <section class="card"><h2>Menüár története</h2>
      ${r.prices.length ? `<ul>${r.prices.map((p) => `<li>${fmtDate(p.validFrom)}: <b>${huf(p.price)}</b> <span class="muted small">${p.source === "fruit" ? "Fruit-import" : p.source}${p.by ? " · " + esc(p.by) : ""}</span></li>`).join("")}</ul>` : `<p class="muted">Nincs rögzített ár.</p>`}
    </section>`;
  main.querySelector("#mf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api(`/api/margin/items/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: { name: f.get("name"), category: f.get("category"), saleUnit: f.get("saleUnit"), price: f.get("price") === "" ? null : num(f.get("price")), vat: Number(f.get("vat")), active: f.get("active") === "on" },
      });
      toast("Mentve");
      itemPage(main, id);
    } catch (err) {
      toast(err.message, "bad");
    }
  });
  renderCandidates(main.querySelector("#cands"), id, () => itemPage(main, id)).then(() => {
    if (/[?&]forras=1/.test(location.hash)) main.querySelector("#forrasok").scrollIntoView({ block: "start" });
  });
}

async function renderCandidates(box, id, reload) {
  let r;
  try {
    r = await api(`/api/margin/items/${encodeURIComponent(id)}/candidates`);
  } catch (e) {
    box.innerHTML = `<p class="bad">${esc(e.message)}</p>`;
    return;
  }
  const all = r.candidates;
  let showAll = false;
  let filter = "";
  const draw = () => {
    const f = filter.toLowerCase();
    let list = all.filter((c) => !f || c.product.toLowerCase().includes(f) || c.supplier.toLowerCase().includes(f));
    const linked = list.filter((c) => c.linked);
    let rest = list.filter((c) => !c.linked);
    const more = !showAll && !f && rest.length > 8;
    if (more) rest = rest.slice(0, 8);
    const row = (c) => `<tr class="${c.linked ? "mg-linked" : ""}" data-key="${esc(c.key)}">
      <td>${esc(c.product)}<br><span class="muted small">${c.suppliers.map((x) => esc(shortSupplier(x))).join(", ")} · utoljára ${fmtDate(c.lastDate)} · ${c.count} számlán${c.otherItems.length ? ` · ehhez is: ${c.otherItems.map((o) => esc(o.name)).join(", ")}` : ""}${c.ignored ? " · elrejtve (nem menütétel)" : ""}</span></td>
      <td class="r">${huf(c.grossLastPrice, c.grossLastPrice < 100 ? 1 : 0)}<br><span class="muted small">nettó ${huf(c.lastPrice, c.lastPrice < 100 ? 1 : 0)} + ${c.vat ?? 27} % / ${esc((c.unit || "db").replace("PIECE", "db"))}</span></td>
      <td class="r"><label class="mg-pack">× <input class="mg-qty" inputmode="decimal" value="${String(c.packQty).replace(".", ",")}"></label></td>
      <td class="r"><b class="mg-uc">${huf(c.grossCost, c.grossCost < 100 ? 1 : 0)}</b></td>
      <td class="r mg-mp">${c.margin ? `<span class="pill mg-${c.margin.level}">${pct(c.margin.pct)}</span>${c.margin.vatMismatch ? `<br><span class="mg-vat small" title="Eltérő ÁFA-kulcs: a nettó árrés ${pct(c.margin.netPct)}">eltérő ÁFA</span>` : ""}` : "–"}</td>
      <td class="r">${c.linked ? `<button class="secondary small-btn" data-act="set" type="button">Szorzó mentése</button> <button class="link" data-act="unlink" type="button">leválaszt</button>` : `<button class="primary small-btn" data-act="set" type="button">Hozzáad</button>`}</td>
    </tr>`;
    box.innerHTML = `
      <p><input type="search" class="mg-search" placeholder="Keresés a számlatételek között (pl. cola, Metro)" value="${esc(filter)}"></p>
      <div class="table-wrap"><table class="log mg-cands"><thead><tr><th>Számlatétel</th><th class="r">Utolsó ár<br><span class="muted small">bruttó / beszerzési egység</span></th><th class="r">Szorzó</th><th class="r">Egységár<br><span class="muted small">bruttó / eladási egység</span></th><th class="r">Árrés<br><span class="muted small">% a bruttó menüárból</span></th><th></th></tr></thead>
      <tbody>
        ${linked.length ? linked.map(row).join("") : `<tr><td colspan="6" class="muted">Ehhez a menütételhez még nincs számlatétel párosítva. Válassz az alábbi alternatívák közül.</td></tr>`}
        ${rest.length ? `<tr><td colspan="6" class="mg-sub"><b>Alternatívák</b> <span class="muted small">hasonló nevű számlatételek más számlákról és beszállítóktól</span></td></tr>${rest.map(row).join("")}` : ""}
      </tbody></table></div>
      ${more ? `<p><button class="link" id="candMore" type="button">További ${list.filter((c) => !c.linked).length - 8} alternatíva</button></p>` : ""}`;
    const search = box.querySelector(".mg-search");
    search.addEventListener("input", () => {
      filter = search.value;
      const pos = search.selectionStart;
      draw();
      const s2 = box.querySelector(".mg-search");
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
    box.querySelector("#candMore")?.addEventListener("click", () => {
      showAll = true;
      draw();
    });
    box.querySelectorAll("tr[data-key]").forEach((tr) => {
      const c = all.find((x) => x.key === tr.dataset.key);
      const qty = tr.querySelector(".mg-qty");
      qty.addEventListener("input", () => {
        const v = num(qty.value);
        if (!(v > 0)) return;
        const uc = c.grossLastPrice / v;
        tr.querySelector(".mg-uc").textContent = huf(uc, uc < 100 ? 1 : 0);
        if (r.item.price) {
          const p = Math.round(((r.item.price - uc) / r.item.price) * 1000) / 10;
          const pill = tr.querySelector(".mg-mp .pill");
          if (pill) pill.textContent = pct(p);
        }
      });
      tr.querySelectorAll("[data-act]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            if (b.dataset.act === "unlink") await api("/api/margin/links/remove", { body: { key: c.key, saleItemId: id } });
            else {
              const v = num(qty.value);
              if (!(v > 0)) return toast("A × mezőbe 0-nál nagyobb szám kell.", "bad");
              await api("/api/margin/links/set", { body: { key: c.key, saleItemId: id, packQty: v } });
            }
            toast(b.dataset.act === "unlink" ? "Leválasztva" : c.linked ? "Szorzó mentve" : "Hozzáadva");
            reload();
          } catch (e) {
            toast(e.message, "bad");
          }
        }),
      );
    });
  };
  draw();
}

// ---------------- Párosítás ----------------

async function pagePairing(main, page) {
  const r = await api("/api/margin/pairing");
  const withSug = r.groups.filter((g) => g.suggestions.length && g.suggestions[0].score >= 0.5);
  const rest = r.groups.filter((g) => !withSug.includes(g));
  const opts = (sel) =>
    `<option value="">— válassz menütételt —</option>${Object.entries(r.categories)
      .map(([k, t]) => `<optgroup label="${esc(t)}">${r.items.filter((i) => i.category === k).map((i) => `<option value="${i.id}" ${i.id === sel ? "selected" : ""}>${esc(i.name)}${i.paired ? "" : " ○"}</option>`).join("")}</optgroup>`)
      .join("")}`;
  const groupHtml = (g, i) => {
    const sug = g.suggestions;
    return `<div class="card mg-pair" data-i="${i}">
      <div class="row-between"><div><b>${esc(g.product)}</b><br><span class="muted small">${esc(shortSupplier(g.supplier))} · utoljára ${fmtDate(g.lastDate)} · nettó ${huf(g.lastPrice, g.lastPrice < 100 ? 1 : 0)} / ${esc((g.unit || "db").replace("PIECE", "db"))} · ${g.count} számlán</span></div>
        <button class="secondary small-btn" data-ignore="${i}" type="button">Nem menütétel</button></div>
      <div class="mg-targets">
        ${(sug.length ? sug : [{ itemId: "", packQty: 1, score: 0 }])
          .map(
            (s, k) => `<div class="mg-target">
            <label class="chk"><input type="checkbox" class="mg-on" ${k === 0 && s.itemId && s.score >= 0.8 ? "checked" : ""}></label>
            <select class="mg-item">${opts(s.itemId)}</select>
            <label class="mg-pack">× <input class="mg-qty" inputmode="decimal" value="${String(s.packQty).replace(".", ",")}" title="1 beszerzési egységből hány eladási egység lesz"></label>
            ${s.itemId ? `<span class="muted small">${s.score >= 1.2 && s.exact && k === 0 && topCount[s.itemId] === 1 ? "erős egyezés" : s.score >= 0.8 ? "valószínű" : "lehet"}</span>` : ""}
          </div>`,
          )
          .join("")}
      </div>
      <button class="primary small-btn" data-save="${i}" type="button">Mentés</button>
    </div>`;
  };
  // Tömeges elfogadás csak egyértelmű esetben: erős, pontos egyezés, és más számlatétel nem ugyanerre a menütételre esik (pl. 0,33 és 0,5 l).
  const topCount = {};
  withSug.forEach((g) => (topCount[g.suggestions[0].itemId] = (topCount[g.suggestions[0].itemId] || 0) + 1));
  const isStrong = (g) => g.suggestions[0].score >= 1.2 && g.suggestions[0].exact && topCount[g.suggestions[0].itemId] === 1;
  const strong = withSug.filter(isStrong).length;
  main.innerHTML = `
    <h1>Párosítás</h1>${tabs(page)}${pairNav("uj")}
    <p class="muted">Kösd össze a beszállítói számla tételét a menütétellel. Egyszer kell megcsinálni, utána a rendszer megjegyzi, és minden új számlánál magától számol. A „×” mező: egy beszerzési egységből hány eladási egység lesz (30 l-es hordó, 0,5 l-es korsó: 60; 1 l-es palack, ha a menüár 0,7 l-re szól: 0,7). Egy számlatétel több menütételhez is tartozhat (pl. hordó → 0,3 l és 0,5 l). A ○ jel: ahhoz a menütételhez még nincs beszerzés párosítva (${r.unpairedItems} ilyen van).</p>
    ${
      r.groups.length
        ? `${strong ? `<p><button class="primary auto" id="acceptStrong" type="button">Mind a ${strong} erős egyezés elfogadása</button></p>` : ""}
      <h2>Javaslattal (${withSug.length})</h2>${withSug.map((g) => groupHtml(g, r.groups.indexOf(g))).join("") || `<p class="muted">Nincs.</p>`}
      <h2>Javaslat nélkül (${rest.length})</h2>
      <p class="muted small">Ezek többnyire konyhai alapanyagok és eszközök; első körben csak az italok, szörpök és rágcsák kellenek. ${rest.length ? `<button class="secondary small-btn" id="ignoreRest" type="button">Mind „nem menütétel”</button>` : ""}</p>
      <details><summary>Lista megnyitása</summary>${rest.map((g) => groupHtml(g, r.groups.indexOf(g))).join("")}</details>`
        : `<section class="card"><p>Minden számlatétel párosítva vagy elrejtve. 👍</p></section>`
    }
    <p><a href="#" id="showIgnored" class="small">Elrejtett („nem menütétel”) számlatételek</a></p><div id="ignored"></div>`;

  const collect = (i) => {
    const el = main.querySelector(`.mg-pair[data-i="${i}"]`);
    const targets = [...el.querySelectorAll(".mg-target")]
      .filter((t) => t.querySelector(".mg-on").checked || (el.querySelectorAll(".mg-target").length === 1 && t.querySelector(".mg-item").value))
      .map((t) => ({ saleItemId: t.querySelector(".mg-item").value, packQty: num(t.querySelector(".mg-qty").value) }));
    return { key: r.groups[i].key, targets };
  };
  const save = async (links, msg) => {
    try {
      await api("/api/margin/links", { body: { links } });
      toast(msg);
      pagePairing(main, page);
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  main.querySelectorAll(".mg-item").forEach((s) => s.addEventListener("change", () => (s.closest(".mg-target").querySelector(".mg-on").checked = !!s.value)));
  main.querySelectorAll("[data-save]").forEach((b) =>
    b.addEventListener("click", () => {
      const l = collect(b.dataset.save);
      if (!l.targets.length || l.targets.some((t) => !t.saleItemId)) return toast("Jelölj be legalább egy menütételt.", "bad");
      if (l.targets.some((t) => !(t.packQty > 0))) return toast("A × mezőbe 0-nál nagyobb szám kell.", "bad");
      save([l], "Párosítva");
    }),
  );
  main.querySelectorAll("[data-ignore]").forEach((b) => b.addEventListener("click", () => save([{ key: r.groups[b.dataset.ignore].key, ignored: true }], "Elrejtve")));
  main.querySelector("#acceptStrong")?.addEventListener("click", () =>
    save(
      withSug.filter(isStrong).map((g) => ({ key: g.key, targets: [{ saleItemId: g.suggestions[0].itemId, packQty: g.suggestions[0].packQty }] })),
      "Erős egyezések párosítva",
    ),
  );
  main.querySelector("#ignoreRest")?.addEventListener("click", () => {
    if (!confirm(`${rest.length} számlatétel kerül a „nem menütétel” listára. Később visszaállítható. Mehet?`)) return;
    save(rest.map((g) => ({ key: g.key, ignored: true })), "Elrejtve");
  });
  main.querySelector("#showIgnored").addEventListener("click", async (e) => {
    e.preventDefault();
    const x = await api("/api/margin/ignored");
    const box = main.querySelector("#ignored");
    box.innerHTML = x.items.length
      ? `<section class="card"><ul class="mg-links">${x.items.map((i) => `<li>${esc(i.product)} <span class="muted small">${esc(shortSupplier(i.supplier || ""))}</span> <button class="link" data-restore="${esc(i.key)}">visszaállít</button></li>`).join("")}</ul></section>`
      : `<p class="muted">Nincs elrejtett tétel.</p>`;
    box.querySelectorAll("[data-restore]").forEach((b) =>
      b.addEventListener("click", async () => {
        await api("/api/margin/links/remove", { body: { key: b.dataset.restore } });
        pagePairing(main, page);
      }),
    );
  });
}

const pairNav = (cur) => `<div class="tabs mg-filter">
    <a href="#/bo/arres/parositas" class="${cur === "uj" ? "active" : ""}">Párosítandók</a>
    <a href="#/bo/arres/parositas?nezet=kesz" class="${cur === "kesz" ? "active" : ""}">Párosítottak (javítás)</a>
  </div>`;

/** Már párosított számlatételek utólagos javítása: másik menütétel, szorzó, további menütétel, leválasztás. */
async function pagePaired(main, page) {
  const r = await api("/api/margin/paired");
  let filter = "";
  const opts = (sel) =>
    `<option value="">— válassz menütételt —</option>${Object.entries(r.categories)
      .map(([k, t]) => `<optgroup label="${esc(t)}">${r.items.filter((i) => i.category === k).map((i) => `<option value="${i.id}" ${i.id === sel ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</optgroup>`)
      .join("")}`;
  const target = (itemId, pack, on, note) => `<div class="mg-target"><label class="chk"><input type="checkbox" class="mg-on" ${on ? "checked" : ""}></label><select class="mg-item">${opts(itemId)}</select>
      <label class="mg-pack">× <input class="mg-qty" inputmode="decimal" value="${String(pack).replace(".", ",")}"></label> ${note}</div>`;
  const card = (g, i) => `<div class="card mg-pair" data-i="${i}">
    <div class="row-between"><div><b>${esc(g.product)}</b><br><span class="muted small">${g.suppliers.map((x) => esc(shortSupplier(x))).join(", ")}${g.lastDate ? ` · utoljára ${fmtDate(g.lastDate)} · nettó ${huf(g.lastPrice, g.lastPrice < 100 ? 1 : 0)} / ${esc((g.unit || "db").replace("PIECE", "db"))}` : ""} · ${g.count} számlán</span></div>
      <button class="link" data-unpair="${i}" type="button">leválaszt</button></div>
    <div class="mg-targets">
      ${g.targets.map((t) => target(t.saleItemId, t.packQty, true, `<a class="small" href="#/bo/arres?id=${encodeURIComponent(t.saleItemId)}&forras=1">források</a>`)).join("")}
      ${g.suggestions.map((s) => target(s.itemId, s.packQty, false, `<span class="muted small">alternatíva</span>`)).join("")}
      ${target("", 1, false, "")}
    </div>
    <button class="primary small-btn" data-save="${i}" type="button">Mentés</button>
  </div>`;
  const draw = () => {
    const f = filter.toLowerCase();
    const list = r.groups
      .map((g, i) => [g, i])
      .filter(([g]) => !f || g.product.toLowerCase().includes(f) || g.targets.some((t) => t.name.toLowerCase().includes(f)) || g.suppliers.some((x) => x.toLowerCase().includes(f)));
    main.innerHTML = `
      <h1>Párosítás</h1>${tabs(page)}${pairNav("kesz")}
      <p class="muted">Itt javíthatod a már elfogadott párosításokat: válassz másik menütételt, írd át a „×” szorzót, pipáld be a felajánlott alternatívát (egy számlatétel több menütételhez is tartozhat), vagy válaszd le, és akkor újra a párosítandók közé kerül. A „források” linken a menütételhez illő számlatételek látszanak minden beszállítótól, egységárral és árréssel.</p>
      <p><input type="search" class="mg-search" placeholder="Keresés (számlatétel, menütétel vagy beszállító)" value="${esc(filter)}"></p>
      ${list.map(([g, i]) => card(g, i)).join("") || `<section class="card"><p class="muted">${r.groups.length ? "Nincs találat." : "Még nincs párosított számlatétel."}</p></section>`}`;
    const search = main.querySelector(".mg-search");
    search.addEventListener("input", () => {
      filter = search.value;
      const pos = search.selectionStart;
      draw();
      const s2 = main.querySelector(".mg-search");
      s2.focus();
      s2.setSelectionRange(pos, pos);
    });
    main.querySelectorAll(".mg-item").forEach((s) => s.addEventListener("change", () => (s.closest(".mg-target").querySelector(".mg-on").checked = !!s.value)));
    main.querySelectorAll("[data-save]").forEach((b) =>
      b.addEventListener("click", async () => {
        const el = b.closest(".mg-pair");
        const targets = [...el.querySelectorAll(".mg-target")]
          .filter((t) => t.querySelector(".mg-on").checked && t.querySelector(".mg-item").value)
          .map((t) => ({ saleItemId: t.querySelector(".mg-item").value, packQty: num(t.querySelector(".mg-qty").value) }));
        if (!targets.length) return toast("Jelölj be legalább egy menütételt, vagy válaszd le.", "bad");
        if (targets.some((t) => !(t.packQty > 0))) return toast("A × mezőbe 0-nál nagyobb szám kell.", "bad");
        try {
          await api("/api/margin/links", { body: { links: [{ key: r.groups[b.dataset.save].key, targets }] } });
          toast("Párosítás javítva");
          pagePaired(main, page);
        } catch (e) {
          toast(e.message, "bad");
        }
      }),
    );
    main.querySelectorAll("[data-unpair]").forEach((b) =>
      b.addEventListener("click", async () => {
        try {
          await api("/api/margin/links/remove", { body: { key: r.groups[b.dataset.unpair].key } });
          toast("Leválasztva, újra a párosítandók között");
          pagePaired(main, page);
        } catch (e) {
          toast(e.message, "bad");
        }
      }),
    );
  };
  draw();
}

// ---------------- Menüárak ----------------

async function pageMenu(main, page, q) {
  const r = await api("/api/margin/items");
  const cat = q.get("kat") || "";
  const items = r.items.filter((i) => !cat || i.category === cat);
  main.innerHTML = `
    <div class="row-between"><h1>Menüárak</h1><span><a class="button auto" href="#/bo/arres/betoltes">Fruit-árak betöltése</a></span></div>${tabs(page)}
    <p class="muted">A kassza cikktörzse: egy sor egy eladható kiszerelés (pl. üveg, korsó, adag). Most a Fruitból töltjük, később a saját kasszából frissül; minden árváltozás dátummal megmarad.</p>
    <div class="tabs"><a href="${page}" class="${cat ? "" : "active"}">Mind (${r.items.length})</a>${Object.entries(r.categories)
      .map(([k, t]) => `<a href="${page}?kat=${k}" class="${cat === k ? "active" : ""}">${esc(t)} (${r.items.filter((i) => i.category === k).length})</a>`)
      .join("")}</div>
    <div class="table-wrap"><table class="log"><thead><tr><th>Tétel</th><th>Kiszerelés</th><th class="r">Bruttó ár</th><th class="r">ÁFA</th><th>Párosítás</th></tr></thead><tbody>
      ${items
        .map(
          (i) => `<tr class="${i.active ? "" : "muted"}"><td><a href="#/bo/arres/menu?id=${encodeURIComponent(i.id)}">${esc(i.name)}</a></td><td>${esc(i.saleUnit || "")}</td><td class="r">${huf(i.price)}</td><td class="r">${i.vat} %</td>
          <td>${i.links.length ? `<span class="pill ok">${i.links.length} számlatétel</span>` : `<span class="pill var">nincs</span>`}</td></tr>`,
        )
        .join("")}
    </tbody></table></div>
    <form id="nf" class="bo-form"><section class="card"><h2>Új menütétel kézzel</h2>
      <label>Név<input name="name" required maxlength="160"></label>
      <label>Kategória<select name="category">${Object.entries(r.categories).map(([k, t]) => `<option value="${k}" ${k === cat ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label>Kiszerelés<input name="saleUnit" maxlength="40" placeholder="0,7 l"></label>
      <label>Bruttó menüár (Ft)<input name="price" inputmode="numeric"></label>
      <label>ÁFA<select name="vat"><option>27</option><option>5</option><option>18</option><option>0</option></select></label>
      <button class="primary auto">Felvétel</button></section></form>`;
  main.querySelector("#nf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api("/api/margin/items", { body: { name: f.get("name"), category: f.get("category"), saleUnit: f.get("saleUnit"), price: f.get("price") === "" ? null : num(f.get("price")), vat: Number(f.get("vat")) } });
      toast("Felvéve");
      pageMenu(main, page, q);
    } catch (err) {
      toast(err.message, "bad");
    }
  });
}

// ---------------- Betöltés, beállítás ----------------

async function pageImport(main, page) {
  const ov = await api("/api/margin/overview");
  const t = ov.thresholds;
  main.innerHTML = `
    <h1>Adatok betöltése</h1>${tabs(page)}
    <section class="card"><h2>1. Menüárak a Fruitból</h2>
      <p class="muted">A Fruit adminban (cloud.fruitsys.hu) nyisd meg: <b>Törzsadatok → Termék árak</b>. A táblázat fölött jobbra kapcsold be a <b>Kiszerelés ID</b>, a <b>Kategória</b> és az <b>ÁFA</b> gombot (alapból rejtve vannak). Utána kattints a táblázatba, jelöld ki az egész oldalt (Ctrl+A), másold (Ctrl+C), és illeszd be ide (Ctrl+V). Excelből vagy CSV-ből is jó, ha megvan a Termék, a Kategória, az ÁFA és az Ár oszlop.
      Első körben az italok, szörpök és rágcsák kerülnek be; töményből és borból csak az üveges ár (a 2 cl / 4 cl / dl sorok kimaradnak). Árváltozásnál a régi ár a történetben marad.</p>
      <textarea id="fruit" rows="6" placeholder="Ide illeszd be a Fruit „Termék árak” táblázatát"></textarea>
      <p><button class="secondary auto" id="fruitTry" type="button">Előnézet</button> <button class="primary auto" id="fruitGo" type="button">Betöltés</button></p>
      <div id="fruitRes"></div>
    </section>
    <section class="card"><h2>2. Beszállítói számlák a ONE-ból</h2>
      <p class="muted">${ov.meta.lines ? `Eddig ${ov.meta.lines} számlasor van betöltve, a legutóbbi számla kelte ${fmtDate(ov.meta.lastInvoice)}` : "Még nincs betöltött számla."} A ONE NAV beszállítói számlatételeinek JSON-exportja (cég: Pilis Sales, PIL). Ugyanaz a sor újra betöltve nem duplikálódik. A közvetlen, automatikus ONE-kapcsolat a ONE API-kulcsával jön.</p>
      <label class="button auto">JSON-fájl kiválasztása<input type="file" id="oneFile" accept=".json,application/json" hidden></label>
      <div id="oneRes"></div>
    </section>
    <section class="card"><h2>Színkódolás küszöbei</h2>
      <p class="muted">Az árrés a bruttó menüár %-ában (bruttó menüár − bruttó beszerzési ár). Ez alatt piros (elolvadt), illetve sárga (figyelni). Kategóriánként eltérhet; üresen hagyva az általános érték érvényes.</p>
      <form id="tf" class="mg-thr">
        <div class="mg-thr-row"><b>Általános</b><label>piros &lt; <input name="piros" inputmode="decimal" value="${t.piros}"> %</label><label>sárga &lt; <input name="sarga" inputmode="decimal" value="${t.sarga}"> %</label></div>
        ${Object.entries(ov.categories)
          .map(([k, label]) => {
            const c = t.kategoriak?.[k];
            return `<div class="mg-thr-row"><span>${esc(label)}</span><label>piros &lt; <input name="${k}_piros" inputmode="decimal" value="${c ? c.piros : ""}"> %</label><label>sárga &lt; <input name="${k}_sarga" inputmode="decimal" value="${c ? c.sarga : ""}"> %</label></div>`;
          })
          .join("")}
        <button class="primary auto">Mentés</button>
      </form>
    </section>`;

  const fruit = async (dryRun) => {
    const text = main.querySelector("#fruit").value;
    const box = main.querySelector("#fruitRes");
    try {
      const r = await api("/api/margin/items/import", { body: { text, dryRun } });
      box.innerHTML = `<p class="${dryRun ? "" : "success"}">${dryRun ? "Előnézet" : "Betöltve"}: ${r.rows} sor, ebből <b>${r.created.length} új tétel</b>, <b>${r.priceChanges.length} árváltozás</b>, ${r.skipped} kihagyva (étel, kávé, koktél, pohár-kiszerelés).</p>
        ${r.priceChanges.length ? `<ul class="small">${r.priceChanges.slice(0, 50).map((p) => `<li>${esc(p.name)}: ${huf(p.from)} → <b>${huf(p.to)}</b></li>`).join("")}</ul>` : ""}
        ${dryRun && r.created.length ? `<details><summary>Új tételek</summary><p class="small">${r.created.map(esc).join(" · ")}</p></details>` : ""}`;
      if (!dryRun) main.querySelector("#fruit").value = "";
    } catch (e) {
      box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  };
  main.querySelector("#fruitTry").addEventListener("click", () => fruit(true));
  main.querySelector("#fruitGo").addEventListener("click", () => fruit(false));

  main.querySelector("#oneFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    const box = main.querySelector("#oneRes");
    if (!file) return;
    box.innerHTML = `<p class="muted">Betöltés…</p>`;
    try {
      const data = JSON.parse(await file.text());
      const lines = Array.isArray(data) ? data : data.lines || data.rows;
      const r = await api("/api/margin/purchases/import", { body: { lines } });
      box.innerHTML = `<p class="success">Betöltve ${r.imported} számlasor${r.otherCompany ? `, ${r.otherCompany} más cégé (kihagyva)` : ""}${r.bad ? `, ${r.bad} hibás sor` : ""}. Párosításra vár: <a href="#/bo/arres/parositas">${r.unpaired} számlatétel</a>.</p>`;
    } catch (err) {
      box.innerHTML = `<p class="error">${esc(err instanceof SyntaxError ? "Ez nem JSON-fájl." : err.message)}</p>`;
    }
    e.target.value = "";
  });

  main.querySelector("#tf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const kategoriak = {};
    for (const k of Object.keys(ov.categories)) {
      const p = f.get(`${k}_piros`), s = f.get(`${k}_sarga`);
      if (p !== "" || s !== "") kategoriak[k] = { piros: num(p === "" ? f.get("piros") : p), sarga: num(s === "" ? f.get("sarga") : s) };
    }
    try {
      await api("/api/margin/settings", { method: "PUT", body: { piros: num(f.get("piros")), sarga: num(f.get("sarga")), kategoriak } });
      toast("Mentve");
    } catch (err) {
      toast(err.message, "bad");
    }
  });
}

