// Maakt een Excel-bestand (.xlsx) zonder bibliotheek.
//
// Een xlsx is een zip met een handvol XML-bestanden. Voor een tellijst is
// alleen tekst, getallen, vette koppen en kolombreedtes nodig; dat past hier.

const tekst = new TextEncoder();

let crcTabel = null;
function crc32(bytes) {
  if (!crcTabel) {
    crcTabel = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTabel[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTabel[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Zip zonder compressie ("stored"): eenvoudig en voor zulke kleine bestanden ruim voldoende.
function zip(bestanden) {
  const delen = [];
  const centraal = [];
  let positie = 0;
  for (const { naam, data } of bestanden) {
    const naamBytes = tekst.encode(naam);
    const crc = crc32(data);
    const kop = new DataView(new ArrayBuffer(30));
    kop.setUint32(0, 0x04034b50, true);
    kop.setUint16(4, 20, true); // versie
    kop.setUint16(6, 0x0800, true); // namen in UTF-8
    kop.setUint16(8, 0, true); // geen compressie
    kop.setUint16(10, 0, true); // tijd
    kop.setUint16(12, 0x21, true); // datum 1-1-1980
    kop.setUint32(14, crc, true);
    kop.setUint32(18, data.length, true);
    kop.setUint32(22, data.length, true);
    kop.setUint16(26, naamBytes.length, true);
    kop.setUint16(28, 0, true);
    delen.push(new Uint8Array(kop.buffer), naamBytes, data);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, 0, true);
    c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, naamBytes.length, true);
    c.setUint32(42, positie, true);
    centraal.push(new Uint8Array(c.buffer), naamBytes);
    positie += 30 + naamBytes.length + data.length;
  }
  const centraalLengte = centraal.reduce((n, d) => n + d.length, 0);
  const eind = new DataView(new ArrayBuffer(22));
  eind.setUint32(0, 0x06054b50, true);
  eind.setUint16(8, bestanden.length, true);
  eind.setUint16(10, bestanden.length, true);
  eind.setUint32(12, centraalLengte, true);
  eind.setUint32(16, positie, true);

  const alles = [...delen, ...centraal, new Uint8Array(eind.buffer)];
  const uit = new Uint8Array(alles.reduce((n, d) => n + d.length, 0));
  let p = 0;
  for (const d of alles) {
    uit.set(d, p);
    p += d.length;
  }
  return uit;
}

function xml(waarde) {
  return String(waarde)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function kolomLetter(i) {
  let naam = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) naam = String.fromCharCode(65 + ((n - 1) % 26)) + naam;
  return naam;
}

// Een cel is een getal, een tekst, of { v, vet: true } voor een vette cel.
function bladXml({ rijen, breedtes = [] }) {
  const kolommen = breedtes.length
    ? '<cols>' + breedtes.map((b, i) => `<col min="${i + 1}" max="${i + 1}" width="${b}" customWidth="1"/>`).join('') + '</cols>'
    : '';
  const rijXml = rijen
    .map((rij, r) => {
      const cellen = rij
        .map((cel, k) => {
          const vet = cel !== null && typeof cel === 'object' && cel.vet;
          const v = cel !== null && typeof cel === 'object' ? cel.v : cel;
          if (v === null || v === undefined || v === '') return '';
          const ref = kolomLetter(k) + (r + 1);
          const stijl = vet ? ' s="1"' : '';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${stijl}><v>${v}</v></c>`;
          return `<c r="${ref}"${stijl} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cellen}</row>`;
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    kolommen +
    `<sheetData>${rijXml}</sheetData></worksheet>`
  );
}

// bladen: [{ naam, rijen: [[cel, ...], ...], breedtes: [getal, ...] }]
export function maakXlsx(bladen) {
  const namen = bladen.map((b) => xml(b.naam.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31)));
  const bestanden = [
    {
      naam: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        bladen
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join('') +
        '</Types>',
    },
    {
      naam: '_rels/.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      naam: 'xl/workbook.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
        namen.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    },
    {
      naam: 'xl/_rels/workbook.xml.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        bladen
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join('') +
        `<Relationship Id="rId${bladen.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    },
    {
      naam: 'xl/styles.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>',
    },
    ...bladen.map((b, i) => ({ naam: `xl/worksheets/sheet${i + 1}.xml`, data: bladXml(b) })),
  ];
  return zip(bestanden.map((b) => ({ naam: b.naam, data: tekst.encode(b.data) })));
}

export function naarBase64(bytes) {
  let binair = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binair += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binair);
}
