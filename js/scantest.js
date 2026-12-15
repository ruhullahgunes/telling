// Testpagina: alleen scannen en laten zien wat er gelezen is.
// Bedoeld om in de winkel te proberen of scannen op een telefoon goed gaat.

import { startScanner, ingebouwdeScanner, maakGeluidKlaar, piep, SOORT_NAAM } from './scanner.js';

const $ = (id) => document.getElementById(id);
const el = {
  scan: $('scan'),
  melding: $('melding'),
  uitslag: $('uitslag'),
  code: $('uitslag-code'),
  info: $('uitslag-info'),
  lijst: $('lijst'),
  leeg: $('leeg'),
  teller: $('teller'),
  tech: $('tech'),
  kopieer: $('kopieer'),
  camera: $('camera'),
  beeld: $('beeld'),
  kader: $('kader'),
  zoom: $('zoom'),
  lamp: $('lamp'),
  sluit: $('sluit'),
  flits: $('flits'),
  flitsCode: $('flits-code'),
  flitsInfo: $('flits-info'),
};

const voorkeurMotor = new URLSearchParams(location.search).get('motor') || undefined;
const gelezen = [];
let scanner = null;
let zoomStand = 2;
let lampAan = false;
let laatsteGegevens = null;
let ingebouwd = '…';
let flitsKlok = null;

// Zo lang blijft de gelezen barcode in beeld voordat de volgende gelezen wordt.
const FLITS_MS = 1200;

function toonMelding(tekst) {
  el.melding.textContent = tekst;
  el.melding.hidden = !tekst;
}

function uitlegBijFout(fout) {
  switch (fout?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'De camera is geblokkeerd. Sta de camera toe voor deze pagina in de instellingen van de browser en probeer het opnieuw.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Er is geen camera gevonden op dit toestel.';
    case 'NotReadableError':
      return 'De camera is al in gebruik door een andere app. Sluit die app en probeer het opnieuw.';
    case 'GeenCamera':
      return 'Deze browser geeft geen toegang tot de camera. Open de pagina in Safari (iPhone) of Chrome (Android).';
    default:
      return 'De camera kon niet worden geopend: ' + (fout?.message || fout);
  }
}

function schrijfTech() {
  const regels = [
    'Tijd: ' + new Date().toLocaleString('nl-NL'),
    'Browser: ' + navigator.userAgent,
    'Scherm: ' + window.innerWidth + 'x' + window.innerHeight + ' @' + window.devicePixelRatio,
  ];
  if (laatsteGegevens) {
    const g = laatsteGegevens;
    regels.push(
      'Ingebouwde scanner: ' + ingebouwd,
      'Scanner: ' + g.motor + (g.perBeeld ? ' (per camerabeeld)' : ' (op tijd)'),
      'Camera: ' + g.camera,
      'Beeld: ' + g.beeld,
      'Zoom: ' + g.zoom,
      'Lamp: ' + g.lamp,
      'Scherpstellen: ' + g.scherpstellen,
    );
    if (g.laatsteFout) regels.push('Laatste fout: ' + g.laatsteFout);
  }
  if (gelezen.length) {
    const tijden = gelezen.map((g) => g.duurMs).sort((a, b) => a - b);
    regels.push(
      'Scans: ' + gelezen.length,
      'Tijd tot lezen: mediaan ' + (tijden[Math.floor(tijden.length / 2)] / 1000).toFixed(1) + ' s, langste ' + (tijden[tijden.length - 1] / 1000).toFixed(1) + ' s',
      '  barcode soort tijd | beelden bekeken/met lezing, ms per beeld, zoom',
      ...gelezen.map((g) => `  ${g.waarde} ${g.soort} ${(g.duurMs / 1000).toFixed(1)}s | ${g.beelden}/${g.metLezing} ${g.msPerBeeld}ms ${g.zoom ?? '-'}x`),
    );
  }
  el.tech.textContent = regels.join('\n');
}

