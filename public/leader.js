// 10. ütem: vezetői eszközök – műszak végi átnézés, havi belső ellenőrzőlista (eljárásrend 26.6),
// oktatás és a megismerési nyilatkozat (M13) elfogadása a dolgozó saját telefonján.
import { $app, api, esc, fmtDate, fmtDateTime, fmtTime, toast } from "./lib.js";
import { go } from "./app.js";

// ---------------- Mai teendőim kártya ----------------

/** Kártya: átnézendő területek (műszakfelelős, admin) és elfogadásra váró oktatási nyilatkozatok (mindenki). */
export function leaderCard(review, trainings) {
  const areas = review?.areas || [];
  const pending = (trainings?.items || []).filter((t) => !t.acceptedAt);
  if (!areas.length && !pending.length) return "";
  const open = areas.filter((a) => !a.done);
  return `${
    pending.length
      ? `<a class="card alert-warn ld-train" href="#/oktatas/${pending[0].id}"><b>🎓 Oktatás: fogadd el a nyilatkozatot</b><br><span class="muted small">${pending.map((t) => `${esc(t.kindLabel)} (${esc(t.day)})`).join(", ")}</span></a>`
      : ""
  }${
    areas.length
      ? `<section class="card ld-review ${open.length ? "" : "done"}">
      <h2>Műszak végi átnézés</h2>
      <p class="ld-areas">${areas.map((a) => `<span class="pill ${a.done ? "kesz" : "esedekes"}">${esc(a.areaLabel)}: ${a.done ? "átnézve" : "nincs átnézve"}</span>`).join(" ")}</p>
      <a class="button ${open.length ? "primary" : ""}" href="#/atnezes">${open.length ? "Nap átnézése" : "Átnézés megtekintése"}</a>
    </section>`
      : ""
  }`;
}

// ---------------- Műszak végi átnézés ----------------

const SHIFT_TEXT = { nyitott: "nyitott", lezart: "lezárt", utolag_lezart: "utólag lezárva", vezeto_zarta: "vezető zárta le" };

function summaryHtml(s) {
  const undone = s.undone.length
    ? `<ul class="ld-list">${s.undone.map((t) => `<li class="${t.late ? "bad" : ""}">${esc(t.title)}${t.late ? ` <span class="pill kesik">késik</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="ok-text">Minden napi feladat kész.</p>`;
  return `
    <div class="ld-stats">
      <div><b>${s.done.length}</b><span>kész feladat</span></div>
      <div class="${s.undone.length ? "bad" : ""}"><b>${s.undone.length}</b><span>nincs kész</span></div>
      <div class="${s.deviations.length ? "warn" : ""}"><b>${s.deviations.length}</b><span>eltérés</span></div>
      <div><b>${s.haccp.count}</b><span>HACCP-bejegyzés</span></div>
    </div>
    <h3>Nincs kész</h3>${undone}
    ${
      s.deviations.length
        ? `<h3>Mai eltérések</h3><ul class="ld-list">${s.deviations.map((d) => `<li>${esc(d.title)} <span class="pill ${d.status === "nyitott" ? "bad" : "ok"}">${d.status === "nyitott" ? "nyitott" : "lezárva"}</span></li>`).join("")}</ul>`
        : ""
    }
    ${
      s.shifts.length
        ? `<h3>Műszakok</h3><ul class="ld-list">${s.shifts
            .map((x) => `<li>${esc(x.name)}: ${fmtTime(x.startedAt)}–${x.closedAt ? fmtTime(x.closedAt) : "…"} <span class="muted small">${esc(SHIFT_TEXT[x.status] || x.status)}</span>${x.note ? `<br><span class="muted small">${esc(x.note)}</span>` : ""}</li>`)
            .join("")}</ul>`
        : `<p class="muted small">Ezen a területen ma nem volt műszak.</p>`
    }`;
}

/** #/atnezes */
export async function renderReview() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let r;
  try {
    r = await api("/api/leader/review");
  } catch (e) {
    $app.innerHTML = `<section class="card"><p class="error">${esc(e.message)}</p></section>`;
    return;
  }
  $app.innerHTML = `
    <section class="card"><h1>Műszak végi átnézés</h1>
      <p class="muted"><b>${esc(fmtDate(r.day))}</b> Nézd át, mi maradt el, és igazold egy gombbal. Ha maradt el nem végzett feladat, írd le, mit tapasztaltál és mit tettél.</p></section>
    ${r.areas
      .map(
        (a) => `<section class="card ld-area">
        <div class="row-between"><h2>${esc(a.areaLabel)}</h2>${a.reviewed ? `<span class="pill kesz">átnézve</span>` : `<span class="pill esedekes">nincs átnézve</span>`}</div>
        ${summaryHtml(a.summary)}
        ${
          a.reviewed
            ? `<p class="ld-done">✓ Átnézte: <b>${esc(a.reviewed.by)}</b>, ${fmtDateTime(a.reviewed.at)}${a.reviewed.note ? `<br>${esc(a.reviewed.note)}` : ""}</p>`
            : a.canReview
              ? `<form class="ld-rf" data-area="${a.area}">
                  <label>Megjegyzés${a.summary.undone.length ? " (kötelező, mert maradt el feladat)" : " (nem kötelező)"}<textarea name="note" rows="3" ${a.summary.undone.length ? "required" : ""}></textarea></label>
                  <button class="primary" type="submit">Átnéztem: ${esc(a.areaLabel.toLowerCase())}</button>
                  <p class="error"></p>
                </form>`
              : `<p class="muted small">Ezt a területet a műszakfelelős nézi át.</p>`
        }
      </section>`,
      )
      .join("")}`;
  for (const f of $app.querySelectorAll(".ld-rf"))
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector("button");
      btn.disabled = true;
      try {
        await api("/api/leader/review", { body: { area: f.dataset.area, note: f.note.value } });
        toast("Átnézés rögzítve");
        renderReview();
      } catch (err) {
        f.querySelector(".error").textContent = err.message;
        btn.disabled = false;
      }
    };
}

