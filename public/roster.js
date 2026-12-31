// Beosztás (4.6). Telefon: saját műszakok, a heti beosztás, nyugtázás.
// Backoffice: heti szerkesztő ellenőrzésekkel, másolás, közzététel; havi nézet; kimutatás.
import { $app, api, esc, fmtDateTime, toast } from "./lib.js";

const ROLE = { pultos: "Pultos", szakacs: "Szakács" };
const ROLES = ["pultos", "szakacs"];
const DAYN = ["", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"];
const wd = (d) => new Date(d + "T12:00:00Z").getUTCDay() || 7;
const md = (d) => `${Number(d.slice(5, 7))}. ${Number(d.slice(8, 10))}.`;
const hrs = (h) => String(Math.round(h * 10) / 10).replace(".", ",");

// ---------------- Telefon ----------------

/** Mai teendőim: nyugtázandó beosztás és a következő műszak. */
export function rosterCard(my) {
  if (!my) return "";
  const next = my.slots[0];
  if (!next && !my.pendingAck.length) return "";
  return `
    <section class="card ${my.pendingAck.length ? "unseen" : ""}" id="roster-card">
      <div class="row-between"><h2>Beosztás</h2><a class="small" href="#/m/beosztas">Teljes beosztás →</a></div>
      ${my.pendingAck
        .map(
          (w) => `<div class="row-between ack-row"><span><b>Új vagy módosult beosztás:</b> ${esc(w.label)}</span>
            <a class="button auto" href="#/m/beosztas?het=${w.weekStart}">Megnézem</a></div>`,
        )
        .join("")}
      ${next ? `<p>Következő műszakod: <b>${DAYN[wd(next.day)]} (${md(next.day)}) ${esc(next.start)}–${esc(next.end)}</b>, ${ROLE[next.role].toLowerCase()}${next.note ? ` · ${esc(next.note)}` : ""}</p>` : ""}
    </section>`;
}

export async function renderRosterMobile(route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let w, my;
  try {
    [w, my] = await Promise.all([api(`/api/roster/week${q.get("het") ? `?start=${q.get("het")}` : ""}`), api("/api/roster/my")]);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const byDay = (d) => w.slots.filter((s) => s.day === d).sort((x, y) => (x.role + x.start).localeCompare(y.role + y.start));
  $app.innerHTML = `
    <h1 class="page-title">Beosztás</h1>
    <section class="card">
      <h2>Saját műszakjaim</h2>
      ${
        my.slots.length
          ? `<div class="task-list">${my.slots
              .map(
                (s) => `<a class="task-row" href="#/m/beosztas?het=${s.weekStart}"><span class="task-main"><b>${DAYN[wd(s.day)]}, ${md(s.day)}</b><br><span class="muted small">${ROLE[s.role]}${s.note ? ` · ${esc(s.note)}` : ""}</span></span><span class="pill">${esc(s.start)}–${esc(s.end)}</span></a>`,
              )
              .join("")}</div>`
          : `<p class="muted">A következő két hétben nem vagy beosztva (vagy a beosztás még nincs közzétéve).</p>`
      }
    </section>
    <section class="card pl-links">
      <a class="button primary" href="#/m/beosztas/naptar">📅 Havi naptár: mikor vállalok munkát</a>
      <a class="button" href="#/m/beosztas/csere">🔁 Műszak átadása, csere</a>
      <a class="button" href="#/m/beosztas/elerhetoseg">🗓️ Mikor nem érek rá, szabadság</a>
    </section>
    <section class="card">
      <div class="row-between week-nav">
        <a class="button auto" href="#/m/beosztas?het=${w.prev}" aria-label="Előző hét">←</a>
        <h2>${esc(w.label)}</h2>
        <a class="button auto" href="#/m/beosztas?het=${w.next}" aria-label="Következő hét">→</a>
      </div>
      ${
        !w.published
          ? `<p class="muted">Erre a hétre még nincs közzétett beosztás.</p>`
          : `${
              w.needsAck
                ? `<div class="ack-box"><p><b>A beosztás ${w.published.version > 1 ? "módosult" : "megjelent"}.</b> Nézd meg, és jelezd, hogy láttad.</p><button class="primary" id="ack">Láttam, nyugtázom</button></div>`
                : w.ackedAt
                  ? `<p class="muted small">Nyugtáztad: ${fmtDateTime(w.ackedAt)}</p>`
                  : ""
            }
            <div class="roster-days">${w.days
              .map((d) => {
                const list = byDay(d.day);
                return `<div class="roster-day ${list.some((s) => s.mine) ? "mine" : ""}"><div class="rd-head"><b>${d.weekday}</b> <span class="muted small">${md(d.day)}${d.closed ? " · zárva" : ""}</span></div>
                ${list.length ? list.map((s) => `<div class="rd-slot ${s.mine ? "mine" : ""}"><span>${ROLE[s.role]}</span><span>${s.userName ? esc(s.userName) : `<i class="muted">üres</i>`}</span><span class="muted">${esc(s.start)}–${esc(s.end)}</span></div>`).join("") : `<div class="muted small">–</div>`}</div>`;
              })
              .join("")}</div>
            <p class="muted small">Közzétéve: ${fmtDateTime(w.published.at)}${w.published.by ? `, ${esc(w.published.by)}` : ""}</p>`
      }
    </section>
    <a href="#/">← Vissza</a>`;
  const ack = document.getElementById("ack");
  if (ack)
    ack.onclick = async () => {
      ack.disabled = true;
      try {
        await api("/api/roster/week/ack", { body: { start: w.weekStart } });
        toast("Nyugtáztad a beosztást.");
        renderRosterMobile(route);
      } catch (e) {
        ack.disabled = false;
        toast(e.message, "bad");
      }
    };
}

// ---------------- Backoffice: heti szerkesztő ----------------

export async function pageRoster(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const w = await api(`/api/roster/week${q.get("het") ? `?start=${q.get("het")}` : ""}`);
  const go = (ws) => (location.hash = `#/bo/beosztas?het=${ws}`);
  const reload = () => pageRoster(main, `#/bo/beosztas?het=${w.weekStart}`);
  const warnBy = new Map();
  for (const x of w.warnings) for (const id of x.slotIds) warnBy.set(id, [...(warnBy.get(id) || []), x.kind]);
  const opts = (role, sel) =>
    `<option value="">– üres –</option>${w.people
      .filter((p) => p.workRoles.includes(role) || p.id === sel)
      .map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`)
      .join("")}`;
  const slotHtml = (s) => `
    <div class="slot ${s.change ? "changed" : ""} ${warnBy.has(s.id) ? "warned" : ""}" data-slot="${s.id}">
      <select data-f="userId" aria-label="Beosztott">${opts(s.role, s.userId)}</select>
      <span class="times"><input type="time" data-f="start" value="${esc(s.start)}" aria-label="Kezdés"><span>–</span><input type="time" data-f="end" value="${esc(s.end)}" aria-label="Vég"></span>
      <input data-f="note" value="${esc(s.note || "")}" placeholder="megjegyzés" aria-label="Megjegyzés">
      <button type="button" class="icon" data-del="${s.id}" title="Műszakhely törlése">✕</button>
      ${s.change ? `<span class="pill warn">${s.change === "uj" ? "új" : "módosult"}</span>` : ""}
    </div>`;
  const pubLine = w.published
    ? `Közzétéve ${fmtDateTime(w.published.at)} (${w.published.by || ""}, ${w.published.version}. változat)${w.dirty ? ` · <b>közzé nem tett változás van</b>` : ""}`
    : w.slots.length
      ? "Még nincs közzétéve: a dolgozók nem látják."
      : "Üres hét.";
  const acked = w.acks.filter((x) => x.ok).length;
  main.innerHTML = `
    <div class="row-between"><h1>Beosztás</h1>
      <span class="inline-actions"><a class="button auto" href="#/bo/beosztas/honap?m=${w.weekStart.slice(0, 7)}">Havi nézet</a><a class="button auto" href="#/bo/beosztas/kimutatas">Kimutatás</a></span></div>
    <section class="card">
      <div class="row-between week-nav">
        <button class="secondary auto" data-go="${w.prev}">← Előző hét</button>
        <h2>${esc(w.label)}</h2>
        <button class="secondary auto" data-go="${w.next}">Következő hét →</button>
      </div>
      <p class="muted small">${pubLine}</p>
      <div class="inline-actions">
        <button class="secondary auto" id="fill">Alapértelmezett műszakhelyek</button>
        <button class="secondary auto" id="copy" ${w.slots.length ? "disabled title='Csak üres hétre lehet másolni'" : ""}>Előző hét másolása</button>
        <button class="primary auto" id="publish" ${w.dirty ? "" : "disabled"}>${w.published ? "Változások közzététele" : "Közzététel"}</button>
      </div>
      <p class="muted small">Alapidő: a pultos a nyitás előtt fél órával, a szakács egy órával kezd, a vég a zárás (Beállítások). Személyt csak olyan szerepre lehet beosztani, amely nála engedélyezett.</p>
    </section>
    ${
      w.warnings.length
        ? `<section class="card warnbox"><h2>Ellenőrzés (${w.warnings.length})</h2><ul>${w.warnings.map((x) => `<li class="${x.kind}">${esc(x.text)}</li>`).join("")}</ul></section>`
        : w.slots.length
          ? `<p class="muted small">Ellenőrzés: nincs üres hely, dupla beosztás vagy pihenőidő-gond.</p>`
          : ""
    }
    <table class="roster"><thead><tr><th>Nap</th>${ROLES.map((r) => `<th>${ROLE[r]}</th>`).join("")}</tr></thead><tbody>
      ${w.days
        .map(
          (d) => `<tr class="${d.closed ? "closed" : ""}"><th class="day"><b>${d.weekday}</b><br><span class="muted small">${md(d.day)}${d.closed ? " · zárva" : ""}</span>${(w.away?.[d.day] || []).map((x) => `<br><span class="away small" title="${esc(x.text)}">⛔ ${esc(x.name)}: ${esc(x.text)}</span>`).join("")}</th>
          ${ROLES.map(
            (r) => `<td>${w.slots
              .filter((s) => s.day === d.day && s.role === r)
              .map(slotHtml)
              .join("")}<button class="link add" data-add="${d.day}|${r}">+ műszakhely</button></td>`,
          ).join("")}</tr>`,
        )
        .join("")}
    </tbody></table>
    ${
      w.removed.length
        ? `<section class="card"><h2>Közzététel óta törölve</h2><ul>${w.removed.map((s) => `<li>${md(s.day)} ${ROLE[s.role]} ${esc(s.start)}–${esc(s.end)}: ${esc(s.userName || "üres")}</li>`).join("")}</ul></section>`
        : ""
    }
    ${
      w.published
        ? `<section class="card"><h2>Nyugtázás (${acked}/${w.acks.length})</h2>${
            w.acks.length
              ? `<table><tbody>${w.acks.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.ok ? `<span class="pill ok">nyugtázta ${fmtDateTime(x.ackedAt)}</span>` : `<span class="pill warn">még nem nyugtázta</span>`}</td></tr>`).join("")}</tbody></table>`
              : `<p class="muted">Senkit nem érint.</p>`
          }</section>`
        : ""
    }`;
  for (const b of main.querySelectorAll("[data-go]")) b.onclick = () => go(b.dataset.go);
  const call = async (fn, okMsg) => {
    try {
      const r = await fn();
      if (okMsg) toast(typeof okMsg === "function" ? okMsg(r) : okMsg);
    } catch (e) {
      toast(e.message, "bad");
    }
    reload();
  };
  document.getElementById("fill").onclick = () => call(() => api("/api/roster/week/fill", { body: { start: w.weekStart } }), (r) => (r.added ? `${r.added} műszakhely felvéve.` : "Minden nyitvatartási napon van már pultos és szakács hely."));
  document.getElementById("copy").onclick = () => call(() => api("/api/roster/week/copy", { body: { start: w.weekStart } }), (r) => `${r.added} műszakhely átmásolva.`);
  document.getElementById("publish").onclick = () => {
    const empty = w.warnings.filter((x) => x.kind === "ures").length;
    if (empty && !confirm(`${empty} műszakhely üres. Így is közzéteszed?`)) return;
    call(() => api("/api/roster/week/publish", { body: { start: w.weekStart } }), (r) => `Közzétéve. ${r.affected} dolgozó kapott értesítést.`);
  };
  for (const b of main.querySelectorAll("[data-add]"))
    b.onclick = () => {
      const [day, role] = b.dataset.add.split("|");
      const d = w.days.find((x) => x.day === day);
      let start = d.defaults[role]?.start;
      let end = d.defaults[role]?.end;
      if (!start) {
        start = prompt("Ezen a napon zárva van. Kezdés (ÓÓ:PP):", "10:00");
        if (!start) return;
        end = prompt("Vég (ÓÓ:PP):", "22:00");
        if (!end) return;
      }
      call(() => api("/api/roster/slots", { body: { day, role, start, end } }));
    };
  for (const el of main.querySelectorAll("[data-slot] [data-f]"))
    el.onchange = () => {
      const id = el.closest("[data-slot]").dataset.slot;
      const v = el.dataset.f === "userId" ? el.value || null : el.value;
      call(() => api(`/api/roster/slots/${id}`, { method: "PATCH", body: { [el.dataset.f]: v } }));
    };
  for (const b of main.querySelectorAll("[data-del]")) b.onclick = () => call(() => api(`/api/roster/slots/${b.dataset.del}`, { method: "DELETE" }));
}

