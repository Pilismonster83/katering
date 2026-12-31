// Értesítések (4.5) a telefonon: lista, nyugtázás, feladat kész; web push vezetett beállítása.
// Backoffice: vezetői üzenet küldése, elküldött üzenetek állapota, kinél működik az értesítés.
import { $app, api, esc, fmtDateTime, toast } from "./lib.js";

export const KIND_LABEL = {
  feladat: "Feladat",
  uzenet: "Vezetői üzenet",
  riasztas: "Eltérés-riasztás",
  beosztas: "Beosztás",
  emlekezteto: "Emlékeztető",
  hianyzo: "Hiányzó kezdés",
  tovabbitas: "Továbbított",
  proba: "Próba",
};
const KIND_PILL = { riasztas: "bad", hianyzo: "bad", tovabbitas: "warn", feladat: "esedekes", uzenet: "warn" };

// ---------------- Web push: vezetett beállítás ----------------

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** A böngésző feliratkozása (ha van), és ha igen, a kiszolgáló is ismeri-e. */
export async function pushState() {
  if (!pushSupported()) return { step: isIos() && !isStandalone() ? "ios-install" : "unsupported" };
  if (isIos() && !isStandalone()) return { step: "ios-install" };
  if (Notification.permission === "denied") return { step: "denied" };
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub && Notification.permission === "granted") {
    // A kiszolgáló felé frissen tartjuk (új belépés, másik személy ugyanazon a telefonon).
    api("/api/push/subscribe", { body: { endpoint: sub.endpoint } }).catch(() => {});
    return { step: "on", sub };
  }
  return { step: "off" };
}

async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Az értesítést nem engedélyezted. A telefon beállításaiban később bekapcsolhatod.");
  const { publicKey } = await api("/api/push/key");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await api("/api/push/subscribe", { body: { endpoint: sub.endpoint } });
}

