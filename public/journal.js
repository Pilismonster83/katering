// E-napló a telefonon: bejegyzések, Láttam, hozzászólás, visszavonás, teendő késznek jelölése.
import { $app, api, esc, fmtDate, fmtDateTime, toast } from "./lib.js";
import { state, go } from "./app.js";
import { photoPicker, photoStrip } from "./photos.js";

export const TAG_LABEL = { atadas: "Műszakátadás", keszlet: "Készlet, hiány", karbantartas: "Karbantartás, hiba", vendeg: "Vendég, foglalás", esemeny: "Esemény", egyeb: "Egyéb" };
export const AUD_LABEL = { mindenki: "mindenkinek", pult: "pultnak", konyha: "konyhának", vezeto: "vezetőnek" };

/** Egy bejegyzés kártyája (telefon és backoffice közös). */
export function postCard(p, { link = true, actions = "" } = {}) {
  const me = state.me.user.id;
  const seenLine = p.seenBy.length ? `Látta: ${p.seenBy.map((s) => esc(s.name)).join(", ")}` : "Még senki sem látta.";
  const task = p.task
    ? `<p class="task-line ${p.task.doneAt ? "done" : p.task.late ? "late" : ""}">Teendő: <b>${esc(p.task.assignee.name)}</b>, határidő ${esc(p.task.due)}${
        p.task.doneAt ? ` · kész (${esc(p.task.doneBy || "")}, ${fmtDateTime(p.task.doneAt)})` : p.task.late ? " · késik" : ""
      }</p>`
    : "";
  return `
    <article class="card post ${p.pinned ? "pinned" : ""} ${p.retracted ? "retracted" : ""} ${p.tag}" data-post="${p.id}">
      <div class="row-between">
        <span><span class="pill tag-${p.tag}">${TAG_LABEL[p.tag]}</span> <span class="muted small">${AUD_LABEL[p.audience]}</span>${p.pinned ? ` <span class="pill warn">kitűzve</span>` : ""}</span>
        <span class="muted small">${fmtDateTime(p.createdAt)}</span>
      </div>
      <p class="small"><b>${esc(p.author.name)}</b>${p.retracted ? ` · <span class="pill bad">visszavonva</span>` : ""}</p>
      ${p.text ? `<p class="post-text">${esc(p.text)}</p>` : ""}
      ${photoStrip(p.attachments)}
      ${task}
      <div class="row-between post-foot">
        <span class="muted small">${seenLine}</span>
        <span class="inline-actions">
          ${!p.seenByMe && !p.retracted ? `<button class="primary small-btn" data-seen="${p.id}">Láttam</button>` : ""}
          ${link ? `<a class="small" href="#/m/naplo/${p.id}">${p.comments ? `${p.comments} hozzászólás` : "Hozzászólás"} →</a>` : ""}
          ${actions}
        </span>
      </div>
      ${p.source?.type === "jelentes" && (state.me.isLeader || p.author.id === me) ? `<a class="small" href="${state.me.isLeader ? `#/bo/jelentesek?id=${p.source.id}` : `#/m/jelentes/${p.source.id}`}">Jelentés megnyitása →</a>` : ""}
    </article>`;
}

export function bindSeen(root, after) {
  for (const b of root.querySelectorAll("[data-seen]"))
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/journal/${b.dataset.seen}/seen`, { body: {} });
        after ? after() : b.remove();
      } catch (e) {
        b.disabled = false;
        toast(e.message, "bad");
      }
    };
}

/** Mai teendőim: a nekem szóló, még nem látott bejegyzések. */
export function unseenCard(list) {
  if (!list?.length) return "";
  return `
    <section class="card unseen" id="unseen">
      <div class="row-between"><h2>Új az e-naplóban (${list.length})</h2><button class="secondary small-btn" id="seen-all">Mind láttam</button></div>
      <p class="muted small">Az előző műszak óta neked szóló bejegyzések. Olvasd el, és jelezd, hogy láttad.</p>
      ${list.slice(0, 5).map((p) => postCard(p)).join("")}
      ${list.length > 5 ? `<a href="#/m/naplo">További ${list.length - 5} bejegyzés →</a>` : ""}
    </section>`;
}

export function bindUnseen(list, rerender) {
  const root = document.getElementById("unseen");
  if (!root) return;
  bindSeen(root, rerender);
  document.getElementById("seen-all").onclick = async () => {
    await api("/api/journal/seen-all", { body: { ids: list.map((p) => p.id) } }).catch((e) => toast(e.message, "bad"));
    rerender();
  };
}

export async function renderJournal(route) {
  const tag = new URLSearchParams(route.split("?")[1] || "").get("tag") || "";
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let list;
  try {
    list = await api(`/api/journal${tag ? `?tag=${tag}` : ""}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  $app.innerHTML = `
    <div class="row-between"><h1 class="page-title">E-napló</h1><a class="button auto" href="#/m/naplo/uj">+ Új bejegyzés</a></div>
    <div class="tabs">${[["", "Mind"], ...Object.entries(TAG_LABEL)].map(([k, t]) => `<a href="#/m/naplo${k ? `?tag=${k}` : ""}" class="${k === tag ? "active" : ""}">${t}</a>`).join("")}</div>
    ${list.length ? list.map((p) => postCard(p)).join("") : `<p class="muted">Nincs bejegyzés.</p>`}
    <a href="#/">← Vissza</a>`;
  bindSeen($app, () => renderJournal(route));
}

