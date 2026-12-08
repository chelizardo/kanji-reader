// Offline cache. Bump VERSION with every build so phones pick up the new app.
const VERSION = 'kr-build-23';
// Small files: cached before the app counts as installed (keeps first install fast).
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'store.js', 'kanji.js', 'reader.js', 'practice.js', 'ocr.js', 'tadoku.js', 'translate.js', 'fsrs.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];
// Big files (~10 MB): fetched in the background afterwards; the app also caches them as it uses them.
const BIG = [
  'data/kanji.json', 'data/strokes.json', 'data/words.json', 'data/kana-words.json',
  'lib/pdfjs/pdf.min.mjs', 'lib/pdfjs/pdf.worker.min.mjs',
];
self.addEventListener('install', e => {
  // cache: 'reload' = straight from the site, never the browser's own short-term copy (which could be the old build)
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
  caches.open(VERSION).then(c => Promise.all(BIG.map(u => c.match(u).then(hit => hit || c.add(u))))).catch(() => {});
});
// Cache first; anything not cached yet is fetched once and kept.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
