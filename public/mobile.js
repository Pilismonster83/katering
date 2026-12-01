// Telefonos nézet: Mai teendőim, műszak, hűtőmérés, eltérések.
import { $app, api, esc, fmtC, fmtTime, fmtDateTime, outsideLimits, parseNumber, sendMeasurement, toast, uuid, STATUS_LABEL, SLOT_LABEL } from "./lib.js";
import { state, go, reloadMe, render } from "./app.js";

const ROLE_LABEL = { pultos: "Pultos", szakacs: "Szakács" };
const roleText = (roles) => roles.map((r) => ROLE_LABEL[r] || r).join(" + ");

const STATE_TEXT = { kesz: "kész", var: "később", esedekes: "esedékes", kesik: "késik" };

export async function renderToday() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let shiftInfo, today;
  try {
    [shiftInfo, today] = await Promise.all([api("/api/shift"), api("/api/fridge/today")]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const me = state.me;
  const s = shiftInfo.shift;

  let shiftCard;
  if (!s) {
    const opts = shiftInfo.roleOptions;
    shiftCard = `
      <section class="card shift-card">
        <h2>Műszak</h2>
        ${
          opts.length
            ? `<p class="muted">${opts.length > 1 ? "Válaszd ki, milyen szerepben dolgozol ma:" : "Indítsd el a műszakot:"}</p>
               <div class="big-buttons">${opts
                 .map((o) => `<button class="primary big" data-roles='${JSON.stringify(o)}'>${o.length > 1 ? "Mindkettő" : "Műszak kezdése"}${opts.length > 1 && o.length === 1 ? ": " + ROLE_LABEL[o[0]] : ""}</button>`)
                 .join("")}</div>`
            : `<p class="muted">Nincs munkaszereped, ezért műszakot nem indíthatsz. ${me.isAdmin ? "Vezetőként a hűtőket műszak nélkül is rögzítheted." : ""}</p>`
        }
        <p class="error" id="serr"></p>
      </section>`;
  } else {
    shiftCard = `
      <section class="card shift-card ${s.unclosed ? "warn" : "on"}">
        <div class="row-between">
          <div>
            <b>Műszakban: ${esc(roleText(s.roles))}</b><br>
            <span class="muted">${fmtDateTime(s.startedAt)} óta</span>
          </div>
          <div class="inline-actions">
            ${shiftInfo.canSwitch ? `<button class="secondary" id="switch">Szerepváltás</button>` : ""}
            <button class="secondary" id="close">Műszak lezárása</button>
          </div>
        </div>
        ${s.unclosed ? `<p class="error">Ez a műszak az előző napról nyitva maradt. Zárd le megjegyzéssel („utólag lezárva”), mielőtt újat kezdesz.</p>` : ""}
        <div id="closebox"></div>
      </section>`;
  }

  const eqRows = today.equipment
    .map((e) => {
      const q = e.equipment;
      const cell = (slot) => {
        const st = e[slot];
        if (st.done) return `<span class="pill ${st.status}">${fmtC(st.value)}</span>`;
        return `<span class="pill ${st.state}">${STATE_TEXT[st.state]}</span>`;
      };
      return `
        <button class="eq-row ${e.recheck ? "recheck" : ""}" data-eq="${q.id}">
          <span class="eq-code">${esc(q.code)}</span>
          <span class="eq-main"><b>${esc(q.name || "")}</b><br><span class="muted small">${[q.location, q.limitText].filter(Boolean).map(esc).join(" · ")}</span>
            ${e.recheck ? `<br><span class="recheck-text">Újramérés ${e.recheck.overdue ? "KÉSIK" : "esedékes"}: ${fmtTime(e.recheck.dueAt)}</span>` : ""}
          </span>
          <span class="eq-slots"><span class="small muted">nyitás</span>${cell("nyitas")}<span class="small muted">zárás</span>${cell("zaras")}</span>
        </button>`;
    })
    .join("");

  const canMeasure = !!s || me.isAdmin;
  $app.innerHTML = `
    <h1 class="page-title">Mai teendőim</h1>
    ${shiftCard}
    ${
      today.openDeviations
        ? `<a class="card alert" href="#/m/elteresek"><b>${today.openDeviations} nyitott eltérés</b><span class="muted"> – megnézem</span></a>`
        : ""
    }
    <section class="card">
      <div class="row-between"><h2>Hűtők és fagyasztók</h2><span class="muted small">${today.open ? `${today.extraOpening ? "rendkívüli nyitás" : "nyitva"} ${fmtTime(today.openAt)}–${fmtTime(today.closeAt)}` : "ma zárva"}</span></div>
      ${
        !canMeasure
          ? `<p class="muted">A műszak kezdése után itt rögzítheted a hőmérsékleteket.</p>`
          : today.equipment.length
            ? `<div class="eq-list">${eqRows}</div>`
            : `<p class="muted">A te területedhez még nincs felvéve berendezés. ${s && s.roles.includes("pultos") ? "A pulti hűtőket az admin veheti fel a törzsadatok között." : ""}</p>`
      }
    </section>
    <section class="card">
      <h2>Eltérés</h2>
      <a class="button" href="#/m/uj-elteres">Eltérés bejelentése</a>
      <a class="button" href="#/m/elteresek">Eltérések listája</a>
    </section>
    <div id="sheet"></div>`;

  // Műszak indítása
  for (const b of $app.querySelectorAll("[data-roles]")) {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api("/api/shift/start", { body: { roles: JSON.parse(b.dataset.roles) } });
        await reloadMe();
        renderToday();
      } catch (e) {
        document.getElementById("serr").textContent = e.message;
        b.disabled = false;
      }
    };
  }
  document.getElementById("switch")?.addEventListener("click", () => renderSwitch(shiftInfo));
  document.getElementById("close")?.addEventListener("click", () => renderClose(s));
  if (canMeasure) {
    for (const b of $app.querySelectorAll("[data-eq]")) {
      const e = today.equipment.find((x) => x.equipment.id === b.dataset.eq);
      b.onclick = () => openMeasureSheet(e, today);
    }
  }
}

