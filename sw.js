'use strict';
// Naikkan nomor versi setiap kali file aplikasi (bukan soal) berubah.
const VERSI = 'skd-v4';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'soal.json'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSI).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSI).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // soal.json: coba jaringan dulu supaya soal baru cepat masuk, lalu cadangan cache.
  if (url.pathname.endsWith('/soal.json')) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => {
          const salin = res.clone();
          caches.open(VERSI).then(c => c.put(req, salin));
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Lainnya: cache dulu, jaringan sebagai cadangan.
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res.ok) {
          const salin = res.clone();
          caches.open(VERSI).then(c => c.put(req, salin));
        }
        return res;
      }).catch(() => (req.mode === 'navigate' ? caches.match('index.html') : undefined));
    })
  );
});
