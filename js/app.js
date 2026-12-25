// De tel-app: taal, naam, uitleg, scannen, aantal intikken, lijst, insturen.

import { ONTVANGER_URL, VERSIE } from './config.js';
import { TALEN, maakVertaler } from './teksten.js';
import * as opslag from './opslag.js';
import * as artikelen from './artikelen.js';
import { startScanner, maakGeluidKlaar, piep, warmOp } from './scanner.js';
import { maakXlsx, naarBase64 } from './xlsx.js';

const $ = (id) => document.getElementById(id);

// Bij ontwikkelen op de eigen computer mag de ontvanger ergens anders staan.
const ONTVANGER = (location.hostname === 'localhost' && localStorage.getItem('ontvanger')) || ONTVANGER_URL;

const MAX_AANTAL_CIJFERS = 5;
const VRAAG_VANAF = 1000; // boven dit aantal eerst navragen: tikfout?
const FLITS_MS = 1400;
const CAMERA_STIL_MS = 3 * 60 * 1000; // camera uit als er zo lang niets gebeurt
const OPNIEUW_NA_MS = 30 * 1000;
// Zo vaak kijkt een telefoon waar de app open blijft staan hooguit of er een nieuwe artikellijst is.
const lijstKijkMs = () => (location.hostname === 'localhost' && Number(localStorage.getItem('lijstkijk'))) || 60 * 1000;
const STUUR_POGINGEN = 3;
const STUUR_PAUZE_MS = 5000;
const STUUR_WACHT_MS = 100 * 1000; // de ontvanger wacht zelf tot een minuut op zijn beurt

const staat = opslag.laad();
let t = maakVertaler(staat.taal || 'nl');

let scanner = null;
let invoer = null; // wat er op het cijferblad gebeurt
let lijstGeladen = false;
let laadFout = null;
let bezigMetLaden = false;
let lopendeVerzending = null;
let laatsteKlaar = null; // de lijst waarvoor het scherm 'ingestuurd' open staat
let schermNu = null;
let flitsKlok = null;
let stilKlok = null;
let wakker = null;
let cameraBeurt = 0; // telt elke keer dat de camera open of dicht gaat
let nieuweVersie = false;

/* ---------- algemeen ---------- */

let opslagGemeld = false;

function bewaar() {
  // Een ander tabblad op deze telefoon heeft intussen iets gewijzigd: dat is nieuwer.
  // Niet overschrijven, maar opnieuw laden. Een lijst die nog verstuurd moest worden
  // staat daar ook, en de ontvanger verwerkt hem maar één keer.
  if (opslag.eldersGewijzigd()) {
    location.reload();
    return;
  }
  if (opslag.bewaar(staat) || opslagGemeld) return;
  opslagGemeld = true;
  meld(t('opslag.vol'));
}

function nieuweTelling() {
  const nu = new Date();
  const willekeurig = Math.random().toString(36).slice(2, 6);
  return { id: `${stempel(nu)}-${willekeurig}`, begonnen: nu.toISOString(), regels: [] };
}

const twee = (n) => String(n).padStart(2, '0');
const datumTekst = (d) => `${d.getFullYear()}-${twee(d.getMonth() + 1)}-${twee(d.getDate())}`;
const tijdTekst = (d) => `${twee(d.getHours())}:${twee(d.getMinutes())}`;
const stempel = (d) => `${datumTekst(d).replace(/-/g, '')}-${tijdTekst(d).replace(':', '')}${twee(d.getSeconds())}`;

function vertaal() {
  const taal = TALEN.find((x) => x.code === staat.taal) || TALEN[0];
  t = maakVertaler(taal.code);
  document.documentElement.lang = taal.code;
  document.documentElement.dir = taal.rtl ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = t(el.dataset.t)));
  $('toets-ok').textContent = t('ok');
  $('zoek').placeholder = t('zoek.veld');
  $('zoek').setAttribute('aria-label', t('zoek.veld'));
  $('zoek-wis').setAttribute('aria-label', t('zoek.wis'));
}

function toon(scherm) {
  if (scherm !== 'start') $('zoek').value = '';
  schermNu = scherm;
  document.querySelectorAll('.scherm').forEach((el) => (el.hidden = el.id !== 's-' + scherm));
  window.scrollTo(0, 0);
  if (scherm === 'start') tekenStart();
  if (scherm === 'start') kijkNaarNieuweLijst();
  if (scherm === 'lijst') tekenLijst();
  if (scherm === 'menu') tekenMenu();
  if (scherm === 'lijst' || scherm === 'menu') bewaakTerug();
  herlaadAlsRustig();
  if (scherm === 'naam') {
    $('naam').value = staat.naam || '';
    setTimeout(() => $('naam').focus(), 50);
  }
}

function toonMelding(tekst) {
  $('melding').textContent = tekst || '';
  $('melding').hidden = !tekst;
}

