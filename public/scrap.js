// Selejtezési jegyzőkönyv a telefonon: felvétel (eltérésből vagy önállóan), megtekintés; adminnak hitelesítés is.
import { $app, api, esc, fmtDateTime, toast } from "./lib.js";
import { state, go } from "./app.js";

const qtyText = (n) => String(n).replace(".", ",");

function itemRow(i = {}, units) {
  const u = i.unit || "kg";
  return `
    <div class="sc-item">
      <input name="product" placeholder="Termék (pl. csirkemell filé)" value="${esc(i.product || "")}" required>
      <div class="sc-qty">
        <input name="quantity" inputmode="decimal" placeholder="Mennyiség" value="${i.quantity ? qtyText(i.quantity) : ""}" required>
        <select name="unit">${units.map((x) => `<option ${x === u ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
        <button type="button" class="icon" data-del title="Tétel törlése">✕</button>
      </div>
    </div>`;
}

/** #/m/selejt/uj?dev=…&loc=…&ok=…  vagy  #/m/selejt/szerkeszt/<id> */
export async function renderScrapForm(route) {
  const editId = route.startsWith("#/m/selejt/szerkeszt/") ? route.split("/").pop() : null;
  const q = new URLSearchParams(route.split("?")[1] || "");
  const draftKey = editId ? null : `selejt-uj-${q.get("dev") || "onallo"}`;
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let meta, existing = null, draft = {};
  try {
    meta = await api("/api/scrap/meta");
    if (editId) existing = await api(`/api/scrap/${editId}`);
    else draft = (await api(`/api/drafts/${draftKey}`).catch(() => ({}))).data || {};
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const v = existing || {
    location: draft.location ?? q.get("loc") ?? "",
    reason: draft.reason ?? q.get("ok") ?? "",
    method: draft.method ?? "",
    note: draft.note ?? "",
    items: draft.items?.length ? draft.items : [{}],
  };
  $app.innerHTML = `
    <h1 class="page-title">Selejtezési jegyzőkönyv</h1>
    <p class="muted small">${q.get("dev") ? "Az eltéréshez kapcsolva. " : ""}Add meg a selejtezett termékeket és a mennyiséget. Az üzletvezető vagy az ügyvezető hitelesíti, utána a könyvelés e-mailben megkapja.</p>
    <form id="sf">
      <section class="card">
        <h2>Tételek</h2>
        <div id="items">${v.items.map((i) => itemRow(i, meta.units)).join("")}</div>
        <button type="button" class="secondary" id="add">+ Újabb termék</button>
      </section>
      <section class="card">
        <label>A selejtezés oka</label>
        <textarea name="reason" rows="2" required>${esc(v.reason)}</textarea>
        <label>Hol? (helyiség, berendezés)</label>
        <input name="location" value="${esc(v.location || "")}">
        <label>Megsemmisítés módja</label>
        <select name="method" required><option value="">Válassz…</option>${meta.methods.map((m) => `<option ${m === v.method ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
        <label>Megjegyzés</label>
        <textarea name="note" rows="2">${esc(v.note || "")}</textarea>
        <button class="primary big" type="submit">${existing ? "Mentés" : "Jegyzőkönyv rögzítése"}</button>
        <p class="error" id="serr"></p>
      </section>
    </form>
    <a href="${existing ? `#/m/selejt/${existing.id}` : "#/"}">← Vissza</a>`;

  const form = document.getElementById("sf");
  const box = document.getElementById("items");
  const bindDel = () => {
    for (const b of box.querySelectorAll("[data-del]"))
      b.onclick = () => {
        if (box.children.length > 1) b.closest(".sc-item").remove();
        save();
      };
  };
  bindDel();
  document.getElementById("add").onclick = () => {
    box.insertAdjacentHTML("beforeend", itemRow({}, meta.units));
    bindDel();
    box.lastElementChild.querySelector("input").focus();
  };
  const read = () => ({
    reason: form.reason.value,
    location: form.location.value,
    method: form.method.value,
    note: form.note.value,
    items: [...box.querySelectorAll(".sc-item")].map((el) => ({
      product: el.querySelector("[name=product]").value,
      quantity: el.querySelector("[name=quantity]").value,
      unit: el.querySelector("[name=unit]").value,
    })),
  });
  let t;
  const save = () => {
    if (!draftKey) return;
    clearTimeout(t);
    t = setTimeout(() => api(`/api/drafts/${draftKey}`, { method: "PUT", body: read() }).catch(() => {}), 800);
  };
  form.oninput = save;
  form.onsubmit = async (e) => {
    e.preventDefault();
    clearTimeout(t);
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const body = read();
      const r = existing
        ? await api(`/api/scrap/${existing.id}`, { method: "PATCH", body })
        : await api("/api/scrap", { body: { ...body, deviationId: q.get("dev") || undefined } });
      if (draftKey) api(`/api/drafts/${draftKey}`, { method: "DELETE" }).catch(() => {});
      toast(existing ? "Jegyzőkönyv mentve." : "Jegyzőkönyv rögzítve. A hitelesítés után megy a könyvelésnek.");
      history.replaceState(null, "", `#/m/selejt/${r.id}`);
      renderScrapView(r.id);
    } catch (ex) {
      btn.disabled = false;
      document.getElementById("serr").textContent = ex.message;
    }
  };
}

export async function renderScrapView(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let v;
  try {
    v = await api(`/api/scrap/${id}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/">← Vissza</a>`;
    return;
  }
  const me = state.me.user.id;
  const mine = v.createdBy.id === me;
  const admin = state.me.isAdmin;
  const open = v.status === "nyitott";
  $app.innerHTML = `
    <h1 class="page-title">Selejtezési jegyzőkönyv</h1>
    <p><span class="pill ${open ? "esedekes" : "kesz"}">${open ? "hitelesítésre vár" : `hitelesítve: ${esc(v.number)}`}</span></p>
    <section class="card">
      <table><thead><tr><th>Termék</th><th>Mennyiség</th></tr></thead>
      <tbody>${v.items.map((i) => `<tr><td>${esc(i.product)}</td><td>${qtyText(i.quantity)} ${esc(i.unit)}</td></tr>`).join("")}</tbody></table>
      <p><span class="muted">Ok:</span> ${esc(v.reason)}</p>
      ${v.location ? `<p><span class="muted">Hol:</span> ${esc(v.location)}</p>` : ""}
      <p><span class="muted">Megsemmisítés:</span> ${esc(v.method)}</p>
      ${v.note ? `<p><span class="muted">Megjegyzés:</span> ${esc(v.note)}</p>` : ""}
      ${v.deviation ? `<p class="small muted">Eltérés: ${esc(v.deviation.title)}</p>` : ""}
    </section>
    <section class="card">
      <p>Rögzítette: <b>${esc(v.createdBy.name)}</b>, ${fmtDateTime(v.createdAt)}</p>
      ${v.closed ? `<p>Hitelesítette: <b>${esc(v.closed.name)}</b>, ${fmtDateTime(v.closed.at)}</p>` : ""}
      ${
        open
          ? `${admin ? `<button class="primary big" id="approve">Hitelesítés és küldés a könyvelésnek</button>` : `<p class="muted">Az üzletvezető vagy az ügyvezető hitelesíti, utána megy a könyvelésnek.</p>`}
             ${mine || admin ? `<div class="inline-actions"><a class="button" href="#/m/selejt/szerkeszt/${v.id}">Szerkesztés</a><button class="secondary" id="del">Törlés</button></div>` : ""}`
          : `<p class="small muted">E-mail: ${esc({ elkuldve: "elküldve", hiba: "hiba – a backofficeban újraküldhető", nincs_beallitva: "nincs beállítva", nincs: "még nem ment ki" }[v.mail.status])}</p>`
      }
      <p class="error" id="verr"></p>
    </section>
    <a href="#/">← Vissza a Mai teendőimhez</a>`;
  document.getElementById("approve")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const r = await api(`/api/scrap/${v.id}/close`, { body: {} });
      toast(r.mailResult.status === "elkuldve" ? `Hitelesítve: ${r.number}, a könyvelés megkapta.` : `Hitelesítve: ${r.number}. Az e-mail nem ment ki: ${r.mailResult.error || ""}`, r.mailResult.status === "elkuldve" ? "" : "warn");
      renderScrapView(v.id);
    } catch (ex) {
      e.target.disabled = false;
      document.getElementById("verr").textContent = ex.message;
    }
  });
  document.getElementById("del")?.addEventListener("click", async () => {
    try {
      await api(`/api/scrap/${v.id}`, { method: "DELETE" });
      toast("Jegyzőkönyv törölve.");
      go("#/");
    } catch (e) {
      document.getElementById("verr").textContent = e.message;
    }
  });
}

/** A Mai teendőim kártyája (adminnak): hitelesítésre váró jegyzőkönyvek. */
export function pendingScrapCard(list) {
  if (!list?.length) return "";
  return `
    <section class="card alert-warn">
      <h2>Hitelesítésre váró selejtezés</h2>
      <div class="task-list">${list
        .map(
          (s) => `<a class="task-row esedekes" href="#/m/selejt/${s.id}"><span class="task-main"><b>${esc(s.created_by_name)}</b> · ${fmtDateTime(s.occurred_at)}<br><span class="muted small">${esc(s.reason)}</span></span><span class="pill esedekes">hitelesítés</span></a>`,
        )
        .join("")}</div>
    </section>`;
}
