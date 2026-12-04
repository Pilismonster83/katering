// Service worker: a felület héja offline is betölt. Az API-hívásokat nem gyorsítótárazzuk.
const CACHE = "katering-shell-v28";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/lib.js", "/mobile.js", "/backoffice.js", "/scrap.js", "/journal.js", "/incidents.js", "/photos.js", "/roster.js", "/notifs.js", "/haccp.js", "/cash.js", "/knowledge.js", "/events.js", "/handover.js", "/authority.js", "/leader.js", "/planning.js", "/margin.js", "/regwatch.js", "/devreq.js", "/dashboard.js", "/stock.js", "/manifest.webmanifest", "/icons/icon.svg", "/units/kiskopar.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  // Hálózat előbb, hiba esetén gyorsítótár (frissítés után mindig az új változat jön).
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("/index.html"))),
  );
});

// Web push (4.5): a jelzés nem visz tartalmat. A zárolt képernyőn csak általános szöveg jelenik meg;
// a részletet az alkalmazás tölti be megnyitás és belépés után.
const PUSH_TEXT = {
  feladat: "új feladatod van — nyisd meg",
  uzenet: "új üzeneted van — nyisd meg",
  riasztas: "eltérés-riasztás — nyisd meg",
  beosztas: "változott a beosztás — nyisd meg",
  emlekezteto: "hamarosan kezdődik a műszakod — nyisd meg",
  hianyzo: "figyelmeztetés — nyisd meg",
  tovabbitas: "figyelmeztetés — nyisd meg",
  proba: "az értesítések működnek",
};

self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      let title = "Katering";
      let body = "új értesítésed van — nyisd meg";
      try {
        const r = await fetch("/api/notifications/summary", { credentials: "same-origin" });
        if (r.ok) {
          const s = await r.json();
          if (s.unit) title = String(s.unit).split(" ")[0];
          body = PUSH_TEXT[s.latestKind] || body;
          if (self.navigator.setAppBadge && s.unread) self.navigator.setAppBadge(s.unread).catch(() => {});
        }
      } catch {
        /* nincs belépve vagy nincs kapcsolat: marad az általános szöveg */
      }
      await self.registration.showNotification(title, {
        body,
        tag: "katering",
        renotify: true,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        data: { hash: "#/m/ertesitesek" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const hash = e.notification.data?.hash || "#/m/ertesitesek";
  e.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const c = all.find((x) => new URL(x.url).origin === location.origin);
      if (c) {
        await c.focus();
        c.postMessage({ type: "open", hash });
        return;
      }
      await self.clients.openWindow("/" + hash);
    })(),
  );
});

// A böngésző megújította a feliratkozást: a kiszolgálóval is közöljük.
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil(
    (async () => {
      const sub = e.newSubscription || (await self.registration.pushManager.getSubscription());
      if (!sub) return;
      await fetch("/api/push/subscribe", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
    })(),
  );
});
