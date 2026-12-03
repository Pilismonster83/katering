// 11. ütem: elérhetőség, szabadság, cserekérés (telefon és backoffice), további egységek (szuperadmin).
import { $app, api, esc, fmtDateTime, toast } from "./lib.js";
import { state, go, reloadMe, setUnit } from "./app.js";

const DAYN = ["", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"];
const LEAVE = { kert: ["jóváhagyásra vár", "esedekes"], jovahagyva: ["jóváhagyva", "kesz"], elutasitva: ["elutasítva", "bad"], visszavonva: ["visszavonva", "var"] };
const SWAP = {
  nyitott: ["kolléga elfogadására vár", "esedekes"],
  elfogadva: ["vezetői jóváhagyásra vár", "esedekes"],
  jovahagyva: ["jóváhagyva", "kesz"],
  elutasitva: ["elutasítva", "bad"],
  visszavonva: ["visszavonva", "var"],
  lejart: ["lejárt", "var"],
};
const pill = (map, s) => `<span class="pill ${map[s]?.[1] || ""}">${esc(map[s]?.[0] || s)}</span>`;
const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const errBox = (e) => `<section class="card"><p class="error">${esc(e.message)}</p></section>`;

// ---------------- Telefon: elérhetőség és szabadság ----------------

/** #/m/beosztas/elerhetoseg */
export async function renderAvailability() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let r;
  try {
    r = await api("/api/availability/mine");
  } catch (e) {
    $app.innerHTML = errBox(e);
    return;
  }
  const t = localToday();
  $app.innerHTML = `
    <h1 class="page-title">Elérhetőség, szabadság</h1>
    <section class="card">
      <h2>Mikor nem érsz rá?</h2>
      <p class="muted small">A vezető a beosztás készítésekor látja, és figyelmeztetést kap, ha mégis beosztana. Ez nem kérés, csak jelzés; a közzétett beosztást a csere menüben tudod módosíttatni.</p>
      ${
        r.availability.length
          ? `<div class="hc-list">${r.availability.map((x) => `<div class="hc-row"><span class="grow"><b>${esc(x.text)}</b>${x.note ? `<br><span class="muted small">${esc(x.note)}</span>` : ""}</span><button class="secondary auto" data-del="${x.id}">Törlés</button></div>`).join("")}</div>`
          : `<p class="muted">Még nem jeleztél semmit.</p>`
      }
      <form id="avf" class="pl-form">
        <div class="seg"><label><input type="radio" name="mode" value="nap" checked><span>Egy napon</span></label><label><input type="radio" name="mode" value="heti"><span>Minden héten</span></label></div>
        <label class="pl-nap">Nap<input type="date" name="day" min="${t}" value="${t}"></label>
        <label class="pl-heti ld-hide">A hét napja<select name="weekday">${DAYN.slice(1).map((d, i) => `<option value="${i + 1}">${d}</option>`).join("")}</select></label>
        <label class="chk"><input type="checkbox" name="whole" checked> Egész nap</label>
        <div class="pl-time ld-hide inline-time"><label>Ettől<input type="time" name="from"></label><label>Eddig<input type="time" name="to"></label></div>
        <label>Megjegyzés (nem kötelező)<input name="note" maxlength="300" placeholder="pl. egyetem, másik munkahely"></label>
        <button class="primary" type="submit">Hozzáadás</button>
        <p class="error" id="averr"></p>
      </form>
    </section>
    <section class="card">
      <h2>Szabadság</h2>
      ${
        r.leaves.length
          ? `<div class="hc-list">${r.leaves
              .map(
                (l) => `<div class="hc-row"><span class="grow"><b>${esc(l.from === l.to ? l.from : `${l.from} – ${l.to.slice(5)}`)}</b><br>${pill(LEAVE, l.status)}${l.note ? `<br><span class="muted small">${esc(l.note)}</span>` : ""}${l.decisionNote ? `<br><span class="small">Vezető: ${esc(l.decisionNote)}</span>` : ""}</span>
                ${(l.status === "kert" || l.status === "jovahagyva") && l.to >= t ? ` <button class="secondary auto" data-wd="${l.id}">Visszavonás</button>` : ""}</div>`,
              )
              .join("")}</div>`
          : ""
      }
      <form id="lvf" class="pl-form">
        <div class="inline-time"><label>Első nap<input type="date" name="from" min="${t}" required></label><label>Utolsó nap<input type="date" name="to" min="${t}" required></label></div>
        <label>Megjegyzés (nem kötelező)<input name="note" maxlength="500"></label>
        <button class="primary" type="submit">Szabadságot kérek</button>
        <p class="error" id="lverr"></p>
      </form>
    </section>`;
  const f = document.getElementById("avf");
  const sync = () => {
    const heti = f.mode.value === "heti";
    f.querySelector(".pl-nap").classList.toggle("ld-hide", heti);
    f.querySelector(".pl-heti").classList.toggle("ld-hide", !heti);
    f.querySelector(".pl-time").classList.toggle("ld-hide", f.whole.checked);
  };
  f.onchange = sync;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const heti = f.mode.value === "heti";
    try {
      await api("/api/availability", {
        body: { day: heti ? null : f.day.value, weekday: heti ? f.weekday.value : null, from: f.whole.checked ? null : f.from.value, to: f.whole.checked ? null : f.to.value, note: f.note.value },
      });
      toast("Rögzítve");
      renderAvailability();
    } catch (err) {
      document.getElementById("averr").textContent = err.message;
    }
  };
  const lf = document.getElementById("lvf");
  lf.from.onchange = () => {
    if (!lf.to.value || lf.to.value < lf.from.value) lf.to.value = lf.from.value;
  };
  lf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/availability/leave", { body: { from: lf.from.value, to: lf.to.value, note: lf.note.value } });
      toast("Szabadságkérés elküldve a vezetőnek");
      renderAvailability();
    } catch (err) {
      document.getElementById("lverr").textContent = err.message;
    }
  };
  for (const b of $app.querySelectorAll("[data-del]"))
    b.onclick = async () => {
      await api(`/api/availability/${b.dataset.del}`, { method: "DELETE" });
      renderAvailability();
    };
  for (const b of $app.querySelectorAll("[data-wd]"))
    b.onclick = async () => {
      if (!confirm("Visszavonod a szabadságkérést?")) return;
      await api(`/api/availability/leave/${b.dataset.wd}/withdraw`, { method: "POST" }).catch((e) => toast(e.message, "bad"));
      renderAvailability();
    };
}