// ---------------- Oktatás: elfogadás ----------------

/** #/oktatas/<id> */
export async function renderTraining(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let t;
  try {
    t = await api(`/api/leader/trainings/${encodeURIComponent(id)}`);
  } catch (e) {
    $app.innerHTML = `<section class="card"><p class="error">${esc(e.message)}</p></section>`;
    return;
  }
  $app.innerHTML = `
    <section class="card">
      <h1>🎓 ${esc(t.kindLabel)}</h1>
      <p><b>${esc(t.topic)}</b><br><span class="muted">${esc(t.day)} · oktató: ${esc(t.trainer)}</span></p>
      ${t.note ? `<p>${esc(t.note)}</p>` : ""}
    </section>
    <section class="card">
      <h2>Megismerési nyilatkozat</h2>
      <blockquote class="ld-stmt">${esc(t.statement)}</blockquote>
      ${
        t.acceptedAt
          ? `<p class="ld-done">✓ Elfogadtad: ${fmtDateTime(t.acceptedAt)}</p>`
          : t.participant
            ? `<form id="acc">
                <label class="chk"><input type="checkbox" name="ok" required> Elolvastam, megértettem, és betartom.</label>
                <button class="primary" type="submit">Elfogadom</button>
                <p class="error"></p>
              </form>`
            : `<p class="muted">Nem vagy ennek az oktatásnak a résztvevője.</p>`
      }
    </section>`;
  const f = document.getElementById("acc");
  if (f)
    f.onsubmit = async (e) => {
      e.preventDefault();
      f.querySelector("button").disabled = true;
      try {
        await api(`/api/leader/trainings/${encodeURIComponent(id)}/accept`, { method: "POST" });
        toast("Nyilatkozat elfogadva");
        go("#/");
      } catch (err) {
        f.querySelector(".error").textContent = err.message;
        f.querySelector("button").disabled = false;
      }
    };
}

/** Fiókom: oktatásaim. */
export async function myTrainingsBox(host) {
  try {
    const r = await api("/api/leader/trainings/mine");
    if (!r.items.length) return;
    host.innerHTML = `<section class="card"><h2>Oktatásaim</h2>
      <div class="hc-list">${r.items
        .map(
          (t) =>
            `<a class="hc-row" href="#/oktatas/${t.id}"><span class="grow"><b>${esc(t.kindLabel)}</b><br><span class="muted small">${esc(t.day)} · ${esc(t.topic)}</span></span>${
              t.acceptedAt ? `<span class="pill kesz">elfogadva</span>` : `<span class="pill esedekes">elfogadásra vár</span>`
            }</a>`,
        )
        .join("")}</div></section>`;
  } catch {
    /* nincs kapcsolat */
  }
}

// ---------------- Backoffice: átnézések ----------------

