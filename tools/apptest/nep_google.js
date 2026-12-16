// Nagebootste Google-diensten, net genoeg om apps-script/Code.gs buiten Google
// te kunnen draaien in een test. Gedrag dat ertoe doet is nagemaakt:
//   - een cel zonder tekstopmaak maakt van "00123" het getal 123 (zoals Sheets)
//   - schrijven buiten het aantal rijen van een tabblad geeft een fout
const vm = require('vm');
const fs = require('fs');

function maakNepGoogle() {
  let teller = 0;
  const nieuwId = () => 'nep' + String(++teller).padStart(4, '0');
  const alles = new Map(); // id -> bestand, map of spreadsheet
  const storing = { appendRow: 0 }; // zoveel keer mislukt het bijschrijven van het logboek
  const eigenschappen = new Map();
  let klok = Date.parse('2027-01-01T08:00:00Z');
  const nu = () => new Date((klok += 1000));

  class Bestand {
    constructor(naam, inhoud) {
      this.id = nieuwId();
      this.naam = naam;
      this.inhoud = inhoud;
      this.bijgewerkt = nu();
      this.weg = false;
      this.map = null;
      alles.set(this.id, this);
    }
    getId() { return this.id; }
    getName() { return this.naam; }
    getUrl() { return 'https://drive.nep/' + this.id; }
    isTrashed() { return this.weg; }
    getLastUpdated() { return this.bijgewerkt; }
    getSize() { return this.inhoud.length; }
    getBlob() { return { getDataAsString: () => this.inhoud.toString('utf8') }; }
    moveTo(map) {
      if (this.map) this.map.inhoud = this.map.inhoud.filter((b) => b !== this);
      this.map = map;
      map.inhoud.push(this);
      return this;
    }
  }

  class Map_ {
    constructor(naam) {
      this.id = nieuwId();
      this.naam = naam;
      this.inhoud = [];
      this.weg = false;
      alles.set(this.id, this);
    }
    getId() { return this.id; }
    getUrl() { return 'https://drive.nep/map/' + this.id; }
    isTrashed() { return this.weg; }
    createFolder(naam) {
      const map = new Map_(naam);
      this.inhoud.push(map);
      return map;
    }
    createFile(blob) {
      return new Bestand(blob.naam, Buffer.from(blob.bytes)).moveTo(this);
    }
    getFilesByName(naam) {
      // Net als de echte Drive: ook bestanden in de prullenbak komen mee.
      const rij = this.inhoud.filter((b) => b instanceof Bestand && b.naam === naam);
      let i = 0;
      return { hasNext: () => i < rij.length, next: () => rij[i++] };
    }
  }

  class Bereik {
    constructor(blad, rij, kolom, rijen, kolommen) {
      if (rij < 1 || kolom < 1 || rijen < 1 || kolommen < 1) throw new Error('Ongeldig bereik');
      if (rij + rijen - 1 > blad.maxRijen) throw new Error('Het bereik valt buiten het tabblad (rijen)');
      if (kolom + kolommen - 1 > blad.maxKolommen) throw new Error('Het bereik valt buiten het tabblad (kolommen)');
      Object.assign(this, { blad, rij, kolom, rijen, kolommen });
    }
    setValues(waarden) {
      if (waarden.length !== this.rijen || waarden.some((w) => w.length !== this.kolommen)) throw new Error('Aantal rijen of kolommen klopt niet met het bereik');
      waarden.forEach((regel, r) => regel.forEach((waarde, k) => this.blad.zet(this.rij + r, this.kolom + k, waarde)));
      return this;
    }
    setFontWeight() { return this; }
    setNumberFormat(opmaak) {
      for (let r = 0; r < this.rijen; r++) for (let k = 0; k < this.kolommen; k++) this.blad.opmaak.set(`${this.rij + r},${this.kolom + k}`, opmaak);
      return this;
    }
    createTextFinder(tekst) {
      const zoeker = {
        heel: false,
        matchEntireCell: (aan) => ((zoeker.heel = aan), zoeker),
        findNext: () => {
          for (let r = 0; r < this.rijen; r++) for (let k = 0; k < this.kolommen; k++) {
            const cel = String(this.blad.lees(this.rij + r, this.kolom + k));
            if (zoeker.heel ? cel === tekst : cel.includes(tekst)) return new Bereik(this.blad, this.rij + r, this.kolom + k, 1, 1);
          }
          return null;
        },
      };
      return zoeker;
    }
  }

  class Blad {
    constructor(naam) {
      this.naam = naam;
      this.cellen = []; // [rij][kolom], vanaf 0
      this.opmaak = new Map();
      this.maxRijen = 1000;
      this.maxKolommen = 26;
    }
    zet(rij, kolom, waarde) {
      let w = waarde;
      // Zoals Sheets: tekst die op een getal lijkt wordt een getal, tenzij de cel tekstopmaak heeft.
      if (typeof w === 'string' && this.opmaak.get(`${rij},${kolom}`) !== '@') {
        if (w.startsWith("'")) w = w.slice(1);
        else if (/^-?\d+([.,]\d+)?$/.test(w)) w = Number(w.replace(',', '.'));
      }
      (this.cellen[rij - 1] ||= [])[kolom - 1] = w;
    }
    lees(rij, kolom) { return this.cellen[rij - 1]?.[kolom - 1] ?? ''; }
    getName() { return this.naam; }
    getRange(rij, kolom, rijen = 1, kolommen = 1) { return new Bereik(this, rij, kolom, rijen, kolommen); }
    createTextFinder(tekst) {
      const laatste = this.getLastRow();
      if (!laatste) return { matchEntireCell() { return this; }, findNext: () => null };
      this.maxRijen = Math.max(this.maxRijen, laatste);
      return new Bereik(this, 1, 1, laatste, this.maxKolommen).createTextFinder(tekst);
    }
    getLastRow() {
      for (let r = this.cellen.length; r > 0; r--) if ((this.cellen[r - 1] || []).some((c) => c !== '' && c !== undefined)) return r;
      return 0;
    }
    getMaxRows() { return this.maxRijen; }
    insertRowsAfter(na, aantal) {
      if (na !== this.maxRijen) throw new Error('nep: alleen onderaan rijen toevoegen is nagemaakt');
      this.maxRijen += aantal;
      return this;
    }
    setFrozenRows() { return this; }
    appendRow(waarden) {
      if (storing.appendRow > 0) {
        storing.appendRow--;
        throw new Error('Service Spreadsheets failed (nagebootste storing)');
      }
      const rij = this.getLastRow() + 1;
      if (rij > this.maxRijen) this.maxRijen = rij;
      waarden.forEach((waarde, k) => this.zet(rij, k + 1, waarde));
      return this;
    }
    rijen() { return this.cellen.map((regel) => Array.from(regel || [], (c) => c ?? '')); }
  }

  class Boek extends Bestand {
    constructor(naam) {
      super(naam, Buffer.alloc(0));
      this.bladen = [new Blad('Blad1')];
    }
    getSheetByName(naam) { return this.bladen.find((b) => b.naam === naam) || null; }
    insertSheet(naam) {
      const blad = new Blad(naam);
      this.bladen.push(blad);
      return blad;
    }
    getSheets() { return this.bladen; }
    deleteSheet(blad) { this.bladen = this.bladen.filter((b) => b !== blad); }
  }

  const root = new Map_('Mijn Drive');
  const diensten = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (sleutel) => eigenschappen.get(sleutel) ?? null,
        setProperty: (sleutel, waarde) => eigenschappen.set(sleutel, String(waarde)),
      }),
    },
    DriveApp: {
      createFolder: (naam) => root.createFolder(naam),
      getFolderById: (id) => {
        const map = alles.get(id);
        if (!(map instanceof Map_)) throw new Error('Map niet gevonden');
        return map;
      },
      getFileById: (id) => {
        const bestand = alles.get(id);
        if (!(bestand instanceof Bestand)) throw new Error('Bestand niet gevonden');
        return bestand;
      },
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => null,
      flush() {},
      create: (naam) => new Boek(naam).moveTo(root),
      openById: (id) => {
        const boek = alles.get(id);
        if (!(boek instanceof Boek)) throw new Error('Spreadsheet niet gevonden');
        return boek;
      },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (tekst) => ({ tekst, soort: 'text/plain', setMimeType(soort) { this.soort = soort; return this; } }),
    },
    Utilities: {
      base64Decode: (tekst) => Array.from(Buffer.from(tekst, 'base64')),
      newBlob: (bytes, soort, naam) => ({ bytes, soort, naam }),
    },
    Logger: { log() {} },
  };

  return { diensten, root, Bestand, storing, vindMap: (naam, waar = root) => waar.inhoud.find((x) => x instanceof Map_ && x.naam === naam) || null, vindBoek: (naam, waar) => waar.inhoud.find((x) => x instanceof Boek && x.naam === naam) || null };
}

// Laadt Code.gs en geeft de functies eruit terug, draaiend tegen de nagebootste diensten.
function laadScript(pad, diensten) {
  const context = vm.createContext({ ...diensten, console });
  vm.runInContext(fs.readFileSync(pad, 'utf8'), context, { filename: pad });
  return context;
}

module.exports = { maakNepGoogle, laadScript };