// Een mededeling met alleen een OK-knop.
const meld = (tekst) => vraag(tekst, t('ok'), null);

function vraag(tekst, ja, nee) {
  return new Promise((klaar) => {
    $('dialoog-tekst').textContent = tekst;
    $('dialoog-ja').textContent = ja;
    $('dialoog-nee').textContent = nee || '';
    $('dialoog-nee').hidden = !nee;
    $('dialoog').hidden = false;
    const sluit = (antwoord) => {
      $('dialoog').hidden = true;
      $('dialoog-ja').onclick = $('dialoog-nee').onclick = null;
      klaar(antwoord);
    };
    $('dialoog-ja').onclick = () => sluit(true);
    $('dialoog-nee').onclick = () => sluit(false);
  });
}

function regels() {
  staat.telling ||= nieuweTelling();
  return staat.telling.regels;
}

function werkTellersBij() {
  const n = String(staat.telling?.regels.length || 0);
  $('lijst-teller').textContent = n;
  $('cam-teller').textContent = n;
}

/* ---------- begin: taal, naam, uitleg ---------- */

function volgendeStap() {
  if (!staat.taal) return toon('taal');
  if (!staat.naam) return toon('naam');
  if (!staat.uitlegGezien) return toon('uitleg');
  toon('start');
}

function tekenTalen() {
  const vak = $('talen');
  vak.textContent = '';
  for (const taal of TALEN) {
    const knop = document.createElement('button');
    knop.type = 'button';
    knop.className = 'knop taal';
    knop.textContent = taal.naam;
    knop.lang = taal.code;
    knop.dir = taal.rtl ? 'rtl' : 'ltr';
    knop.onclick = () => {
      staat.taal = taal.code;
      bewaar();
      vertaal();
      volgendeStap();
    };
    vak.append(knop);
  }
}

$('naam-form').addEventListener('submit', (gebeurtenis) => {
  gebeurtenis.preventDefault();
  const naam = $('naam').value.replace(/\s+/g, ' ').trim();
  if (naam.length < 2) return $('naam').focus();
  staat.naam = naam;
  bewaar();
  $('naam').blur();
  volgendeStap();
});

$('begin').onclick = () => {
  staat.uitlegGezien = true;
  bewaar();
  toon('start');
};

/* ---------- artikellijst ---------- */

async function haalJson(url, wachtMs = 30000) {
  const stop = new AbortController();
  const klok = setTimeout(() => stop.abort(), wachtMs);
  try {
    const antwoord = await fetch(url, { signal: stop.signal, redirect: 'follow', cache: 'no-store' });
    if (!antwoord.ok) throw new Error('HTTP ' + antwoord.status);
    return await antwoord.json();
  } finally {
    clearTimeout(klok);
  }
}

// De app haalt de lijst op bij het openen. Blijft hij open staan (of komt hij terug uit de
// achtergrond), dan moet een nieuwe lijst uit Drive toch aankomen.
let lijstGekeken = 0;
function kijkNaarNieuweLijst() {
  if (!lijstGeladen || bezigMetLaden || !navigator.onLine || Date.now() - lijstGekeken < lijstKijkMs()) return;
  laadArtikelen().then(() => {
    if (schermNu === 'start') tekenZoek();
  });
}

async function laadArtikelen(forceer = false) {
  if (bezigMetLaden) return;
  bezigMetLaden = true;
  lijstGekeken = Date.now();
  laadFout = null;
  tekenLaadstatus();
  try {
    let lokaal = await opslag.dbHaal('artikelen');
    if (lokaal && !lijstGeladen) {
      artikelen.zetLijst(lokaal);
      lijstGeladen = artikelen.aantal() > 0;
      tekenLaadstatus();
    }
    if (!ONTVANGER) {
      if (!lijstGeladen) laadFout = 'niet.gekoppeld';
      return;
    }
    const status = await haalJson(`${ONTVANGER}?actie=ping`);
    const bijgewerkt = status?.artikelen?.bijgewerkt;
    if (!bijgewerkt) throw new Error('geen artikellijst');
    if (forceer || !lokaal || lokaal.bijgewerkt !== bijgewerkt) {
      const vers = await haalJson(`${ONTVANGER}?actie=artikelen`, 90000);
      if (!Array.isArray(vers?.artikelen) || !vers.artikelen.length) throw new Error('lege artikellijst');
      lokaal = { gemaakt: vers.gemaakt, bijgewerkt, artikelen: vers.artikelen };
      artikelen.zetLijst(lokaal);
      lijstGeladen = true;
      await opslag.dbZet('artikelen', lokaal);
    }
  } catch {
    // Zonder verbinding werkt de app door op de lijst die al op de telefoon staat.
    if (!lijstGeladen) laadFout = 'laden.fout';
  } finally {
    bezigMetLaden = false;
    tekenLaadstatus();
    if (schermNu === 'menu') tekenMenu();
  }
}