function renderSwitch(shiftInfo) {
  const box = document.getElementById("closebox");
  box.innerHTML = `<p class="muted">Váltás erre:</p><div class="big-buttons">${shiftInfo.roleOptions
    .map((o) => `<button class="secondary" data-sw='${JSON.stringify(o)}'>${esc(roleText(o))}</button>`)
    .join("")}</div>`;
  for (const b of box.querySelectorAll("[data-sw]")) {
    b.onclick = async () => {
      try {
        await api("/api/shift/roles", { body: { roles: JSON.parse(b.dataset.sw) } });
        toast("Szerep átváltva.");
        renderToday();
      } catch (e) {
        toast(e.message, "bad");
      }
    };
  }
}

async function renderClose(s) {
  const box = document.getElementById("closebox");
  let tasks = [];
  try {
    tasks = s.unclosed ? [] : (await api("/api/shift/open-tasks")).tasks;
  } catch {
    /* a kiszolgáló úgyis ellenőrzi */
  }
  const needNote = s.unclosed || tasks.length > 0;
  box.innerHTML = `
    <form id="closeform" class="closeform">
      ${tasks.length ? `<p><b>El nem végzett feladatok:</b></p><ul>${tasks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="muted">Minden mai feladat kész.</p>`}
      ${needNote ? `<label>Indoklás / megjegyzés (kötelező)</label><textarea name="note" rows="3" required></textarea>` : `<label>Megjegyzés (nem kötelező)</label><textarea name="note" rows="2"></textarea>`}
      <button class="primary" type="submit">Műszak lezárása</button>
      <p class="error" id="cerr"></p>
    </form>`;
  box.querySelector("#closeform").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/shift/close", { body: { note: e.target.note.value } });
      toast("A műszakot lezártad.");
      await reloadMe();
      renderToday();
    } catch (ex) {
      box.querySelector("#cerr").textContent = ex.message;
    }
  };
}

// ---------------- Mérés rögzítése ----------------

