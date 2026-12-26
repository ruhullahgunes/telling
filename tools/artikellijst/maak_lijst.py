#!/usr/bin/env python3
"""Maakt de artikellijst voor de app uit een artikel-export van MPlus.

Met --alles krijgt de app alle artikelen uit de export. Zo wordt ook een ouder
product dat nog ergens ligt herkend.

Zonder --alles krijgt de app alleen de artikelen die nu gevoerd worden. Dat zijn:

  1. de artikelen uit de basislijst (een Excel met de lopende artikelen, of
     de vorige artikelen.json), voor zover ze nog in de export staan;
  2. alles wat in MPlus is aangemaakt na het nieuwste artikel uit die basis.

Een basislijst mag er ook bij --alles bij: oude barcodes daaruit blijven dan geldig.

Uitvoer:
  --uit      artikelen.json voor de app (nummer, artikelnummer, omschrijving, barcodes)
  --rapport  Excel met de artikelen waar in MPlus iets aan de barcode of het
             artikelnummer mankeert

Weglaten wat niet geteld wordt:
  --zonder-subgroep NAAM   alle artikelen uit die subgroep (mag vaker)
  --zonder-artikelen       de artikelnummers uit een tekstbestand
  --verkocht BESTAND       alles wat niet in deze verkoopoverzichten is verkocht (mag vaker,
                           bv. november en december). Is een tray verkocht en is die tray
                           weggelaten omdat het losse artikel bestaat, dan blijft het losse
                           artikel. Met --nieuw-sinds blijven ook pas aangemaakte artikelen.
  --zonder-verpakkingen    trays, dozen en multipacks (24X330ML) waarvan het losse
                           artikel (330ML) met dezelfde naam ook bestaat
  --weggelaten             Excel met wat is weggelaten en welke verpakkingen blijven

Of juist houden, maar duidelijk maken wat geteld wordt:
  --markeer-verpakkingen   diezelfde trays en dozen blijven in de lijst; de app vraagt daar
                           "Hoeveel verpakkingen?" in plaats van "Hoeveel stuks?"

Trays en dozen die de app apart moet behandelen (--verpakkingen, csv met puntkomma's):

  artikelnummer;per_verpakking;telt_als;keer
  F00001;24;;            bestaat alleen als verpakking: de app vraagt "Hoeveel verpakkingen?"
  F00002;45;F00003;9     een doos telt als 9 stuks van artikel F00003

Eigen aanpassingen (--eigen, csv met puntkomma's):

  actie;artikelnummer;omschrijving;hoort_bij;per
  naam;F00001;MERK SADE 200ML;;              het artikel krijgt in de app deze naam
  nieuw;F00002-LOS;MERK FRIS 200ML;F00002;24 een los artikel dat in MPlus niet bestaat: 1 stuk
                                             is 1/24 van F00002. Het krijgt nummer 900000 +
                                             het MPlus-nummer van F00002 en heeft geen barcode.
  Deze artikelen blijven altijd in de lijst, ook met --verkocht.

Prijzen, leveranciers en voorraad uit de export komen niet in artikelen.json.

Voorbeelden:
  python3 maak_lijst.py --export EXPORT.csv --alles --uit artikelen.json --rapport te_herstellen.xlsx
  python3 maak_lijst.py --export EXPORT.csv --basis-excel LIJST.xlsx --uit artikelen.json
"""

import argparse
import collections
import csv
import datetime as dt
import difflib
import json
import re
import sys
import unicodedata


def lees_export(pad):
    with open(pad, encoding="utf-8-sig", newline="") as f:
        rijen = list(csv.DictReader(f, delimiter=";"))
    nodig = {"Nummer", "artnr", "Barcode", "Omschrijving", "Aanmaak"}
    if not rijen or not nodig <= set(rijen[0]):
        sys.exit(f"De export mist kolommen: {sorted(nodig - set(rijen[0] if rijen else []))}")
    return rijen


def datum(tekst):
    return dt.datetime.strptime(tekst.strip(), "%d-%m-%Y %H:%M")