function tekenLaadstatus() {
  const band = $('laadstatus');
  if (lijstGeladen) {
    band.hidden = true;
  } else {
    band.hidden = false;
    $('laad-tekst').textContent = laadFout ? t(laadFout) : t('laden');
    $('laad-knop').hidden = !laadFout || laadFout === 'niet.gekoppeld';
  }
  $('scan').disabled = !lijstGeladen;
  $('intikken').disabled = !lijstGeladen;
  $('zoek').disabled = !lijstGeladen;
}

$('laad-knop').onclick = () => laadArtikelen();

/* ---------- startscherm ---------- */

function tekenStart() {
  $('kop-naam').textContent = staat.naam;
  werkTellersBij();
  tekenLaadstatus();
  tekenWachtrij();
  tekenZoek();
}

function tekenWachtrij() {
  const n = staat.wachtrij.length;
  $('wachtrij').hidden = n === 0;
  $('wachtrij-tekst').textContent = t('wachtrij', { n });
  $('wachtrij-knop').disabled = Boolean(lopendeVerzending);
}

$('menu-knop').onclick = () => toon('menu');
$('lijst-knop').onclick = () => toon('lijst');
$('scan').onclick = () => openCamera();
$('intikken').onclick = () => openBarcodeBlad();

/* ---------- zoeken op naam: voor producten die niet te scannen zijn ---------- */

function tekenZoek() {
  const waarde = $('zoek').value.trim();
  const zoekt = waarde.length > 0 && lijstGeladen;
  $('s-start').classList.toggle('zoekt', zoekt);
  $('zoek-wis').hidden = !$('zoek').value;
  $('zoek-uit').hidden = !zoekt;
  const ul = $('zoek-rijen');
  ul.textContent = '';
  if (!zoekt) return;

  const { rijen, meer } = artikelen.zoekNaam(waarde);
  for (const artikel of rijen) {
    const li = document.createElement('li');
    const knop = document.createElement('button');
    knop.type = 'button';
    knop.className = 'regel';
    const tekst = document.createElement('span');
    tekst.className = 'regel-tekst';
    const naam = document.createElement('span');
    naam.className = 'regel-naam';
    naam.dir = 'ltr';
    naam.textContent = artikel.pak?.naam || artikel.naam;
    const sub = document.createElement('span');
    sub.className = 'regel-sub';
    sub.dir = 'ltr';
    sub.textContent = [artikel.pak?.artnr || artikel.artnr, artikel.streep].filter(Boolean).join(' · ');
    tekst.append(naam, sub);
    knop.append(tekst);
    // Al geteld in deze lijst? Dan staat het aantal erbij.
    const geteld = regels().find((r) => r.sleutel === sleutelVan(artikel, ''));
    if (geteld) {
      const aantal = document.createElement('span');
      aantal.className = 'regel-aantal';
      aantal.dir = 'ltr';
      aantal.textContent = String(geteld.aantal);
      knop.append(aantal);
    }
    knop.onclick = () => {
      $('zoek').blur();
      // Zonder barcode op de regel: zo is later te zien dat het product op naam is gekozen.
      openAantal(artikel, '');
    };
    li.append(knop);
    ul.append(li);
  }
  $('zoek-melding').textContent = rijen.length === 0 ? t('zoek.niets') : meer ? t('zoek.meer') : '';
  $('zoek-melding').hidden = rijen.length > 0 && !meer;
}

$('zoek').addEventListener('input', tekenZoek);
// De zoektoets op het toetsenbord: alleen het toetsenbord weg, de resultaten staan er al.
$('zoek').addEventListener('keydown', (gebeurtenis) => {
  if (gebeurtenis.key === 'Enter') $('zoek').blur();
});
$('zoek-wis').onclick = () => {
  $('zoek').value = '';
  tekenZoek();
  $('zoek').focus();
};
$('wachtrij-knop').onclick = () => verstuurWachtrij();

/* ---------- camera ---------- */

function cameraFout(fout) {
  switch (fout?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t('camera.geblokkeerd');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return t('camera.geen');
    case 'NotReadableError':
      return t('camera.bezet');
    case 'GeenCamera':
      return t('camera.browser');
    case 'ScannerLaden':
      return t('scanner.fout');
    default:
      return t('camera.fout');
  }
}

function zetStilKlok() {
  clearTimeout(stilKlok);
  stilKlok = setTimeout(() => {
    if (scanner && $('blad').hidden) sluitCamera();
  }, CAMERA_STIL_MS);
}

