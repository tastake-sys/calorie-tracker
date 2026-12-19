// オフライン用キャッシュ。ファイルを更新したら VERSION を上げる
const VERSION = 'v44';
const CACHE = 'calorie-' + VERSION;
const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/icons.js',
  './js/data.js',
  './js/foods.js',
  './js/shops.js',
  './js/help.js',
  './js/guides.js',
  './js/fitness.js',
  './js/routine.js',
  './js/watch.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ネットにつながれば最新を取りに行き、つながらなければキャッシュを使う
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
