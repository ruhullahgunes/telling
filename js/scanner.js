// Barcodescanner via de camera van de telefoon.
//
// Gebruikt de ingebouwde BarcodeDetector van de browser als die er is (Android),
// en anders ZXing (WebAssembly) uit /vendor, zodat het ook op iPhone werkt.
// Er wordt alleen in het kader in het midden van het beeld gezocht: in een
// schap hangen veel barcodes naast elkaar en we willen precies die ene.

const FORMATEN = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'code_128'];
const NODIG = ['ean_13', 'ean_8', 'upc_a', 'itf', 'code_128'];

// Een barcode telt pas als hij binnen korte tijd twee keer hetzelfde is gelezen.
// Een onscherp beeld ertussen geeft niet: dat telt gewoon niet mee.
const BEVESTIGINGEN = 2;
const VENSTER_MS = 1500;

// Na een gelezen barcode ligt hetzelfde product nog voor de camera. Die
// barcode telt pas opnieuw als hij even uit beeld is geweest, of na lange tijd.
const UIT_BEELD_MS = 700;
const ZELFDE_NA_MS = 5000;

// Instellingen voor ZXing. minLineCount: zoveel lijnen door de streepjescode
// moeten hetzelfde opleveren; dat houdt verkeerd gelezen cijfers tegen.
const ZXING_OPTIES = {
  formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'ITF', 'Code128'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  tryDownscale: true,
  minLineCount: 4,
  maxNumberOfSymbols: 1,
  eanAddOnSymbol: 'Ignore',
  textMode: 'Plain',
};
const ZXING_SOORT = { EAN13: 'ean_13', EAN8: 'ean_8', UPCA: 'upc_a', UPCE: 'upc_e', ITF: 'itf', ITF14: 'itf', Code128: 'code_128' };

let zxingKlaar = null;
let zxingMisluktOp = 0;

// Haalt ZXing (WebAssembly) op uit /vendor. Mislukt dat (slechte verbinding),
// dan wordt het bij een volgende poging opnieuw geprobeerd, niet vaker dan eens per paar tellen.
function laadZxing() {
  const zxing = window.ZXingWASM;
  if (!zxing) return Promise.reject(new Error('scanbibliotheek niet geladen'));
  if (!zxingKlaar && performance.now() - zxingMisluktOp < 3000 && zxingMisluktOp) {
    return Promise.reject(new Error('scanbibliotheek nog niet geladen'));
  }
  zxingKlaar ||= Promise.resolve()
    .then(() =>
      zxing.prepareZXingModule({
        overrides: {
          locateFile: (pad, prefix) =>
            pad.endsWith('.wasm') ? new URL('../vendor/zxing/' + pad, import.meta.url).href : prefix + pad,
        },
        fireImmediately: true,
      })
    )
    .catch((fout) => {
      zxingKlaar = null;
      zxingMisluktOp = performance.now();
      try {
        zxing.purgeZXingModule?.();
      } catch {
        // niets op te ruimen
      }
      throw fout;
    });
  return zxingKlaar;
}

// ZXing geeft dezelfde vorm terug als de ingebouwde BarcodeDetector, zodat de
// rest van de code geen verschil ziet.
function zxingDetector() {
  const zxing = window.ZXingWASM;
  if (!zxing) throw new Error('scanbibliotheek niet geladen');
  return {
    async detect(doek) {
      await laadZxing();
      const beeld = doek.getContext('2d').getImageData(0, 0, doek.width, doek.height);
      const gevonden = await zxing.readBarcodes(beeld, ZXING_OPTIES);
      return gevonden
        .filter((g) => g.isValid !== false && g.text)
        .map((g) => ({ rawValue: g.text, format: ZXING_SOORT[g.format] || ZXING_SOORT[g.symbology] || String(g.format) }));
    },
  };
}

async function maakDetector(voorkeur) {
  if (voorkeur !== 'zxing' && 'BarcodeDetector' in window) {
    try {
      const kan = await window.BarcodeDetector.getSupportedFormats();
      if (NODIG.every((f) => kan.includes(f))) {
        const detector = new window.BarcodeDetector({ formats: FORMATEN.filter((f) => kan.includes(f)) });
        return { detector, motor: 'ingebouwd' };
      }
    } catch {
      // val terug op ZXing
    }
  }
  // Eerst laden: zonder scanbibliotheek heeft een open camera geen zin.
  try {
    await laadZxing();
  } catch (fout) {
    throw Object.assign(new Error('De scanner kon niet geladen worden.'), { name: 'ScannerLaden', oorzaak: fout });
  }
  return { detector: zxingDetector(), motor: 'zxing' };
}

// Laadt de scanner alvast, zodat de eerste scan niet hoeft te wachten.
export async function warmOp() {
  try {
    await maakDetector();
  } catch {
    // dan laadt hij bij de eerste scan
  }
}