// ---------------- Havi nézet ----------------

export async function pageRosterMonth(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const [r, of] = await Promise.all([api(`/api/roster/month${q.get("m") ? `?month=${q.get("m")}` : ""}`), api(`/api/offers${q.get("m") ? `?month=${q.get("m")}` : ""}`).catch(() => null)]);
  const [y, m] = r.month.split("-").map(Number);
  const shift = (n) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const offers = of?.items || [];
  const chip = (o) =>
    o.status === "ajanlott"
      ? `<span class="offer-chip" data-offer="${o.id}"><b>${esc(o.name)}</b>${o.employment ? ` <span class="muted small">${esc(o.employment)}</span>` : ""} ${esc(o.from)}–${esc(o.to)}${o.role ? ` · ${ROLE[o.role].toLowerCase()}` : ""}${o.note ? ` <span class="muted" title="${esc(o.note)}">💬</span>` : ""}
          ${o.day >= today ? `<button type="button" class="primary" data-act="confirm">Beosztom</button><button type="button" class="secondary" data-act="decline">Nem kell</button>` : ""}</span>`
      : `<span class="offer-chip ${o.status === "visszaigazolva" ? "ok" : "no"}">${o.status === "visszaigazolva" ? "✓ " : ""}${esc(o.name)} ${esc(o.from)}–${esc(o.to)}</span>`;
  const pending = offers.filter((o) => o.status === "ajanlott" && o.day >= today).length;
  main.innerHTML = `
    <div class="row-between"><h1>Beosztás – havi nézet</h1><span class="inline-actions"><a class="button auto" href="#/bo/beosztas">Heti szerkesztő</a><button class="secondary auto" id="print">Nyomtatás</button></span></div>
    <div class="row-between week-nav"><a class="button auto" href="#/bo/beosztas/honap?m=${shift(-1)}">←</a><h2>${y}. ${["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"][m - 1]}</h2><a class="button auto" href="#/bo/beosztas/honap?m=${shift(1)}">→</a></div>
    ${of ? `<p class="muted">A dolgozók a telefonjukon, a havi naptárban jelölik, mikor vállalnak munkát. „Beosztom”: a vállalás bekerül a beosztásba (üres műszakhelyre, ha van), és a dolgozó értesítést kap a visszaigazolásról. Ha a hét már közzé van téve, rögtön ott is megjelenik. ${pending ? `<b>${pending} vállalás vár visszaigazolásra.</b>` : ""}</p>` : ""}
    <div id="offerform"></div>
    <table class="log month"><thead><tr><th>Nap</th>${ROLES.map((x) => `<th>${ROLE[x]}</th>`).join("")}${of ? "<th>Vállalások</th>" : ""}</tr></thead><tbody>
    ${r.days
      .map(
        (d) => `<tr class="${d.closed ? "closed" : ""} ${wd(d.day) === 1 ? "week-start" : ""}"><td class="nowrap"><a href="#/bo/beosztas?het=${d.day}">${md(d.day)} ${d.weekday}</a>${d.closed ? ` <span class="muted small">zárva</span>` : ""}</td>
        ${ROLES.map(
          (x) => `<td class="small">${r.slots
            .filter((s) => s.day === d.day && s.role === x)
            .map((s) => `${s.userName ? esc(s.userName) : `<i class="muted">üres</i>`} <span class="muted">${esc(s.start)}–${esc(s.end)}</span>`)
            .join("<br>")}</td>`,
        ).join("")}
        ${of ? `<td>${offers.filter((o) => o.day === d.day).map(chip).join("")}${d.day >= today && of.me.roles.length ? `<button type="button" class="link small" data-self="${d.day}">+ magam</button>` : ""}</td>` : ""}</tr>`,
      )
      .join("")}</tbody></table>`;
  document.getElementById("print").onclick = () => window.print();
  const reload = () => pageRosterMonth(main, `#/bo/beosztas/honap?m=${r.month}`);
  const box = main.querySelector("#offerform");
  const form = (title, roles, role, start, end, send) => {
    box.innerHTML = `<form class="card bo-form" id="of"><h2>${esc(title)}</h2>
      <div class="inline-actions">
        <label>Szerep<select name="role">${roles.map((x) => `<option value="${x}" ${x === role ? "selected" : ""}>${ROLE[x]}</option>`).join("")}</select></label>
        <label>Kezdés<input type="time" name="start" value="${esc(start)}" required></label>
        <label>Vég<input type="time" name="end" value="${esc(end)}" required></label>
      </div>
      <div class="inline-actions"><button class="primary auto" type="submit">Beosztom</button><button class="secondary auto" type="button" id="ofx">Mégse</button></div>
      <p class="error" id="oferr"></p></form>`;
    const f = box.querySelector("#of");
    box.querySelector("#ofx").onclick = () => (box.innerHTML = "");
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await send({ role: f.role.value, start: f.start.value, end: f.end.value });
        toast("Beosztva");
        reload();
      } catch (err) {
        box.querySelector("#oferr").textContent = err.message;
      }
    };
    box.scrollIntoView({ block: "nearest" });
  };
  const defaults = (day, role) => r.days.find((x) => x.day === day)?.defaults?.[role] || null;
  for (const b of main.querySelectorAll("[data-offer] [data-act]"))
    b.onclick = async () => {
      const o = offers.find((x) => x.id === b.closest("[data-offer]").dataset.offer);
      if (b.dataset.act === "decline") {
        const note = prompt(`${o.name}, ${o.day}: miért nem kell? (nem kötelező, a dolgozó látja)`);
        if (note === null) return;
        await api(`/api/offers/${o.id}/decline`, { body: { note } }).catch((e) => toast(e.message, "bad"));
        return reload();
      }
      const roles = o.role ? [o.role] : o.roles;
      const empty = r.slots.find((s) => s.day === o.day && !s.userId && roles.includes(s.role));
      const role = empty?.role || roles[0];
      // Az alap a vállalt idősáv (ha van üres műszakhely, az kerül kitöltésre); a vezető átírhatja.
      form(`${o.name} beosztása: ${o.day} (vállalta: ${o.from}–${o.to})`, roles, role, o.from, o.to, (v) => api(`/api/offers/${o.id}/confirm`, { body: v }));
    };
  for (const b of main.querySelectorAll("[data-self]"))
    b.onclick = () => {
      const day = b.dataset.self;
      const role = of.me.roles[0];
      const d = defaults(day, role);
      form(`Magam beosztása: ${day}`, of.me.roles, role, d?.start || "", d?.end || "", (v) => api("/api/offers/self", { body: { day, ...v } }));
      const f = box.querySelector("#of");
      f.role.onchange = () => {
        const x = defaults(day, f.role.value);
        if (x) [f.start.value, f.end.value] = [x.start, x.end];
      };
    };
}

