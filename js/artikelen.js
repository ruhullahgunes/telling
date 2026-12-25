// De artikellijst en het opzoeken van een gescande barcode.
//
// Formaat van de lijst (zie tools/artikellijst/maak_lijst.py):
//   { artikelen: [[nummer, artikelnummer, omschrijving, [barcode, ...], extra?], ...] }
//
// extra is er alleen bij een tray of doos die apart behandeld wordt:
//   { per: 24 }            dit artikel bestaat alleen als verpakking: tel verpakkingen
//   { als: 1234, keer: 9 } deze verpakking telt als 9 stuks van artikel 1234

let lijst = [];
let perBarcode = new Map();
let perNummer = new Map();
let opNaam = null; // voor zoeken op naam; wordt pas gemaakt als iemand zoekt

// Vergelijken gaat zonder voorloopnullen: dezelfde streepjescode wordt soms
// met en soms zonder nul ervoor opgeslagen of gelezen.
const kaal = (barcode) => String(barcode).replace(/^0+/, '');

export function zetLijst(data) {
  lijst = Array.isArray(data?.artikelen) ? data.artikelen : [];
  perBarcode = new Map();
  perNummer = new Map();
  opNaam = null;
  lijst.forEach((artikel, i) => {
    perNummer.set(artikel[0], i);
    for (const barcode of artikel[3] || []) {
      const sleutel = kaal(barcode);
      if (!sleutel) continue;
      const rij = perBarcode.get(sleutel);
      if (rij) rij.includes(i) || rij.push(i);
      else perBarcode.set(sleutel, [i]);
    }
  });
}

export const aantal = () => lijst.length;

// Het artikel waarop geteld wordt. `streep` is de eerste barcode (of ''). `pak` is er alleen
// bij een verpakking: { per } = tel verpakkingen van dit artikel zelf, { naam, artnr, keer } =
// deze verpakking telt als `keer` stuks van het artikel dat hier teruggegeven wordt.
function artikelOp(i) {
  const [nummer, artnr, naam, barcodes, extra] = lijst[i];
  const streep = (barcodes || [])[0] || '';
  if (extra && extra.keer > 1 && perNummer.has(extra.als) && extra.als !== nummer) {
    const doel = lijst[perNummer.get(extra.als)];
    return { nummer: doel[0], artnr: doel[1], naam: doel[2], streep, pak: { naam, artnr, keer: extra.keer } };
  }
  return { nummer, artnr, naam, streep, pak: extra && extra.per > 1 ? { per: extra.per } : null };
}

// UPC-E is een verkorte UPC-A; in de lijst staat de lange vorm.
function upcE(code) {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const s = code[0];
  const d = code.slice(1, 7);
  const c = code[7];
  let midden;
  if ('012'.includes(d[5])) midden = d.slice(0, 2) + d[5] + '0000' + d.slice(2, 5);
  else if (d[5] === '3') midden = d.slice(0, 3) + '00000' + d.slice(3, 5);
  else if (d[5] === '4') midden = d.slice(0, 4) + '00000' + d[4];
  else midden = d.slice(0, 5) + '0000' + d[5];
  return s + midden + c;
}

// Geeft de artikelen die bij een gelezen barcode horen (meestal 0 of 1).
export function zoek(waarde, soort) {
  const proberen = [waarde];
  if (soort === 'upc_e') proberen.push(upcE(waarde));
  // GS1-128 op dozen: (01) gevolgd door de 14 cijfers van het product.
  if (soort === 'code_128' && /^01\d{14}/.test(waarde)) proberen.push(waarde.slice(2, 16));
  for (const kandidaat of proberen) {
    if (!kandidaat) continue;
    const gevonden = perBarcode.get(kaal(kandidaat));
    if (gevonden) {
      return gevonden.map(artikelOp);
    }
  }
  return [];
}

// Voor het zoeken op naam: kleine letters, zonder accenten (MAÏS = mais, ÇAY = cay, ı = i).
const plat = (tekst) => String(tekst).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');

// Zoekt op omschrijving of artikelnummer in alle producten. Elk getypt woord moet erin
// voorkomen. Geeft hooguit `max` producten terug; `streep` is de eerste barcode (of '').
//
// Ook producten met een barcode doen mee: in MPlus staan honderden artikelen met een
// barcode die niet op de verpakking staat (zelf aangemaakt, of met een tikfout).
export function zoekNaam(tekst, max = 30) {
  const woorden = plat(tekst).split(/\s+/).filter(Boolean);
  if (!woorden.length) return { rijen: [], meer: false };
  opNaam ??= lijst
    .map((artikel, i) => ({
      artikel: artikelOp(i),
      naam: plat(artikel[2]),
      artnr: plat(artikel[1]),
    }))
    .sort((a, b) => (a.naam < b.naam ? -1 : a.naam > b.naam ? 1 : 0));
  const heel = woorden.join(' ');
  const gevonden = [];
  for (const rij of opNaam) {
    if (!woorden.every((woord) => rij.naam.includes(woord) || rij.artnr.includes(woord))) continue;
    // Bovenaan wat met de getypte tekst begint, dan waar elk woord een woord begint, dan de rest.
    // Daarbinnen eerst de producten zonder barcode: daar is zoeken voor bedoeld.
    const begin = ' ' + rij.naam;
    const rang = rij.naam.startsWith(heel) || rij.artnr === heel ? 0 : woorden.every((woord) => begin.includes(' ' + woord)) ? 2 : 4;
    gevonden.push({ rang: rang + (rij.artikel.streep ? 1 : 0), artikel: rij.artikel });
  }
  gevonden.sort((a, b) => a.rang - b.rang);
  return { rijen: gevonden.slice(0, max).map((g) => g.artikel), meer: gevonden.length > max };
}
