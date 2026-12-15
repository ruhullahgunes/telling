// Zorgt dat de app ook opent als de verbinding even wegvalt.
//
// Eigen bestanden: eerst het net proberen (zo komt een nieuwe versie meteen
// door), maar niet langer dan een paar tellen wachten; anders de bewaarde kopie.
// Verzoeken naar andere adressen (de ontvanger in Google) blijven onaangeroerd.

const KAST = 'telling-1';
const WACHT_MS = 3000;
const SCHIL = [
  './',
  'css/basis.css',
  'css/app.css',
  'js/app.js',
  'js/config.js',
  'js/teksten.js',
  'js/opslag.js',
  'js/artikelen.js',
  'js/scanner.js',
  'js/xlsx.js',
  'vendor/zxing/zxing-reader.js',
  'vendor/zxing/zxing_reader.wasm',
  'manifest.webmanifest',
  'icons/icoon-192.png',
];

self.addEventListener('install', (gebeurtenis) => {
  gebeurtenis.waitUntil(
    caches
      .open(KAST)
      .then((kast) => kast.addAll(SCHIL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (gebeurtenis) => {
  gebeurtenis.waitUntil(
    caches
      .keys()
      .then((namen) => Promise.all(namen.filter((naam) => naam !== KAST).map((naam) => caches.delete(naam))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (gebeurtenis) => {
  const verzoek = gebeurtenis.request;
  if (verzoek.method !== 'GET' || new URL(verzoek.url).origin !== self.location.origin) return;
  gebeurtenis.respondWith(antwoord(verzoek));
});

async function antwoord(verzoek) {
  const kast = await caches.open(KAST);
  const bewaard = await kast.match(verzoek, { ignoreSearch: true });
  // De scanner zelf verandert niet tussendoor: meteen uit de kast.
  if (bewaard && new URL(verzoek.url).pathname.includes('/vendor/')) return bewaard;

  const vers = fetch(verzoek, { cache: 'no-cache' }).then((nieuw) => {
    if (nieuw.ok) kast.put(verzoek, nieuw.clone());
    return nieuw;
  });
  if (!bewaard) return vers;

  const opTijd = await Promise.race([vers.catch(() => null), new Promise((klaar) => setTimeout(() => klaar(null), WACHT_MS))]);
  return opTijd && opTijd.ok ? opTijd : bewaard;
}
