# Voorraadtelling

Webapp om tijdens een voorraadtelling met de camera van een telefoon barcodes
te scannen en aantallen in te tikken. De app wordt geopend via een link; er is
geen app-store nodig.

## Hoe het werkt

1. Taal kiezen (Nederlands, English, Türkçe, العربية, فارسی), naam
   invullen, korte uitleg.
2. Op **Scannen** drukken en de barcode in het kader houden.
3. Aantal intikken. De camera blijft open voor het volgende product.
   - Een product dat al geteld is: erbij optellen of vervangen.
   - Een product zonder barcode in de artikellijst: boven de scanknop op naam of
     artikelnummer zoeken en aantikken. Alle producten zijn te vinden; die zonder
     barcode staan bovenaan.
   - Een tray of doos die in de artikellijst apart is aangemerkt: de app vraagt
     "Hoeveel verpakkingen?" en rekent een doos zo nodig om naar losse stuks
     (zie `tools/artikellijst/maak_lijst.py --verpakkingen`).
   - Een barcode die niet in de artikellijst staat: toch tellen; die komt
     apart op het tabblad *Onbekend*.
4. De lijst nakijken (aantallen wijzigen, regels weghalen) en op **Akkoord en
   insturen** drukken.
5. De telling komt als Excel-bestand in Google Drive, en alle regels komen
   onder elkaar in één spreadsheet.

De app kan als icoon op de telefoon worden gezet ("Zet op beginscherm") en
opent dan als losse app, zonder adresbalk.

Alles wat geteld is staat direct op de telefoon. Valt de verbinding weg, dan
werkt de app door en wordt de lijst verstuurd zodra er weer internet is.

## Indeling

| Map of bestand | Inhoud |
|---|---|
| `index.html`, `css/app.css` | De schermen van de app |
| `js/app.js` | De logica: schermen, lijst, insturen |
| `js/scanner.js` | Camera openen en barcodes lezen (EAN-13, EAN-8, UPC, ITF-14, Code 128) |
| `js/artikelen.js` | Artikellijst, opzoeken van een barcode, zoeken op naam |
| `js/teksten.js` | Alle teksten in vijf talen |
| `js/opslag.js` | Bewaren op de telefoon |
| `js/xlsx.js` | Excel-bestand maken |
| `js/config.js` | Adres van de ontvanger in Google |
| `sw.js` | Bewaart de app op de telefoon, zodat hij meteen en ook zonder verbinding opent |
| `tools/versie.js` | Zet de versie in `sw.js` (zie hieronder) |
| `apps-script/` | Het script dat in Google de tellingen ontvangt, met uitleg |
| `vendor/zxing/` | ZXing als WebAssembly, voor telefoons zonder ingebouwde barcodescanner |
| `scantest.html` | Testpagina die alleen scant |
| `tools/artikellijst/` | Maakt de artikellijst voor de app uit een export van de kassa |
| `tools/apptest/`, `tools/scantest/` | Automatische tests |

Er is geen bouwstap: de bestanden worden rechtstreeks geserveerd.

## Na een wijziging

```bash
node tools/versie.js
```

Dit zet in `sw.js` een versie die bij de bestanden hoort. Telefoons die de app
al eens geopend hebben, halen een wijziging alleen op als die versie verandert.
De app-test controleert dat dit niet vergeten is.

## Koppelen met Google Drive

Zie [`apps-script/LEESMIJ.md`](apps-script/LEESMIJ.md). Het adres dat daar
uitkomt, komt in `js/config.js`.

## Lokaal proberen

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

De camera werkt alleen via `https://` of `localhost`.

## Testen

```bash
node tools/apptest/test_app.js     # de hele app, van taal kiezen tot en met Drive
node tools/scantest/test_scan.js   # alleen het lezen van barcodes
```

De tests draaien in een echte browser (Playwright, Chromium) met een
nagebootste camera. De app-test voert het echte script uit `apps-script/` uit
tegen nagebootste Google-diensten en controleert wat er in de spreadsheet en
in het Excel-bestand terechtkomt. Nodig: Node met Playwright, Python met
Pillow en openpyxl.

## Gegevens

In deze repository staan geen artikelen, prijzen of tellingen. De artikellijst
en de ingestuurde tellingen staan in Google Drive.