/** #/bo/atnezesek */
export async function pageReviews(main) {
  const r = await api("/api/leader/reviews");
  main.innerHTML = `
    <div class="row-between"><h1>Műszak végi átnézések</h1><a class="button auto" href="#/atnezes">Mai nap átnézése</a></div>
    <p class="muted">Az elmúlt 30 nap. Zárás előtt fél órával a műszakban lévő műszakfelelős (ha nincs, az admin) emlékeztetőt kap, ha a területét még nem nézték át.</p>
    ${
      r.items.length
        ? `<table class="log"><thead><tr><th>Nap</th><th>Terület</th><th>Átnézte</th><th>Nincs kész</th><th>Eltérés</th><th>Megjegyzés</th></tr></thead><tbody>${r.items
            .map(
              (x) => `<tr><td>${esc(x.day)}</td><td>${esc(x.areaLabel)}</td><td>${esc(x.by)}<br><span class="muted small">${fmtDateTime(x.at)}</span></td>
              <td>${x.summary.undone?.length ? `<span class="pill bad">${x.summary.undone.length}</span> <span class="small">${x.summary.undone.map((u) => esc(u.title)).join(", ")}</span>` : `<span class="pill ok">0</span>`}</td>
              <td>${x.summary.deviations?.length ?? 0}</td><td class="small">${esc(x.note || "")}</td></tr>`,
            )
            .join("")}</tbody></table>`
        : `<p class="muted">Még nincs átnézés.</p>`
    }`;
}

// ---------------- Backoffice: havi belső ellenőrzőlista ----------------

/** #/bo/havi(?p=ÉÉÉÉ-HH) */
export async function pageMonthly(main, route) {
  const p = new URLSearchParams(route.split("?")[1] || "").get("p") || "";
  const r = await api(`/api/leader/monthly${p ? `?p=${encodeURIComponent(p)}` : ""}`);
  const closed = r.status === "lezart";
  const hist = r.history.length
    ? `<nav class="tabs">${r.history
        .map((h) => `<a href="#/bo/havi?p=${h.period}" class="${h.period === r.period ? "active" : ""}">${esc(h.period)} ${h.status === "lezart" ? "✓" : "(piszkozat)"}${h.deviations ? ` · ${h.deviations} eltérés` : ""}</a>`)
        .join("")}</nav>`
    : "";
  const q = (a, i) =>
    closed
      ? `<li class="ld-q ${a.ok ? "ok" : "bad"}"><span class="ld-qn">${i + 1}.</span><span class="grow">${esc(a.q)}${a.note ? `<br><span class="muted small">${esc(a.note)}</span>` : ""}</span>
          ${a.ok ? `<span class="pill ok">rendben</span>` : `<a class="pill bad" href="#/bo/elteresek">eltérés</a>`}</li>`
      : `<li class="ld-q"><span class="ld-qn">${i + 1}.</span><div class="grow"><div>${esc(a.q)}</div>
          <div class="seg"><label><input type="radio" name="q${i}" value="1" ${a.ok === true ? "checked" : ""}><span>Rendben</span></label><label><input type="radio" name="q${i}" value="0" ${a.ok === false ? "checked" : ""}><span>Eltérés</span></label></div>
          <textarea name="n${i}" rows="2" placeholder="Eltérésnél: mit tapasztaltál?" class="${a.ok === false ? "" : "ld-hide"}">${esc(a.note || "")}</textarea></div></li>`;
  main.innerHTML = `
    <div class="row-between"><h1>Havi belső ellenőrzés</h1>${!p || p === r.period ? "" : `<a class="button auto" href="#/bo/havi">Aktuális hónap</a>`}</div>
    <p class="muted">Az eljárásrend 26.6 pontja szerint havonta egyszer. Lezáráskor minden eltérésből eltérésnapló-bejegyzés lesz, amit az Eltérések menüben zársz le.</p>
    ${hist}
    <section class="card">
      <h2>${esc(r.period)} ${closed ? `<span class="pill kesz">lezárva</span>` : r.status === "piszkozat" ? `<span class="pill esedekes">piszkozat</span>` : ""}</h2>
      ${closed ? `<p class="muted small">Lezárta: ${esc(r.closedByName || "")}, ${fmtDateTime(r.closedAt)}</p>` : ""}
      ${r.openOlderDeviations ? `<p class="warn-text">⚠ ${r.openOlderDeviations} korábbi eltérés még nyitott (16. kérdés). <a href="#/bo/elteresek">Eltérések</a></p>` : ""}
      <form id="mf">
        <ol class="ld-qs">${r.answers.map(q).join("")}</ol>
        ${closed ? (r.note ? `<p><b>Megjegyzés:</b> ${esc(r.note)}</p>` : "") : `<label>Összegző megjegyzés<textarea name="note" rows="2">${esc(r.note || "")}</textarea></label>`}
        ${
          closed
            ? ""
            : `<p class="muted small" id="mcount"></p>
          <div class="inline-actions"><button class="secondary" type="button" id="msave">Mentés piszkozatként</button><button class="primary" type="submit">Lezárás</button></div>
          <p class="error" id="merr"></p>`
        }
      </form>
    </section>`;
  if (closed) return;
  const f = main.querySelector("#mf");
  const collect = () => r.answers.map((_, i) => ({ ok: f[`q${i}`].value === "1" ? true : f[`q${i}`].value === "0" ? false : null, note: f[`n${i}`].value }));
  const count = () => {
    const a = collect();
    const miss = a.filter((x) => x.ok === null).length;
    main.querySelector("#mcount").textContent = `${a.filter((x) => x.ok).length} rendben, ${a.filter((x) => x.ok === false).length} eltérés${miss ? `, ${miss} kérdés még nincs megválaszolva` : ""}.`;
  };
  f.onchange = (e) => {
    const m = e.target.name?.match(/^q(\d+)$/);
    if (m) f[`n${m[1]}`].classList.toggle("ld-hide", e.target.value !== "0");
    count();
  };
  count();
  const send = async (close) => {
    main.querySelector("#merr").textContent = "";
    if (close && !confirmClose(collect())) return;
    try {
      const res = await api("/api/leader/monthly", { body: { period: r.period, answers: collect(), note: f.note.value, close } });
      toast(close ? `Lezárva${res.deviations ? `, ${res.deviations} eltérés felvéve` : ""}` : "Piszkozat mentve");
      pageMonthly(main, `#/bo/havi?p=${r.period}`);
    } catch (err) {
      main.querySelector("#merr").textContent = err.message;
    }
  };
  main.querySelector("#msave").onclick = () => send(false);
  f.onsubmit = (e) => {
    e.preventDefault();
    send(true);
  };
}