def getal(tekst):
    tekst = (tekst or "").strip()
    return float(tekst.replace(".", "").replace(",", ".")) if tekst else None


def kaal(barcode):
    """Barcode zonder voorloopnullen: zo vergelijkt de app ook."""
    return barcode.strip().lstrip("0")


def gtin_klopt(barcode):
    """True/False voor het controlecijfer; None als het geen EAN/UPC/ITF-14 is."""
    if not barcode.isdigit() or len(barcode) not in (8, 12, 13, 14):
        return None
    cijfers = [int(c) for c in barcode]
    som = sum(c * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(cijfers[:-1])))
    return (10 - som % 10) % 10 == cijfers[-1]


def basis_uit_excel(pad):
    """Geeft {nummer: barcode} uit het eerste tabblad (kolommen Nummer en Barcode)."""
    from openpyxl import load_workbook

    blad = load_workbook(pad, read_only=True, data_only=True).worksheets[0]
    rijen = blad.iter_rows(values_only=True)
    kop = [str(k or "") for k in next(rijen)]
    i_nummer, i_barcode = kop.index("Nummer"), kop.index("Barcode")
    basis = {}
    for rij in rijen:
        if not rij or rij[i_nummer] is None:
            continue
        b = rij[i_barcode]
        if b in (None, 0, "0", ""):
            barcode = ""
        elif isinstance(b, (int, float)):
            barcode = str(int(b))
        else:
            barcode = str(b).strip()
        basis[str(rij[i_nummer])] = [barcode] if barcode else []
    return basis


def basis_uit_json(pad):
    with open(pad, encoding="utf-8") as f:
        vorige = json.load(f)
    return {str(a[0]): list(a[3]) for a in vorige["artikelen"]}


def soort_zonder_barcode(rij):
    voorraad = getal(rij.get("Voorraad", ""))
    if not voorraad:
        return "Nooit verkocht of geboekt"
    naam = rij["Omschrijving"]
    if re.search(r"\b\d+\s?[Xx]\s?\d+([.,]\d+)?\s?(ML|L|G|GR|KG|CL|ST|PCS)\b", naam, re.I) or re.match(r"\d+X ", naam):
        return "Doos, tray of multipack"
    return "Los product"


# --- verpakkingen (tray, doos, multipack) en hun losse artikel -----------------

EENHEID = {"ML": ("v", 1), "CL": ("v", 10), "DL": ("v", 100), "L": ("v", 1000), "LT": ("v", 1000), "LTR": ("v", 1000),
           "G": ("g", 1), "GR": ("g", 1), "GRAM": ("g", 1), "KG": ("g", 1000)}
MAAT = r"(\d+(?:[.,]\d+)?)\s?(ML|CL|DL|LTR|LT|L|GRAM|GR|G|KG)\b"
VERPAKKING = re.compile(r"(?<![\dX,.])(\d{1,3})\s?X\s?" + MAAT)
LOSSE_MAAT = re.compile(r"(?<![\dX,.])" + MAAT)
AFMETING = re.compile(r"\d\s?X\s?\d+(?:[.,]\d+)?\s?X\s?\d")
VULWOORD = {"TRAY"}


def plat(tekst):
    tekst = unicodedata.normalize("NFD", tekst.upper())
    return "".join(c for c in tekst if not unicodedata.combining(c))


def maat(hoeveel, eenheid):
    soort, keer = EENHEID[eenheid]
    return soort, round(float(hoeveel.replace(",", ".")) * keer, 3)


def woorden(tekst):
    return [w for w in re.split(r"[^A-Z0-9]+", tekst) if w and w not in VULWOORD]


