// Test de scanpagina in een echte browser met een nagebootste camera.
// Gebruik: node test_scan.js   (vereist Playwright met Chromium en Python met Pillow)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const POORT = 8765;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };

const server = http.createServer((req, res) => {
  const bestand = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!bestand.startsWith(ROOT) || !fs.existsSync(bestand) || fs.statSync(bestand).isDirectory()) {
    res.writeHead(404);
    return res.end('404');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(bestand)] || 'application/octet-stream' });
  fs.createReadStream(bestand).pipe(res);
});

function video(soort, code, naam, module, vaag) {
  const uit = path.join(__dirname, naam);
  execFileSync('python3', [path.join(__dirname, 'maak_video.py'), soort, code, uit, String(module), String(vaag)]);
  return uit;
}

async function proef(naam, bestand, viewport, verwacht, opties = {}) {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${bestand}`],
  });
  const context = await browser.newContext({ viewport, permissions: ['camera'] });
  const page = await context.newPage();
  const fouten = [];
  const extern = [];
  page.on('console', (m) => m.type() === 'error' && fouten.push(m.text()));
  page.on('pageerror', (e) => fouten.push(e.message));
  page.on('request', (r) => !r.url().startsWith(`http://localhost:${POORT}`) && extern.push(r.url()));

  await page.goto(`http://localhost:${POORT}/scantest.html`);
  await page.click('#scan');
  let gelezen = null;
  try {
    await page.waitForSelector('#uitslag:not([hidden])', { timeout: verwacht === null ? 4000 : 12000 });
    gelezen = await page.textContent('#uitslag-code');
  } catch {
    // niets gelezen
  }
  // De camera blijft open. Dezelfde barcode ligt nog in beeld en mag niet
  // meteen nog eens geteld worden, pas na een paar seconden.
  let herhaling = true;
  if (opties.herhaling) {
    await page.waitForTimeout(3000);
    const na3 = Number(await page.textContent('#teller'));
    await page.waitForTimeout(4500);
    const na7 = Number(await page.textContent('#teller'));
    herhaling = na3 === 1 && na7 === 2;
    console.log(`     zelfde barcode in beeld: na 3 s ${na3}x geteld, na 7,5 s ${na7}x`);
  }
  await browser.close();

  const goed = gelezen === verwacht && herhaling && fouten.length === 0 && extern.length === 0;
  console.log(`${goed ? 'OK  ' : 'FOUT'} ${naam}: gelezen=${gelezen}, verwacht=${verwacht}, fouten=${fouten.length}, externe verzoeken=${extern.length}`);
  if (!goed) console.log('    ', fouten.concat(extern).slice(0, 5));
  return goed;
}

(async () => {
  await new Promise((klaar) => server.listen(POORT, klaar));
  const liggend = { width: 844, height: 390 };
  const staand = { width: 390, height: 844 };
  const uitslagen = [
    await proef('EAN-13', video('ean13', '8690576029004', 'ean13.mjpeg', 4, 0.6), liggend, '8690576029004', { herhaling: true }),
    await proef('EAN-8', video('ean8', '90453533', 'ean8.mjpeg', 5, 0.6), liggend, '90453533'),
    await proef('ITF-14 (doos)', video('itf', '18690576029001', 'itf.mjpeg', 3, 0.5), liggend, '18690576029001'),
    await proef('EAN-13 klein, telefoon staand', video('ean13', '8690576029004', 'klein.mjpeg', 2, 0.9), staand, '8690576029004'),
    await proef('ITF-14 klein, telefoon staand', video('itf', '18690576029001', 'itf_klein.mjpeg', 2, 0.5), staand, '18690576029001'),
    await proef('EAN-13 met fout controlecijfer wordt geweigerd', video('ean13', '8690576029005', 'fout.mjpeg', 4, 0.6), liggend, null),
  ];
  server.close();
  const allesGoed = uitslagen.every(Boolean);
  console.log(allesGoed ? 'ALLES OK' : 'NIET ALLES OK');
  process.exit(allesGoed ? 0 : 1);
})();
