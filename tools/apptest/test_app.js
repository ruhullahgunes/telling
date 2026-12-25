// Test de hele app in een echte browser: taal, naam, uitleg, scannen met een
// nagebootste camera, aantallen, de lijst, insturen, en wat er daarna in
// "Google" staat. Het echte script (apps-script/Code.gs) draait daarbij tegen
// nagebootste Google-diensten.
//
// Gebruik: node test_app.js [map-voor-schermafbeeldingen]
// Vereist Playwright met Chromium, en Python met Pillow en openpyxl.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { maakNepGoogle, laadScript } = require('./nep_google.js');

const ROOT = path.resolve(__dirname, '../..');
const APP = 8765;
const GOOGLE = 8766;
const ONTVANGER = `http://localhost:${GOOGLE}/macros/s/TEST/exec`;
// De app staat straks niet in de hoofdmap van de site maar in een submap. Hier ook, zodat
// een verwijzing die alleen in de hoofdmap werkt in de test al misgaat.
const SUBMAP = '/telling';
const ADRES = `http://localhost:${APP}${SUBMAP}/`;
const BEELDEN = process.argv[2] || null;
const WERKMAP = fs.mkdtempSync(path.join(os.tmpdir(), 'apptest-'));

const BEKEND = '8690576029004'; // staat in de testlijst
const VREEMD = '4006381333931'; // geldige streepjescode die niet in de lijst staat

// Verzonnen artikelen, alleen voor deze test.
const ARTIKELEN = {
  gemaakt: '2027-01-01 08:00',
  kolommen: ['nummer', 'artnr', 'omschrijving', 'barcodes'],
  artikelen: [
    [1001, 'A-1001', 'TESTPRODUCT THEE 100G', [BEKEND]],
    [1002, 'A-1002', 'TESTPRODUCT RIJST 1KG', ['5012345678900']],
    [1003, 'A-1003', 'TESTPRODUCT COLA BLIK', ['5449000000996']],
    [1004, 'A-1004', 'TESTPRODUCT COLA TRAY 24X', ['5449000000996']],
    [1005, '00045', 'TESTDOOS ÇAY 12X500G', ['18690576029001']],
    [1006, 'AGF-06', 'KIST LENTE UI 14ST', []],
    [1007, 'AGF-07', 'MAÏS LOS', []],
    [1008, 'AGF-08', 'KIST RODE UI 10KG', []],
    [1009, 'P-09', 'PROEFTRAY FRIS 24X250ML', ['111222333'], { per: 24 }],
    [1010, 'P-10', 'PROEFDOOS BROOD 45X120G', ['444555666'], { als: 1011, keer: 9 }],
    [1011, 'P-11', 'PROEFBROOD 5X120G', ['777888999']],
  ],
};

/* ---------- uitslagen bijhouden ---------- */

const uitslagen = [];
function controleer(naam, goed, detail = '') {
  uitslagen.push(Boolean(goed));
  console.log(`${goed ? 'OK  ' : 'FOUT'} ${naam}${goed || detail === '' ? '' : ' — ' + detail}`);
}
const gelijk = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- de app serveren ---------- */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const verbindingen = new Set();
const site = { nieuweVersie: false }; // true: doen alsof er een nieuwe versie van de app op de site staat
const appServer = http.createServer((req, res) => {
  let pad = decodeURIComponent(req.url.split('?')[0]);
  if (pad.endsWith('/')) pad += 'index.html';
  const bestand = path.join(ROOT, pad.slice(SUBMAP.length));
  if (!pad.startsWith(SUBMAP + '/') || !bestand.startsWith(ROOT) || !fs.existsSync(bestand) || fs.statSync(bestand).isDirectory()) {
    res.writeHead(404);
    return res.end('404');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(bestand)] || 'application/octet-stream' });
  if (site.nieuweVersie && pad === SUBMAP + '/sw.js') {
    return res.end(fs.readFileSync(bestand, 'utf8').replace(/const VERSIE = '[^']*';/, "const VERSIE = 'proef-nieuw';"));
  }
  if (site.nieuweVersie && pad === SUBMAP + '/js/config.js') {
    return res.end(fs.readFileSync(bestand, 'utf8').replace(/export const VERSIE = '[^']*';/, "export const VERSIE = '99.9';"));
  }
  fs.createReadStream(bestand).pipe(res);
});
appServer.on('connection', (s) => {
  verbindingen.add(s);
  s.on('close', () => verbindingen.delete(s));
});

/* ---------- "Google": het echte script op nagebootste diensten ---------- */

const nep = maakNepGoogle();
const script = laadScript(path.join(ROOT, 'apps-script/Code.gs'), nep.diensten);
const google = { stand: 'aan', posts: [], opties: 0, antwoorden: new Map(), nr: 0 };
// 'aan'  : werkt gewoon
// 'uit'  : geen verbinding
// 'doof' : de telling komt aan en wordt verwerkt, maar het antwoord gaat verloren