async function disablePush() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await api("/api/push/unsubscribe", { body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

/** Beállító kártya (Fiókom, Értesítések). A `compact` változat a Mai teendőim tetején jelenik meg, ha még nincs bekapcsolva. */
export async function pushSetup(host, { compact = false } = {}) {
  if (!host) return;
  let st;
  try {
    st = await pushState();
  } catch {
    st = { step: "unsupported" };
  }
  if (compact) {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem("push-banner") === "kesobb";
    } catch {
      /* */
    }
    if (st.step === "on" || st.step === "unsupported" || dismissed) {
      host.innerHTML = "";
      return;
    }
  }
  const steps = {
    "ios-install": `<p><b>1. lépés: tedd ki a főképernyőre.</b> iPhone-on csak így kapsz értesítést.</p>
      <ol class="small"><li>Safariban koppints a <b>Megosztás</b> gombra (négyzet felfelé mutató nyíllal).</li><li>Válaszd a <b>Főképernyőhöz adás</b> pontot, majd a <b>Hozzáadás</b> gombot.</li><li>Nyisd meg a Kateringet a főképernyőn lévő ikonról, és lépj be.</li><li>Ott ezen a kártyán kapcsold be az értesítést.</li></ol>`,
    off: `<p>Kapcsold be, hogy a telefonod jelezzen, ha feladatod, üzeneted vagy új beosztásod van. A zárolt képernyőn csak általános szöveg jelenik meg; a részletet az alkalmazásban látod.</p>
      ${isIos() || /Android/.test(navigator.userAgent) || isStandalone() ? "" : `<p class="muted small">Telefonon érdemes: Androidon Chrome-ban, iPhone-on a főképernyőre kitett alkalmazásban működik.</p>`}
      <button class="primary" data-push="on">Értesítések bekapcsolása</button>`,
    denied: `<p>Az értesítést korábban letiltottad ennél az alkalmazásnál. Kapcsold be a telefon beállításaiban (Értesítések → Katering, vagy a böngésző webhely-beállításaiban), majd töltsd újra az oldalt.</p>`,
    on: `<p><span class="pill ok">bekapcsolva</span> Ez a telefon jelez, ha értesítésed érkezik.</p>
      <div class="inline-actions"><button class="secondary small-btn" data-push="test">Próbaüzenet</button><button class="link" data-push="off">Kikapcsolás ezen a telefonon</button></div>`,
    unsupported: `<p class="muted">Ez a böngésző nem tud értesítést fogadni. Androidon használd a Chrome-ot, iPhone-on tedd ki az alkalmazást a főképernyőre (iOS 16.4-től).</p>`,
  };
  host.innerHTML = `
    <section class="card push-setup ${compact ? "compact" : ""}">
      <div class="row-between"><h2>Értesítések</h2>${compact ? `<button class="link" data-push="later">Később</button>` : ""}</div>
      ${steps[st.step]}
      <p class="muted small">Az értesítés kézbesítése nem garantált (akkukímélő mód, nincs térerő). A feladatlista az alkalmazásban mindig a mérvadó.</p>
    </section>`;
  const rerender = () => pushSetup(host, { compact });
  for (const b of host.querySelectorAll("[data-push]"))
    b.onclick = async () => {
      b.disabled = true;
      try {
        const act = b.dataset.push;
        if (act === "later") {
          try {
            localStorage.setItem("push-banner", "kesobb");
          } catch {
            /* */
          }
          host.innerHTML = "";
          return;
        }
        if (act === "on") {
          await enablePush();
          const r = await api("/api/push/test", { body: {} });
          toast(r.status === "elkuldve" ? "Bekapcsolva. Küldtünk egy próbaüzenetet." : "Bekapcsolva, de a próbaüzenet nem ment ki. Próbáld újra később.", r.status === "elkuldve" ? "ok" : "warn");
        } else if (act === "test") {
          const r = await api("/api/push/test", { body: {} });
          toast(r.status === "elkuldve" ? "Próbaüzenet elküldve: néhány másodpercen belül jeleznie kell a telefonnak." : "A próbaüzenet nem ment ki erre a telefonra.", r.status === "elkuldve" ? "ok" : "bad");
        } else if (act === "off") {
          await disablePush();
          toast("Az értesítés ezen a telefonon kikapcsolva.");
        }
      } catch (e) {
        toast(e.message, "bad");
      }
      rerender();
    };
}

// ---------------- Értesítések listája ----------------

function itemHtml(n) {
  const actions = [
    n.needsAck && !n.ackedAt && !(n.task && !n.task.doneAt) && n.kind !== "beosztas" ? `<button class="primary small-btn" data-ack="${n.id}">Nyugtázom</button>` : "",
    n.task && !n.task.doneAt ? `<button class="primary small-btn" data-done="${n.id}">Kész</button>` : "",
    n.link && n.link !== "#/m/ertesitesek" ? `<a class="small" href="${esc(n.link)}">${n.kind === "beosztas" && n.needsAck && !n.ackedAt ? "Megnézem és nyugtázom" : "Megnyitás"} →</a>` : "",
  ].join("");
  const status = [n.ackedAt ? `nyugtázva ${fmtDateTime(n.ackedAt)}` : "", n.task?.doneAt ? `kész ${fmtDateTime(n.task.doneAt)}` : ""].filter(Boolean).join(" · ");
  return `
    <article class="card notif ${n.openedAt ? "" : "unread"} ${(n.needsAck && !n.ackedAt) || (n.task && !n.task.doneAt) ? "todo" : ""}">
      <div class="row-between"><span><span class="pill ${KIND_PILL[n.kind] || ""}">${KIND_LABEL[n.kind] || n.kind}</span>${n.from ? ` <span class="muted small">${esc(n.from)}</span>` : ""}</span><span class="muted small">${fmtDateTime(n.createdAt)}</span></div>
      <p><b>${esc(n.title)}</b></p>
      ${n.body ? `<p class="post-text">${esc(n.body)}</p>` : ""}
      <div class="row-between post-foot"><span class="muted small">${status}</span><span class="inline-actions">${actions}</span></div>
    </article>`;
}

function bindItems(root, after) {
  for (const b of root.querySelectorAll("[data-ack],[data-done]"))
    b.onclick = async () => {
      b.disabled = true;
      try {
        if (b.dataset.ack) await api(`/api/notifications/${b.dataset.ack}/ack`, { body: {} });
        else await api(`/api/notifications/${b.dataset.done}/done`, { body: {} });
        after();
      } catch (e) {
        b.disabled = false;
        toast(e.message, "bad");
      }
    };
}

async function markOpened(list) {
  const ids = list.filter((n) => !n.openedAt).map((n) => n.id);
  if (ids.length) await api("/api/notifications/open", { body: { ids } }).catch(() => {});
  document.dispatchEvent(new Event("notifs-changed"));
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
}

export async function renderNotifications() {
  $app.innerHTML = `<p class="muted">Betöltés…</p>`;
  let list;
  try {
    list = await api("/api/notifications");
  } catch (e) {
    $app.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const todo = list.filter((n) => (n.needsAck && !n.ackedAt) || (n.task && !n.task.doneAt));
  const rest = list.filter((n) => !todo.includes(n));
  $app.innerHTML = `
    <h1 class="page-title">Értesítések</h1>
    <div id="pushbox"></div>
    ${todo.length ? `<h2 class="section-title">Teendő (${todo.length})</h2>${todo.map(itemHtml).join("")}` : ""}
    ${rest.length ? `<h2 class="section-title">Korábbiak</h2>${rest.map(itemHtml).join("")}` : todo.length ? "" : `<p class="muted">Nincs értesítésed.</p>`}
    <a href="#/">← Vissza</a>`;
  bindItems($app, renderNotifications);
  pushSetup(document.getElementById("pushbox"), { compact: true });
  markOpened(list);
}

/** Mai teendőim: a nyugtázandó üzenetek és a vezetőtől kapott feladatok. */
// A beosztás nyugtázása a Beosztás kártyán és oldalon történik, itt nem ismételjük.
const isTodo = (n) => n.kind !== "beosztas" && ((n.needsAck && !n.ackedAt) || (n.task && !n.task.doneAt));

export function notifTodoCard(list) {
  const todo = (list || []).filter(isTodo);
  if (!todo.length) return "";
  return `
    <section class="card unseen" id="notif-todo">
      <div class="row-between"><h2>Üzenetek, teendők (${todo.length})</h2><a class="small" href="#/m/ertesitesek">Mind →</a></div>
      ${todo.slice(0, 4).map(itemHtml).join("")}
    </section>`;
}

export function bindNotifTodo(list, rerender) {
  const root = document.getElementById("notif-todo");
  if (!root) return;
  bindItems(root, rerender);
  markOpened((list || []).filter(isTodo).slice(0, 4));
}

// ---------------- Backoffice: üzenetek ----------------

const TARGET_LABEL = { szemely: "egy személy", szerep: "egy szerep a műszakban", muszak: "mindenki, aki műszakban van", mindenki: "minden dolgozó" };

export async function pageMessages(main) {
  const [msgs, status] = await Promise.all([api("/api/messages"), api("/api/push/status")]);
  const people = status;
  main.innerHTML = `
    <h1>Üzenetek és értesítések</h1>
    <section class="card">
      <h2>Új vezetői üzenet</h2>
      <form id="mf" class="grid2">
        <div><label>Kinek szól?</label>
          <select name="targetType">${Object.entries(TARGET_LABEL).map(([k, t]) => `<option value="${k}" ${k === "muszak" ? "selected" : ""}>${t[0].toUpperCase() + t.slice(1)}</option>`).join("")}</select></div>
        <div data-for="szemely" hidden><label>Személy</label><select name="person">${people.map((p) => `<option value="${p.userId}">${esc(p.name)}</option>`).join("")}</select></div>
        <div data-for="szerep" hidden><label>Szerep</label><select name="role"><option value="pultos">Pultos</option><option value="szakacs">Szakács</option></select></div>
        <div class="span2"><label>Üzenet</label><textarea name="text" rows="3" required placeholder="pl. Mérd meg újra a H3 hűtőt, és írd be az értéket."></textarea></div>
        <div><label class="chk"><input type="checkbox" name="needsAck"> Nyugtázást kérek</label></div>
        <div><label>Feladat hozzá (nem kötelező)</label><input name="taskText" placeholder="pl. H3 újramérése"></div>
        <div class="span2"><button class="primary auto" type="submit">Küldés</button> <span class="muted small">A „minden dolgozó” a műszakon kívülieknek is szól; ritkán használd.</span></div>
      </form>
    </section>
    <section class="card">
      <h2>Elküldött üzenetek</h2>
      ${
        msgs.length
          ? `<table><thead><tr><th>Időpont</th><th>Kinek</th><th>Üzenet</th><th>Címzettek állapota</th></tr></thead><tbody>${msgs
              .map(
                (m) => `<tr><td class="nowrap">${fmtDateTime(m.created_at)}<br><span class="muted small">${esc(m.sender)}</span></td>
                <td class="small">${TARGET_LABEL[m.target_type]}${m.target_type === "szerep" ? `: ${m.target_value === "pultos" ? "pultos" : "szakács"}` : ""}</td>
                <td>${esc(m.text)}${m.task_text ? `<br><span class="pill esedekes">feladat: ${esc(m.task_text)}</span>` : ""}${m.needs_ack ? ` <span class="pill">nyugtázást kér</span>` : ""}</td>
                <td class="small">${m.recipients
                  .map((r) => `<div>${esc(r.name)}: ${recipientStatus(r, m)}</div>`)
                  .join("")}</td></tr>`,
              )
              .join("")}</tbody></table>`
          : `<p class="muted">Még nem küldtél üzenetet.</p>`
      }
    </section>
    <section class="card">
      <h2>Kinél működik az értesítés?</h2>
      <p class="muted small">Az értesítést mindenki a saját telefonján kapcsolja be (Fiókom vagy Értesítések oldal). Akinél nincs bekapcsolva, az csak az alkalmazás megnyitásakor látja az üzenetet.</p>
      <table><thead><tr><th>Név</th><th>Eszköz</th><th>Utolsó sikeres jelzés</th><th>Hiba</th></tr></thead><tbody>${people
        .map(
          (p) => `<tr><td>${esc(p.name)}</td><td>${p.devices ? `<span class="pill ok">${p.devices} eszköz</span>` : `<span class="pill bad">nincs bekapcsolva</span>`}</td>
          <td>${p.lastOk ? fmtDateTime(p.lastOk) : "–"}</td><td class="small">${esc(p.lastError || "")}</td></tr>`,
        )
        .join("")}</tbody></table>
    </section>`;
  const f = document.getElementById("mf");
  const sync = () => {
    for (const el of f.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== f.targetType.value;
  };
  f.targetType.onchange = sync;
  sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const tt = f.targetType.value;
    try {
      const r = await api("/api/messages", {
        body: {
          targetType: tt,
          targetValue: tt === "szemely" ? f.person.value : tt === "szerep" ? f.role.value : null,
          text: f.text.value,
          needsAck: f.needsAck.checked,
          taskText: f.taskText.value,
        },
      });
      toast(`Üzenet elküldve ${r.recipients} címzettnek.`);
      pageMessages(main);
    } catch (ex) {
      toast(ex.message, "bad");
    }
  };
}

function recipientStatus(r, m) {
  const parts = [];
  if (r.task_done_at) parts.push(`<span class="pill ok">kész ${fmtDateTime(r.task_done_at)}</span>`);
  else if (r.acked_at) parts.push(`<span class="pill ok">nyugtázta ${fmtDateTime(r.acked_at)}</span>`);
  else if (r.opened_at) parts.push(`<span class="pill">megnyitotta ${fmtDateTime(r.opened_at)}</span>`);
  else parts.push(`<span class="pill ${r.push_status === "elkuldve" ? "warn" : "bad"}">${r.push_status === "elkuldve" ? "elküldve" : r.push_status === "nincs_eszkoz" ? "nincs értesítés a telefonján" : "nem ment ki"}</span>`);
  if (!r.opened_at && r.forwarded_at) parts.push(`<span class="muted">továbbítva</span>`);
  else if (!r.opened_at && r.repeated_at) parts.push(`<span class="muted">megismételve</span>`);
  if (m.needs_ack && r.opened_at && !r.acked_at && !r.task_done_at) parts.push(`<span class="muted">nyugtázásra vár</span>`);
  return parts.join(" ");
}

export function unreadBadgeText(n) {
  return n > 99 ? "99+" : String(n);
}