// ---------------- Telefon: csere ----------------

function swapRow(x, { withActions = true } = {}) {
  const who = x.toSlot ? `${esc(x.fromName)} ⇄ ${esc(x.toName || "?")}` : `${esc(x.fromName)} → ${x.toName ? esc(x.toName) : "bárki"}`;
  return `<div class="card pl-swap" data-id="${x.id}">
    <div class="row-between"><b>${x.toSlot ? "Csere" : "Átadás"}: ${who}</b>${pill(SWAP, x.status)}</div>
    <p>${esc(x.slot.text)}${x.toSlot ? `<br><span class="muted">cserébe:</span> ${esc(x.toSlot.text)}` : ""}</p>
    ${x.note ? `<p class="muted small">${esc(x.note)}</p>` : ""}
    ${x.decisionNote ? `<p class="small">Vezető: ${esc(x.decisionNote)}</p>` : ""}
    ${x.warnings?.length ? `<ul class="warn-list">${x.warnings.map((w) => `<li>⚠ ${esc(w)}</li>`).join("")}</ul>` : ""}
    ${
      withActions
        ? `<div class="inline-actions">
      ${x.actions.accept ? `<button class="primary auto" data-act="accept">${x.toSlot ? "Elfogadom a cserét" : "Átveszem"}</button>` : ""}
      ${x.actions.withdraw ? `<button class="secondary auto" data-act="withdraw">Visszavonom</button>` : ""}
      ${x.actions.decide ? `<button class="primary auto" data-act="approve">Jóváhagyom</button><button class="secondary auto" data-act="reject">Elutasítom</button>` : ""}
    </div>`
        : ""
    }
  </div>`;
}