// A lezárás nem vonható vissza: előbb itt jelezzük a hiányzó választ, aztán megerősítést kérünk.
function confirmClose(a) {
  const miss = a.filter((x) => x.ok === null).length;
  if (miss) {
    document.getElementById("merr").textContent = `Még ${miss} kérdésre nincs válasz.`;
    return false;
  }
  return confirm("Lezárod a havi ellenőrzést? Lezárás után nem módosítható, az eltérésekből eltérésnapló-bejegyzés lesz.");
}

// ---------------- Backoffice: oktatás ----------------

/** #/bo/oktatas(?uj=1|id=…) */
export async function pageTrainings(main, route) {
  const q = new URLSearchParams(route.split("?")[1] || "");
  const r = await api("/api/leader/trainings");
  const kinds = Object.entries(r.kinds);
  const gapCount = r.people.filter((p) => p.gaps.length).length;
  const sel = q.get("id") ? r.trainings.find((t) => t.id === q.get("id")) : null;
  main.innerHTML = `
    <div class="row-between"><h1>Oktatás</h1>${r.canEdit ? `<a class="button primary auto" href="#/bo/oktatas?uj=1">Új oktatás</a>` : ""}</div>
    <p class="muted">Eljárásrend 25. fejezet: belépő és allergén-oktatás mindenkinek, sushi-oktatás a sushi-felelősnek, évente ismétlő oktatás. A résztvevők a saját telefonjukon fogadják el a megismerési nyilatkozatot (M13).</p>
    <div id="tform"></div>
    ${sel ? trainingDetail(sel, r.canEdit) : ""}
    <h2>Dolgozók ${gapCount ? `<span class="pill bad">${gapCount} főnél hiány</span>` : `<span class="pill ok">nincs hiány</span>`}</h2>
    <div class="table-scroll"><table class="log ld-matrix"><thead><tr><th>Dolgozó</th>${kinds.map(([, t]) => `<th>${esc(t.replace(" oktatás", "").replace("-oktatás", ""))}</th>`).join("")}<th>Hiány</th></tr></thead><tbody>${r.people
      .map(
        (p) => `<tr class="${p.gaps.length ? "gap" : ""}"><td><b>${esc(p.name)}</b>${p.sushi ? ` <span class="small">🍣</span>` : ""}</td>${kinds.map(([k]) => `<td class="small">${p.last[k] ? esc(p.last[k]) : `<span class="muted">–</span>`}</td>`).join("")}
        <td class="small">${p.gaps.length ? p.gaps.map((g) => `<span class="pill bad">${esc(g)}</span>`).join(" ") : `<span class="pill ok">rendben</span>`}</td></tr>`,
      )
      .join("")}</tbody></table></div>
    <h2>Alkalmak</h2>
    ${
      r.trainings.length
        ? `<div class="hc-list">${r.trainings
            .map((t) => {
              const acc = t.participants.filter((x) => x.acceptedAt).length;
              return `<a class="hc-row ${sel?.id === t.id ? "sel" : ""}" href="#/bo/oktatas?id=${t.id}"><span class="grow"><b>${esc(t.kindLabel)}</b> · ${esc(t.day)}<br><span class="muted small">${esc(t.topic)} · ${esc(t.trainer)}</span></span>
              <span class="pill ${acc === t.participants.length ? "kesz" : "esedekes"}">${acc}/${t.participants.length} elfogadta</span></a>`;
            })
            .join("")}</div>`
        : `<p class="muted">Még nincs rögzített oktatás.</p>`
    }`;
  if (r.canEdit && q.get("uj") === "1") trainingForm(main.querySelector("#tform"), r);
  const arch = main.querySelector("#tarch");
  if (arch)
    arch.onclick = async () => {
      if (!confirm("Archiválod ezt az oktatást? A résztvevőknél sem számít többé.")) return;
      await api(`/api/leader/trainings/${sel.id}/archive`, { method: "POST" });
      toast("Archiválva");
      go("#/bo/oktatas");
    };
}