async function openCamera() {
  if (!lijstGeladen || scanner) return;
  const beurt = ++cameraBeurt;
  toonMelding('');
  maakGeluidKlaar();
  $('camera').hidden = false;
  document.body.classList.add('camera-open');
  bewaakTerug();
  let nieuw;
  try {
    nieuw = await startScanner({ video: $('beeld'), kader: $('kader'), onGelezen: (r) => beurt === cameraBeurt && verwerkBarcode(r.waarde, r.soort) });
  } catch (fout) {
    if (beurt !== cameraBeurt) return;
    sluitCamera();
    toonMelding(cameraFout(fout));
    return;
  }
  if (beurt !== cameraBeurt) {
    // Tijdens het openen alweer gesloten (of opnieuw geopend): deze telt niet meer.
    nieuw.stop();
    return;
  }
  scanner = nieuw;
  $('lamp').hidden = !scanner.kanLamp;
  $('lamp').classList.remove('aan');
  $('zoom').hidden = !scanner.zoomBereik;
  if (scanner.zoomBereik) {
    const stand = Math.max(1, Math.min(2, Math.floor(scanner.zoomBereik.max)));
    await scanner.zetZoom(stand);
    $('zoom').textContent = stand + '×';
    $('zoom').dataset.stand = String(stand);
  }
  try {
    wakker = await navigator.wakeLock?.request('screen');
  } catch {
    wakker = null;
  }
  werkTellersBij();
  zetStilKlok();
}

function sluitCamera() {
  cameraBeurt++;
  clearTimeout(stilKlok);
  clearTimeout(flitsKlok);
  $('flits').hidden = true;
  scanner?.stop();
  scanner = null;
  wakker?.release?.().catch(() => {});
  wakker = null;
  $('camera').hidden = true;
  document.body.classList.remove('camera-open');
  if (schermNu === 'start') tekenStart();
  herlaadAlsRustig();
}

function flits(tekst) {
  $('flits-tekst').textContent = tekst;
  $('flits').hidden = false;
  clearTimeout(flitsKlok);
  flitsKlok = setTimeout(() => ($('flits').hidden = true), FLITS_MS);
}

$('cam-klaar').onclick = () => sluitCamera();
$('cam-lijst').onclick = () => {
  sluitCamera();
  toon('lijst');
};
$('cam-intikken').onclick = () => {
  scanner?.pauzeer();
  openBarcodeBlad();
};
$('zoom').onclick = async () => {
  if (!scanner?.zoomBereik) return;
  const hoogste = Math.max(1, Math.min(3, Math.floor(scanner.zoomBereik.max)));
  const stand = Number($('zoom').dataset.stand || 1) >= hoogste ? 1 : Number($('zoom').dataset.stand || 1) + 1;
  await scanner.zetZoom(stand);
  $('zoom').dataset.stand = String(stand);
  $('zoom').textContent = stand + '×';
};
$('lamp').onclick = async () => {
  if (!scanner) return;
  const aan = !$('lamp').classList.contains('aan');
  $('lamp').classList.toggle('aan', (await scanner.zetLamp(aan)) && aan);
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (scanner) sluitCamera();
  } else if (!haalBijAlsNodig()) {
    verstuurWachtrij();
    kijkNaarNieuweLijst();
  }
});

// Staat de app in twee tabbladen open, dan zou het oude tabblad de lijst van
// het nieuwe overschrijven. Daarom: is de lijst elders gewijzigd, dan opnieuw laden.
function haalBijAlsNodig() {
  if (!opslag.eldersGewijzigd()) return false;
  location.reload();
  return true;
}
window.addEventListener('storage', () => document.hidden || haalBijAlsNodig());
window.addEventListener('pageshow', () => haalBijAlsNodig());
window.addEventListener('focus', () => haalBijAlsNodig());

/* ---------- een barcode verwerken ---------- */

function verwerkBarcode(waarde, soort) {
  piep();
  zetStilKlok();
  const gevonden = artikelen.zoek(waarde, soort);
  if (gevonden.length > 1) return openKeuze(gevonden, waarde);
  openAantal(gevonden[0] || null, waarde);
}

function sleutelVan(artikel, barcode) {
  return artikel ? 'n' + artikel.nummer : 'b' + String(barcode).replace(/^0+/, '');
}

function openKeuze(kandidaten, barcode) {
  invoer = { modus: 'keuze' };
  $('blad-kop').classList.remove('pak');
  $('blad-kop').textContent = t('kies.titel');
  $('blad-naam').textContent = '';
  $('blad-sub').textContent = barcode;
  $('blad-tekst').textContent = '';
  const vak = $('blad-keuze');
  vak.textContent = '';
  for (const artikel of kandidaten) {
    const knop = document.createElement('button');
    knop.type = 'button';
    knop.className = 'keuze-knop';
    knop.dir = 'ltr';
    knop.textContent = artikel.pak?.naam || artikel.naam;
    knop.onclick = () => openAantal(artikel, barcode);
    vak.append(knop);
  }
  vak.hidden = false;
  $('blad-invoer').hidden = true;
  $('blad').hidden = false;
}

