/**
 * Ontvanger voor de voorraadtelling.
 *
 * Dit script draait in Google onder jouw eigen account. De app op de telefoons
 * stuurt hier de tellingen naartoe en haalt hier de artikellijst op.
 *
 *   - Excel-bestanden komen in de map  "Voorraadtelling app / Tellingen"
 *   - Alle regels komen onder elkaar in de spreadsheet "Alle tellingen"
 *   - De artikellijst is het bestand  "artikelen.json" in "Voorraadtelling app"
 *
 * Eenmalig: kies bovenaan de functie "installeer" en druk op Uitvoeren.
 * Daarna: Implementeren > Nieuwe implementatie > Web-app.
 */

var VERSIE = '1';
var MAP_NAAM = 'Voorraadtelling app';
var TELLINGEN_NAAM = 'Tellingen';
var BLAD_NAAM = 'Alle tellingen';
var ARTIKELEN_NAAM = 'artikelen.json';

var MAX_RIJEN = 5000;
var MAX_KOLOMMEN = 15;
var MAX_BESTAND_BASE64 = 6 * 1024 * 1024;

/** Eenmalig uitvoeren: maakt de map en de spreadsheet aan. Nog een keer uitvoeren kan geen kwaad. */
function installeer() {
  var p = PropertiesService.getScriptProperties();

  var map = bestaandeMap_(p.getProperty('MAP_ID'));
  if (!map) {
    map = DriveApp.createFolder(MAP_NAAM);
    p.setProperty('MAP_ID', map.getId());
  }

  var tellingen = bestaandeMap_(p.getProperty('TELLINGEN_ID'));
  if (!tellingen) {
    tellingen = map.createFolder(TELLINGEN_NAAM);
    p.setProperty('TELLINGEN_ID', tellingen.getId());
  }

  var boek = bestaandBoek_(p.getProperty('BLAD_ID'));
  if (!boek) {
    boek = SpreadsheetApp.getActiveSpreadsheet();
    if (!boek) {
      boek = SpreadsheetApp.create(BLAD_NAAM);
      DriveApp.getFileById(boek.getId()).moveTo(map);
    }
    p.setProperty('BLAD_ID', boek.getId());
  }

  Logger.log('Klaar.');
  Logger.log('Map: ' + map.getUrl());
  Logger.log('Spreadsheet: ' + boek.getUrl());
  Logger.log('Zet nu het bestand ' + ARTIKELEN_NAAM + ' in de map "' + MAP_NAAM + '".');
}

function doGet(e) {
  try {
    var actie = (e && e.parameter && e.parameter.actie) || 'ping';
    if (actie === 'artikelen') {
      var bestand = artikelenBestand_();
      if (!bestand) return json_({ ok: false, fout: 'geen artikellijst' });
      return ContentService.createTextOutput(bestand.getBlob().getDataAsString('UTF-8')).setMimeType(ContentService.MimeType.JSON);
    }
    return json_(status_());
  } catch (fout) {
    return json_({ ok: false, fout: String(fout && fout.message ? fout.message : fout) });
  }
}