export async function renderNewPost() {
  $app.innerHTML = `
    <h1 class="page-title">Új bejegyzés</h1>
    <form id="pf" class="card">
      <label>Címke</label>
      <select name="tag" required><option value="">Válassz…</option>${Object.entries(TAG_LABEL)
        .filter(([k]) => k !== "esemeny")
        .map(([k, t]) => `<option value="${k}">${t}</option>`)
        .join("")}</select>
      <label>Kinek szól?</label>
      <select name="audience">${Object.entries(AUD_LABEL).map(([k, t]) => `<option value="${k}" ${k === "mindenki" ? "selected" : ""}>${t[0].toUpperCase() + t.slice(1)}</option>`).join("")}</select>
      <label>Szöveg</label>
      <textarea name="text" rows="5" placeholder="pl. A pultcsap csöpög; a 2-es hordó fogyóban."></textarea>
      <div id="ph"></div>
      <button class="primary big" type="submit">Közzététel</button>
      <p class="muted small">A bejegyzés nem törölhető, de visszavonhatod; a visszavont bejegyzést a vezető továbbra is látja.</p>
      <p class="error" id="perr"></p>
    </form>
    <a href="#/m/naplo">← Vissza</a>`;
  const form = document.getElementById("pf");
  const photos = photoPicker(document.getElementById("ph"));
  const key = "enaplo-uj";
  try {
    const d = JSON.parse(localStorage.getItem(key) || "{}");
    for (const k of ["tag", "audience", "text"]) if (d[k]) form[k].value = d[k];
  } catch {
    /* nincs piszkozat */
  }
  form.oninput = () => {
    try {
      localStorage.setItem(key, JSON.stringify({ tag: form.tag.value, audience: form.audience.value, text: form.text.value }));
    } catch {
      /* tároló nem érhető el */
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (photos.busy()) return toast("Várd meg, amíg a fénykép feltöltődik.", "warn");
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await api("/api/journal", { body: { tag: form.tag.value, audience: form.audience.value, text: form.text.value, attachmentIds: photos.ids() } });
      try {
        localStorage.removeItem(key);
      } catch {
        /* */
      }
      toast("Bejegyzés közzétéve.");
      go("#/m/naplo");
    } catch (ex) {
      btn.disabled = false;
      document.getElementById("perr").textContent = ex.message;
    }
  };
}

export async function renderPost(id) {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let p;
  try {
    p = await api(`/api/journal/${id}`);
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p><a href="#/m/naplo">← Vissza</a>`;
    return;
  }
  const me = state.me.user.id;
  const actions = [
    p.author.id === me && !p.retracted ? `<button class="link" id="retract">Visszavonás</button>` : "",
    p.task && !p.task.doneAt && (p.task.assignee.id === me || state.me.isLeader) ? `<button class="primary small-btn" id="done">Teendő kész</button>` : "",
  ].join("");
  $app.innerHTML = `
    <h1 class="page-title">Bejegyzés</h1>
    ${postCard(p, { link: false, actions })}
    <section class="card">
      <h2>Hozzászólások</h2>
      ${p.commentList.length ? p.commentList.map((c) => `<p><b>${esc(c.author)}</b> <span class="muted small">${fmtDateTime(c.created_at)}</span><br>${esc(c.text)}</p>`).join("") : `<p class="muted">Még nincs hozzászólás.</p>`}
      ${p.retracted ? "" : `<form id="cf"><textarea name="text" rows="2" placeholder="Hozzászólás"></textarea><button class="secondary" type="submit">Küldés</button></form>`}
    </section>
    <a href="#/m/naplo">← E-napló</a>`;
  bindSeen($app, () => renderPost(id));
  document.getElementById("cf")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(`/api/journal/${id}/comments`, { body: { text: e.target.text.value } });
      renderPost(id);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  });
  document.getElementById("retract")?.addEventListener("click", async () => {
    try {
      await api(`/api/journal/${id}/retract`, { body: {} });
      toast("Bejegyzés visszavonva.");
      renderPost(id);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  });
  document.getElementById("done")?.addEventListener("click", async () => {
    try {
      await api(`/api/journal/${id}/task/done`, { body: {} });
      toast("Teendő kész.");
      renderPost(id);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  });
}

export const fmtDue = (d) => fmtDate(d + "T12:00:00Z");