// Het cijferblad voor een aantal. artikel = null betekent: onbekende barcode.
function openAantal(artikel, barcode, wijzig = null) {
  const sleutel = wijzig ? wijzig.sleutel : sleutelVan(artikel, barcode);
  const bestaand = regels().find((r) => r.sleutel === sleutel) || null;
  // Een tray of doos: `pak.per` = tel verpakkingen van dit artikel; `pak.keer` = elke verpakking
  // telt als zoveel stuks van het artikel (een doos brood = 9 zakjes).
  const pak = wijzig ? null : artikel?.pak || null;
  invoer = { modus: wijzig ? 'wijzig' : 'aantal', sleutel, artikel, barcode, bestaand, cijfers: '', optellen: !wijzig, pak, keer: pak?.keer || 1 };

  const naam = wijzig ? wijzig.naam : artikel?.naam;
  $('blad-kop').textContent = wijzig ? t('wijzig.titel') : pak ? t('pak.titel') : naam ? t('aantal.titel') : t('onbekend.titel');
  $('blad-kop').classList.toggle('pak', Boolean(pak));
  $('blad-naam').textContent = pak?.naam || naam || '';
  $('blad-sub').textContent = [wijzig ? wijzig.artnr : pak?.artnr || artikel?.artnr, barcode].filter(Boolean).join(' · ');
  $('blad-tekst').textContent = !wijzig && !artikel ? t('onbekend.tekst') : pak?.per ? t('pak.heel', { n: pak.per }) : '';
  $('blad-tekst').removeAttribute('dir');
  $('blad-keuze').hidden = true;
  $('blad-invoer').hidden = false;

  $('blad-al').hidden = !bestaand;
  $('blad-al').classList.toggle('alleen-tekst', Boolean(wijzig));
  if (bestaand) $('al-tekst').textContent = t(wijzig ? 'nu.geteld' : 'al.geteld', { n: bestaand.aantal });

  const extra = $('blad-extra');
  if (wijzig) {
    extra.textContent = t('verwijderen');
    extra.hidden = false;
    extra.onclick = async () => {
      if (!(await vraag(t('verwijder.vraag'), t('verwijderen'), t('terug')))) return;
      staat.telling.regels = regels().filter((r) => r.sleutel !== sleutel);
      bewaar();
      sluitBlad();
    };
  } else if (!artikel && scanner) {
    extra.textContent = t('opnieuw');
    extra.hidden = false;
    extra.onclick = () => {
      scanner?.vergeetVorige();
      sluitBlad();
    };
  } else {
    extra.hidden = true;
  }

  $('toets-ok').textContent = t('ok');
  tekenInvoer();
  $('blad').hidden = false;
}

function openBarcodeBlad() {
  invoer = { modus: 'barcode', cijfers: '' };
  $('blad-kop').classList.remove('pak');
  $('blad-kop').textContent = t('barcode.titel');
  $('blad-naam').textContent = '';
  $('blad-sub').textContent = '';
  $('blad-tekst').textContent = '';
  $('blad-keuze').hidden = true;
  $('blad-invoer').hidden = false;
  $('blad-al').hidden = true;
  $('blad-extra').hidden = true;
  $('toets-ok').textContent = t('zoek');
  tekenInvoer();
  $('blad').hidden = false;
}

function tekenInvoer() {
  const { modus, cijfers, bestaand, optellen } = invoer;
  $('getal').textContent = cijfers;
  $('getal').classList.toggle('lang', cijfers.length > 8);
  $('toets-ok').disabled = modus === 'barcode' ? cijfers.length < 3 : cijfers === '' || (Number(cijfers) === 0 && modus !== 'wijzig');
  $('erbij').classList.toggle('gekozen', optellen);
  $('vervang').classList.toggle('gekozen', !optellen);
  const stuks = Number(cijfers) * (invoer.keer || 1);
  const toonWordt = modus === 'aantal' && bestaand && cijfers !== '';
  $('wordt').textContent = toonWordt ? t('wordt', { n: optellen ? bestaand.aantal + stuks : stuks }) : '';
  // De som in beeld: 3 × DOOS = 27 × ZAKJE. Alleen tekens en namen, dus in elke taal gelijk.
  if (invoer.pak?.keer) {
    const n = Number(cijfers) || 1;
    $('blad-tekst').dir = 'ltr';
    $('blad-tekst').textContent = `${n} × ${invoer.pak.naam} = ${n * invoer.pak.keer} × ${invoer.artikel.naam}`;
  }
}

function sluitBlad() {
  $('blad').hidden = true;
  invoer = null;
  werkTellersBij();
  if (scanner) {
    scanner.hervat();
    zetStilKlok();
  }
  if (schermNu === 'lijst') tekenLijst();
  if (schermNu === 'start') tekenStart();
  herlaadAlsRustig();
}

