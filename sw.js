// Zorgt dat de app meteen opent, ook met een slechte of geen verbinding.
//
// De bestanden van de app worden als één geheel op de telefoon bewaard en van
// daaruit getoond. Een nieuwe versie wordt op de achtergrond compleet
// opgehaald en neemt het daarna in één keer over; de pagina laadt dan zelf
// opnieuw op een rustig moment. Zo draait er nooit een mengsel van oud en nieuw.
//
// VERSIE wordt gezet door tools/versie.js en verandert zodra een van de
// bestanden uit SCHIL verandert. Verzoeken naar andere adressen (de ontvanger
// in Google) blijven onaangeroerd.

const VERSIE = '3891d01230';
const KAST = 'telling-' + VERSIE;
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
      // 'reload': echt van de site halen, niet uit het geheugen van de browser.
      .then((kast) => kast.addAll(SCHIL.map((pad) => new Request(pad, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (gebeurtenis) => {
  gebeurtenis.waitUntil(
    caches
      .keys()
      .then((namen) => Promise.all(namen.filter((naam) => naam.startsWith('telling-') && naam !== KAST).map((naam) => caches.delete(naam))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (gebeurtenis) => {
  const verzoek = gebeurtenis.request;
  if (verzoek.method !== 'GET' || new URL(verzoek.url).origin !== self.location.origin) return;
  gebeurtenis.respondWith(
    caches
      .open(KAST)
      .then((kast) => kast.match(verzoek, { ignoreSearch: true }))
      .then((bewaard) => bewaard || fetch(verzoek))
  );
});