// Controlecijfer van EAN-8, UPC-A, EAN-13 en ITF-14 (GTIN).
export function gtinKlopt(cijfers) {
  if (!/^\d+$/.test(cijfers) || ![8, 12, 13, 14].includes(cijfers.length)) return false;
  let som = 0;
  for (let i = cijfers.length - 2, w = 3; i >= 0; i--, w = 4 - w) som += Number(cijfers[i]) * w;
  return (10 - (som % 10)) % 10 === Number(cijfers[cijfers.length - 1]);
}

// Houdt alleen lezingen over die we vertrouwen.
function bruikbaar(code) {
  const waarde = (code.rawValue || '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!waarde) return null;
  if (code.format === 'itf') {
    // ITF geeft makkelijk een stukje van een andere streepjescode terug;
    // alleen de dooscode van 14 cijfers met kloppend controlecijfer telt.
    if (waarde.length !== 14 || !gtinKlopt(waarde)) return null;
  }
  if (['ean_13', 'ean_8', 'upc_a'].includes(code.format) && !gtinKlopt(waarde)) return null;
  return { waarde, soort: code.format };
}

export async function startScanner({ video, kader, onGelezen, motor: voorkeur }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('Deze browser geeft geen toegang tot de camera.'), { name: 'GeenCamera' });
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play().catch(() => {});

  const track = stream.getVideoTracks()[0];
  const kanWat = track.getCapabilities?.() ?? {};
  let detector;
  let motor;
  try {
    ({ detector, motor } = await maakDetector(voorkeur));
  } catch (fout) {
    stream.getTracks().forEach((t) => t.stop());
    if (video.srcObject === stream) video.srcObject = null;
    throw fout;
  }

  const doek = document.createElement('canvas');
  const ctx = doek.getContext('2d', { willReadFrequently: true });

  let gestopt = false;
  let actief = true; // false = camera blijft aan, maar er wordt niet gelezen
  let bezig = false;
  let venster = [];
  let laatsteFout = null;
  let begin = performance.now();
  let beelden = 0;
  let metLezing = 0;
  let leesTijd = 0;
  let zoomNu = null;
  // De vorige geaccepteerde barcode, om hem niet meteen nog eens te melden.
  let vorige = null; // { waarde, sinds, laatstGezien }

  // Rekent het kader op het scherm om naar pixels in het camerabeeld
  // (de video vult het scherm met object-fit: cover).
  function uitsnede() {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const v = video.getBoundingClientRect();
    const k = kader.getBoundingClientRect();
    if (!vw || !vh || !v.width || !v.height) return null;
    const schaal = Math.max(v.width / vw, v.height / vh);
    const dx = (vw * schaal - v.width) / 2;
    const dy = (vh * schaal - v.height) / 2;
    const x = Math.max(0, Math.round((k.left - v.left + dx) / schaal));
    const y = Math.max(0, Math.round((k.top - v.top + dy) / schaal));
    const b = Math.min(vw - x, Math.round(k.width / schaal));
    const h = Math.min(vh - y, Math.round(k.height / schaal));
    return b > 0 && h > 0 ? { x, y, b, h } : null;
  }

  // Mag deze barcode (weer) gemeld worden?
  function magMelden(waarde, nu) {
    if (!vorige || vorige.waarde !== waarde) return true;
    const uitBeeld = nu - vorige.laatstGezien > UIT_BEELD_MS;
    const langGeleden = nu - vorige.sinds > ZELFDE_NA_MS;
    vorige.laatstGezien = nu;
    return uitBeeld || langGeleden;
  }

  async function verwerkBeeld() {
    if (gestopt || !actief || bezig) return;
    const u = video.readyState >= 2 ? uitsnede() : null;
    if (!u) return;
    bezig = true;
    try {
      doek.width = u.b;
      doek.height = u.h;
      ctx.drawImage(video, u.x, u.y, u.b, u.h, 0, 0, u.b, u.h);
      const t0 = performance.now();
      let codes = [];
      try {
        codes = await detector.detect(doek);
      } catch (fout) {
        laatsteFout = String(fout?.message || fout);
        if (motor === 'ingebouwd') {
          // De ingebouwde scanner werkt niet op elk toestel; dan ZXing.
          detector = zxingDetector();
          motor = 'zxing';
        }
      }
      const nu = performance.now();
      beelden++;
      leesTijd += nu - t0;
      if (gestopt || !actief) return;

      const gelezen = codes.map(bruikbaar).filter(Boolean)[0];
      if (!gelezen) return;
      metLezing++;
      if (!magMelden(gelezen.waarde, nu)) {
        venster = [];
        return;
      }
      venster = venster.filter((v) => nu - v.t < VENSTER_MS);
      if (venster.some((v) => v.waarde !== gelezen.waarde || v.soort !== gelezen.soort)) venster = [];
      venster.push({ ...gelezen, t: nu });
      if (venster.length >= BEVESTIGINGEN) {
        actief = false;
        venster = [];
        vorige = { waarde: gelezen.waarde, sinds: nu, laatstGezien: nu };
        onGelezen({
          ...gelezen,
          motor,
          duurMs: Math.round(nu - begin),
          beelden,
          metLezing,
          msPerBeeld: Math.round(leesTijd / beelden),
          zoom: zoomNu,
        });
      }
    } finally {
      bezig = false;
    }
  }

  // Elk nieuw camerabeeld één keer bekijken.
  const perBeeld = typeof video.requestVideoFrameCallback === 'function';
  function lus() {
    if (gestopt) return;
    verwerkBeeld();
    if (perBeeld) video.requestVideoFrameCallback(lus);
    else setTimeout(lus, 40);
  }
  lus();

  async function zetOptie(naam, waarde) {
    try {
      await track.applyConstraints({ advanced: [{ [naam]: waarde }] });
      return true;
    } catch {
      return false;
    }
  }

  return {
    get motor() {
      return motor;
    },
    kanLamp: Boolean(kanWat.torch),
    zoomBereik: kanWat.zoom ? { min: kanWat.zoom.min, max: kanWat.zoom.max } : null,
    zetLamp: (aan) => zetOptie('torch', Boolean(aan)),
    async zetZoom(factor) {
      if (!kanWat.zoom) return false;
      const doel = Math.min(kanWat.zoom.max, Math.max(kanWat.zoom.min, factor));
      const gelukt = await zetOptie('zoom', doel);
      if (gelukt) zoomNu = doel;
      return gelukt;
    },
    // Camera blijft aan, maar er wordt niet gelezen (bijvoorbeeld tijdens het intikken van een aantal).
    pauzeer() {
      actief = false;
      venster = [];
    },
    hervat() {
      if (gestopt) return;
      venster = [];
      begin = performance.now();
      beelden = 0;
      metLezing = 0;
      leesTijd = 0;
      // Het product ligt na het intikken vaak nog voor de camera. De tijd dat het
      // cijferblad open stond telt niet mee, anders wordt het meteen nog eens gelezen.
      if (vorige) {
        vorige.laatstGezien = begin;
        vorige.sinds = begin;
      }
      actief = true;
    },
    // Laat dezelfde barcode meteen weer toe (bijvoorbeeld na "opnieuw scannen").
    vergeetVorige() {
      vorige = null;
    },
    gegevens() {
      const s = track.getSettings?.() ?? {};
      return {
        motor,
        camera: track.label || 'onbekend',
        beeld: `${video.videoWidth}x${video.videoHeight}`,
        zoom: kanWat.zoom ? `${kanWat.zoom.min}–${kanWat.zoom.max} (nu ${s.zoom ?? zoomNu ?? '?'})` : 'niet instelbaar',
        lamp: kanWat.torch ? 'ja' : 'nee',
        scherpstellen: (kanWat.focusMode || []).join(', ') || 'onbekend',
        perBeeld,
        laatsteFout,
      };
    },
    stop() {
      gestopt = true;
      actief = false;
      stream.getTracks().forEach((t) => t.stop());
      // Alleen het eigen beeld weghalen: een nieuwere scanner kan het al hebben overgenomen.
      if (video.srcObject === stream) video.srcObject = null;
    },
  };
}