const googleServer = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${GOOGLE}`);
  const cors = { 'access-control-allow-origin': '*' };
  if (google.stand === 'uit') return req.socket.destroy();
  if (req.method === 'OPTIONS') {
    // Het echte script kent dit verzoek niet. De app mag het dus nooit nodig hebben.
    google.opties++;
    res.writeHead(405);
    return res.end();
  }
  if (url.pathname === '/echo') {
    const uit = google.antwoorden.get(url.searchParams.get('nr'));
    res.writeHead(200, { ...cors, 'content-type': uit.soort + '; charset=utf-8' });
    return res.end(uit.tekst);
  }
  if (url.pathname !== '/macros/s/TEST/exec') {
    res.writeHead(404);
    return res.end();
  }
  const stukken = [];
  req.on('data', (s) => stukken.push(s));
  req.on('end', () => {
    let uit;
    if (req.method === 'POST') {
      const inhoud = Buffer.concat(stukken).toString('utf8');
      google.posts.push({ soort: req.headers['content-type'], inhoud });
      uit = script.doPost({ postData: { contents: inhoud } });
      if (google.stand === 'doof') return req.socket.destroy();
    } else {
      uit = script.doGet({ parameter: Object.fromEntries(url.searchParams) });
    }
    // Net als Google: eerst doorverwijzen, het antwoord staat op een ander adres.
    const nr = String(++google.nr);
    google.antwoorden.set(nr, uit);
    res.writeHead(302, { ...cors, location: `http://localhost:${GOOGLE}/echo?nr=${nr}` });
    res.end();
  });
});

/* ---------- hulpjes voor de browser ---------- */

let pagina;
const zichtbaar = (id) => pagina.locator(id).isVisible();
const tekst = async (id) => ((await pagina.textContent(id)) || '').trim();
const wacht = (ms) => pagina.waitForTimeout(ms);
async function tik(cijfers) {
  for (const c of String(cijfers)) await pagina.click(`#toetsen [data-c="${c}"]`);
}
async function foto(naam) {
  if (!BEELDEN) return;
  fs.mkdirSync(BEELDEN, { recursive: true });
  await pagina.screenshot({ path: path.join(BEELDEN, naam + '.png') });
}
async function tikBarcodeIn(code) {
  await pagina.click((await zichtbaar('#camera')) ? '#cam-intikken' : '#intikken');
  await pagina.waitForSelector('#blad:not([hidden])');
  await tik(code);
  await pagina.click('#toets-ok');
}
const staat = () => pagina.evaluate(() => JSON.parse(localStorage.getItem('telling.v1')));
const regelsNu = async () => ((await staat()).telling?.regels || []).map((r) => [r.nummer, r.barcode, r.aantal]);

/* ---------- de test ---------- */