function bindSwapActions(root, reload) {
  for (const b of root.querySelectorAll("[data-act]"))
    b.onclick = async () => {
      const id = b.closest("[data-id]").dataset.id;
      const act = b.dataset.act;
      let body = {};
      if (act === "reject") {
        const note = prompt("Miért nem hagyod jóvá? (a dolgozók látják)");
        if (!note) return;
        body = { approve: false, note };
      } else if (act === "approve") body = { approve: true };
      else if (act === "withdraw" && !confirm("Visszavonod a kérést?")) return;
      b.disabled = true;
      try {
        await api(`/api/availability/swaps/${id}/${act === "approve" || act === "reject" ? "decide" : act}`, { body });
        toast(act === "accept" ? "Elfogadtad, a vezető jóváhagyására vár" : act === "approve" ? "Jóváhagyva, a beosztás módosult" : "Rögzítve");
        reload();
      } catch (e) {
        toast(e.message, "bad");
        b.disabled = false;
      }
    };
}

/** #/m/beosztas/csere(?slot=…) */
export async function renderSwaps(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let r, my, people;
  try {
    [r, my] = await Promise.all([api("/api/availability/swaps"), api("/api/roster/my")]);
  } catch (e) {
    $app.innerHTML = errBox(e);
    return;
  }
  const slotId = q.get("slot");
  const sel = slotId ? my.slots.find((s) => s.id === slotId) : null;
  if (sel) {
    // A kolléga műszakjaihoz a heti, közzétett beosztás kell.
    const wk = await api(`/api/roster/week?start=${sel.weekStart}`).catch(() => ({ slots: [] }));
    people = wk.slots.filter((s) => s.userId && s.userId !== state.me.user.id && s.day >= localToday());
  }
  const mine = r.items.filter((x) => x.mine);
  const forMe = r.items.filter((x) => !x.mine && x.actions.accept);
  const other = r.items.filter((x) => !x.mine && !x.actions.accept);
  const busy = new Set(r.items.filter((x) => x.status === "nyitott" || x.status === "elfogadva").map((x) => x.slot.id));
  $app.innerHTML = `
    <h1 class="page-title">Műszakcsere</h1>
    ${
      sel
        ? `<form class="card pl-form" id="swf">
        <h2>Műszak átadása vagy cseréje</h2>
        <p><b>${DAYN[new Date(sel.day + "T12:00:00Z").getUTCDay() || 7]}, ${esc(sel.day)} ${esc(sel.start)}–${esc(sel.end)}</b></p>
        <div class="seg"><label><input type="radio" name="mode" value="atad" checked><span>Átadom</span></label><label><input type="radio" name="mode" value="csere"><span>Cserélném</span></label></div>
        <label class="pl-atad">Kinek?<select name="toUser"><option value="">Bárkinek, aki ráér</option></select></label>
        <label class="pl-csere ld-hide">Melyik műszakra?<select name="toSlot"><option value="">Válassz…</option>${(people || [])
          .map((s) => `<option value="${s.id}">${esc(s.userName)}: ${DAYN[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]} ${esc(s.day.slice(5))} ${esc(s.start)}–${esc(s.end)}</option>`)
          .join("")}</select></label>
        <label>Üzenet (nem kötelező)<input name="note" maxlength="500"></label>
        <p class="muted small">A kolléga elfogadja, majd a vezető jóváhagyja; addig a mostani beosztás érvényes.</p>
        <button class="primary" type="submit">Kérés elküldése</button>
        <p class="error" id="swerr"></p>
      </form>`
        : ""
    }
    ${forMe.length ? `<h2>Neked szóló kérések</h2>${forMe.map((x) => swapRow(x)).join("")}` : ""}
    <section class="card">
      <h2>Saját műszakjaim</h2>
      ${
        my.slots.length
          ? `<div class="hc-list">${my.slots
              .map(
                (s) => `<div class="hc-row"><span class="grow"><b>${DAYN[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]}, ${esc(s.day.slice(5))}</b> ${esc(s.start)}–${esc(s.end)}</span>
                ${busy.has(s.id) ? `<span class="pill esedekes">kérés folyamatban</span>` : `<a class="button auto" href="#/m/beosztas/csere?slot=${s.id}">Átadom / cserélném</a>`}</div>`,
              )
              .join("")}</div>`
          : `<p class="muted">Nincs közelgő, közzétett műszakod.</p>`
      }
    </section>
    ${mine.length ? `<h2>Kéréseim</h2>${mine.map((x) => swapRow(x)).join("")}` : ""}
    ${other.length ? `<h2>Egyéb</h2>${other.map((x) => swapRow(x, { withActions: x.actions.decide })).join("")}` : ""}`;
  bindSwapActions($app, () => renderSwaps(location.hash));
  const f = document.getElementById("swf");
  if (!f) return;
  // A kollégák, akiknek megvan a műszak szerepe.
  const colleagues = await api("/api/availability/colleagues?role=" + sel.role).catch(() => ({ items: [] }));
  f.toUser.innerHTML = `<option value="">Bárkinek, aki ráér</option>${colleagues.items.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}`;
  f.onchange = () => {
    const csere = f.mode.value === "csere";
    f.querySelector(".pl-atad").classList.toggle("ld-hide", csere);
    f.querySelector(".pl-csere").classList.toggle("ld-hide", !csere);
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const csere = f.mode.value === "csere";
    if (csere && !f.toSlot.value) return (document.getElementById("swerr").textContent = "Válaszd ki a kolléga műszakját.");
    try {
      const res = await api("/api/availability/swaps", { body: { slotId: sel.id, toUser: csere ? null : f.toUser.value || null, toSlotId: csere ? f.toSlot.value : null, note: f.note.value } });
      toast(`Elküldve${res.notified ? ` (${res.notified} kollégának)` : ""}`);
      go("#/m/beosztas/csere");
    } catch (err) {
      document.getElementById("swerr").textContent = err.message;
    }
  };
}