async function bevestigInvoer() {
  if (!invoer || $('toets-ok').disabled) return;

  if (invoer.modus === 'barcode') {
    const waarde = invoer.cijfers;
    $('blad').hidden = true;
    const gevonden = artikelen.zoek(waarde, 'handmatig');
    if (gevonden.length > 1) return openKeuze(gevonden, waarde);
    return openAantal(gevonden[0] || null, waarde);
  }

  const getikt = Number(invoer.cijfers);
  if (getikt >= VRAAG_VANAF && !(await vraag(t(invoer.pak ? 'groot.vraag.pak' : 'groot.vraag', { n: getikt }), t('ja'), t('nee')))) return;
  if (!invoer) return;
  // Een verpakking die als losse stuks telt: omrekenen.
  const n = getikt * (invoer.keer || 1);
  if (n === 0 && invoer.modus === 'wijzig' && !(await vraag(t('verwijder.vraag'), t('verwijderen'), t('terug')))) return;
  if (!invoer) return;

  const { sleutel, artikel, barcode, bestaand, optellen, modus } = invoer;
  const lijst = regels();
  let aantal = n;
  if (modus === 'wijzig') {
    if (n === 0) staat.telling.regels = lijst.filter((r) => r.sleutel !== sleutel);
    else bestaand.aantal = n;
  } else if (bestaand) {
    aantal = optellen ? bestaand.aantal + n : n;
    bestaand.aantal = aantal;
    bestaand.tijd = new Date().toISOString();
    // Laatst getelde bovenaan.
    staat.telling.regels = [bestaand, ...lijst.filter((r) => r !== bestaand)];
  } else {
    lijst.unshift({
      sleutel,
      nummer: artikel ? artikel.nummer : null,
      artnr: artikel ? artikel.artnr : '',
      naam: artikel ? artikel.naam : '',
      barcode,
      aantal: n,
      tijd: new Date().toISOString(),
    });
  }
  bewaar();
  const naam = modus === 'wijzig' ? '' : artikel ? artikel.naam : t('onbekend.titel');
  $('zoek').value = '';
  sluitBlad();
  if (scanner && naam) flits(`${aantal} × ${naam}`);
}

$('toetsen').addEventListener('click', (gebeurtenis) => {
  const toets = gebeurtenis.target.closest('button[data-c]');
  if (!toets || !invoer || invoer.modus === 'keuze') return;
  const c = toets.dataset.c;
  if (c === 'ok') return bevestigInvoer();
  const max = invoer.modus === 'barcode' ? 30 : MAX_AANTAL_CIJFERS;
  if (c === 'wis') invoer.cijfers = invoer.cijfers.slice(0, -1);
  else if (invoer.cijfers.length < max) invoer.cijfers = invoer.modus !== 'barcode' && invoer.cijfers === '0' ? c : invoer.cijfers + c;
  tekenInvoer();
});

$('erbij').onclick = () => {
  if (invoer) invoer.optellen = true;
  tekenInvoer();
};
$('vervang').onclick = () => {
  if (invoer) invoer.optellen = false;
  tekenInvoer();
};
$('blad-sluit').onclick = () => sluitBlad();

/* ---------- de lijst ---------- */

function tekenLijst() {
  const lijst = staat.telling?.regels || [];
  $('lijst-titel').textContent = `${t('lijst.titel')} (${lijst.length})`;
  $('lijst-leeg').hidden = lijst.length > 0;
  $('akkoord').disabled = lijst.length === 0;
  const ul = $('regels');
  ul.textContent = '';
  for (const regel of lijst) {
    const li = document.createElement('li');
    const knop = document.createElement('button');
    knop.type = 'button';
    knop.className = 'regel';
    const tekst = document.createElement('span');
    tekst.className = 'regel-tekst';
    const naam = document.createElement('span');
    naam.className = 'regel-naam';
    if (regel.naam) {
      naam.dir = 'ltr';
      naam.textContent = regel.naam;
    } else {
      naam.textContent = t('onbekend.titel');
      naam.classList.add('onbekend');
    }
    const sub = document.createElement('span');
    sub.className = 'regel-sub';
    sub.dir = 'ltr';
    sub.textContent = [regel.artnr, regel.barcode].filter(Boolean).join(' · ');
    tekst.append(naam, sub);
    const aantal = document.createElement('span');
    aantal.className = 'regel-aantal';
    aantal.dir = 'ltr';
    aantal.textContent = String(regel.aantal);
    knop.append(tekst, aantal);
    knop.onclick = () => openAantal(null, regel.barcode, regel);
    li.append(knop);
    ul.append(li);
  }
}

$('lijst-terug').onclick = () => toon('start');