def koppel_verpakkingen(rijen):
    """Zoekt bij elk verpakkingsartikel (bv. COLA 24X330ML) het losse artikel (COLA 330ML).

    Geeft een lijst van (rij, aantal_per_verpakking, oordeel, losse_rij_of_None). Oordeel:
      'zeker'    zelfde woorden en zelfde maat (20CL = 200ML)
      'twijfel'  zelfde merk en maat, maar een andere naam: kan een andere smaak zijn
      'geen'     geen los artikel van dat merk in die maat
    """
    pakken, lossen = [], collections.defaultdict(list)
    for r in rijen:
        naam = plat(r["Omschrijving"])
        if AFMETING.search(naam):
            continue
        m = VERPAKKING.search(naam)
        if m and int(m.group(1)) >= 2:
            pakken.append((r, int(m.group(1)), maat(m.group(2), m.group(3)), woorden(naam[: m.start()] + " " + naam[m.end():])))
            continue
        if re.search(r"\d\s?X\s?\d", naam):
            continue  # een ander soort "X" (4X4, 8X30ST): niet als los artikel rekenen
        m = LOSSE_MAAT.search(naam)
        if m:
            lossen[maat(m.group(1), m.group(2))].append((r, woorden(naam[: m.start()] + " " + naam[m.end():])))

    uit = []
    for r, aantal, mt, rest in pakken:
        beste, score = None, 0.0
        for los, losrest in lossen.get(mt, []):
            if sorted(losrest) == sorted(rest) or "".join(losrest) == "".join(rest):
                beste, score = los, 1.0
                break
            if not rest or not losrest or losrest[0] != rest[0]:
                continue
            gelijkenis = difflib.SequenceMatcher(None, " ".join(rest), " ".join(losrest)).ratio()
            if gelijkenis > score:
                beste, score = los, gelijkenis
        uit.append((r, aantal, "zeker" if score == 1.0 else "twijfel" if beste else "geen", beste))
    return uit


def lees_verkocht(pad):
    """Leest een verkoopoverzicht uit MPlus (csv). Geeft de MPlus-nummers die verkocht of op pakbon geleverd zijn."""
    with open(pad, encoding="utf-8-sig", newline="") as f:
        rijen = list(csv.reader(f, delimiter=";"))
    kop = [" ".join(k.split()) for k in rijen[0]]
    try:
        i_nummer, i_aantal = kop.index("A.Nummer"), kop.index("Verkocht aantal F1")
    except ValueError:
        sys.exit(f"{pad}: de kolommen 'A.Nummer' en 'Verkocht aantal F1' zijn nodig")
    i_pakbon = kop.index("Pakbonaantal (nog geen omzet)") if "Pakbonaantal (nog geen omzet)" in kop else None
    totaal = collections.Counter()
    for rij in rijen[1:]:
        if not rij or not rij[i_nummer].strip().isdigit():
            continue
        # Een artikel kan op meer regels staan: optellen.
        totaal[rij[i_nummer].strip()] += (getal(rij[i_aantal]) or 0) + ((getal(rij[i_pakbon]) or 0) if i_pakbon is not None else 0)
    return {nummer for nummer, aantal in totaal.items() if aantal > 0}


EIGEN_VANAF = 900000  # nummers van artikelen die niet in MPlus bestaan


def lees_eigen(pad, export):
    """Leest het csv van --eigen. Geeft (namen, nieuw): {artnr: naam} en een lijst nieuwe artikelen."""
    per_artnr = collections.defaultdict(list)
    for r in export:
        per_artnr[r["artnr"].strip().upper()].append(r)
    namen, nieuw = {}, []
    with open(pad, encoding="utf-8-sig", newline="") as f:
        for regel, rij in enumerate(csv.DictReader(f, delimiter=";"), 2):
            actie = (rij.get("actie") or "").strip().lower()
            if not actie:
                continue
            artnr, naam = rij["artikelnummer"].strip(), " ".join(rij["omschrijving"].split())
            if actie == "naam":
                if len(per_artnr.get(artnr.upper(), [])) != 1:
                    sys.exit(f"--eigen regel {regel}: artikelnummer {artnr!r} komt niet precies één keer voor in de export")
                namen[artnr.upper()] = naam
            elif actie == "nieuw":
                bron = per_artnr.get(rij["hoort_bij"].strip().upper(), [])
                if len(bron) != 1 or artnr.upper() in per_artnr:
                    sys.exit(f"--eigen regel {regel}: hoort_bij moet één bestaand artikel zijn en het nieuwe artikelnummer mag nog niet bestaan")
                nieuw.append({"nummer": EIGEN_VANAF + int(bron[0]["Nummer"]), "artnr": artnr, "naam": naam, "bron": bron[0], "per": int(rij["per"])})
            else:
                sys.exit(f"--eigen regel {regel}: actie moet 'naam' of 'nieuw' zijn")
    return namen, nieuw


