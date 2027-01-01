// Offline support for the app shell. The campus list is fetched fresh when
// online (like the iPhone app) and falls back to the last copy offline.
// Map tiles and searches are never cached here.

const VERSION = "gradway-web-v242";
const SHELL = [
  "./",
  "index.html",
  "config.js",
  "css/app.css",
  "js/app.js",
  "js/large-title.js",
  "js/move.js",
  "js/theme-boot.js",
  "js/data.js",
  "js/search.js",
  "js/screen.js",
  "js/feed.js",
  "js/confirm-motion.js",
  "js/personal.js",
  "js/future.js",
  "js/future-pages.js",
  "js/map.js",
  "js/offline-map.js",
  "js/connection.js",
  "js/route.js",
  "js/nav.js",
  "js/rewards.js",
  "data/enrollment.json",
  "js/weather.js",
  "js/hours.js",
  "js/analytics.js",
  "privacy.html",
  "accessibility.html",
  "gladys-west.html",
  "delete-account.html",
  "img/gladys-west-1.jpg",
  "img/gladys-west-2.jpg",
  "terms.html",
  "css/legal.css",
  "advertise.html",
  "css/advertise.css",
  "js/advertise.js",
  "partners.html",
  "css/partners.css",
  "js/partners.js",
  "ambassadors.html",
  "css/ambassadors.css",
  "js/ambassadors.js",
  "js/insights-data.js",
  "university.html",
  "css/university.css",
  "js/university.js",
  "js/schedule-import.js",
  "js/alerts.js",
  "js/reminders.js",
  "js/tour.js",
  "js/story.js",
  "js/tips.js",
  "js/transfer.js",
  "js/demo.js",
  "js/history.js",
  "js/tours.js",
  "js/ics.js",
  "js/building-codes.js",
  "data/building-codes.json",
  "data/parking.json",
  "data/black-history.json",
  "data/black-inventors.json",
  "data/floor-plans.json",
  "data/curated.json",
  "data/building-spots.json",
  "js/parking.js",
  "js/permits.js",
  "js/shuttles.js",
  "js/qr.js",
  "js/sharekit.js",
  "js/vendor/qrcode.js",
  "js/insights-client.js",
  "js/store.js",
  "js/icons.js",
  "js/states.js",
  "data/us-states.json",
  "vendor/maplibre-gl.js",
  "vendor/maplibre-gl.css",
  "vendor/jsqr.js",
  "data/campus.sample.json",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/badge-96.png",
  "icons/icon-512.png"
];

// Cloudflare Pages serves privacy.html at /privacy (it redirects the .html address). Browsers refuse a page
// handed over from a redirect, so saved copies are rebuilt as plain responses, kept under both addresses.
const plain = async response => response.redirected
  ? new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
  : response;
async function save(cache, key, response) {
  if (!response.ok) return;
  const copy = await plain(response.clone());
  await cache.put(key, copy.clone());
  if (response.redirected) await cache.put(response.url, copy);
}

self.addEventListener("install", event => {
  // One file at a time: a single missing or renamed file must never stop the offline helper from installing
  // (cache.addAll rejects the whole list, which once left notifications and offline mode off for everyone).
  event.waitUntil(caches.open(VERSION)
    .then(cache => Promise.allSettled([...new Set(SHELL)].map(file =>
      fetch(file, { cache: "no-cache" }).then(response => save(cache, new URL(file, self.location).href, response)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      // Saved campus maps (gradway-map*) are the student's, not a version of the app: they stay.
      .then(keys => Promise.all(keys.filter(key => key !== VERSION && !key.startsWith("gradway-map")).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Requests to other sites (the campus list on github.io, map tiles, searches) go straight to the network:
  // Safari can fail cross-site requests made from here, which once left iPhones on the sample campuses.
  // The app keeps its own copy of the campus list for offline use (js/data.js).
  if (url.origin !== self.location.origin) return;

  // Campus list on this site (the bundled sample): network first, cached copy when offline.
  if (url.pathname.endsWith("campus.json")) {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(VERSION).then(cache => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Campus alerts and sponsors change often: always from the network, never saved here.
  if (/\/(alerts|sponsors)\.json$/.test(url.pathname)) return;

  // App files: the newest version from the network, the saved copy when offline.
  // (Network first, so a new deploy shows up on the next load, not the one after.)
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        // Ask the server whether the page changed (no-cache) instead of trusting the browser's 10-minute copy.
        const response = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" });
        caches.open(VERSION).then(cache => save(cache, request.url, response)).catch(() => {});
        // Redirected (privacy.html → /privacy): send the browser to the new address instead of handing the page over.
        return response.redirected ? Response.redirect(response.url, 302) : response;
      } catch {
        const cache = await caches.open(VERSION);
        const clean = request.url.replace(/[?#].*$/, "");
        return (await cache.match(clean)) || (await cache.match(clean + ".html")) || (await cache.match(new URL("index.html", self.location).href)) || Response.error();
      }
    })());
    return;
  }
  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then(response => {
        caches.open(VERSION).then(cache => save(cache, request, response)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(request).then(cached => cached || Response.error()))
  );
});

// A leave-by notification from GradWay's server, which arrives even when GradWay is closed.
// The tag matches the one the open app uses, so the same class never shows twice.
self.addEventListener("push", event => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { title: "GradWay", body: event.data?.text() || "" }; }
  event.waitUntil(self.registration.showNotification(m.title || "GradWay", {
    body: m.body || "", tag: m.tag || undefined, icon: "icons/icon-192.png", badge: "icons/badge-96.png", data: { url: m.url || "./" }
  }));
});

// Tapping a leave-by notification opens GradWay on the class's building.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find(w => w.url.startsWith(self.registration.scope));
    if (open) { await open.focus(); return open.navigate(target).catch(() => {}); }
    return clients.openWindow(target);
  })());
});