function trainingDetail(t, canEdit) {
  return `<section class="card">
    <h2>${esc(t.kindLabel)} · ${esc(t.day)}</h2>
    <p><b>${esc(t.topic)}</b><br><span class="muted">oktató: ${esc(t.trainer)}</span>${t.note ? `<br>${esc(t.note)}` : ""}</p>
    <ul class="ld-list">${t.participants
      .map((p) => `<li>${esc(p.name)} ${p.acceptedAt ? `<span class="pill kesz">elfogadta ${fmtDateTime(p.acceptedAt)}</span>` : `<span class="pill esedekes">még nem fogadta el</span>`}</li>`)
      .join("")}</ul>
    <div class="inline-actions"><a class="button auto" href="#/bo/oktatas">Bezárás</a>${canEdit ? `<button class="secondary" type="button" id="tarch">Archiválás</button>` : ""}</div>
  </section>`;
}

function trainingForm(box, r) {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  box.innerHTML = `
    <form id="tf" class="card bo-form">
      <h2>Új oktatás</h2>
      <label>Fajta<select name="kind" required>${Object.entries(r.kinds).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join("")}</select></label>
      <label>Nap<input type="date" name="day" value="${today}" max="${today}" required></label>
      <label>Téma<input name="topic" maxlength="300" placeholder="ha üres, a fajta neve"></label>
      <label>Oktató<input name="trainer" maxlength="160" required></label>
      <label>Megjegyzés<textarea name="note" rows="2"></textarea></label>
      <fieldset><legend>Résztvevők</legend>
        <div class="inline-actions"><button type="button" class="secondary" id="tall">Mindenki</button><button type="button" class="secondary" id="tgap">Akinek hiánya van</button></div>
        <div class="chk-grid">${r.people.map((p) => `<label class="chk"><input type="checkbox" name="p" value="${p.id}" data-gap="${p.gaps.length ? 1 : 0}"> ${esc(p.name)}</label>`).join("")}</div>
      </fieldset>
      <p class="muted small">A résztvevők értesítést kapnak, és a telefonjukon elfogadják a megismerési nyilatkozatot.</p>
      <div class="inline-actions"><button class="primary auto" type="submit">Rögzítés</button><a class="button auto" href="#/bo/oktatas">Mégse</a></div>
      <p class="error" id="terr"></p>
    </form>`;
  const f = box.querySelector("#tf");
  const boxes = () => [...f.querySelectorAll('input[name="p"]')];
  box.querySelector("#tall").onclick = () => boxes().forEach((x) => (x.checked = true));
  box.querySelector("#tgap").onclick = () => boxes().forEach((x) => (x.checked = x.dataset.gap === "1"));
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/leader/trainings", {
        body: { kind: f.kind.value, day: f.day.value, topic: f.topic.value, trainer: f.trainer.value, note: f.note.value, participants: boxes().filter((x) => x.checked).map((x) => x.value) },
      });
      toast("Oktatás rögzítve, a résztvevők értesítést kaptak");
      go(`#/bo/oktatas?id=${res.id}`);
    } catch (err) {
      box.querySelector("#terr").textContent = err.message;
    }
  };
}
