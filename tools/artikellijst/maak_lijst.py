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

Prijzen, leveranciers en voorraad uit de export komen niet in artikelen.json.

Voorbeelden:
  python3 maak_lijst.py --export EXPORT.csv --alles --uit artikelen.json --rapport te_herstellen.xlsx
  python3 maak_lijst.py --export EXPORT.csv --basis-excel LIJST.xlsx --uit artikelen.json
"""

import argparse
import collections
import csv
import datetime as dt
import json
import re
import sys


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
    a = p.parse_args()
    if not (a.alles or a.basis_excel or a.vorige):
        p.error("geef --alles, --basis-excel of --vorige")

    export = lees_export(a.export)
    per_nummer = {r["Nummer"]: r for r in export}
    basis_barcodes = basis_uit_excel(a.basis_excel) if a.basis_excel else basis_uit_json(a.vorige) if a.vorige else {}

    in_basis = [r for r in export if r["Nummer"] in basis_barcodes]
    vervallen = [n for n in basis_barcodes if n not in per_nummer]
    if basis_barcodes and not in_basis:
        sys.exit("Geen enkel artikel uit de basislijst staat in de export; klopt het bestand?")
    grens = max(datum(r["Aanmaak"]) for r in (in_basis or export))
    nieuw = [r for r in export if r["Nummer"] not in basis_barcodes and datum(r["Aanmaak"]) > grens]
    gekozen = export if a.alles else in_basis + nieuw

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
        artikelen.append([int(r["Nummer"]), r["artnr"].strip(), " ".join(r["Omschrijving"].split()), barcodes])
    artikelen.sort(key=lambda x: x[0])

    with open(a.uit, "w", encoding="utf-8") as f:
        json.dump(
            {
                "gemaakt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
                "nieuwste_basis": grens.strftime("%Y-%m-%d %H:%M"),
                "kolommen": ["nummer", "artikelnummer", "omschrijving", "barcodes"],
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

    print(f"export: {len(export)} artikelen")
    print(f"basis: {len(basis_barcodes)}, waarvan {len(in_basis)} nog in de export en {len(vervallen)} vervallen")
    print(f"nieuwste artikel in de basis aangemaakt op {grens:%d-%m-%Y %H:%M}; daarna aangemaakt: {len(nieuw)}")
    print(f"in de app: {len(artikelen)} artikelen, {sum(1 for x in artikelen if x[3])} met barcode, {extra} extra oude barcodes")
    print(f"rapport: fout controlecijfer {len(fout)}, zonder barcode {len(zonder)}, dubbele barcode {len(dubbel_barcode)}, "
          f"dubbel artikelnummer {len(dubbel_artnr)}, afwijkend {len(vreemd)}")


if __name__ == "__main__":
    main()