def lees_verpakkingen(pad, rijen):
    """Leest het csv van --verpakkingen. Geeft {nummer: {'per': n}} of {nummer: {'als': nummer, 'keer': n}}."""
    per_artnr = collections.defaultdict(list)
    for r in rijen:
        per_artnr[r["artnr"].strip().upper()].append(r)

    def zoek(artnr, regel):
        gevonden = per_artnr.get(artnr.strip().upper(), [])
        if len(gevonden) != 1:
            sys.exit(f"--verpakkingen regel {regel}: artikelnummer {artnr!r} komt {len(gevonden)} keer voor in de lijst voor de app")
        return gevonden[0]

    extra = {}
    with open(pad, encoding="utf-8-sig", newline="") as f:
        for regel, rij in enumerate(csv.DictReader(f, delimiter=";"), 2):
            if not (rij.get("artikelnummer") or "").strip():
                continue
            pak = zoek(rij["artikelnummer"], regel)
            if (rij.get("telt_als") or "").strip():
                keer = int(rij["keer"])
                los = zoek(rij["telt_als"], regel)
                if keer < 2 or los is pak:
                    sys.exit(f"--verpakkingen regel {regel}: keer moet 2 of meer zijn en telt_als een ander artikel")
                extra[pak["Nummer"]] = {"als": int(los["Nummer"]), "keer": keer}
            else:
                per = int(rij["per_verpakking"])
                if per < 2:
                    sys.exit(f"--verpakkingen regel {regel}: per_verpakking moet 2 of meer zijn")
                extra[pak["Nummer"]] = {"per": per}
    doelen = {str(e["als"]) for e in extra.values() if "als" in e}
    if doelen & set(extra):
        sys.exit("--verpakkingen: een artikel waar een doos naar verwijst mag zelf geen aparte verpakking zijn")
    return extra


