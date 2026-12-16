// Offline-Fähigkeit.
// Seiten (HTML): zuerst aus dem Netz, damit nach einem Update sofort die neue Fassung geladen wird und nie eine alte
// Seite auf Skripte verweist, die es auf dem Server nicht mehr gibt. Ohne Netz kommt die gespeicherte Fassung.
// Skripte, Styles, Bilder: Dateinamen enthalten einen Prüfwert – aus dem Zwischenspeicher, sonst aus dem Netz.
const CACHE = 'tz-atemschutz-v2';
const VORAB = ['./', 'index.html', 'anleitung.html', 'manifest.webmanifest', 'icons/icon.svg'];

// Die Seiten nennen ihre Skripte und Styles (assets/…) – beim Installieren gleich mit ablegen,
// damit die App schon nach dem ersten Aufruf ohne Netz startet.
async function vorabLaden() {
  const c = await caches.open(CACHE);
  await c.addAll(VORAB);
  const seiten = await Promise.all(['index.html', 'anleitung.html'].map(async (s) => (await c.match(s)).text()));
  const dateien = seiten.flatMap((t) => [...t.matchAll(/(?:src|href)="(?:\.\/)?(assets\/[^"]+)"/g)].map((m) => m[1]));
  await c.addAll([...new Set(dateien)]);
}

self.addEventListener('install', (e) => {
  e.waitUntil(vorabLaden().then(() => self.skipWaiting()));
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
  const seite = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      if (seite) {
        try {
          // Im WLAN ohne Internet kann eine Anfrage lange hängen – dann nach 4 s die gespeicherte Fassung nehmen
          const bekannt = await c.match(req, { ignoreSearch: true, ignoreVary: true });
          const r = await fetch(req, { cache: 'no-cache', ...(bekannt ? { signal: AbortSignal.timeout(4000) } : {}) });
          if (r.ok) c.put(req, r.clone());
          return r;
        } catch {
          return (await c.match(req, { ignoreSearch: true, ignoreVary: true })) || (await c.match('./')) || Response.error();
        }
      }
      const treffer = await c.match(req, { ignoreSearch: true, ignoreVary: true });
      if (treffer) return treffer;
      const r = await fetch(req);
      if (r.ok) c.put(req, r.clone());
      return r;
    })
  );
});
