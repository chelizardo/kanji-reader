// Offline cache. Bump VERSION with every build so phones pick up the new app.
const VERSION = 'kr-build-4';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'store.js', 'kanji.js', 'reader.js', 'practice.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'data/kanji.json', 'data/strokes.json', 'data/words.json',
  'lib/pdfjs/pdf.min.mjs', 'lib/pdfjs/pdf.worker.min.mjs',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Cache first; anything not cached yet (e.g. PDF font maps) is fetched once and kept.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