function openMeasureSheet(e, today) {
  const q = e.equipment;
  const sheet = document.getElementById("sheet");
  const defSlot = e.recheck ? "ujrameres" : !e.nyitas.done && (e.nyitas.state !== "var" || e.zaras.state === "var") ? "nyitas" : "zaras";
  const negative = q.kind === "fagyaszto";
  sheet.innerHTML = `
    <div class="sheet-backdrop"></div>
    <section class="sheet" role="dialog" aria-label="${esc(q.code)} mérése">
      <div class="row-between"><h2>${esc(q.code)} · ${esc(q.name || "")}</h2><button class="icon" id="x" aria-label="Bezárás">✕</button></div>
      <p class="muted small">${q.contents ? esc(q.contents) + " · " : ""}határérték: <b>${esc(q.limitText)}</b></p>
      <form id="mf">
        <div class="seg">
          ${["nyitas", "zaras", "ujrameres"].map((s) => `<label><input type="radio" name="slot" value="${s}" ${s === defSlot ? "checked" : ""}><span>${SLOT_LABEL[s]}</span></label>`).join("")}
        </div>
        <div class="temp-input">
          <button type="button" class="sign" id="sign">${negative ? "−" : "+"}</button>
          <input name="value" id="val" inputmode="decimal" autocomplete="off" placeholder="0,0" aria-label="Hőmérséklet °C" required>
          <span class="unit">°C</span>
        </div>
        <div id="actionbox"></div>
        <button class="primary big" type="submit">Mentés</button>
        <p class="error" id="merr"></p>
      </form>
    </section>`;
  const close = () => (sheet.innerHTML = "");
  sheet.querySelector("#x").onclick = close;
  sheet.querySelector(".sheet-backdrop").onclick = close;
  const sign = sheet.querySelector("#sign");
  sign.onclick = () => (sign.textContent = sign.textContent === "−" ? "+" : "−");
  const val = sheet.querySelector("#val");
  val.focus();

  const readValue = () => {
    const raw = val.value.trim();
    const n = parseNumber(raw);
    if (n === null) return null;
    if (raw.startsWith("-") || raw.startsWith("−")) return n;
    return sign.textContent === "−" ? -Math.abs(n) : Math.abs(n);
  };

  const showAction = (guidance) => {
    const box = sheet.querySelector("#actionbox");
    if (box.dataset.shown) return;
    box.dataset.shown = "1";
    box.innerHTML = `
      <div class="guidance">
        <b>Határérték-túllépés!</b>
        ${guidance ? `<p>${esc(guidance)}</p>` : `<p>A mért érték a határértéken kívül esik. Kövesd az eljárásrend 9. fejezetének teendőit.</p>`}
        <label>Mit tettél? (kötelező)</label>
        <textarea name="action" rows="3" required></textarea>
        <p class="muted small">Mentéskor az eltérésnaplóba (M11) automatikusan bekerül.</p>
      </div>`;
    box.querySelector("textarea").focus();
  };

  sheet.querySelector("#mf").onsubmit = async (ev) => {
    ev.preventDefault();
    const err = sheet.querySelector("#merr");
    err.textContent = "";
    const value = readValue();
    if (value === null) {
      err.textContent = "Írj be egy számot.";
      return;
    }
    const action = ev.target.action?.value?.trim() || "";
    if (outsideLimits(value, q) && !action) {
      showAction(null);
      return;
    }
    const btn = ev.target.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const r = await sendMeasurement({ equipmentId: q.id, value, slot: ev.target.slot.value, actionTaken: action || undefined, clientId: uuid() });
      close();
      if (r.queued) toast("Nincs kapcsolat – a mérést a telefon tárolja, és elküldi, amint lehet.", "warn");
      else if (r.status === "megfelelo") toast(`${q.code}: ${fmtC(value)} – rendben.`);
      else toast(`${q.code}: ${STATUS_LABEL[r.status]} rögzítve, eltérés megnyitva.${r.recheckDueAt ? " Újramérés: " + fmtTime(r.recheckDueAt) : ""}`, "warn");
      renderToday();
    } catch (e) {
      btn.disabled = false;
      if (e.data?.needsAction) showAction(e.data.evaluation?.guidance);
      else err.textContent = e.message;
    }
  };
}

// ---------------- Eltérések (telefon) ----------------

export async function renderDeviationsMobile() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let list;
  try {
    list = await api("/api/deviations?status=nyitott");
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $app.innerHTML = `
    <h1 class="page-title">Nyitott eltérések</h1>
    <a class="button" href="#/m/uj-elteres">Eltérés bejelentése</a>
    ${list.length ? "" : `<p class="muted">Nincs nyitott eltérés.</p>`}
    ${list
      .map(
        (d) => `
      <section class="card">
        <b>${esc(d.title)}</b><br>
        <span class="muted small">${fmtDateTime(d.occurred_at)} · ${esc(d.reported_by_name || "")}${d.location ? " · " + esc(d.location) : ""}</span>
        ${d.immediate_action ? `<p><span class="muted">Intézkedés:</span> ${esc(d.immediate_action)}</p>` : ""}
      </section>`,
      )
      .join("")}
    <a href="#/">← Vissza</a>`;
}

const DRAFT_KEY = "elteres-uj";

export async function renderNewDeviation() {
  let draft = {};
  try {
    draft = (await api(`/api/drafts/${DRAFT_KEY}`)).data || {};
  } catch {
    /* nincs piszkozat */
  }
  $app.innerHTML = `
    <h1 class="page-title">Eltérés bejelentése</h1>
    <form id="df" class="card">
      <label>Mi történt? (röviden)</label>
      <input name="title" required maxlength="300" value="${esc(draft.title)}">
      <label>Részletek</label>
      <textarea name="description" rows="3">${esc(draft.description)}</textarea>
      <label>Hol? (helyiség, berendezés)</label>
      <input name="location" value="${esc(draft.location)}">
      <label>Melyik termék, mennyi?</label>
      <input name="product" value="${esc(draft.product)}">
      <label>Azonnali intézkedés (kötelező)</label>
      <textarea name="immediateAction" rows="3" required>${esc(draft.immediateAction)}</textarea>
      <button class="primary big" type="submit">Bejelentés</button>
      <p class="muted small">A félig kitöltött űrlapot a rendszer megőrzi.</p>
      <p class="error" id="derr"></p>
    </form>
    <a href="#/">← Vissza</a>`;
  const form = document.getElementById("df");
  let t;
  form.oninput = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      api(`/api/drafts/${DRAFT_KEY}`, { method: "PUT", body: Object.fromEntries(new FormData(form)) }).catch(() => {});
    }, 800);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    clearTimeout(t);
    try {
      await api("/api/deviations", { body: Object.fromEntries(new FormData(form)) });
      await api(`/api/drafts/${DRAFT_KEY}`, { method: "DELETE" }).catch(() => {});
      toast("Az eltérést rögzítettük; a HACCP-felelős lezárja.");
      go("#/m/elteresek");
    } catch (ex) {
      document.getElementById("derr").textContent = ex.message;
    }
  };
}

export { render };
