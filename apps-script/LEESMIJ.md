# Koppeling met Google Drive

`Code.gs` is een klein script dat in Google draait, onder het account van de
eigenaar van de Drive. De app stuurt daar de tellingen naartoe en haalt er de
artikellijst op. Medewerkers hebben geen Google-account nodig.

## Wat het doet

| Verzoek | Wat er gebeurt |
|---|---|
| Telling insturen | Excel-bestand in de map `Voorraadtelling app/Tellingen`, en alle regels onderaan in de spreadsheet `Alle tellingen` |
| Artikellijst ophalen | Geeft het bestand `artikelen.json` uit de map `Voorraadtelling app` |
| Status | Zegt of de koppeling werkt en van wanneer de artikellijst is |

Een telling die twee keer binnenkomt (bijvoorbeeld door een haperende
verbinding) wordt maar één keer verwerkt.

## Eenmalig instellen

1. Ga naar https://script.google.com en kies **Nieuw project**.
2. Haal de tekst die er staat weg en plak de hele inhoud van `Code.gs`.
   Sla op (diskette-icoon).
3. Kies bovenaan in het keuzelijstje de functie **installeer** en druk op
   **Uitvoeren**. Google vraagt om toestemming: kies je bedrijfsaccount en
   sta het toe. Daarna staat in Drive de map **Voorraadtelling app**.
4. Zet het bestand `artikelen.json` in die map.
5. Druk rechtsboven op **Implementeren** > **Nieuwe implementatie**. Kies bij
   het tandwiel **Web-app**. Zet *Uitvoeren als* op **Ik** en *Wie heeft
   toegang* op **Iedereen**. Druk op **Implementeren**.
6. Kopieer de **Web-app-URL**. Die komt in `js/config.js` van de app.

Controle: open de Web-app-URL met `?actie=ping` erachter in een privévenster
(dus niet ingelogd bij Google). Er hoort een regel tekst te verschijnen die
begint met `{"ok":true`. Komt er een inlogscherm, dan staat *Wie heeft toegang*
niet op **Iedereen**.

## Later iets wijzigen

- **Nieuwe artikellijst:** vervang `artikelen.json` in de map. De telefoons
  halen de nieuwe lijst vanzelf op.
- **Nieuwe versie van het script:** plak de nieuwe `Code.gs`, sla op, en kies
  **Implementeren** > **Implementaties beheren** > potlood > *Versie*: **Nieuwe
  versie** > **Implementeren**. Het adres blijft dan hetzelfde.
