// Zet in sw.js een versie die hoort bij de inhoud van de app-bestanden.
// Verandert een bestand, dan verandert de versie, en halen de telefoons de
// nieuwe app op. Draai dit na elke wijziging aan de app:
//
//   node tools/versie.js               zet de versie
//   node tools/versie.js --controleer  zegt alleen of de versie nog klopt
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const swPad = path.join(ROOT, 'sw.js');
const sw = fs.readFileSync(swPad, 'utf8');

const lijst = /const SCHIL = \[([\s\S]*?)\];/.exec(sw);
const nu = /const VERSIE = '([^']*)';/.exec(sw);
if (!lijst || !nu) {
  console.error('sw.js: SCHIL of VERSIE niet gevonden');
  process.exit(2);
}
const paden = [...lijst[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

const hash = crypto.createHash('sha256');
for (const pad of paden) {
  const bestand = path.join(ROOT, pad === './' ? 'index.html' : pad);
  hash.update(pad + '\n');
  hash.update(fs.readFileSync(bestand));
}
const versie = hash.digest('hex').slice(0, 10);

if (process.argv.includes('--controleer')) {
  if (nu[1] !== versie) {
    console.error(`sw.js heeft versie ${nu[1]}, de bestanden horen bij ${versie}. Draai: node tools/versie.js`);
    process.exit(1);
  }
  console.log('versie klopt:', versie);
} else if (nu[1] === versie) {
  console.log('versie ongewijzigd:', versie);
} else {
  fs.writeFileSync(swPad, sw.replace(nu[0], `const VERSIE = '${versie}';`));
  console.log('versie gezet:', versie);
}
