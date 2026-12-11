// Offline cache for the app shell. Bump VERSION whenever you deploy changes.
const VERSION = "v15";
const CACHE = `facility-collector-${VERSION}`;
const ASSETS = [
  "./",
  "index.html",
  "css/styles.css",
  "js/config.js",
  "js/supabase-config.js",
  "js/vendor/supabase-2.119.2.js",
  "js/cloud.js",
  "js/vendor/leaflet-1.9.4/leaflet.js",
  "js/vendor/leaflet-1.9.4/leaflet.css",
  "js/abia-boundary.js",
  "js/map.js",
  "js/summary.js",
  "js/db.js",
  "js/zip.js",
  "js/app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png",
  "icons/nmdpra-logo-96.png",
  "icons/nmdpra-logo-256.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== TILE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Map tiles: cache-first, so areas already viewed still show offline in the field.
const TILE_CACHE = "facility-collector-tiles";
const MAX_TILES = 3000;
async function tile(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") {
    cache.put(req, res.clone());
    cache.keys().then((keys) => { if (keys.length > MAX_TILES) keys.slice(0, keys.length - MAX_TILES).forEach((k) => cache.delete(k)); });
  }
  return res;
}

// Network first (so updates arrive when online), cache fallback when offline.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const u = new URL(e.request.url);
  if (u.hostname === "tile.openstreetmap.org") return e.respondWith(tile(e.request).catch(() => Response.error()));
  if (u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
