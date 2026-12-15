"""Maakt de icoontjes van de app: witte streepjescode op een groen vlak.

Gebruik:  python3 maak_icoon.py ../../icons
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

GROEN = (20, 83, 45)
WIT = (255, 255, 255)
# Breedtes van de strepen en de ruimtes ertussen, om en om (streep, ruimte, ...).
STREPEN = [3, 2, 1, 2, 4, 1, 1, 3, 2, 1, 3, 2, 1, 1, 4, 2, 2]


def icoon(maat: int) -> Image.Image:
    schaal = 4  # groter tekenen en verkleinen geeft gladde randen
    m = maat * schaal
    beeld = Image.new('RGB', (m, m), GROEN)
    teken = ImageDraw.Draw(beeld)
    breedte = m * 0.60
    hoogte = m * 0.42
    eenheid = breedte / sum(STREPEN)
    x = (m - breedte) / 2
    boven = (m - hoogte) / 2
    for i, deel in enumerate(STREPEN):
        if i % 2 == 0:
            teken.rectangle([round(x), round(boven), round(x + deel * eenheid) - 1, round(boven + hoogte)], fill=WIT)
        x += deel * eenheid
    return beeld.resize((maat, maat), Image.LANCZOS)


def main() -> None:
    uit = Path(sys.argv[1])
    uit.mkdir(parents=True, exist_ok=True)
    for maat in (180, 192, 512):
        icoon(maat).save(uit / f'icoon-{maat}.png', optimize=True)


if __name__ == '__main__':
    main()