$('akkoord').onclick = async () => {
  const n = staat.telling?.regels.length || 0;
  if (!n) return;
  if (!(await vraag(t('insturen.vraag', { n }), t('insturen'), t('terug')))) return;
  if (!staat.telling?.regels.length) return;
  const klaar = { ...staat.telling, naam: staat.naam, afgerond: new Date().toISOString() };
  staat.wachtrij.push(klaar);
  staat.telling = nieuweTelling();
  bewaar();
  laatsteKlaar = { id: klaar.id, n };
  toonKlaar('bezig', n);
  toon('klaar');
  verstuurWachtrij().then(werkKlaarBij);
};

// Na elke poging: laat zien of de zojuist ingestuurde lijst is aangekomen.
function werkKlaarBij() {
  if (schermNu !== 'klaar' || !laatsteKlaar) return;
  const wachtNog = staat.wachtrij.some((w) => w.id === laatsteKlaar.id);
  toonKlaar(wachtNog ? (lopendeVerzending ? 'bezig' : 'wacht') : 'verstuurd', laatsteKlaar.n);
}

function toonKlaar(stand, n) {
  $('klaar-teken').textContent = stand === 'verstuurd' ? '✓' : stand === 'bezig' ? '…' : '↻';
  $('klaar-teken').className = 'vink ' + stand;
  $('klaar-titel').textContent = t(stand === 'verstuurd' ? 'verstuurd.titel' : stand === 'bezig' ? 'bezig.titel' : 'wacht.titel');
  $('klaar-tekst').textContent = stand === 'verstuurd' ? t('verstuurd.tekst', { n }) : stand === 'wacht' ? t('wacht.tekst') : '';
}

$('nieuwe-lijst').onclick = () => toon('start');

/* ---------- insturen ---------- */

const vet = (v) => ({ v, vet: true });
// Voor de bestandsnaam: letters en cijfers uit elk schrift, zonder accenten en leestekens.
const veiligeNaam = (naam) => naam.normalize('NFKD').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 30) || 'naam';

function maakBericht(telling) {
  const klaar = new Date(telling.afgerond);
  const datum = datumTekst(klaar);
  const tijd = tijdTekst(klaar);
  // Met datum erbij: een regel die op een eerdere dag is geteld valt dan op.
  const om = (regel) => `${datumTekst(new Date(regel.tijd))} ${tijdTekst(new Date(regel.tijd))}`;
  const bekend = telling.regels.filter((r) => r.nummer !== null && r.nummer !== undefined);
  const onbekend = telling.regels.filter((r) => r.nummer === null || r.nummer === undefined);

  const hoofd = [
    [vet('Voorraadtelling')],
    [vet('Datum'), `${twee(klaar.getDate())}-${twee(klaar.getMonth() + 1)}-${klaar.getFullYear()}`],
    [vet('Tijd'), tijd],
    [vet('Naam'), telling.naam],
    [vet('Producten'), bekend.length],
    [vet('Onbekende barcodes'), onbekend.length],
    [],
  ];
  const xlsx = maakXlsx([
    {
      naam: 'Telling',
      breedtes: [20, 16, 20, 55, 10, 18],
      rijen: [
        ...hoofd,
        ['MPlus-nummer', 'Artikelnummer', 'Barcode', 'Omschrijving', 'Aantal', 'Geteld om'].map(vet),
        ...bekend.map((r) => [r.nummer, r.artnr, r.barcode, r.naam, r.aantal, om(r)]),
      ],
    },
    {
      naam: 'Onbekend',
      breedtes: [24, 10, 18],
      rijen: [['Barcode', 'Aantal', 'Geteld om'].map(vet), ...onbekend.map((r) => [r.barcode, r.aantal, om(r)])],
    },
  ]);

  return {
    actie: 'telling',
    id: telling.id,
    bestand: {
      naam: `telling_${datum}_${tijd.replace(':', '-')}_${veiligeNaam(telling.naam)}_${telling.id.slice(-4)}.xlsx`,
      base64: naarBase64(xlsx),
    },
    bladen: [
      {
        naam: 'Regels',
        kop: ['Datum', 'Tijd', 'Naam', 'MPlus-nummer', 'Artikelnummer', 'Barcode', 'Omschrijving', 'Aantal', 'Geteld om', 'Telling'],
        tekstkolommen: [2, 4, 5, 6, 9],
        rijen: bekend.map((r) => [datum, tijd, telling.naam, r.nummer, r.artnr, r.barcode, r.naam, r.aantal, om(r), telling.id]),
      },
      {
        naam: 'Onbekend',
        kop: ['Datum', 'Tijd', 'Naam', 'Barcode', 'Aantal', 'Geteld om', 'Telling'],
        tekstkolommen: [2, 3, 6],
        rijen: onbekend.map((r) => [datum, tijd, telling.naam, r.barcode, r.aantal, om(r), telling.id]),
      },
    ],
  };
}