// Wat de browser zelf aan barcodescanner heeft (alleen voor de testpagina).
export async function ingebouwdeScanner() {
  if (!('BarcodeDetector' in window)) return 'nee';
  try {
    return 'ja: ' + (await window.BarcodeDetector.getSupportedFormats()).join(', ');
  } catch (fout) {
    return 'ja, maar geeft een fout: ' + (fout?.message || fout);
  }
}

// Kort piepje als bevestiging. De AudioContext moet na een tik van de
// gebruiker zijn gemaakt, anders blijft het op iPhone stil.
let geluid = null;
export function maakGeluidKlaar() {
  try {
    geluid ||= new (window.AudioContext || window.webkitAudioContext)();
    if (geluid.state === 'suspended') geluid.resume();
  } catch {
    geluid = null;
  }
}
export function piep() {
  navigator.vibrate?.(80);
  if (!geluid) return;
  try {
    const toon = geluid.createOscillator();
    const volume = geluid.createGain();
    toon.frequency.value = 1320;
    volume.gain.setValueAtTime(0.25, geluid.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, geluid.currentTime + 0.15);
    toon.connect(volume).connect(geluid.destination);
    toon.start();
    toon.stop(geluid.currentTime + 0.15);
  } catch {
    // geen geluid is geen ramp
  }
}

export const SOORT_NAAM = {
  ean_13: 'EAN-13',
  ean_8: 'EAN-8',
  upc_a: 'UPC-A',
  upc_e: 'UPC-E',
  itf: 'Dooscode (ITF-14)',
  code_128: 'Code 128',
};
