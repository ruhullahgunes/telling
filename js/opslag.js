// Bewaren op de telefoon.
//
// De lopende tellijst en de instellingen staan in localStorage: klein, en
// meteen weggeschreven na elke wijziging. De artikellijst is groter en staat
// in IndexedDB.

const SLEUTEL = 'telling.v1';

// Wat dit tabblad het laatst heeft gelezen of geschreven. Staat er iets anders,
// dan heeft een ander tabblad van dezelfde telefoon de lijst gewijzigd.
let eigenTekst = null;

function lees() {
  try {
    return localStorage.getItem(SLEUTEL);
  } catch {
    return null;
  }
}

export function laad() {
  const leeg = { taal: null, naam: '', uitlegGezien: false, telling: null, wachtrij: [], verzonden: [] };
  eigenTekst = lees();
  try {
    return { ...leeg, ...JSON.parse(eigenTekst || '{}') };
  } catch {
    return leeg;
  }
}

// Geeft false terug als bewaren niet lukt (opslag vol of geblokkeerd).
export function bewaar(staat) {
  try {
    const tekst = JSON.stringify(staat);
    localStorage.setItem(SLEUTEL, tekst);
    eigenTekst = tekst;
    return true;
  } catch {
    return false;
  }
}

// De app is op deze telefoon ook in een ander tabblad gebruikt.
export function eldersGewijzigd() {
  const nu = lees();
  // Leeg betekent: gewist of onleesbaar. Dan is wat dit tabblad weet het enige exemplaar.
  return nu !== null && nu !== eigenTekst;
}

let dbBelofte = null;
function db() {
  dbBelofte ||= new Promise((klaar, mislukt) => {
    // Op sommige telefoons blijft openen hangen; dan niet eeuwig wachten.
    const klok = setTimeout(() => mislukt(new Error('opslag reageert niet')), 4000);
    const verzoek = indexedDB.open('telling', 1);
    verzoek.onupgradeneeded = () => verzoek.result.createObjectStore('kv');
    verzoek.onsuccess = () => {
      clearTimeout(klok);
      klaar(verzoek.result);
    };
    verzoek.onerror = verzoek.onblocked = () => {
      clearTimeout(klok);
      mislukt(verzoek.error);
    };
  }).catch((fout) => {
    dbBelofte = null;
    throw fout;
  });
  return dbBelofte;
}

export async function dbHaal(sleutel) {
  try {
    const d = await db();
    return await new Promise((klaar, mislukt) => {
      const verzoek = d.transaction('kv').objectStore('kv').get(sleutel);
      verzoek.onsuccess = () => klaar(verzoek.result ?? null);
      verzoek.onerror = () => mislukt(verzoek.error);
    });
  } catch {
    return null;
  }
}

export async function dbZet(sleutel, waarde) {
  try {
    const d = await db();
    await new Promise((klaar, mislukt) => {
      const tx = d.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(waarde, sleutel);
      tx.oncomplete = klaar;
      tx.onerror = tx.onabort = () => mislukt(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}
