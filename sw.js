const CACHE = 'jrc-editor-v5';
const SHELL = [
  './',
  './index.html',
  './project-import.js?v=editor-5',
  './asset-loader.js?v=editor-5',
  './jrceditor.js?v=editor-5',
  './jrceditor.wasm?v=editor-5',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(SHELL);
  }).then(function () {
    return self.skipWaiting();
  }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (name) {
      return (name.startsWith('jrc-game-') || name.startsWith('jrc-editor-')) && name !== CACHE;
    }).map(function (name) {
      return caches.delete(name);
    }));
  }).then(function () {
    return self.clients.claim();
  }));
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  if (new URL(event.request.url).pathname.indexOf('/engine-assets/') !== -1) return;
  event.respondWith(fetch(event.request, {cache: 'no-cache'}).then(function (response) {
    if (response && response.ok && new URL(event.request.url).origin === self.location.origin) {
      var copy = response.clone();
      caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
    }
    return response;
  }).catch(function () {
    return caches.match(event.request).then(function (cached) {
      return cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error());
    });
  }));
});
