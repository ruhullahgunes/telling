// De artikellijst en het opzoeken van een gescande barcode.
//
// Formaat van de lijst (zie tools/artikellijst/maak_lijst.py):
//   { artikelen: [[nummer, artikelnummer, omschrijving, [barcode, ...]], ...] }

let lijst = [];
let perBarcode = new Map();

// Vergelijken gaat zonder voorloopnullen: dezelfde streepjescode wordt soms
// met en soms zonder nul ervoor opgeslagen of gelezen.
const kaal = (barcode) => String(barcode).replace(/^0+/, '');

export function zetLijst(data) {
  lijst = Array.isArray(data?.artikelen) ? data.artikelen : [];
  perBarcode = new Map();
  lijst.forEach((artikel, i) => {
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
      return gevonden.map((i) => ({ nummer: lijst[i][0], artnr: lijst[i][1], naam: lijst[i][2] }));
    }
  }
  return [];
}
