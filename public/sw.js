// Offline-Fähigkeit: Startseite vorab, alles Weitere (gebaute Skripte)
// beim ersten Abruf zwischenspeichern und im Hintergrund aktualisieren.
const CACHE = 'tz-atemschutz-v1';
const VORAB = ['./', 'index.html', 'anleitung.html', 'manifest.webmanifest', 'icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(VORAB)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const treffer = await c.match(req, { ignoreSearch: true });
      const netz = fetch(req)
        .then((r) => {
          if (r.ok) c.put(req, r.clone());
          return r;
        })
        .catch(() => treffer);
      return treffer || netz;
    })
  );
});