async function stuur(bericht) {
  const stop = new AbortController();
  const klok = setTimeout(() => stop.abort(), STUUR_WACHT_MS);
  try {
    // text/plain: zo doet de browser geen voorafgaande controlevraag, die de ontvanger niet kent.
    const antwoord = await fetch(ONTVANGER, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bericht),
      redirect: 'follow',
      signal: stop.signal,
    });
    if (!antwoord.ok) return false;
    const uitslag = await antwoord.json();
    return uitslag?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(klok);
  }
}

// Stuurt alles wat klaarstaat, de oudste eerst. Geeft true als de wachtrij leeg is.
// Loopt er al een poging, dan wacht een tweede aanroep daarop mee.
function verstuurWachtrij() {
  if (!staat.wachtrij.length) return Promise.resolve(true);
  if (!ONTVANGER) return Promise.resolve(false);
  lopendeVerzending ||= verstuurAlles().finally(() => {
    lopendeVerzending = null;
    tekenWachtrij();
    werkKlaarBij();
    herlaadAlsRustig();
  });
  tekenWachtrij();
  return lopendeVerzending;
}

async function verstuurAlles() {
  while (staat.wachtrij.length) {
    const telling = staat.wachtrij[0];
    const bericht = maakBericht(telling);
    // Sturen veel mensen tegelijk in, dan is de ontvanger even bezet. Daarom een paar
    // keer proberen voordat de app het voor nu opgeeft.
    let gelukt = false;
    for (let poging = 1; poging <= STUUR_POGINGEN && !gelukt; poging++) {
      if (poging > 1) await new Promise((klaar) => setTimeout(klaar, STUUR_PAUZE_MS));
      if (navigator.onLine === false) break;
      gelukt = await stuur(bericht);
    }
    if (!gelukt) return false;
    staat.wachtrij = staat.wachtrij.filter((w) => w.id !== telling.id);
    staat.verzonden = [{ id: telling.id, afgerond: telling.afgerond, regels: telling.regels.length }, ...staat.verzonden].slice(0, 30);
    bewaar();
  }
  return true;
}

window.addEventListener('online', () => verstuurWachtrij());
setInterval(() => {
  if (staat.wachtrij.length && !document.hidden) verstuurWachtrij();
}, OPNIEUW_NA_MS);

/* ---------- instellingen ---------- */

function tekenMenu() {
  $('menu-taal-nu').textContent = TALEN.find((x) => x.code === staat.taal)?.naam || '';
  $('menu-naam-nu').textContent = staat.naam;
  $('menu-artikelen-nu').textContent = bezigMetLaden ? t('laden') : lijstGeladen ? t('menu.artikelen.info', { n: artikelen.aantal() }) : '';
  $('menu-verzonden').textContent = t('menu.verzonden', { n: staat.verzonden.length });
  $('menu-versie').textContent = 'v' + VERSIE;
}

$('menu-terug').onclick = () => toon('start');
$('menu-taal').onclick = () => toon('taal');
$('menu-naam').onclick = () => toon('naam');
$('menu-uitleg').onclick = () => toon('uitleg');
$('menu-artikelen').onclick = () => {
  laadArtikelen(true);
  tekenMenu();
};

/* ---------- terugknop van de telefoon ---------- */

// Zonder dit verlaat de terugknop meteen de app. Nu sluit hij eerst wat open staat.
let wachtpost = false;

function bewaakTerug() {
  if (wachtpost) return;
  wachtpost = true;
  history.pushState({ telling: true }, '');
}

function ietsOpen() {
  return !$('dialoog').hidden || !$('blad').hidden || !$('camera').hidden || schermNu === 'lijst' || schermNu === 'menu';
}

window.addEventListener('popstate', () => {
  wachtpost = false;
  if (!$('dialoog').hidden) $('dialoog-nee').click();
  else if (!$('blad').hidden) sluitBlad();
  else if (!$('camera').hidden) sluitCamera();
  else if (schermNu === 'lijst' || schermNu === 'menu') toon('start');
  if (ietsOpen()) bewaakTerug();
});

/* ---------- start ---------- */

// Staat er een nieuwe versie van de app klaar, dan laadt de pagina opnieuw op een
// moment dat er niets open staat. Wat geteld is staat al op de telefoon.
function herlaadAlsRustig() {
  if (!nieuweVersie || schermNu !== 'start' || lopendeVerzending) return;
  if (!$('camera').hidden || !$('blad').hidden || !$('dialoog').hidden) return;
  location.reload();
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadVersie = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadVersie) return; // eerste keer openen: dit ís de eerste versie
    nieuweVersie = true;
    herlaadAlsRustig();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

tekenTalen();
vertaal();
volgendeStap();
laadArtikelen().then(warmOp);
verstuurWachtrij();
$('opstart').hidden = true;