// ---------------- Backoffice: kérelmek ----------------

/** #/bo/kerelmek: szabadságkérések és cserék jóváhagyása. */
export async function pageRequests(main) {
  const [lv, sw, av] = await Promise.all([api("/api/availability/leaves"), api("/api/availability/swaps"), api("/api/availability/all")]);
  const pending = lv.items.filter((x) => x.status === "kert");
  const rest = lv.items.filter((x) => x.status !== "kert");
  const decide = sw.items.filter((x) => x.actions.decide);
  const swRest = sw.items.filter((x) => !x.actions.decide);
  main.innerHTML = `
    <h1>Szabadság és csere</h1>
    <p class="muted">A dolgozók a telefonjukon kérnek szabadságot és cserét, és jelzik, mikor nem érnek rá. A beosztás szerkesztésekor ezekre figyelmeztetés jelenik meg.</p>
    <h2>Szabadságkérések ${pending.length ? `<span class="pill esedekes">${pending.length} döntésre vár</span>` : ""}</h2>
    ${pending.length ? pending.map(leaveCard).join("") : `<p class="muted">Nincs döntésre váró kérés.</p>`}
    <h2>Cserék ${decide.length ? `<span class="pill esedekes">${decide.length} jóváhagyásra vár</span>` : ""}</h2>
    <div id="swd">${decide.length ? decide.map((x) => swapRow(x)).join("") : `<p class="muted">Nincs jóváhagyásra váró csere.</p>`}</div>
    ${
      rest.length
        ? `<h2>Szabadságok</h2><table class="log"><thead><tr><th>Dolgozó</th><th>Időszak</th><th>Állapot</th><th>Döntött</th></tr></thead><tbody>${rest
            .map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.from)} – ${esc(l.to)}</td><td>${pill(LEAVE, l.status)}</td><td class="small">${esc(l.decidedByName || "")}${l.decisionNote ? `<br>${esc(l.decisionNote)}` : ""}</td></tr>`)
            .join("")}</tbody></table>`
        : ""
    }
    ${swRest.length ? `<h2>Korábbi és folyamatban lévő cserék</h2>${swRest.map((x) => swapRow(x, { withActions: false })).join("")}` : ""}
    <h2>Mikor nem érnek rá</h2>
    ${
      av.items.length
        ? `<table class="log"><thead><tr><th>Dolgozó</th><th>Mikor</th><th>Megjegyzés</th></tr></thead><tbody>${av.items.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.text)}</td><td class="small">${esc(x.note || "")}</td></tr>`).join("")}</tbody></table>`
        : `<p class="muted">Senki nem jelzett.</p>`
    }`;
  bindSwapActions(main, () => pageRequests(main));
  for (const b of main.querySelectorAll("[data-leave]"))
    b.onclick = async () => {
      const approve = b.dataset.ok === "1";
      const note = approve ? "" : prompt("Miért nem hagyod jóvá? (a dolgozó látja)");
      if (!approve && !note) return;
      try {
        await api(`/api/availability/leave/${b.dataset.leave}/decide`, { body: { approve, note } });
        toast(approve ? "Jóváhagyva" : "Elutasítva");
        pageRequests(main);
      } catch (e) {
        toast(e.message, "bad");
      }
    };
}

