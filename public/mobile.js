// Telefonos nézet: Mai teendőim, műszak, hűtőmérés, eltérések.
import { $app, api, enqueue, esc, fmtC, fmtDate, fmtTime, fmtDateTime, outsideLimits, parseNumber, sendMeasurement, toast, uuid, STATUS_LABEL, SLOT_LABEL } from "./lib.js";
import { state, go, reloadMe, render } from "./app.js";
import { pendingScrapCard } from "./scrap.js";
import { unseenCard, bindUnseen } from "./journal.js";
import { notifTodoCard, bindNotifTodo, pushSetup } from "./notifs.js";
import { rosterCard } from "./roster.js";
import { haccpCard } from "./haccp.js";
import { cashCard, bindCashCard } from "./cash.js";
import { pendingAckCard, whatIfButton, openWhatIf } from "./knowledge.js";
import { eventsCard } from "./events.js";
import { authorityCard } from "./authority.js";
import { leaderCard } from "./leader.js";
import { handoverForm, pendingHandoverCard, bindPendingHandover } from "./handover.js";

const ROLE_LABEL = { pultos: "Pultos", szakacs: "Szakács" };
const roleText = (roles) => roles.map((r) => ROLE_LABEL[r] || r).join(" + ");

const STATE_TEXT = { kesz: "kész", var: "később", esedekes: "esedékes", kesik: "késik" };