function sluitCamera() {
  clearTimeout(flitsKlok);
  el.flits.hidden = true;
  if (scanner) {
    laatsteGegevens = scanner.gegevens();
    scanner.stop();
    scanner = null;
  }
  el.camera.hidden = true;
  document.body.classList.remove('camera-open');
  schrijfTech();
}

function verwerk(resultaat) {
  piep();
  gelezen.unshift(resultaat);
  const soort = SOORT_NAAM[resultaat.soort] || resultaat.soort;
  const tijd = (resultaat.duurMs / 1000).toFixed(1) + ' s';

  // Kort laten zien in het camerabeeld, daarna vanzelf verder met de volgende.
  el.flitsCode.textContent = resultaat.waarde;
  el.flitsInfo.textContent = `${soort} · ${tijd} · nummer ${gelezen.length}`;
  el.flits.hidden = false;
  clearTimeout(flitsKlok);
  flitsKlok = setTimeout(() => {
    el.flits.hidden = true;
    scanner?.hervat();
  }, FLITS_MS);

  el.code.textContent = resultaat.waarde;
  el.info.textContent = `${soort} · gelezen in ${tijd}`;
  el.uitslag.hidden = false;
  el.scan.textContent = 'Verder scannen';

  const regel = document.createElement('li');
  const code = document.createElement('span');
  code.className = 'lijst-code';
  code.textContent = resultaat.waarde;
  const info = document.createElement('span');
  info.className = 'lijst-info';
  info.textContent = `${soort} · ${tijd}`;
  regel.append(code, info);
  el.lijst.prepend(regel);
  el.leeg.hidden = true;
  el.teller.textContent = String(gelezen.length);
}

async function openCamera() {
  toonMelding('');
  maakGeluidKlaar();
  el.camera.hidden = false;
  document.body.classList.add('camera-open');
  try {
    scanner = await startScanner({ video: el.beeld, kader: el.kader, onGelezen: verwerk, motor: voorkeurMotor });
  } catch (fout) {
    sluitCamera();
    toonMelding(uitlegBijFout(fout));
    return;
  }
  // De camera kan al gesloten zijn terwijl hij nog aan het openen was.
  if (el.camera.hidden) {
    scanner?.stop();
    scanner = null;
    return;
  }
  lampAan = false;
  el.lamp.hidden = !scanner.kanLamp;
  el.lamp.classList.remove('aan');
  el.zoom.hidden = !scanner.zoomBereik;
  if (scanner.zoomBereik) {
    zoomStand = Math.min(zoomStand, Math.floor(scanner.zoomBereik.max)) || 1;
    await scanner.zetZoom(zoomStand);
    el.zoom.textContent = zoomStand + '×';
  }
  laatsteGegevens = scanner.gegevens();
  schrijfTech();
}

el.scan.addEventListener('click', openCamera);
el.sluit.addEventListener('click', sluitCamera);

el.zoom.addEventListener('click', async () => {
  if (!scanner?.zoomBereik) return;
  const hoogste = Math.min(3, Math.floor(scanner.zoomBereik.max));
  zoomStand = zoomStand >= hoogste ? 1 : zoomStand + 1;
  await scanner.zetZoom(zoomStand);
  el.zoom.textContent = zoomStand + '×';
});

el.lamp.addEventListener('click', async () => {
  if (!scanner) return;
  lampAan = !lampAan;
  const gelukt = await scanner.zetLamp(lampAan);
  if (!gelukt) lampAan = false;
  el.lamp.classList.toggle('aan', lampAan);
});

el.kopieer.addEventListener('click', async () => {
  schrijfTech();
  try {
    await navigator.clipboard.writeText(el.tech.textContent);
    el.kopieer.textContent = 'Gekopieerd';
  } catch {
    el.kopieer.textContent = 'Kopiëren lukt niet: selecteer de tekst';
  }
  setTimeout(() => (el.kopieer.textContent = 'Kopieer gegevens'), 2500);
});

// Camera loslaten als de pagina naar de achtergrond gaat.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && scanner) sluitCamera();
});

schrijfTech();
ingebouwdeScanner().then((tekst) => {
  ingebouwd = tekst;
  schrijfTech();
});