function leaveCard(l) {
  return `<div class="card pl-swap"><div class="row-between"><b>${esc(l.name)}: ${esc(l.from)} – ${esc(l.to)}</b>${pill(LEAVE, l.status)}</div>
    ${l.note ? `<p class="muted small">${esc(l.note)}</p>` : ""}<p class="muted small">Kérte: ${fmtDateTime(l.createdAt)}</p>
    <div class="inline-actions"><button class="primary auto" data-leave="${l.id}" data-ok="1">Jóváhagyom</button><button class="secondary auto" data-leave="${l.id}" data-ok="0">Elutasítom</button></div></div>`;
}

// ---------------- Backoffice: egységek ----------------

/** #/bo/egysegek (szuperadmin) */
export async function pageUnits(main) {
  const r = await api("/api/units");
  main.innerHTML = `
    <h1>Egységek</h1>
    <p class="muted">Minden adat egységenként külön van. Új egységnél a törzsadatok átmásolhatók egy meglévőből; a berendezéseket, a nyitvatartást és a dolgozókat az új egységben kell beállítani. Egységet váltani a fejlécben, a logó melletti ▾ gombbal lehet.</p>
    <table class="log"><thead><tr><th>Egység</th><th>Cég, cím</th><th>Dolgozó</th><th>Berendezés</th><th></th></tr></thead><tbody>${r.items
      .map(
        (u) => `<tr><td><b>${esc(u.name)}</b><br><span class="muted small">${esc(u.id)}</span></td><td class="small">${esc([u.company, u.address].filter(Boolean).join(", "))}</td><td>${u.people}</td><td>${u.equipment}</td>
        <td>${u.id === r.current ? `<span class="pill kesz">aktuális</span>` : `<button class="secondary auto" data-sw="${u.id}">Átváltok</button>`}</td></tr>`,
      )
      .join("")}</tbody></table>
    <form class="card bo-form" id="uf">
      <h2>Új egység</h2>
      <label>Név<input name="name" maxlength="120" required></label>
      <label>Cég<input name="company" maxlength="160"></label>
      <label>Cím<input name="address" maxlength="200"></label>
      <label>Törzsadatok átmásolása innen<select name="copyFrom"><option value="">Ne másoljon (üres egység)</option>${r.items.map((u) => `<option value="${u.id}" ${u.id === r.current ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
      <fieldset id="parts"><legend>Mit másoljon?</legend>${Object.entries(r.parts)
        .map(([k, t]) => `<label class="chk"><input type="checkbox" name="part" value="${k}" ${k === "etlap" ? "" : "checked"}> ${esc(t)}</label>`)
        .join("")}</fieldset>
      <p class="muted small">Másoláskor a nyitvatartás is átjön; a berendezések (hűtők, fagyasztók) nem. Te leszel az új egység adminja.</p>
      <div class="inline-actions"><button class="primary auto" type="submit">Egység felvétele</button></div>
      <p class="error" id="uerr"></p>
    </form>`;
  const f = main.querySelector("#uf");
  const sync = () => main.querySelector("#parts").classList.toggle("ld-hide", !f.copyFrom.value);
  f.copyFrom.onchange = sync;
  sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/units", {
        body: { name: f.name.value, company: f.company.value, address: f.address.value, copyFrom: f.copyFrom.value, parts: [...f.querySelectorAll('input[name="part"]:checked')].map((x) => x.value) },
      });
      toast("Egység felvéve");
      await switchUnit(res.id, "#/bo/beallitasok");
    } catch (err) {
      main.querySelector("#uerr").textContent = err.message;
    }
  };
  for (const b of main.querySelectorAll("[data-sw]")) b.onclick = () => switchUnit(b.dataset.sw, "#/bo");
}

async function switchUnit(id, to) {
  setUnit(id);
  await reloadMe();
  go(to);
}

/** Jogosultságok lap: meglévő dolgozó hozzáadása az aktuális egységhez. */
export async function addMemberBox(host, reload) {
  let r;
  try {
    r = await api("/api/units/candidates");
  } catch {
    return;
  }
  if (!r.items.length) return;
  host.innerHTML = `<form class="card bo-form" id="amf"><h2>Meglévő dolgozó hozzáadása ehhez az egységhez</h2>
    <p class="muted small">Ugyanazzal a belépéssel dolgozhat itt is; a szerepeit és jogait ebben az egységben külön állítod be.</p>
    <label>Dolgozó<select name="userId" required><option value="">Válassz…</option>${r.items.map((p) => `<option value="${p.id}">${esc(p.name)}${p.units ? ` (${esc(p.units)})` : ""}</option>`).join("")}</select></label>
    <div class="inline-actions"><button class="primary auto" type="submit">Hozzáadás</button></div><p class="error"></p></form>`;
  const f = host.querySelector("#amf");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/units/members", { body: { userId: f.userId.value } });
      toast("Hozzáadva: most állítsd be a szerepeit");
      reload();
    } catch (err) {
      f.querySelector(".error").textContent = err.message;
    }
  };
}

export const isSuper = () => state.me?.leaderRole === "superadmin";

// ---------------- Telefon: havi naptár, munkavállalás ----------------

const MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
const WD_SHORT = ["H", "K", "Sze", "Cs", "P", "Szo", "V"];
const ROLE_TXT = { pultos: "pultos", szakacs: "szakács" };
export const monthShift = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const monthTitle = (m) => `${m.slice(0, 4)}. ${MONTHS[Number(m.slice(5)) - 1]}`;

/** #/m/beosztas/naptar(?h=ÉÉÉÉ-HH): a dolgozó bejelöli, melyik nap milyen idősávban vállal munkát. Több nap is kijelölhető egyszerre. */
export async function renderCalendar(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let r;
  try {
    r = await api(`/api/offers/calendar${q.get("h") ? `?month=${q.get("h")}` : ""}`);
  } catch (e) {
    $app.innerHTML = errBox(e);
    return;
  }
  const offerOf = (d) => r.offers.find((o) => o.day === d && o.status !== "visszavonva");
  const shiftOf = (d) => r.shifts.find((s) => s.day === d);
  const onLeave = (d) => r.leaves.some((l) => l.from <= d && d <= l.to);
  const first = r.days[0].day;
  const lead = (new Date(first + "T12:00:00Z").getUTCDay() || 7) - 1;
  const sel = new Set();
  const cell = (d) => {
    const s = shiftOf(d.day);
    const o = offerOf(d.day);
    const past = d.day < r.today;
    let cls = "";
    let sub = "";
    if (s) [cls, sub] = ["c-shift", `${s.start}–${s.end}`];
    else if (o?.status === "ajanlott") [cls, sub] = ["c-offer", `${o.from}–${o.to}`];
    else if (o?.status === "elutasitva") [cls, sub] = ["c-no", "nem kell"];
    else if (onLeave(d.day)) [cls, sub] = ["c-leave", "szabadság"];
    else if (d.closed) [cls, sub] = ["c-closed", "zárva"];
    return `<button type="button" class="cal-day ${cls} ${past ? "past" : ""} ${d.day === r.today ? "today" : ""}" data-day="${d.day}" ${past || d.closed || s ? "data-lock='1'" : ""}><b>${Number(d.day.slice(8))}</b><span>${esc(sub)}</span></button>`;
  };
  $app.innerHTML = `
    <h1 class="page-title">Mikor vállalok munkát?</h1>
    <section class="card">
      <div class="row-between week-nav">
        <a class="button auto" href="#/m/beosztas/naptar?h=${monthShift(r.month, -1)}" aria-label="Előző hónap">←</a>
        <h2>${monthTitle(r.month)}</h2>
        <a class="button auto" href="#/m/beosztas/naptar?h=${monthShift(r.month, 1)}" aria-label="Következő hónap">→</a>
      </div>
      <p class="muted small">Koppints a napokra (többet is kijelölhetsz), add meg az idősávot, és mentsd. A vezető visszaigazolja, vagy jelzi, hogy aznap nem kell.</p>
      <div class="cal">${WD_SHORT.map((w) => `<div class="cal-h">${w}</div>`).join("")}${'<div class="cal-pad"></div>'.repeat(lead)}${r.days.map(cell).join("")}</div>
      <div class="cal-legend small"><span class="c-offer">vállaltam</span><span class="c-shift">beosztva</span><span class="c-no">nem kell</span><span class="c-leave">szabadság</span><span class="c-closed">zárva</span></div>
    </section>
    <section class="card" id="calpanel"><p class="muted">Válassz napot a naptárban.</p></section>
    <div id="calfeed"></div>
    <section class="card pl-links"><a class="button" href="#/m/beosztas/csere">🔁 Műszak átadása, csere</a><a class="button" href="#/m/beosztas/elerhetoseg">🗓️ Mikor nem érek rá, szabadság</a></section>`;
  const panel = document.getElementById("calpanel");
  calendarBox(document.getElementById("calfeed"));
  const dayLabel = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}. ${Number(d.slice(8))}. (${r.days.find((x) => x.day === d)?.weekday.toLowerCase() || ""})`;
  const showPanel = () => {
    const days = [...sel].sort();
    if (!days.length) return (panel.innerHTML = `<p class="muted">Válassz napot a naptárban.</p>`);
    if (days.length === 1) {
      const d = days[0];
      const s = shiftOf(d);
      const o = offerOf(d);
      if (s || r.days.find((x) => x.day === d)?.closed || d < r.today) {
        panel.innerHTML = `<h2>${dayLabel(d)}</h2>${
          s
            ? `<p class="ld-done">✓ Be vagy osztva: <b>${esc(s.start)}–${esc(s.end)}</b>, ${ROLE_TXT[s.role]}</p><a class="button" href="#/m/beosztas/csere?slot=${s.id}">Átadom / cserélném</a>`
            : d < r.today
              ? `<p class="muted">Elmúlt nap.</p>`
              : `<p class="muted">Ezen a napon zárva vagyunk.</p>`
        }`;
        return;
      }
      if (o?.status === "elutasitva") {
        panel.innerHTML = `<h2>${dayLabel(d)}</h2><p>A vezető jelezte, hogy erre a napra nem kell${o.decisionNote ? `: ${esc(o.decisionNote)}` : "."}</p>`;
        return;
      }
    }
    const one = days.length === 1 ? offerOf(days[0]) : null;
    const open = r.days.find((x) => x.day === days[0])?.open;
    const from = one?.from || open?.start || "";
    const to = one?.to || open?.end || "";
    panel.innerHTML = `<form id="cof">
      <h2>${days.length === 1 ? dayLabel(days[0]) : `${days.length} nap kijelölve`}</h2>
      ${one ? `<p class="small"><span class="pill esedekes">vállaltad, visszaigazolásra vár</span></p>` : ""}
      <div class="inline-time"><label>Ettől<input type="time" name="from" value="${esc(from)}" required></label><label>Eddig<input type="time" name="to" value="${esc(to)}" required></label></div>
      ${
        r.roles.length > 1
          ? `<label>Szerep<select name="role"><option value="">Bármelyik</option>${r.roles.map((x) => `<option value="${x}" ${one?.role === x ? "selected" : ""}>${ROLE_TXT[x]}</option>`).join("")}</select></label>`
          : ""
      }
      <label>Megjegyzés (nem kötelező)<input name="note" maxlength="300" value="${esc(one?.note || "")}" placeholder="pl. 18-tól tudok jönni"></label>
      <div class="inline-actions"><button class="primary auto" type="submit">${one ? "Módosítás" : "Vállalom"}</button>${days.some((d) => offerOf(d)?.status === "ajanlott") ? `<button class="secondary auto" type="button" id="codel">Vállalás törlése</button>` : ""}</div>
      <p class="error" id="coerr"></p></form>`;
    const f = document.getElementById("cof");
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        for (const d of days) await api("/api/offers", { body: { day: d, from: f.from.value, to: f.to.value, role: f.role?.value || null, note: f.note.value } });
        toast(days.length > 1 ? `${days.length} napra vállaltál munkát` : "Rögzítve, a vezető visszaigazolja");
        renderCalendar(`#/m/beosztas/naptar?h=${r.month}`);
      } catch (err) {
        document.getElementById("coerr").textContent = err.message;
      }
    };
    const del = document.getElementById("codel");
    if (del)
      del.onclick = async () => {
        for (const d of days) {
          const o = offerOf(d);
          if (o?.status === "ajanlott") await api(`/api/offers/${o.id}`, { method: "DELETE" }).catch(() => {});
        }
        renderCalendar(`#/m/beosztas/naptar?h=${r.month}`);
      };
  };
  for (const b of $app.querySelectorAll(".cal-day"))
    b.onclick = () => {
      const d = b.dataset.day;
      // Lezárt (elmúlt, zárva, beosztott) nap: csak megnézni lehet, egyedül.
      if (b.dataset.lock || [...sel].some((x) => $app.querySelector(`.cal-day[data-day="${x}"]`).dataset.lock)) sel.clear();
      if (sel.has(d)) sel.delete(d);
      else sel.add(d);
      for (const x of $app.querySelectorAll(".cal-day")) x.classList.toggle("sel", sel.has(x.dataset.day));
      showPanel();
    };
}