// ---------------- Kimutatás (admin és könyvelő-bérszámfejtő) ----------------

export async function pageRosterReport(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const params = new URLSearchParams();
  if (q.get("from")) params.set("from", q.get("from"));
  if (q.get("to")) params.set("to", q.get("to"));
  const r = await api(`/api/roster/report?${params}`);
  main.innerHTML = `
    <div class="row-between"><h1>Beosztási kimutatás</h1><span class="inline-actions"><a class="button auto no-print" href="#/bo/beosztas">Beosztás</a><button class="secondary auto no-print" id="print">Nyomtatás</button></span></div>
    <form id="rf" class="inline-actions no-print"><label>Ettől <input type="date" name="from" value="${r.from}"></label><label>Eddig <input type="date" name="to" value="${r.to}"></label><button class="secondary auto" type="submit">Frissítés</button></form>
    <p class="muted small">Tervezett műszakok a beosztás szerint, ${r.from} – ${r.to}. Ez tervezés, nem munkaidő-nyilvántartás: a tényleges munkaidő a jelenléti íven van.</p>
    <table class="log"><thead><tr><th>Név</th><th class="num">Műszak</th><th class="num">Tervezett óra</th><th>Szerep</th><th>Műszakok</th></tr></thead><tbody>
    ${
      r.people.length
        ? r.people
            .map(
              (p) => `<tr><td><b>${esc(p.name)}</b></td><td class="num">${p.count}</td><td class="num">${hrs(p.hours)}</td>
              <td class="small">${Object.entries(p.roles).map(([k, n]) => `${ROLE[k]}: ${n}`).join(", ")}</td>
              <td class="small">${p.slots.map((s) => `${md(s.day)} ${esc(s.start)}–${esc(s.end)}`).join(", ")}</td></tr>`,
            )
            .join("")
        : `<tr><td colspan="5" class="muted">Ebben az időszakban nincs beosztott műszak.</td></tr>`
    }
    </tbody></table>
    ${
      r.unscheduled.length
        ? `<h2>Beosztás nélküli kezdések (beugrás)</h2><table class="log"><tbody>${r.unscheduled.map((s) => `<tr><td>${esc(s.display_name)}</td><td>${fmtDateTime(s.started_at)}</td><td>${JSON.parse(s.roles).map((x) => ROLE[x]).join(" + ")}</td></tr>`).join("")}</tbody></table>`
        : ""
    }`;
  document.getElementById("print").onclick = () => window.print();
  document.getElementById("rf").onsubmit = (e) => {
    e.preventDefault();
    location.hash = `#/bo/beosztas/kimutatas?from=${e.target.from.value}&to=${e.target.to.value}`;
  };
}