async function test() {
  // De versie in sw.js moet bij de bestanden horen, anders halen telefoons een wijziging niet op.
  let versieKlopt = true;
  try {
    execFileSync('node', [path.join(ROOT, 'tools/versie.js'), '--controleer'], { stdio: 'pipe' });
  } catch {
    versieKlopt = false;
  }
  controleer('de versie in sw.js hoort bij de bestanden (anders: node tools/versie.js)', versieKlopt);

  // Eenmalig instellen, zoals de beheerder dat doet: installeer uitvoeren en de artikellijst in de map zetten.
  script.installeer();
  script.installeer(); // nog een keer mag geen kwaad
  const map = nep.vindMap('Voorraadtelling app');
  controleer('installeer maakt de map, de submap en de spreadsheet (ook bij twee keer uitvoeren maar één)',
    map && nep.root.inhoud.length === 1 && map.inhoud.length === 2 && nep.vindMap('Tellingen', map) && nep.vindBoek('Alle tellingen', map));
  controleer('status zonder artikellijst zegt dat hij ontbreekt', JSON.parse(script.doGet({ parameter: {} }).tekst).artikelen === null);
  new nep.Bestand('artikelen.json', Buffer.from(JSON.stringify(ARTIKELEN))).moveTo(map);

  const video = path.join(WERKMAP, 'reeks.mjpeg');
  execFileSync('python3', [path.join(ROOT, 'tools/scantest/maak_video.py'), 'reeks', video, `ean13:${BEKEND}:90:2`, 'leeg::45', `ean13:${VREEMD}:90:2`, 'leeg::45']);

  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
  });
  // Schermafbeeldingen zijn om te bekijken: dan scherp (dubbele dichtheid).
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: BEELDEN ? 2 : 1, permissions: ['camera'] });
  await context.addInitScript((adres) => localStorage.setItem('ontvanger', adres), ONTVANGER);
  pagina = await context.newPage();
  const fouten = [];
  const extern = [];
  let stilleFouten = false; // tijdens "geen verbinding" horen mislukte verzoeken erbij
  pagina.on('console', (m) => m.type() === 'error' && !stilleFouten && fouten.push(m.text()));
  pagina.on('pageerror', (e) => fouten.push(e.message));
  pagina.on('request', (r) => !/^http:\/\/localhost:(8765|8766)\//.test(r.url()) && !r.url().startsWith('blob:') && !r.url().startsWith('data:') && extern.push(r.url()));

  await pagina.goto(ADRES);

  // 1. Taal
  await pagina.waitForSelector('#s-taal:not([hidden])');
  const talen = await pagina.locator('#talen button').allTextContents();
  controleer('eerst de taalkeuze, met vijf talen', gelijk(talen, ['Nederlands', 'English', 'Türkçe', 'العربية', 'فارسی']), talen.join());
  await foto('01-taal');
  await pagina.click('#talen button:has-text("العربية")');
  controleer('Arabisch draait het scherm naar rechts-naar-links', (await pagina.evaluate(() => document.documentElement.dir)) === 'rtl');

  // 2. Naam
  await pagina.waitForSelector('#s-naam:not([hidden])');
  await foto('02-naam-ar');
  await pagina.click('#naam-form button[type=submit]');
  controleer('zonder naam kom je niet verder', await zichtbaar('#s-naam'));
  await pagina.fill('#naam', '  Test   Teller ');
  await pagina.click('#naam-form button[type=submit]');

  // 3. Uitleg
  await pagina.waitForSelector('#s-uitleg:not([hidden])');
  controleer('na de naam komt de uitleg met vier stappen', (await pagina.locator('.stappen li').count()) === 4);
  await foto('03-uitleg-ar');
  await pagina.click('#begin');

  // 4. Start
  await pagina.waitForSelector('#s-start:not([hidden])');
  await pagina.waitForSelector('#scan:not([disabled])', { timeout: 15000 });
  controleer('de artikellijst is opgehaald en de scanknop is te gebruiken', (await tekst('#kop-naam')) === 'Test Teller');
  await foto('04-start-ar');

  // Cijferblad in het Arabisch: cijfers blijven 1-9 en staan links-naar-rechts.
  await tikBarcodeIn('5012345678900');
  await pagina.waitForSelector('#blad-naam:has-text("RIJST")');
  await tik('25');
  const toetsen = (await pagina.locator('#toetsen button[data-c]').allTextContents()).map((x) => x.trim()).slice(0, 9).join('');
  controleer('cijfertoetsen zijn 1 t/m 9 in elke taal', toetsen === '123456789' && (await tekst('#getal')) === '25');
  await foto('05-aantal-ar');
  await pagina.click('#blad-sluit');
  controleer('annuleren voegt niets toe', (await regelsNu()).length === 0);

  // Taal wisselen via instellingen
  await pagina.click('#menu-knop');
  await pagina.waitForSelector('#s-menu:not([hidden])');
  controleer('instellingen tonen het aantal producten', (await tekst('#menu-artikelen-nu')).includes('11'));
  await foto('06-menu-ar');
  await pagina.click('#menu-taal');
  await pagina.click('#talen button:has-text("Nederlands")');
  await pagina.waitForSelector('#s-start:not([hidden])');
  controleer('terug naar Nederlands, de naam is bewaard', (await pagina.evaluate(() => document.documentElement.dir)) === 'ltr' && (await tekst('#scan')) === 'Scannen' && (await tekst('#kop-naam')) === 'Test Teller');
  await foto('07-start-nl');

  // 5. Barcode intikken die bij twee producten hoort: eerst kiezen
  await tikBarcodeIn('5449000000996');
  await pagina.waitForSelector('#blad-keuze:not([hidden])');
  const keuzes = await pagina.locator('#blad-keuze button').allTextContents();
  controleer('een barcode van twee producten vraagt welke het is', keuzes.length === 2, keuzes.join(' | '));
  await foto('08-keuze');
  await pagina.click('#blad-keuze button:has-text("TRAY")');
  controleer('OK kan niet zonder aantal', await pagina.locator('#toets-ok').isDisabled());
  await tik('0');
  controleer('nul stuks kan niet worden toegevoegd', await pagina.locator('#toets-ok').isDisabled());
  await tik('7');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('gekozen product staat met 7 in de lijst', gelijk(await regelsNu(), [[1004, '5449000000996', 7]]), JSON.stringify(await regelsNu()));

  // 6. Scannen met de camera. De nep-camera laat om de beurt een bekende en een onbekende barcode zien.
  await pagina.click('#scan');
  await pagina.waitForSelector('#camera:not([hidden])');
  const gedaan = { bekend: 0, vreemd: 0 };
  let cameraFoto = false;
  for (let ronde = 0; ronde < 14 && (gedaan.bekend < 2 || gedaan.vreemd < 2); ronde++) {
    await pagina.waitForSelector('#blad:not([hidden])', { timeout: 20000 });
    const onder = await tekst('#blad-sub');
    if (onder.includes(BEKEND)) {
      if (gedaan.bekend === 0) {
        controleer('bekende barcode: productnaam en artikelnummer in beeld', (await tekst('#blad-naam')) === 'TESTPRODUCT THEE 100G' && onder.includes('A-1001') && (await tekst('#blad-kop')) === 'Hoeveel stuks?');
        await tik('12');
        if (!cameraFoto) await foto('09-camera-aantal');
        cameraFoto = true;
        await pagina.click('#toets-ok');
        await pagina.waitForSelector('#flits:not([hidden])');
        controleer('na OK gaat de camera verder en toont kort wat er geteld is', (await tekst('#flits-tekst')) === '12 × TESTPRODUCT THEE 100G' && !(await zichtbaar('#blad')));
        await foto('10-camera-flits');
      } else if (gedaan.bekend === 1) {
        controleer('zelfde product nog eens: toont wat al geteld is', (await tekst('#al-tekst')) === 'Al geteld: 12');
        await tik('5');
        controleer('standaard optellen: 12 + 5 wordt 17', (await tekst('#wordt')) === 'Wordt: 17');
        await foto('11-al-geteld');
        await pagina.click('#toets-ok');
      } else {
        await pagina.click('#blad-sluit');
      }
      gedaan.bekend++;
    } else if (onder.includes(VREEMD)) {
      if (gedaan.vreemd === 0) {
        controleer('onbekende barcode: melding, en toch een aantal kunnen invullen', (await tekst('#blad-kop')) === 'Onbekend product' && (await tekst('#blad-tekst')).includes('niet in de lijst') && (await zichtbaar('#blad-extra')));
        await foto('12-onbekend');
        await tik('3');
        await pagina.click('#toets-ok');
      } else if (gedaan.vreemd === 1) {
        await pagina.click('#vervang');
        await tik('4');
        controleer('vervangen: 3 wordt 4', (await tekst('#al-tekst')) === 'Al geteld: 3' && (await tekst('#wordt')) === 'Wordt: 4');
        await pagina.click('#toets-ok');
      } else {
        await pagina.click('#blad-sluit');
      }
      gedaan.vreemd++;
    } else {
      controleer('onverwachte barcode gelezen', false, onder);
      await pagina.click('#blad-sluit');
    }
    await pagina.waitForSelector('#blad', { state: 'hidden' });
  }
  controleer('camera las de bekende en de onbekende barcode elk twee keer', gedaan.bekend >= 2 && gedaan.vreemd >= 2, JSON.stringify(gedaan));
  controleer('teller op de camera klopt', (await tekst('#cam-teller')) === '3');

  // Terugknop van de telefoon sluit de camera en blijft in de app
  await pagina.evaluate(() => history.back());
  await pagina.waitForSelector('#camera', { state: 'hidden' });
  controleer('terugknop sluit de camera, de app blijft open', (await zichtbaar('#s-start')) && pagina.url() === ADRES);

  // 7. Groot aantal: eerst navragen
  await tikBarcodeIn('18690576029001');
  await pagina.waitForSelector('#blad-naam:has-text("TESTDOOS")');
  await tik('1500');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#dialoog:not([hidden])');
  controleer('bij 1500 stuks vraagt de app of het klopt', (await tekst('#dialoog-tekst')) === 'Klopt 1500 stuks?');
  await foto('13-groot-aantal');
  await pagina.click('#dialoog-nee');
  await pagina.click('#toetsen [data-c="wis"]');
  await pagina.click('#toetsen [data-c="wis"]');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });

  // Onbekende barcode met voorloopnullen, en eentje om weer weg te halen
  await tikBarcodeIn('00123');
  await pagina.waitForSelector('#blad-kop:has-text("Onbekend product")');
  await tik('2');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  await tikBarcodeIn('999');
  await tik('1');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });

  // 8. De lijst nakijken, een aantal wijzigen, een regel weghalen
  await pagina.click('#lijst-knop');
  await pagina.waitForSelector('#s-lijst:not([hidden])');
  controleer('de lijst toont zes regels, de laatste bovenaan', (await pagina.locator('#regels li').count()) === 6 && (await tekst('#lijst-titel')) === 'Mijn lijst (6)' && (await pagina.locator('#regels li').first().textContent()).includes('999'));
  await foto('14-lijst');
  await pagina.click('#regels li:has-text("TRAY") button');
  await pagina.waitForSelector('#blad:not([hidden])');
  controleer('regel aantikken: aantal wijzigen, met het huidige aantal erbij', (await tekst('#blad-kop')) === 'Aantal wijzigen' && (await tekst('#al-tekst')) === 'Nu geteld: 7' && !(await zichtbaar('#erbij')));
  await foto('15-wijzigen');
  await tik('9');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  await pagina.click('#regels li:has-text("999") button');
  await pagina.click('#blad-extra');
  await pagina.waitForSelector('#dialoog:not([hidden])');
  await pagina.click('#dialoog-ja');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  const verwacht = [
    [null, '00123', 2],
    [1005, '18690576029001', 15],
    [null, VREEMD, 4],
    [1001, BEKEND, 17],
    [1004, '5449000000996', 9],
  ];
  controleer('lijst klopt na wijzigen en weghalen', gelijk(await regelsNu(), verwacht), JSON.stringify(await regelsNu()));
  await pagina.evaluate(() => history.back());
  await pagina.waitForSelector('#s-start:not([hidden])');
  controleer('terugknop vanuit de lijst gaat naar het startscherm', true);

  // Dezelfde app in een tweede tabblad: het eerste tabblad neemt de wijziging over
  const tweede = await context.newPage();
  await tweede.goto(ADRES);
  await tweede.waitForSelector('#scan:not([disabled])');
  controleer('tweede tabblad opent met dezelfde lijst', (await tweede.textContent('#lijst-teller')).trim() === '5');
  await tweede.click('#intikken');
  for (const c of '5012345678900') await tweede.click(`#toetsen [data-c="${c}"]`);
  await tweede.click('#toets-ok');
  await tweede.waitForSelector('#blad-naam:has-text("RIJST")');
  await tweede.click('#toetsen [data-c="6"]');
  await tweede.click('#toets-ok');
  await tweede.waitForSelector('#blad', { state: 'hidden' });
  await tweede.close();
  await pagina.bringToFront();
  await pagina.waitForFunction(() => document.getElementById('lijst-teller').textContent === '6', null, { timeout: 10000 }).catch(() => {});
  controleer('eerste tabblad heeft de regel uit het tweede tabblad overgenomen', (await tekst('#lijst-teller')) === '6' && (await regelsNu()).length === 6, await tekst('#lijst-teller'));
  await pagina.click('#lijst-knop');
  await pagina.click('#regels li:has-text("RIJST") button');
  await pagina.click('#blad-extra');
  await pagina.click('#dialoog-ja');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  await pagina.click('#lijst-terug');
  controleer('en kan daarna gewoon verder (regel weer weggehaald)', gelijk(await regelsNu(), verwacht), JSON.stringify(await regelsNu()));

  // 9. Insturen zonder verbinding: de lijst blijft op de telefoon staan
  google.stand = 'uit';
  stilleFouten = true;
  await pagina.click('#lijst-knop');
  await pagina.click('#akkoord');
  await pagina.waitForSelector('#dialoog:not([hidden])');
  controleer('akkoord vraagt eerst om bevestiging', (await tekst('#dialoog-tekst')).includes('Aantal producten: 5'));
  await foto('16-akkoord');
  await pagina.click('#dialoog-ja');
  controleer('tijdens het versturen kun je al verder met een nieuwe lijst', (await zichtbaar('#nieuwe-lijst')) && (await tekst('#klaar-titel')) === 'Versturen…');
  await pagina.waitForSelector('#klaar-titel:has-text("Bewaard op deze telefoon")', { timeout: 40000 });
  controleer('zonder verbinding: de lijst wordt bewaard en er begint een nieuwe', (await staat()).wachtrij.length === 1 && (await regelsNu()).length === 0);
  await foto('17-geen-verbinding');
  await pagina.click('#nieuwe-lijst');
  controleer('startscherm meldt dat er nog een lijst verstuurd moet worden', (await zichtbaar('#wachtrij')) && (await tekst('#wachtrij-tekst')).endsWith(': 1'));
  await foto('18-wachtrij');

  // De pagina sluiten en later weer openen: de lijst staat er nog
  await pagina.reload();
  await pagina.waitForSelector('#s-start:not([hidden])');
  await pagina.waitForSelector('#scan:not([disabled])');
  controleer('na opnieuw openen: geen taal of naam meer vragen, de lijst wacht nog, scannen kan zonder verbinding', (await zichtbaar('#wachtrij')) && (await staat()).wachtrij.length === 1);

  // De telling komt aan maar het antwoord gaat verloren: later nog eens proberen mag niets dubbel geven
  google.stand = 'doof';
  await pagina.click('#wachtrij-knop');
  await pagina.waitForFunction(() => !document.getElementById('wachtrij-knop').disabled, null, { timeout: 40000 });
  // Hoe vaak precies hangt af van het moment; minstens drie keer is de telling bij Google aangekomen.
  controleer('antwoord kwijtgeraakt: de app probeert het meerdere keren en bewaart de lijst', (await staat()).wachtrij.length === 1 && google.posts.length >= 3, String(google.posts.length));
  google.stand = 'aan';
  stilleFouten = false;
  await pagina.click('#wachtrij-knop');
  await pagina.waitForSelector('#wachtrij', { state: 'hidden' });
  controleer('verbinding terug: de lijst is verstuurd en de melding verdwijnt', (await staat()).wachtrij.length === 0 && (await staat()).verzonden.length === 1);

  // 10. Tweede lijst, nu met verbinding
  await tikBarcodeIn(BEKEND);
  await pagina.waitForSelector('#blad-naam:has-text("THEE")');
  controleer('nieuwe lijst begint leeg: geen "al geteld"', !(await zichtbaar('#blad-al')));
  await tik('40');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });

  // Zoeken op naam: alleen voor producten zonder barcode
  const zoekRijen = () => pagina.locator('#zoek-rijen .regel-naam').allTextContents();
  controleer('zoekbalk staat boven de scanknop', (await pagina.getAttribute('#zoek', 'placeholder')) === 'Zoek product zonder barcode' &&
    (await pagina.locator('#zoek').boundingBox()).y < (await pagina.locator('#scan').boundingBox()).y);
  await pagina.fill('#zoek', 'ui');
  controleer('zoeken op een deel van de naam', gelijk(await zoekRijen(), ['KIST LENTE UI 14ST', 'KIST RODE UI 10KG']) && !(await zichtbaar('#scan')), (await zoekRijen()).join(' | '));
  await foto('19a-zoeken');
  await pagina.fill('#zoek', 'mais');
  controleer('zoeken gaat zonder accenten en hoofdletters', gelijk(await zoekRijen(), ['MAÏS LOS']), (await zoekRijen()).join(' | '));
  await pagina.fill('#zoek', 'agf-08');
  controleer('zoeken op artikelnummer kan ook', gelijk(await zoekRijen(), ['KIST RODE UI 10KG']), (await zoekRijen()).join(' | '));
  await pagina.fill('#zoek', 'thee');
  controleer('een product met barcode is ook te vinden, met de barcode erbij', gelijk(await zoekRijen(), ['TESTPRODUCT THEE 100G']) && (await tekst('#zoek-rijen .regel-sub')) === 'A-1001 · ' + BEKEND, await tekst('#zoek-rijen .regel-sub'));
  await pagina.fill('#zoek', 'cola ui');
  controleer('niets gevonden geeft een duidelijke melding', (await zoekRijen()).length === 0 && (await tekst('#zoek-melding')).startsWith('Niets gevonden'));
  await pagina.fill('#zoek', 'st');
  controleer('bij gelijke treffers staan producten zonder barcode bovenaan', gelijk((await zoekRijen()).slice(0, 3), ['KIST LENTE UI 14ST', 'KIST RODE UI 10KG', 'TESTDOOS ÇAY 12X500G']) && (await zoekRijen()).length === 7, (await zoekRijen()).join(' | '));
  await pagina.click('#zoek-wis');
  controleer('kruisje maakt het zoekveld leeg en de scanknop is terug', (await pagina.inputValue('#zoek')) === '' && (await zichtbaar('#scan')) && !(await zichtbaar('#zoek-uit')));
  await pagina.fill('#zoek', 'ui lente');
  await pagina.click('#zoek-rijen button');
  await pagina.waitForSelector('#blad-naam:has-text("KIST LENTE UI 14ST")');
  controleer('gekozen product opent het cijferblad met naam en artikelnummer', (await tekst('#blad-kop')) === 'Hoeveel stuks?' && (await tekst('#blad-sub')) === 'AGF-06');
  await pagina.click('#blad-sluit');
  controleer('annuleren laat de zoekresultaten staan', gelijk(await zoekRijen(), ['KIST LENTE UI 14ST']) && (await regelsNu()).length === 1);
  await pagina.click('#zoek-rijen button');
  await tik('6');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('product zonder barcode staat in de lijst; het zoekveld is weer leeg', gelijk(await regelsNu(), [[1006, '', 6], [1001, BEKEND, 40]]) && (await pagina.inputValue('#zoek')) === '' && (await zichtbaar('#scan')), JSON.stringify(await regelsNu()));
  await pagina.fill('#zoek', 'lente');
  controleer('al geteld: het aantal staat bij het zoekresultaat', (await tekst('#zoek-rijen .regel-aantal')) === '6');
  await pagina.click('#zoek-rijen button');
  await pagina.waitForSelector('#blad-al:not([hidden])');
  await tik('4');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('nog een keer hetzelfde product: erbij opgeteld', gelijk(await regelsNu(), [[1006, '', 10], [1001, BEKEND, 40]]), JSON.stringify(await regelsNu()));

  // Trays en dozen
  await tikBarcodeIn('111222333');
  await pagina.waitForSelector('#blad-naam:has-text("PROEFTRAY")');
  controleer('artikel dat alleen als verpakking bestaat: de app vraagt om verpakkingen en zegt hoeveel erin zit',
    (await tekst('#blad-kop')) === 'Hoeveel verpakkingen?' && (await tekst('#blad-tekst')).includes('1 verpakking = 24 stuks'), await tekst('#blad-tekst'));
  await foto('19b-verpakking');
  await tik('3');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('het aantal verpakkingen staat op het verpakkingsartikel', gelijk((await regelsNu())[0], [1009, '111222333', 3]), JSON.stringify(await regelsNu()));

  await tikBarcodeIn('444555666');
  await pagina.waitForSelector('#blad-naam:has-text("PROEFDOOS")');
  controleer('doos die als losse stuks telt: de som staat in beeld', (await tekst('#blad-kop')) === 'Hoeveel verpakkingen?' && (await tekst('#blad-tekst')) === '1 × PROEFDOOS BROOD 45X120G = 9 × PROEFBROOD 5X120G', await tekst('#blad-tekst'));
  await tik('2');
  controleer('de som rekent mee met wat je intikt', (await tekst('#blad-tekst')) === '2 × PROEFDOOS BROOD 45X120G = 18 × PROEFBROOD 5X120G', await tekst('#blad-tekst'));
  await foto('19c-doos');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('2 dozen staan als 18 stuks op het losse artikel', gelijk((await regelsNu())[0], [1011, '444555666', 18]), JSON.stringify(await regelsNu()));
  await tikBarcodeIn('777888999');
  await pagina.waitForSelector('#blad-al:not([hidden])');
  controleer('het losse artikel zelf vraagt gewoon om stuks en kent de 18 al', (await tekst('#blad-kop')) === 'Hoeveel stuks?' && (await tekst('#al-tekst')).includes('18') && !(await zichtbaar('#blad-tekst')));
  await tik('5');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  await pagina.fill('#zoek', 'proefdoos');
  await pagina.click('#zoek-rijen button');
  await pagina.waitForSelector('#blad-al:not([hidden])');
  await tik('1');
  controleer('nog een doos erbij via zoeken: 23 + 9 = 32', (await tekst('#wordt')).includes('32'), await tekst('#wordt'));
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('losse stuks en dozen samen op één regel', gelijk((await regelsNu()).slice(0, 2), [[1011, '444555666', 32], [1009, '111222333', 3]]), JSON.stringify(await regelsNu()));

  await pagina.click('#lijst-knop');
  controleer('in de lijst staat het product zonder barcode met alleen het artikelnummer', (await tekst('#regels li:nth-child(3) .regel-sub')) === 'AGF-06');
  await pagina.click('#akkoord');
  await pagina.click('#dialoog-ja');
  await pagina.waitForSelector('#klaar-titel:has-text("Ingestuurd")', { timeout: 15000 });
  controleer('met verbinding: meteen "Ingestuurd"', (await tekst('#klaar-tekst')).includes('Aantal producten: 4'));
  await foto('19-ingestuurd');
  await pagina.click('#nieuwe-lijst');

  // Derde lijst: Google loopt halverwege vast (bestand en regels staan er al, het logboek nog niet).
  // De app probeert het opnieuw; er mag niets dubbel komen te staan.
  await tikBarcodeIn('5012345678900');
  await pagina.waitForSelector('#blad-naam:has-text("RIJST")');
  await tik('8');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  nep.storing.appendRow = 1;
  stilleFouten = true;
  await pagina.click('#lijst-knop');
  await pagina.click('#akkoord');
  await pagina.click('#dialoog-ja');
  await pagina.waitForSelector('#klaar-titel:has-text("Ingestuurd")', { timeout: 30000 });
  stilleFouten = false;
  controleer('storing bij Google halverwege: de app probeert opnieuw en het komt goed', nep.storing.appendRow === 0 && (await staat()).wachtrij.length === 0);
  await pagina.click('#nieuwe-lijst');

  // Lukt bewaren op de telefoon niet, dan moet de teller dat meteen zien, ook met de camera open
  await pagina.evaluate(() => {
    window.echtZetten = Storage.prototype.setItem;
    Storage.prototype.setItem = function () {
      throw new Error('vol');
    };
  });
  await tikBarcodeIn(BEKEND);
  await pagina.waitForSelector('#blad-naam:has-text("THEE")');
  await tik('1');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#dialoog:not([hidden])');
  controleer('bewaren mislukt: duidelijke melding met één knop', (await tekst('#dialoog-tekst')).startsWith('De telefoon kan de lijst niet bewaren') && !(await zichtbaar('#dialoog-nee')));
  await foto('19b-bewaren-mislukt');
  await pagina.click('#dialoog-ja');
  await pagina.evaluate(() => {
    Storage.prototype.setItem = window.echtZetten;
  });
  await pagina.click('#lijst-knop');
  await pagina.click('#regels li:has-text("THEE") button');
  await tik('0');
  await pagina.click('#toets-ok');
  await pagina.waitForSelector('#dialoog:not([hidden])');
  controleer('aantal op 0 zetten vraagt of de regel weg mag', (await tekst('#dialoog-tekst')) === 'Dit product uit je lijst halen?');
  await pagina.click('#dialoog-ja');
  await pagina.waitForSelector('#blad', { state: 'hidden' });
  controleer('en haalt hem dan weg', (await regelsNu()).length === 0);
  await pagina.click('#lijst-terug');

  // 11. Wat staat er nu in "Google"?
  controleer('de app heeft Google nooit om een controlevraag (OPTIONS) gevraagd', google.opties === 0 && google.posts.every((p) => p.soort.startsWith('text/plain')));
  const tellingen = nep.vindMap('Tellingen', map).inhoud;
  controleer('drie Excel-bestanden in de map Tellingen (geen dubbele door het opnieuw proberen)',
    tellingen.length === 3 && tellingen.every((b) => /^telling_\d{4}-\d\d-\d\d_\d\d-\d\d_Test-Teller_\w{4}\.xlsx$/.test(b.naam)), tellingen.map((b) => b.naam).join());

  const boek = nep.vindBoek('Alle tellingen', map);
  const tabs = boek.getSheets().map((b) => b.naam);
  controleer('spreadsheet heeft de tabbladen Ingestuurd, Regels en Onbekend', gelijk([...tabs].sort(), ['Ingestuurd', 'Onbekend', 'Regels']), tabs.join());
  const regels = boek.getSheetByName('Regels').rijen();
  const zonderTijd = regels.slice(1).map((r) => [r[2], r[3], r[4], r[5], r[6], r[7]]);
  controleer('verzamelblad Regels: kop en acht regels van drie tellingen, niets dubbel',
    gelijk(regels[0], ['Datum', 'Tijd', 'Naam', 'MPlus-nummer', 'Artikelnummer', 'Barcode', 'Omschrijving', 'Aantal', 'Geteld om', 'Telling']) &&
    gelijk(zonderTijd, [
      ['Test Teller', 1005, '00045', '18690576029001', 'TESTDOOS ÇAY 12X500G', 15],
      ['Test Teller', 1001, 'A-1001', BEKEND, 'TESTPRODUCT THEE 100G', 17],
      ['Test Teller', 1004, 'A-1004', '5449000000996', 'TESTPRODUCT COLA TRAY 24X', 9],
      ['Test Teller', 1011, 'P-11', '444555666', 'PROEFBROOD 5X120G', 32],
      ['Test Teller', 1009, 'P-09', '111222333', 'PROEFTRAY FRIS 24X250ML', 3],
      ['Test Teller', 1006, 'AGF-06', '', 'KIST LENTE UI 14ST', 10],
      ['Test Teller', 1001, 'A-1001', BEKEND, 'TESTPRODUCT THEE 100G', 40],
      ['Test Teller', 1002, 'A-1002', '5012345678900', 'TESTPRODUCT RIJST 1KG', 8],
    ]), JSON.stringify(regels));
  controleer('datum, tijd en tellingnummer staan op elke regel', regels.slice(1).every((r) => /^\d{4}-\d\d-\d\d$/.test(r[0]) && /^\d\d:\d\d$/.test(r[1]) && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(r[8]) && /^\d{8}-\d{6}-\w{4}$/.test(r[9])), JSON.stringify(regels[1]));
  const onbekend = boek.getSheetByName('Onbekend').rijen();
  controleer('verzamelblad Onbekend: barcodes blijven tekst, ook met nullen vooraan',
    gelijk(onbekend.slice(1).map((r) => [r[2], r[3], r[4]]), [['Test Teller', '00123', 2], ['Test Teller', VREEMD, 4]]), JSON.stringify(onbekend));
  const ingestuurd = boek.getSheetByName('Ingestuurd').rijen();
  controleer('logboek Ingestuurd: drie tellingen met bestandsnaam, link en aantal regels',
    ingestuurd.length === 4 && ingestuurd[1][4] === 5 && ingestuurd[2][4] === 4 && ingestuurd[3][4] === 1 && ingestuurd.slice(1).every((r) => r[2].endsWith('.xlsx') && r[3].startsWith('https://')), JSON.stringify(ingestuurd));

  // 12. Het Excel-bestand zelf
  const xlsxPad = path.join(WERKMAP, 'eerste.xlsx');
  fs.writeFileSync(xlsxPad, tellingen[0].inhoud);
  const excel = JSON.parse(execFileSync('python3', [path.join(__dirname, 'lees_xlsx.py'), xlsxPad]).toString());
  const blad = excel.Telling;
  controleer('Excel: kop met datum, tijd en naam',
    blad[0][0] === 'Voorraadtelling' && blad[1][0] === 'Datum' && /^\d\d-\d\d-\d{4}$/.test(blad[1][1]) && blad[2][0] === 'Tijd' && /^\d\d:\d\d$/.test(blad[2][1]) &&
    gelijk(blad[3].slice(0, 2), ['Naam', 'Test Teller']) && gelijk(blad[4].slice(0, 2), ['Producten', 3]) && gelijk(blad[5].slice(0, 2), ['Onbekende barcodes', 2]), JSON.stringify(blad.slice(0, 6)));
  controleer('Excel: productregels met MPlus-nummer, artikelnummer, barcode, omschrijving en aantal',
    gelijk(blad[7], ['MPlus-nummer', 'Artikelnummer', 'Barcode', 'Omschrijving', 'Aantal', 'Geteld om']) &&
    gelijk(blad.slice(8).map((r) => r.slice(0, 5)), [
      [1005, '00045', '18690576029001', 'TESTDOOS ÇAY 12X500G', 15],
      [1001, 'A-1001', BEKEND, 'TESTPRODUCT THEE 100G', 17],
      [1004, 'A-1004', '5449000000996', 'TESTPRODUCT COLA TRAY 24X', 9],
    ]), JSON.stringify(blad.slice(7)));
  controleer('Excel: tabblad Onbekend met de onbekende barcodes',
    gelijk(excel.Onbekend[0], ['Barcode', 'Aantal', 'Geteld om']) && gelijk(excel.Onbekend.slice(1).map((r) => r.slice(0, 2)), [['00123', 2], [VREEMD, 4]]), JSON.stringify(excel.Onbekend));

  // Een nieuwe artikellijst in Drive komt ook aan op een telefoon waar de app open is blijven staan
  const lijstBestand = map.inhoud.find((b) => b.naam === 'artikelen.json');
  lijstBestand.inhoud = Buffer.from(JSON.stringify({ ...ARTIKELEN, artikelen: ARTIKELEN.artikelen.slice(0, 10) }));
  lijstBestand.bijgewerkt = new Date(lijstBestand.bijgewerkt.getTime() + 60000);
  await pagina.evaluate(() => localStorage.setItem('lijstkijk', '1'));
  await pagina.click('#menu-knop');
  await pagina.click('#menu-terug'); // terug op het startscherm: de app kijkt of er een nieuwe lijst is
  await pagina.click('#menu-knop');
  await pagina.waitForSelector('#menu-artikelen-nu:has-text("10 ")', { timeout: 10000 }).catch(() => {});
  controleer('nieuwe artikellijst komt binnen zonder de app opnieuw te openen', (await tekst('#menu-artikelen-nu')).startsWith('10 '), await tekst('#menu-artikelen-nu'));
  await pagina.click('#menu-terug');
  await pagina.fill('#zoek', 'proefbrood');
  controleer('en zoeken gebruikt meteen de nieuwe lijst', (await pagina.locator('#zoek-rijen li').count()) === 0 && (await tekst('#zoek-melding')).startsWith('Niets gevonden'));
  await pagina.click('#zoek-wis');
  await pagina.evaluate(() => localStorage.removeItem('lijstkijk'));

  // 13. Er komt een nieuwe versie van de app op de site: die neemt het in één keer over
  await pagina.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
  await pagina.reload(); // zoals op de teldag: de app was al eerder geopend
  await pagina.waitForSelector('#scan:not([disabled])');
  await pagina.click('#menu-knop');
  const oudeVersie = await tekst('#menu-versie');
  site.nieuweVersie = true;
  await pagina.evaluate(() => {
    window.nogDeOude = true;
    return navigator.serviceWorker.getRegistration().then((r) => r.update());
  });
  await wacht(3000);
  controleer('nieuwe versie staat klaar, maar de pagina wordt niet onderbroken zolang iemand ergens mee bezig is', await pagina.evaluate(() => window.nogDeOude === true));
  await pagina.click('#menu-terug');
  await pagina.waitForFunction(() => window.nogDeOude === undefined && document.getElementById('opstart')?.hidden, null, { timeout: 15000 });
  await pagina.waitForSelector('#scan:not([disabled])');
  await pagina.click('#menu-knop');
  controleer('terug op het startscherm laadt de nieuwe versie vanzelf', oudeVersie !== 'v99.9' && (await tekst('#menu-versie')) === 'v99.9', `${oudeVersie} -> ${await tekst('#menu-versie')}`);
  await pagina.click('#menu-terug');

  // 14. Geen verbinding en de site is onbereikbaar: de app opent toch
  stilleFouten = true;
  google.stand = 'uit';
  await new Promise((klaar) => {
    appServer.close(klaar);
    verbindingen.forEach((s) => s.destroy());
  });
  await pagina.reload();
  await pagina.waitForSelector('#s-start:not([hidden])');
  await pagina.waitForSelector('#scan:not([disabled])', { timeout: 15000 });
  await pagina.click('#scan');
  await pagina.waitForSelector('#blad:not([hidden])', { timeout: 20000 });
  controleer('site en Google onbereikbaar: de app opent, kent de producten en scant', (await tekst('#blad-sub')).length > 0);
  await foto('20-zonder-verbinding');

  controleer('geen fouten in de browser', fouten.length === 0, fouten.slice(0, 5).join(' | '));
  controleer('geen verzoeken naar andere adressen dan de app en de ontvanger', extern.length === 0, extern.slice(0, 5).join(' | '));
  await browser.close();
}

(async () => {
  await new Promise((klaar) => appServer.listen(APP, klaar));
  await new Promise((klaar) => googleServer.listen(GOOGLE, klaar));
  let gecrasht = null;
  try {
    await test();
  } catch (fout) {
    gecrasht = fout;
    if (pagina && BEELDEN) await foto('99-vastgelopen').catch(() => {});
  }
  googleServer.close();
  appServer.close();
  fs.rmSync(WERKMAP, { recursive: true, force: true });
  if (gecrasht) console.log('VASTGELOPEN:', gecrasht.message.split('\n').slice(0, 6).join('\n'));
  const goed = !gecrasht && uitslagen.every(Boolean);
  console.log(`${uitslagen.filter(Boolean).length} van ${uitslagen.length} controles goed`);
  console.log(goed ? 'ALLES OK' : 'NIET ALLES OK');
  process.exit(goed ? 0 : 1);
})();