def schrijf_rapport(pad, tabbladen):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    gewoon = Font(name="Arial", size=10)
    vet = Font(name="Arial", size=10, bold=True, color="FFFFFF")
    kopkleur = PatternFill("solid", start_color="1F4E78")
    boek = Workbook()
    boek.remove(boek.active)
    for titel, uitleg, kop, rijen in tabbladen:
        blad = boek.create_sheet(titel)
        blad.append([uitleg])
        blad.append([])
        blad.append(kop)
        for rij in rijen:
            blad.append(rij)
        for rij in blad.iter_rows():
            for cel in rij:
                cel.font = gewoon
        blad["A1"].font = Font(name="Arial", size=10, italic=True)
        for cel in blad[3]:
            cel.font = vet
            cel.fill = kopkleur
            cel.alignment = Alignment(vertical="center")
        for i, k in enumerate(kop, 1):
            breedte = max([len(str(k))] + [len(str(r[i - 1])) for r in rijen if r[i - 1] is not None])
            blad.column_dimensions[get_column_letter(i)].width = min(breedte + 3, 62)
        blad.freeze_panes = "A4"
        if rijen:
            blad.auto_filter.ref = f"A3:{get_column_letter(len(kop))}{3 + len(rijen)}"
    boek.save(pad)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--export", required=True, help="artikel-export uit MPlus (csv, puntkomma)")
    p.add_argument("--alles", action="store_true", help="alle artikelen uit de export opnemen")
    basis = p.add_mutually_exclusive_group()
    basis.add_argument("--basis-excel", help="Excel met de lopende artikelen (kolommen Nummer en Barcode)")
    basis.add_argument("--vorige", help="vorige artikelen.json")
    p.add_argument("--uit", required=True, help="artikelen.json om te schrijven")
    p.add_argument("--rapport", help="Excel met te herstellen artikelen")
    p.add_argument("--zonder-subgroep", action="append", default=[], metavar="NAAM",
                   help="artikelen uit deze subgroep weglaten (mag vaker, bv. 'Manav Urunleri')")
    p.add_argument("--zonder-artikelen", metavar="BESTAND",
                   help="tekstbestand met artikelnummers die weggelaten worden (één per regel; na het nummer mag uitleg staan)")
    p.add_argument("--eigen", metavar="BESTAND",
                   help="csv met eigen aanpassingen: een andere naam in de app, of een los artikel dat in MPlus niet bestaat")
    p.add_argument("--verkocht", action="append", default=[], metavar="BESTAND",
                   help="verkoopoverzicht uit MPlus (csv); alleen artikelen die daarin verkocht zijn blijven (mag vaker)")
    p.add_argument("--nieuw-sinds", metavar="DD-MM-JJJJ",
                   help="bij --verkocht: artikelen die vanaf deze datum zijn aangemaakt blijven ook zonder verkoop")
    p.add_argument("--zonder-verpakkingen", action="store_true",
                   help="trays, dozen en multipacks weglaten waarvan het losse artikel ook bestaat")
    p.add_argument("--markeer-verpakkingen", action="store_true",
                   help="trays, dozen en multipacks waarvan het losse artikel ook bestaat blijven, maar de app vraagt daar om verpakkingen")
    p.add_argument("--weggelaten", help="Excel met wat is weggelaten, en de verpakkingen die zijn gebleven")
    p.add_argument("--verpakkingen", help="csv met trays en dozen die de app apart moet behandelen (zie hierboven)")
    a = p.parse_args()
    if not (a.alles or a.basis_excel or a.vorige):
        p.error("geef --alles, --basis-excel of --vorige")

    export = lees_export(a.export)
    eigen_namen, eigen_nieuw = lees_eigen(a.eigen, export) if a.eigen else ({}, [])
    for r in export:
        if r["artnr"].strip().upper() in eigen_namen:
            r["Omschrijving"] = eigen_namen[r["artnr"].strip().upper()]
    per_nummer = {r["Nummer"]: r for r in export}
    basis_barcodes = basis_uit_excel(a.basis_excel) if a.basis_excel else basis_uit_json(a.vorige) if a.vorige else {}

    in_basis = [r for r in export if r["Nummer"] in basis_barcodes]
    vervallen = [n for n in basis_barcodes if n not in per_nummer]
    if basis_barcodes and not in_basis:
        sys.exit("Geen enkel artikel uit de basislijst staat in de export; klopt het bestand?")
    grens = max(datum(r["Aanmaak"]) for r in (in_basis or export))
    nieuw = [r for r in export if r["Nummer"] not in basis_barcodes and datum(r["Aanmaak"]) > grens]
    gekozen = export if a.alles else in_basis + nieuw

    # Weglaten wat niet geteld wordt.
    subgroepen = {g.strip().lower() for g in a.zonder_subgroep}
    weg_groep = [r for r in gekozen if r.get("Subgroep", "").strip().lower() in subgroepen]
    gekozen = [r for r in gekozen if r.get("Subgroep", "").strip().lower() not in subgroepen]
    weg_los = []
    if a.zonder_artikelen:
        with open(a.zonder_artikelen, encoding="utf-8-sig") as f:
            nummers = {regel.split()[0].upper() for regel in f if regel.strip() and not regel.startswith("#")}
        onbekend = nummers - {r["artnr"].strip().upper() for r in gekozen}
        if onbekend:
            print(f"let op: {len(onbekend)} artikelnummers uit --zonder-artikelen staan niet (meer) in de lijst: {', '.join(sorted(onbekend))}")
        weg_los = [r for r in gekozen if r["artnr"].strip().upper() in nummers]
        gekozen = [r for r in gekozen if r["artnr"].strip().upper() not in nummers]
    koppels = koppel_verpakkingen(gekozen)
    weg_pak = {r["Nummer"] for r, _, oordeel, _ in koppels if oordeel == "zeker"} if a.zonder_verpakkingen else set()
    # Wat in --verpakkingen staat blijft altijd, net als het artikel waar een doos naar verwijst.
    apart = lees_verpakkingen(a.verpakkingen, gekozen) if a.verpakkingen else {}
    weg_pak -= set(apart) | {str(e["als"]) for e in apart.values() if "als" in e}
    if a.markeer_verpakkingen:
        if a.zonder_verpakkingen:
            p.error("--markeer-verpakkingen en --zonder-verpakkingen gaan niet samen")
        for r, per, oordeel, _ in koppels:
            if oordeel == "zeker":
                apart.setdefault(r["Nummer"], {"per": per})
    gekozen = [r for r in gekozen if r["Nummer"] not in weg_pak]

    # Alleen wat verkocht is. Een losse fles telt als verkocht wanneer zijn (weggelaten) tray verkocht is.
    weg_onverkocht = []
    if a.verkocht:
        verkocht = set().union(*(lees_verkocht(pad) for pad in a.verkocht))
        for r, _, _, los in koppels:
            if r["Nummer"] in weg_pak and r["Nummer"] in verkocht:
                verkocht.add(los["Nummer"])
        houden = set(apart) | {str(e["als"]) for e in apart.values() if "als" in e}
        houden |= {r["Nummer"] for r in gekozen if r["artnr"].strip().upper() in eigen_namen}
        sinds = dt.datetime.strptime(a.nieuw_sinds, "%d-%m-%Y") if a.nieuw_sinds else None
        blijft = lambda r: r["Nummer"] in verkocht or r["Nummer"] in houden or (sinds and datum(r["Aanmaak"]) >= sinds)
        weg_onverkocht = [r for r in gekozen if not blijft(r)]
        gekozen = [r for r in gekozen if blijft(r)]

    # Welke barcode hoort nu bij welk artikel (over de hele export)?
    eigenaar = collections.defaultdict(set)
    for r in export:
        if r["Barcode"].strip():
            eigenaar[kaal(r["Barcode"])].add(r["Nummer"])

    artikelen = []
    extra = 0
    for r in gekozen:
        barcodes = [r["Barcode"].strip()] if r["Barcode"].strip() else []
        # Oude barcodes uit de basis blijven geldig zolang geen ander artikel ze gebruikt:
        # er kunnen nog oude verpakkingen liggen.
        for oud in basis_barcodes.get(r["Nummer"], []):
            if not oud or kaal(oud) in {kaal(b) for b in barcodes}:
                continue
            if eigenaar.get(kaal(oud), set()) - {r["Nummer"]}:
                continue
            if gtin_klopt(oud) or (len(oud) in (11, 12) and gtin_klopt(oud.zfill(13))):
                barcodes.append(oud)
                extra += 1
        artikel = [int(r["Nummer"]), r["artnr"].strip(), " ".join(r["Omschrijving"].split()), barcodes]
        if r["Nummer"] in apart:
            artikel.append(apart[r["Nummer"]])
        artikelen.append(artikel)
    for e in eigen_nieuw:
        artikelen.append([e["nummer"], e["artnr"], e["naam"], []])
    artikelen.sort(key=lambda x: x[0])

    with open(a.uit, "w", encoding="utf-8") as f:
        json.dump(
            {
                "gemaakt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
                "nieuwste_basis": grens.strftime("%Y-%m-%d %H:%M"),
                "kolommen": ["nummer", "artikelnummer", "omschrijving", "barcodes", "verpakking (alleen bij trays en dozen)"],
                "artikelen": artikelen,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )

    # Controles voor het rapport
    def regel(r, *voor):
        return list(voor) + [
            int(r["Nummer"]), r["artnr"], " ".join(r["Omschrijving"].split()), r["Barcode"].strip(),
            getal(r.get("Voorraad", "")), r.get("Wijziging", "").split(" ")[0], r.get("Hoofdgroep", ""),
        ]

    kop = ["MPlus-nummer", "Artikelnummer", "Omschrijving", "Barcode in MPlus", "Voorraad in MPlus", "Laatst gewijzigd", "Hoofdgroep"]
    fout = [regel(r) for r in gekozen if r["Barcode"].strip() and gtin_klopt(r["Barcode"].strip()) is False]
    vreemd = [regel(r) for r in gekozen if r["Barcode"].strip() and gtin_klopt(r["Barcode"].strip()) is None]
    buiten_telling = ("Taze Kat.", "Vrijgesteld")
    zonder = sorted(
        (regel(r, soort_zonder_barcode(r)) for r in gekozen if not r["Barcode"].strip() and r.get("Hoofdgroep") not in buiten_telling),
        key=lambda x: (x[0], x[3]),
    )
    per_barcode = collections.defaultdict(list)
    per_artnr = collections.defaultdict(list)
    for r in gekozen:
        if r["Barcode"].strip():
            per_barcode[kaal(r["Barcode"])].append(r)
        per_artnr[r["artnr"].strip()].append(r)
    dubbel_barcode = [regel(r) for groep in per_barcode.values() if len(groep) > 1 for r in groep]
    dubbel_artnr = [regel(r) for _, groep in sorted(per_artnr.items()) if len(groep) > 1 for r in groep]

    if a.rapport:
        schrijf_rapport(
            a.rapport,
            [
                ("Fout controlecijfer", "De barcode in MPlus klopt niet met zijn controlecijfer, waarschijnlijk een typfout. De app herkent dit product niet bij het scannen.", kop, fout),
                ("Zonder barcode", "Gewone producten zonder barcode in MPlus (vers en statiegeld staan er niet bij). Deze kunnen niet gescand worden.", ["Indeling"] + kop, zonder),
                ("Dubbele barcode", "Dezelfde barcode staat bij meer dan één product. De app laat de medewerker dan kiezen.", kop, dubbel_barcode),
                ("Dubbel artikelnummer", "Hetzelfde artikelnummer hoort bij meer dan één product. De telling gebruikt daarom ook het MPlus-nummer.", kop, dubbel_artnr),
                ("Afwijkende barcode", "Geen gewone EAN- of UPC-barcode (afwijkende lengte of letters). Ter controle: dit kan bewust zo zijn.", kop, vreemd),
            ],
        )

    if a.weggelaten:
        schoon = lambda r: " ".join(r["Omschrijving"].split())
        kop_pak = ["MPlus-nummer", "Artikelnummer", "Barcode", "Omschrijving", "Per verpakking", "Los artikel", "Artikelnummer los", "Barcode los"]

        def pakregels(oordeel):
            return sorted(
                ([int(r["Nummer"]), r["artnr"], r["Barcode"].strip(), schoon(r), n,
                  schoon(los) if los else "", los["artnr"] if los else "", los["Barcode"].strip() if los else ""]
                 for r, n, o, los in koppels if o == oordeel),
                key=lambda x: plat(x[3]),
            )

        weg = "Weggelaten uit de app" if a.zonder_verpakkingen else "Niet weggelaten"
        schrijf_rapport(
            a.weggelaten,
            [
                ("Weg - groep", "Weggelaten uit de app: alle artikelen uit deze subgroepen.",
                 ["MPlus-nummer", "Artikelnummer", "Barcode", "Omschrijving", "Hoofdgroep", "Subgroep"],
                 sorted(([int(r["Nummer"]), r["artnr"], r["Barcode"].strip(), schoon(r), r.get("Hoofdgroep", ""), r.get("Subgroep", "")] for r in weg_groep), key=lambda x: (x[5], plat(x[3])))),
                ("Eigen artikelen", "Artikelen in de app die in MPlus niet bestaan, en artikelen met een andere naam in de app. Bij een eigen artikel is 1 stuk een deel van het MPlus-artikel waar het bij hoort.",
                 ["Nummer in de telling", "Artikelnummer in de telling", "Naam in de app", "Hoort bij MPlus-nummer", "Hoort bij artikelnummer", "Naam in MPlus", "Stuks per verpakking"],
                 [[e["nummer"], e["artnr"], e["naam"], int(e["bron"]["Nummer"]), e["bron"]["artnr"], schoon(e["bron"]), e["per"]] for e in eigen_nieuw]
                 + [[int(r["Nummer"]), r["artnr"], schoon(r), int(r["Nummer"]), r["artnr"], "(zelfde artikel, andere naam in de app)", 1] for r in export if r["artnr"].strip().upper() in eigen_namen]),
                ("Weg - opgegeven", "Weggelaten uit de app: artikelen die apart zijn opgegeven.",
                 ["MPlus-nummer", "Artikelnummer", "Barcode", "Omschrijving", "Hoofdgroep", "Subgroep"],
                 sorted(([int(r["Nummer"]), r["artnr"], r["Barcode"].strip(), schoon(r), r.get("Hoofdgroep", ""), r.get("Subgroep", "")] for r in weg_los), key=lambda x: plat(x[3]))),
                ("Weg - niet verkocht", "Weggelaten uit de app: niet verkocht in de opgegeven verkoopoverzichten. Wordt zo'n product toch gescand, dan komt het als onbekende barcode binnen.",
                 ["MPlus-nummer", "Artikelnummer", "Barcode", "Omschrijving", "Hoofdgroep", "Voorraad in MPlus", "Aangemaakt"],
                 sorted(([int(r["Nummer"]), r["artnr"], r["Barcode"].strip(), schoon(r), r.get("Hoofdgroep", ""), getal(r.get("Voorraad", "")), r["Aanmaak"].split(" ")[0]] for r in weg_onverkocht), key=lambda x: plat(x[3]))),
                ("Weg - verpakking", weg + ": verpakkingen waarvan het losse artikel met dezelfde naam en maat bestaat. Tel de losse stuks op het losse artikel.", kop_pak, pakregels("zeker")),
                ("Blijft - twijfel", "Blijft in de app: er is een los artikel van hetzelfde merk en dezelfde maat, maar met een andere naam (kan een andere smaak zijn). Zelf nakijken.", kop_pak, pakregels("twijfel")),
                ("Blijft - geen los artikel", "Blijft in de app: van dit product bestaat alleen de verpakking. Tel hier het aantal verpakkingen.", kop_pak, pakregels("geen")),
            ],
        )

    if a.verkocht:
        print(f"niet verkocht en daarom weggelaten: {len(weg_onverkocht)}")
    print(f"weggelaten: {len(weg_los)} opgegeven artikelen, {len(weg_groep)} uit subgroepen, {len(weg_pak)} verpakkingen met een los artikel; "
          f"verpakkingen die blijven: {sum(1 for k in koppels if k[2] == 'twijfel')} twijfel, {sum(1 for k in koppels if k[2] == 'geen')} zonder los artikel")
    if a.eigen:
        print(f"eigen aanpassingen: {len(eigen_nieuw)} nieuwe artikelen, {len(eigen_namen)} met een andere naam")
    if apart:
        print(f"aparte verpakkingen: {sum(1 for e in apart.values() if 'per' in e)} alleen als verpakking, {sum(1 for e in apart.values() if 'als' in e)} tellen als losse stuks")
    print(f"export: {len(export)} artikelen")
    print(f"basis: {len(basis_barcodes)}, waarvan {len(in_basis)} nog in de export en {len(vervallen)} vervallen")
    print(f"nieuwste artikel in de basis aangemaakt op {grens:%d-%m-%Y %H:%M}; daarna aangemaakt: {len(nieuw)}")
    print(f"in de app: {len(artikelen)} artikelen, {sum(1 for x in artikelen if x[3])} met barcode, {extra} extra oude barcodes")
    print(f"rapport: fout controlecijfer {len(fout)}, zonder barcode {len(zonder)}, dubbele barcode {len(dubbel_barcode)}, "
          f"dubbel artikelnummer {len(dubbel_artnr)}, afwijkend {len(vreemd)}")


if __name__ == "__main__":
    main()
