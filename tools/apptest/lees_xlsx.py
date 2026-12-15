"""Leest een Excel-bestand en schrijft de inhoud als JSON: { tabblad: [[cel, ...], ...] }.

Gebruik:  python3 lees_xlsx.py bestand.xlsx
"""
import json
import sys
import warnings
import zipfile

import openpyxl

warnings.simplefilter('error')  # elke waarschuwing van de lezer telt als fout

pad = sys.argv[1]
assert zipfile.ZipFile(pad).testzip() is None
boek = openpyxl.load_workbook(pad)
uit = {}
for blad in boek.worksheets:
    uit[blad.title] = [[cel for cel in rij] for rij in blad.iter_rows(values_only=True)]
uit['__vet'] = {blad.title: [bool(c.font.bold) for c in next(blad.iter_rows(min_row=1, max_row=1))] for blad in boek.worksheets}
json.dump(uit, sys.stdout, ensure_ascii=False)