export async function renderToday({ openEq = null } = {}) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let shiftInfo, today, board, pendingScrap, unseen, notifs, myRoster, haccpOpen, cashToday, kbPending, evMine, hoPending, auTasks, revStatus, myTrain;
  try {
    [shiftInfo, today, board, pendingScrap, unseen, notifs, myRoster, haccpOpen, cashToday, kbPending, evMine, hoPending, auTasks, revStatus, myTrain] = await Promise.all([
      api("/api/shift"),
      api("/api/fridge/today"),
      api("/api/tasks"),
      api("/api/scrap/pending").catch(() => []),
      api("/api/journal/unseen").catch(() => []),
      api("/api/notifications").catch(() => []),
      api("/api/roster/my").catch(() => null),
      api("/api/haccp/open").catch(() => null),
      api("/api/cash/today/mine").catch(() => null),
      api("/api/knowledge/pending").catch(() => null),
      api("/api/events/mine").catch(() => null),
      api("/api/handover/pending").catch(() => null),
      api("/api/authority/tasks/open").catch(() => null),
      api("/api/leader/review/status").catch(() => null),
      api("/api/leader/trainings/mine").catch(() => null),
    ]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const me = state.me;
  const s = shiftInfo.shift;

  let shiftCard;
  if (!s) {
    const sch = shiftInfo.scheduled;
    // A beosztás szerinti szerep kerül előre, kiemelve (4.6); a többi választható marad.
    const opts = [...shiftInfo.roleOptions].sort((x, y) => (sch ? Number(y.length === 1 && y[0] === sch.role) - Number(x.length === 1 && x[0] === sch.role) : 0));
    const isSch = (o) => sch && o.length === 1 && o[0] === sch.role;
    const schLine = sch
      ? `<p>A beosztás szerint ma <b>${ROLE_LABEL[sch.role].toLowerCase()}</b> vagy, <b>${esc(sch.start)}–${esc(sch.end)}</b>${sch.note ? ` (${esc(sch.note)})` : ""}.</p>`
      : shiftInfo.rosterActive
        ? `<p class="muted small">Ma nem vagy beosztva. Ha beugrasz, kezdd el nyugodtan: a vezető látja, hogy beosztás nélkül kezdtél.</p>`
        : "";
    shiftCard = `
      <section class="card shift-card">
        <h2>Műszak</h2>
        ${schLine}
        ${
          opts.length
            ? `<p class="muted">${opts.length > 1 ? (sch ? "Indítsd el a műszakot:" : "Válaszd ki, milyen szerepben dolgozol ma:") : "Indítsd el a műszakot:"}</p>
               <div class="big-buttons">${opts
                 .map((o) => `<button class="${!sch || isSch(o) ? "primary" : "secondary"} big" data-roles='${JSON.stringify(o)}'>${o.length > 1 ? "Mindkettő" : "Műszak kezdése"}${opts.length > 1 && o.length === 1 ? ": " + ROLE_LABEL[o[0]] : ""}</button>`)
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
    <div id="pushbanner"></div>
    ${pendingHandoverCard(hoPending)}
    ${shiftCard}
    ${notifTodoCard(notifs)}
    ${rosterCard(myRoster)}
    ${unseenCard(unseen)}
    ${pendingAckCard(kbPending)}
    ${eventsCard(evMine)}
    ${pendingScrapCard(pendingScrap)}
    ${canMeasure ? tasksCard(board) : ""}
    ${cashCard(cashToday)}
    ${leaderCard(revStatus, myTrain)}
    ${
      today.openDeviations
        ? `<a class="card alert" href="#/m/elteresek"><b>${today.openDeviations} nyitott eltérés</b><span class="muted"> – megnézem</span></a>`
        : ""
    }
    <section class="card" id="fridge">
      <div class="row-between"><h2>Hűtők és fagyasztók</h2><span class="muted small">${today.open ? `${today.extraOpening ? "rendkívüli nyitás" : "nyitva"} ${fmtTime(today.openAt)}–${fmtTime(today.closeAt)}` : "ma zárva"}</span></div>
      ${
        !canMeasure
          ? `<p class="muted">A műszak kezdése után itt rögzítheted a hőmérsékleteket.</p>`
          : today.equipment.length
            ? `<div class="eq-list">${eqRows}</div>`
            : `<p class="muted">A te területedhez még nincs felvéve berendezés. ${s && s.roles.includes("pultos") ? "A pulti hűtőket az admin veheti fel a törzsadatok között." : ""}</p>`
      }
    </section>
    ${haccpCard(haccpOpen)}
    ${authorityCard(auTasks)}
    <section class="card">
      <h2>Készlet</h2>
      <a class="button" href="#/standolas">Standolás, áttárolás</a>
    </section>
    <section class="card">
      <h2>Eltérés</h2>
      <a class="button" href="#/m/uj-elteres">Eltérés bejelentése</a>
      <a class="button" href="#/m/elteresek">Eltérések listája</a>
      <a class="button" href="#/m/selejt/uj">Selejtezési jegyzőkönyv</a>
    </section>
    <section class="card">
      <h2>Jelentés és e-napló</h2>
      <a class="button" href="#/m/jelentes/uj">Jelentés: hiba, kár, baleset, panasz</a>
      <a class="button" href="#/m/jelentesek">${state.me.isLeader ? "Jelentések" : "Jelentéseim"}</a>
      <a class="button" href="#/m/naplo">E-napló</a>
    </section>
    <div id="sheet"></div>`;

  // Műszak indítása
  for (const b of $app.querySelectorAll("[data-roles]")) {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api("/api/shift/start", { body: { roles: JSON.parse(b.dataset.roles) } });
        await reloadMe();
        render(); // QR-ról érkezve a cím megmarad, és a mérés megnyílik
      } catch (e) {
        document.getElementById("serr").textContent = e.message;
        b.disabled = false;
      }
    };
  }
  bindNotifTodo(notifs, renderToday);
  bindCashCard();
  bindPendingHandover(renderToday);
  // QR-kódról érkezett: az adott berendezés mérése nyílik meg.
  if (openEq) {
    const e = today.equipment.find((x) => x.equipment.id === openEq);
    if (!canMeasure) toast("Előbb kezdd el a műszakot, utána rögtön mérhetsz.", "warn");
    else if (!e) toast("Ez a berendezés nem a te területedhez tartozik.", "warn");
    else {
      history.replaceState(null, "", "#/");
      openMeasureSheet(e, today);
    }
  }
  pushSetup(document.getElementById("pushbanner"), { compact: true });
  document.getElementById("switch")?.addEventListener("click", () => renderSwitch(shiftInfo));
  document.getElementById("close")?.addEventListener("click", () => renderClose(s));
  if (canMeasure) {
    for (const b of $app.querySelectorAll("[data-eq]")) {
      const e = today.equipment.find((x) => x.equipment.id === b.dataset.eq);
      b.onclick = () => openMeasureSheet(e, today);
    }
    bindTasks(board, today);
    bindUnseen(unseen, renderToday);
  }
}

// ---------------- Feladatok (2. ütem) ----------------

const AREA_LABEL = { pult: "pult", konyha: "konyha" };

/** A heti/havi/éves feladat határideje: az időszak utolsó napja. */
const periodEnd = (t) => fmtDate(new Date(Date.parse(t.lateAt) - 12 * 3600e3).toISOString());

function taskTime(t) {
  if (t.state === "kesz") return "kész";
  if (t.type === "teendo") return t.state === "kesik" ? `késik (${t.due})` : t.state === "esedekes" ? "ma esedékes" : `${t.due}-ig`;
  if (!t.daily && t.type === "lista" && t.lateAt) return t.state === "kesik" ? `ma a határidő (${periodEnd(t)})` : `${periodEnd(t)}-ig`;
  if (t.state === "kesik") return t.lateAt ? `késik (${fmtTime(t.lateAt)} óta)` : "késik";
  if (t.state === "var") return t.dueAt ? `${fmtTime(t.dueAt)}-tól` : "később";
  return t.lateAt ? `esedékes, ${fmtTime(t.lateAt)}-ig` : "esedékes";
}

function taskHref(t) {
  if (t.type === "teendo") return `#/m/naplo/${t.postId}`;
  if (t.type === "lista") {
    const q = new URLSearchParams({ cl: t.checklistId, p: t.period });
    if (t.trigger) q.set("t", t.trigger);
    return `#/m/lista?${q}`;
  }
  if (t.type === "ellenorzes") return `#/m/kitoltes/${t.runId}`;
  return null;
}

function tasksCard(board) {
  const both = board.areas.length > 1;
  const visible = board.tasks.filter((t) => !(t.type === "ellenorzes" && t.completedBy === board.me));
  const journal = (board.journalTasks || []).map((j) => ({
    key: `teendo:${j.postId}`,
    type: "teendo",
    area: null,
    title: "Teendő az e-naplóból",
    detail: j.text,
    postId: j.postId,
    due: j.due,
    state: j.late ? "kesik" : j.dueToday ? "esedekes" : "var",
  }));
  const rank = { kesik: 0, esedekes: 1, var: 2 };
  const open = [...visible.filter((t) => t.state !== "kesz"), ...journal].sort((a, b) => rank[a.state] - rank[b.state]);
  const done = visible.filter((t) => t.state === "kesz");
  const row = (t) => {
    const href = taskHref(t);
    const prog = t.progress && t.state !== "kesz" && t.type === "lista" && t.progress.done ? ` · ${t.progress.done}/${t.progress.total}` : "";
    const inner = `
      <span class="task-main"><b>${esc(t.title)}</b>${both && t.area ? ` <span class="muted small">· ${AREA_LABEL[t.area]}</span>` : ""}
        ${t.detail || prog ? `<br><span class="muted small">${esc(t.detail || "")}${prog}</span>` : ""}</span>
      <span class="pill ${t.state}">${esc(taskTime(t))}</span>`;
    if (href) return `<a class="task-row ${t.state}" href="${href}">${inner}</a>`;
    return `<button class="task-row ${t.state}" data-task="${esc(t.key)}">${inner}</button>`;
  };
  return `
    <section class="card" id="tasks">
      <div class="row-between"><h2>Feladatok</h2><span class="muted small">${board.open ? `${board.extraOpening ? "rendkívüli nyitás" : "nyitva"} ${fmtTime(board.openAt)}–${fmtTime(board.closeAt)}` : "ma zárva"}</span></div>
      ${open.length ? `<div class="task-list">${open.map(row).join("")}</div>` : `<p class="muted">Most nincs elvégzendő feladat.</p>`}
      ${done.length ? `<details class="done-tasks"><summary>Kész (${done.length})</summary><div class="task-list">${done.map(row).join("")}</div></details>` : ""}
      <details class="more-lists"><summary>Egyéb listák és események</summary>
        <div class="task-list">${board.lists
          .map((l) => {
            const q = new URLSearchParams({ cl: l.id, again: "1" });
            return `<a class="task-row" href="#/m/lista?${q}"><span class="task-main">${esc(l.name)}</span><span class="pill var">megnyitás</span></a>`;
          })
          .join("")}</div>
        ${board.areas.includes("pult") ? `<button class="secondary" id="keg">Hordócsere történt</button><p class="muted small">Hordócsere után sörcsap-mosás feladat jelenik meg. Ezen a héten eddig ${board.sorcsapWeek.done} sörcsap-mosás.</p>` : ""}
      </details>
    </section>`;
}

function bindTasks(board, today) {
  for (const b of $app.querySelectorAll("[data-task]")) {
    const t = board.tasks.find((x) => x.key === b.dataset.task);
    b.onclick = () => {
      if (t.type === "ujrameres") {
        const e = today.equipment.find((x) => x.equipment.id === t.equipmentId);
        if (e) return openMeasureSheet(e, today);
      }
      document.getElementById("fridge")?.scrollIntoView({ behavior: "smooth" });
    };
  }
  const keg = document.getElementById("keg");
  if (keg)
    keg.onclick = async () => {
      const note = prompt("Melyik hordó? (nem kötelező)") ?? null;
      if (note === null) return;
      try {
        await api("/api/lists/keg-change", { body: { note } });
        toast("Hordócsere rögzítve; a sörcsap-mosás feladat megjelent.");
        renderToday();
      } catch (e) {
        toast(e.message, "bad");
      }
    };
}

// ---------------- Lista kitöltése ----------------

export async function renderChecklist(route) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let run;
  try {
    if (route.startsWith("#/m/kitoltes/")) run = await api(`/api/lists/runs/${encodeURIComponent(route.slice("#/m/kitoltes/".length))}`);
    else {
      const q = new URLSearchParams(route.split("?")[1] || "");
      run = await api("/api/lists/runs", { body: { checklistId: q.get("cl"), period: q.get("p") || undefined, trigger: q.get("t") || null, again: q.get("again") === "1" } });
      // Az URL a kitöltésre mutasson, így frissítéskor ugyanoda jutunk vissza.
      history.replaceState(null, "", `#/m/kitoltes/${run.id}`);
    }
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/">← Vissza</a>`;
    return;
  }
  drawChecklist(run);
}

function drawChecklist(run) {
  const me = state.me;
  const open = run.status === "folyamatban";
  const cl = run.checklist;
  const periodText = run.trigger?.startsWith("hordo:") ? "hordócsere után" : run.period;
  const item = (i) => `
    <div class="ck-item ${i.done ? "done" : ""}" data-item="${esc(i.itemId)}">
      <label class="ck-line">
        <input type="checkbox" ${i.done ? "checked" : ""} ${!open || i.link ? "disabled" : ""}>
        <span>${esc(i.text)}${i.link === "hutonaplo" ? `<br><span class="muted small">${i.done ? "a hűtőmérések megvannak" : "a hűtőmérésekből teljesül – rögzítsd őket a Mai teendőim oldalon"}</span>` : ""}
        ${i.done && i.doneBy ? `<br><span class="muted small">${esc(i.doneBy)} · ${fmtTime(i.doneAt)}</span>` : ""}</span>
      </label>
      ${cl.itemNotes ? (open ? `<input class="ck-note" placeholder="Hiányosság, intézkedés" value="${esc(i.note)}">` : i.note ? `<p class="small">Hiányosság / intézkedés: ${esc(i.note)}</p>` : "") : ""}
    </div>`;
  const doneN = run.items.filter((i) => i.done).length;
  $app.innerHTML = `
    <h1 class="page-title">${esc(cl.name)}</h1>
    <p class="muted small">${esc(periodText)} · ${open ? `folyamatban (${doneN}/${run.items.length})` : `kész: ${esc(run.completedBy || "")}, ${fmtDateTime(run.completedAt)}`}</p>
    <section class="card ck">${run.items.map(item).join("")}</section>
    <section class="card">
      ${
        open
          ? `<label>Egyéb megjegyzés</label><textarea id="ck-note" rows="3">${esc(run.note)}</textarea>
             <button class="primary big" id="ck-done">Lista lezárása</button><p class="error" id="ck-err"></p>`
          : `${run.note ? `<p><b>Egyéb megjegyzés:</b> ${esc(run.note)}</p>` : ""}
             ${cl.needsChecker ? (run.checkedBy ? `<p>Ellenőrizte: <b>${esc(run.checkedBy)}</b>, ${fmtDateTime(run.checkedAt)}</p>` : run.completedById === me.user.id ? `<p class="muted">Ellenőrzésre vár – ezt egy másik kollégának kell igazolnia.</p>` : `<button class="primary big" id="ck-check">Ellenőriztem</button><p class="error" id="ck-err"></p>`) : ""}`
      }
    </section>
    <a href="#/">← Vissza a Mai teendőimhez</a>`;

  const post = async (path, body) => {
    try {
      return await api(path, { body });
    } catch (e) {
      if (e.status === 0 || e.status >= 500) {
        enqueue(path, body);
        toast("Nincs kapcsolat – a telefon tárolja, és elküldi, amint lehet.", "warn");
        return null;
      }
      throw e;
    }
  };
  for (const el of $app.querySelectorAll("[data-item]")) {
    const id = el.dataset.item;
    const cb = el.querySelector("input[type=checkbox]");
    const path = `/api/lists/runs/${run.id}/items/${id}`;
    if (open && !cb.disabled)
      cb.onchange = async () => {
        el.classList.toggle("done", cb.checked);
        try {
          await post(path, { done: cb.checked });
        } catch (e) {
          cb.checked = !cb.checked;
          el.classList.toggle("done", cb.checked);
          toast(e.message, "bad");
        }
      };
    const note = el.querySelector(".ck-note");
    if (note) note.onchange = () => post(path, { note: note.value }).catch((e) => toast(e.message, "bad"));
  }
  const draftKey = `lista-${run.id}`;
  const noteEl = document.getElementById("ck-note");
  if (noteEl) {
    api(`/api/drafts/${draftKey}`)
      .then((d) => {
        if (d.data?.note && !noteEl.value) noteEl.value = d.data.note;
      })
      .catch(() => {});
    let t;
    noteEl.oninput = () => {
      clearTimeout(t);
      t = setTimeout(() => api(`/api/drafts/${draftKey}`, { method: "PUT", body: { note: noteEl.value } }).catch(() => {}), 800);
    };
  }
  document.getElementById("ck-done")?.addEventListener("click", async (ev) => {
    const btn = ev.target;
    btn.disabled = true;
    const err = document.getElementById("ck-err");
    err.textContent = "";
    try {
      const r = await api(`/api/lists/runs/${run.id}/complete`, { body: { note: noteEl.value } });
      api(`/api/drafts/${draftKey}`, { method: "DELETE" }).catch(() => {});
      toast(`${cl.name}: lezárva.`);
      if (cl.needsChecker) drawChecklist(r);
      else go("#/");
    } catch (e) {
      btn.disabled = false;
      err.innerHTML = esc(e.message) + (e.data?.missing ? `<ul>${e.data.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "");
      noteEl.focus();
    }
  });
  document.getElementById("ck-check")?.addEventListener("click", async () => {
    try {
      drawChecklist(await api(`/api/lists/runs/${run.id}/check`, { body: {} }));
      toast("Ellenőrzés rögzítve.");
    } catch (e) {
      document.getElementById("ck-err").textContent = e.message;
    }
  });
}

function renderSwitch(shiftInfo) {
  const box = document.getElementById("closebox");
  box.innerHTML = `<p class="muted">Váltás erre:</p><div class="big-buttons">${shiftInfo.roleOptions
    .map((o) => `<button class="secondary" data-sw='${JSON.stringify(o)}'>${esc(roleText(o))}</button>`)
    .join("")}<button class="link" id="swx">Mégse</button></div>`;
  box.querySelector("#swx").onclick = () => (box.innerHTML = "");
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

/** Műszakzárás. Kettős szerepnél előbb választ: a szakács, a pultos vagy mindkét szerepet zárja. Pultos szerepnél kassza kell. */
function renderClose(s) {
  const box = document.getElementById("closebox");
  if (s.roles.length > 1 && !s.unclosed) {
    box.innerHTML = `<div class="closeform"><p><b>Melyik szerepet zárod le?</b></p>
      <div class="big-buttons">
        ${s.roles.map((r) => `<button class="secondary" data-cr='${JSON.stringify([r])}'>${ROLE_LABEL[r]} szerep${r === "pultos" ? " (kasszazárással vagy átadással)" : ""}</button>`).join("")}
        <button class="primary" data-cr='${JSON.stringify(s.roles)}'>Mindkettő: a műszak vége</button>
        <button class="link" id="crx">Mégse</button>
      </div></div>`;
    box.querySelector("#crx").onclick = () => (box.innerHTML = "");
    for (const b of box.querySelectorAll("[data-cr]")) b.onclick = () => closeStep(s, JSON.parse(b.dataset.cr));
    return;
  }
  closeStep(s, s.roles);
}

async function closeStep(s, roles) {
  const box = document.getElementById("closebox");
  const partial = roles.length < s.roles.length;
  let info = { tasks: [], cash: null };
  box.innerHTML = `<p class="muted">Betöltés…</p>`;
  try {
    if (!s.unclosed) info = await api(`/api/shift/open-tasks?roles=${roles.join(",")}`);
  } catch {
    /* a kiszolgáló úgyis ellenőrzi */
  }
  const tasks = info.tasks || [];
  const cash = info.cash;
  const needNote = s.unclosed || tasks.length > 0;
  const cashBlock = !cash
    ? ""
    : cash.cashStatus === "lezart"
      ? `<p><span class="pill megfelelo">Kassza lezárva</span></p>`
      : cash.handover
        ? `<p><span class="pill ${cash.handover.status === "atvett" ? "megfelelo" : "warn"}">${cash.handover.status === "atvett" ? "Kassza átadva, átvették" : "Kassza átadva, átvételre vár"}</span> <a class="small" href="#/atadas/${cash.handover.id}">részletek</a></p>`
        : `<div class="cash-need"><p><b>A pultos szerep zárása előtt a kasszát le kell zárni, vagy át kell adni a következő pultosnak.</b></p>
            <div class="big-buttons"><button class="primary" id="cashnow">Kasszazárás most</button><button class="secondary" id="handnow">Átadom a következő pultosnak</button></div></div>`;
  const title = partial ? `${roleText(roles)} szerep lezárása` : "Műszak lezárása";
  // Az átadási űrlap külön űrlap, ezért a zárási űrlapon kívül áll (űrlap nem ágyazható űrlapba).
  box.innerHTML = `
    <div class="closeform"><h3>${esc(title)}</h3>${cashBlock}<div id="hobox"></div></div>
    <form id="closeform" class="closeform">
      ${tasks.length ? `<p><b>El nem végzett feladatok:</b></p><ul>${tasks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : s.unclosed ? "" : `<p class="muted">Minden mai feladat kész.</p>`}
      ${needNote ? `<label>Indoklás / megjegyzés (kötelező)</label><textarea name="note" rows="3" required></textarea>` : `<label>Megjegyzés (nem kötelező)</label><textarea name="note" rows="2"></textarea>`}
      ${partial ? `<p class="muted small">A műszakod ${esc(roleText(s.roles.filter((r) => !roles.includes(r))))} szerepben folytatódik.</p>` : ""}
      <div class="inline-actions"><button class="primary" type="submit" ${cash && !cash.ok ? "disabled" : ""}>${esc(title)}</button><button class="secondary" type="button" id="cx">Mégse</button></div>
      <p class="error" id="cerr"></p>
    </form>`;
  box.querySelector("#cx").onclick = () => (box.innerHTML = "");
  box.querySelector("#cashnow")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const r = cash.cashId ? { id: cash.cashId } : await api("/api/cash", { body: { place: "bisztro", day: cash.day } });
      go(`#/kassza/${r.id}`);
    } catch (ex) {
      box.querySelector("#cerr").textContent = ex.message;
      e.target.disabled = false;
    }
  });
  box.querySelector("#handnow")?.addEventListener("click", () => {
    box.querySelector(".cash-need").hidden = true;
    handoverForm(
      box.querySelector("#hobox"),
      () => closeStep(s, roles),
      () => {
        box.querySelector("#hobox").innerHTML = "";
        box.querySelector(".cash-need").hidden = false;
      },
    );
  });
  box.querySelector("#closeform").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/shift/close", { body: { note: e.target.note.value, roles } });
      toast(r.status === "nyitott" ? `${roleText(roles)} szerepet lezártad; ${roleText(r.roles).toLowerCase()} szerepben folytatod.` : "A műszakot lezártad.");
      await reloadMe();
      renderToday();
    } catch (ex) {
      if (ex.data?.code === "kassza") return closeStep(s, roles);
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
      <p class="muted small">${q.contents ? esc(q.contents) + " · " : ""}határérték: <b>${esc(q.limitText)}</b> · <button type="button" class="link" id="kbw">Mi a teendő, ha…?</button></p>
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
  sheet.querySelector("#kbw").onclick = () => openWhatIf("huto");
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
        ${whatIfButton("huto")}
      </div>`;
    box.querySelector("[data-whatif]").onclick = () => openWhatIf("huto");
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
      if (r.status === "selejt" && r.deviationId) {
        const ok = `${q.code} ${q.name || ""}: ${fmtC(value)}, a selejtezési küszöb fölött`.replace(/\s+:/, ":");
        return go(`#/m/selejt/uj?${new URLSearchParams({ dev: r.deviationId, loc: [q.code, q.name, q.location].filter(Boolean).join(" · "), ok })}`);
      }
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
        ${
          d.scrap_id
            ? `<a href="#/m/selejt/${d.scrap_id}">Selejtezési jegyzőkönyv${d.scrap_number ? " " + esc(d.scrap_number) : ""} →</a>`
            : `<a href="#/m/selejt/uj?${new URLSearchParams({ dev: d.id, loc: d.location || "", ok: d.title })}">+ Selejtezési jegyzőkönyv</a>`
        }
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
      <label class="chk"><input type="checkbox" name="selejt" ${draft.selejt ? "checked" : ""}> Terméket selejteztünk: selejtezési jegyzőkönyvet is felveszek</label>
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
      const body = Object.fromEntries(new FormData(form));
      const r = await api("/api/deviations", { body });
      await api(`/api/drafts/${DRAFT_KEY}`, { method: "DELETE" }).catch(() => {});
      if (body.selejt) {
        toast("Az eltérést rögzítettük. Most add meg a selejtezett termékeket.");
        go(`#/m/selejt/uj?${new URLSearchParams({ dev: r.id, loc: body.location || "", ok: body.title })}`);
      } else {
        toast("Az eltérést rögzítettük; a HACCP-felelős lezárja.");
        go("#/m/elteresek");
      }
    } catch (ex) {
      document.getElementById("derr").textContent = ex.message;
    }
  };
}

export { render };
