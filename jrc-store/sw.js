// JRC Store: keeps the store pages on the device so they open without internet.
// Only touches its own "jrc-store-" cache; the engine has a separate one.
const CACHE = "jrc-store-v3";
const FILES = ["./", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "jrc-logo.png", "primal-cover.png", "shot-plains.jpg", "shot-garage.jpg", "shot-montshop.jpg", "sea-ship.jpg", "sea-turtle.jpg", "sea-demon.jpg", "sea-dragon.jpg", "sea-city.jpg", "santa-village.jpg", "santa-pines.jpg", "santa-krampus.jpg", "santa-glacier.jpg", "santa-lobby.jpg", "engine-town.jpg", "engine-orb.jpg", "engine-materials.jpg"];
const saved = key => caches.open(CACHE).then(c => c.match(key));
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("jrc-store-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request, scope = self.registration.scope;
  if (r.method !== "GET" || !r.url.startsWith(scope)) return;
  const key = r.mode === "navigate" ? scope : r;
  const net = fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy))); }
    return res;
  });
  // The page itself: newest first, saved copy when offline. Pictures: saved copy first, refreshed for next time.
  if (r.mode === "navigate") e.respondWith(net.catch(() => saved(key).then(hit => hit || Response.error())));
  else { e.waitUntil(net.catch(() => {})); e.respondWith(saved(key).then(hit => hit || net)); }
});
