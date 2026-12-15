# Voorraadtelling

Webapp om tijdens een voorraadtelling met de camera van een telefoon barcodes
te scannen en aantallen in te tikken. De app wordt geopend via een link; er is
geen app-store nodig.

## Stand van zaken

- `scantest.html`: testpagina die alleen scant en laat zien wat er gelezen is.
  Bedoeld om op echte telefoons te proberen of scannen goed gaat.
- `index.html`: tijdelijke startpagina. Hier komt de app zelf.

## Indeling

| Map of bestand | Inhoud |
|---|---|
| `js/scanner.js` | Camera openen en barcodes lezen (EAN-13, EAN-8, UPC, ITF-14, Code 128) |
| `js/scantest.js` | Logica van de testpagina |
| `css/basis.css` | Opmaak |
| `vendor/zxing/` | ZXing als WebAssembly, voor telefoons zonder ingebouwde barcodescanner |
| `tools/scantest/` | Automatische test met een nagebootste camera |

Er is geen bouwstap: de bestanden worden rechtstreeks geserveerd.

## Lokaal proberen

```bash
python3 -m http.server 8000
# open http://localhost:8000/scantest.html
```

De camera werkt alleen via `https://` of `localhost`.

## Testen

```bash
cd tools/scantest
node test_scan.js
```

De test maakt nep-camerabeelden met streepjescodes en controleert in een echte
browser (Playwright, Chromium) dat ze goed gelezen worden, en dat een
streepjescode met een fout controlecijfer wordt geweigerd.

## Gegevens

In deze repository staan geen artikelen, prijzen of tellingen. De artikellijst
en de ingestuurde tellingen staan in Google Drive.