function doPost(e) {
  var slot = LockService.getScriptLock();
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.actie !== 'telling') return json_({ ok: false, fout: 'onbekende actie' });
    var id = schoon_(d.id, 60);
    if (!id) return json_({ ok: false, fout: 'geen id' });

    slot.waitLock(60000);
    var p = PropertiesService.getScriptProperties();
    var boek = bestaandBoek_(p.getProperty('BLAD_ID'));
    var map = bestaandeMap_(p.getProperty('TELLINGEN_ID'));
    if (!boek || !map) return json_({ ok: false, fout: 'niet geinstalleerd' });

    // Een telling die door een haperende verbinding twee keer binnenkomt, telt maar een keer.
    var logboek = tabblad_(boek, 'Ingestuurd', ['Telling', 'Ontvangen', 'Bestand', 'Link', 'Regels'], [0, 2, 3]);
    if (logboek.getLastRow() > 1) {
      var gevonden = logboek.getRange(2, 1, logboek.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
      if (gevonden) return json_({ ok: true, dubbel: true });
    }

    var link = '';
    var naam = '';
    if (d.bestand && d.bestand.base64) {
      if (String(d.bestand.base64).length > MAX_BESTAND_BASE64) return json_({ ok: false, fout: 'bestand te groot' });
      naam = schoon_(d.bestand.naam, 120).replace(/[\\/:*?"<>|]/g, '_');
      if (!/\.xlsx$/i.test(naam)) naam += '.xlsx';
      // Liep een eerdere poging halverwege vast, dan staat het bestand er al.
      var bestaande = map.getFilesByName(naam);
      while (bestaande.hasNext() && !link) {
        var eerder = bestaande.next();
        if (!eerder.isTrashed()) link = eerder.getUrl();
      }
      if (!link) {
        var blob = Utilities.newBlob(
          Utilities.base64Decode(d.bestand.base64),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          naam
        );
        link = map.createFile(blob).getUrl();
      }
    }

    var totaal = 0;
    var bladen = Array.isArray(d.bladen) ? d.bladen.slice(0, 4) : [];
    for (var i = 0; i < bladen.length; i++) {
      var b = bladen[i];
      var tabNaam = schoon_(b.naam, 30).replace(/[^\w \-]/g, '');
      if (!tabNaam || tabNaam === 'Ingestuurd') continue;
      var kop = (b.kop || []).slice(0, MAX_KOLOMMEN).map(function (k) { return schoon_(k, 40); });
      var rijen = (b.rijen || []).slice(0, MAX_RIJEN);
      if (!kop.length || !rijen.length) continue;
      var tekstKolommen = (b.tekstkolommen || []).filter(function (k) { return k >= 0 && k < kop.length; });
      var blad = tabblad_(boek, tabNaam, kop, tekstKolommen);
      // Staan de regels van deze telling er al (eerdere poging liep halverwege vast), dan niet nog eens.
      if (blad.getLastRow() > 1 && blad.createTextFinder(id).matchEntireCell(true).findNext()) {
        totaal += rijen.length;
        continue;
      }
      var waarden = rijen.map(function (rij) {
        var uit = [];
        for (var k = 0; k < kop.length; k++) uit.push(cel_(rij[k]));
        return uit;
      });
      var eerste = blad.getLastRow() + 1;
      var tekort = eerste + waarden.length - 1 - blad.getMaxRows();
      if (tekort > 0) blad.insertRowsAfter(blad.getMaxRows(), tekort);
      for (var t = 0; t < tekstKolommen.length; t++) {
        blad.getRange(eerste, tekstKolommen[t] + 1, waarden.length, 1).setNumberFormat('@');
      }
      blad.getRange(eerste, 1, waarden.length, kop.length).setValues(waarden);
      totaal += waarden.length;
    }

    logboek.appendRow([id, new Date(), naam, link, totaal]);
    // Echt wegschrijven voordat de volgende telling aan de beurt komt.
    SpreadsheetApp.flush();
    return json_({ ok: true, regels: totaal });
  } catch (fout) {
    return json_({ ok: false, fout: String(fout && fout.message ? fout.message : fout) });
  } finally {
    try { slot.releaseLock(); } catch (negeer) {}
  }
}

/* ---------- hulpjes ---------- */

function status_() {
  var p = PropertiesService.getScriptProperties();
  var bestand = artikelenBestand_();
  return {
    ok: true,
    versie: VERSIE,
    geinstalleerd: Boolean(bestaandBoek_(p.getProperty('BLAD_ID')) && bestaandeMap_(p.getProperty('TELLINGEN_ID'))),
    artikelen: bestand
      ? { bijgewerkt: bestand.getLastUpdated().toISOString(), grootte: bestand.getSize() }
      : null
  };
}

function artikelenBestand_() {
  var map = bestaandeMap_(PropertiesService.getScriptProperties().getProperty('MAP_ID'));
  if (!map) return null;
  var nieuwste = null;
  var bestanden = map.getFilesByName(ARTIKELEN_NAAM);
  while (bestanden.hasNext()) {
    var b = bestanden.next();
    if (b.isTrashed()) continue; // in de prullenbak telt niet mee
    if (!nieuwste || b.getLastUpdated() > nieuwste.getLastUpdated()) nieuwste = b;
  }
  return nieuwste;
}

function bestaandeMap_(id) {
  if (!id) return null;
  try {
    var map = DriveApp.getFolderById(id);
    return map.isTrashed() ? null : map;
  } catch (fout) {
    return null;
  }
}

function bestaandBoek_(id) {
  if (!id) return null;
  try {
    if (DriveApp.getFileById(id).isTrashed()) return null;
    return SpreadsheetApp.openById(id);
  } catch (fout) {
    return null;
  }
}

/** Geeft het tabblad terug; maakt het met een vette kop als het er nog niet is. */
function tabblad_(boek, naam, kop, tekstKolommen) {
  var blad = boek.getSheetByName(naam);
  if (blad) return blad;
  blad = boek.insertSheet(naam);
  blad.getRange(1, 1, 1, kop.length).setValues([kop]).setFontWeight('bold');
  blad.setFrozenRows(1);
  for (var t = 0; t < tekstKolommen.length; t++) {
    blad.getRange(1, tekstKolommen[t] + 1, blad.getMaxRows(), 1).setNumberFormat('@');
  }
  var leeg = boek.getSheetByName('Blad1') || boek.getSheetByName('Sheet1');
  if (leeg && leeg.getLastRow() === 0 && boek.getSheets().length > 1) boek.deleteSheet(leeg);
  return blad;
}

/** Alleen getallen en tekst; tekst kan nooit een formule worden. */
function cel_(waarde) {
  if (typeof waarde === 'number' && isFinite(waarde)) return waarde;
  if (waarde === null || waarde === undefined) return '';
  var tekst = String(waarde).slice(0, 300);
  return /^[=+\-@]/.test(tekst) ? "'" + tekst : tekst;
}

function schoon_(waarde, lengte) {
  return String(waarde === null || waarde === undefined ? '' : waarde).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, lengte);
}

function json_(object) {
  return ContentService.createTextOutput(JSON.stringify(object)).setMimeType(ContentService.MimeType.JSON);
}