// ---------------- Naptár-feliratkozás ----------------

/** A beosztott műszakok a telefonos vagy Google-naptárba: titkos, csak olvasható iCal-link dolgozónként. */
export async function calendarBox(host) {
  if (!host) return;
  let r;
  try {
    r = await api("/api/calendar");
  } catch {
    return;
  }
  const url = r.token ? `${location.origin}/naptar/${r.token}.ics` : null;
  const webcal = url ? url.replace(/^https?:/, "webcal:") : null;
  host.innerHTML = `<section class="card">
    <h2>📅 Műszakjaim a saját naptáramban</h2>
    <p class="muted small">A beosztott (közzétett vagy visszaigazolt) műszakjaid automatikusan megjelennek a telefonod vagy a Google-fiókod naptárában, és frissülnek, ha változik a beosztás. A naptárak pár óránként frissítenek, ezért egy módosítás késve látszhat; mérvadó mindig az alkalmazás.</p>
    ${
      url
        ? `<div class="inline-actions cal-links">
            <a class="button primary auto" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Naptárba (Android is)</a>
            <a class="button auto" href="${esc(webcal)}">iPhone / Mac naptárba</a>
            <button class="secondary auto" type="button" id="calcopy">Link másolása</button>
          </div>
          <p class="muted small">A link titkos: aki ismeri, látja a műszakjaidat. Ha illetéktelen kézbe került, kérj újat, a régi megszűnik.</p>
          <div class="inline-actions"><button class="secondary auto" type="button" id="calnew">Új link (a régi megszűnik)</button><button class="secondary auto" type="button" id="calrev">Kikapcsolás</button></div>`
        : `<button class="primary" type="button" id="calnew">Bekapcsolom</button>`
    }
  </section>`;
  const nw = host.querySelector("#calnew");
  nw.onclick = async () => {
    if (url && !confirm("Új linket kérsz? A régi linkkel feliratkozott naptár nem frissül tovább, ott újra fel kell iratkoznod.")) return;
    await api("/api/calendar/link", { method: "POST" }).catch((e) => toast(e.message, "bad"));
    calendarBox(host);
  };
  const rv = host.querySelector("#calrev");
  if (rv)
    rv.onclick = async () => {
      if (!confirm("Kikapcsolod? A naptárban a műszakok nem frissülnek tovább.")) return;
      await api("/api/calendar/revoke", { method: "POST" });
      calendarBox(host);
    };
  const cp = host.querySelector("#calcopy");
  if (cp)
    cp.onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast("Link a vágólapon");
      } catch {
        prompt("Másold ki a linket:", url);
      }
    };
}
