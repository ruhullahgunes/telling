"""Maakt nep-camerabeelden (MJPEG) met een EAN-13, EAN-8 of ITF-14 streepjescode.

Eén streepjescode die steeds in beeld is:
    python3 maak_video.py ean13 8690576029004 uit.mjpeg [module] [vaagheid]

Een reeks: stukken met een streepjescode en stukken zonder (leeg), in beelden van 1/30 s:
    python3 maak_video.py reeks uit.mjpeg ean13:8690576029004:90 leeg::45 ean13:4006381333931:90:2 leeg::45
(het vierde getal is de streepdikte in beeldpunten; standaard 4)
"""
import io
import sys

from PIL import Image, ImageDraw, ImageFilter

L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
ITF = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010']
ACHTERGROND = (120, 128, 120)


def ean13(c):
    bits = '101'
    for i, d in enumerate(c[1:7]):
        bits += (L if PAR[int(c[0])][i] == 'L' else G)[int(d)]
    bits += '01010'
    for d in c[7:]:
        bits += R[int(d)]
    return bits + '101'


def ean8(c):
    return '101' + ''.join(L[int(d)] for d in c[:4]) + '01010' + ''.join(R[int(d)] for d in c[4:]) + '101'


def itf(c):
    # smal = 1 module, breed = 3 modules; start 'nnnn', stop 'Wnn'
    out = '1010'
    for i in range(0, len(c), 2):
        a, b = ITF[int(c[i])], ITF[int(c[i + 1])]
        for x, y in zip(a, b):
            out += '1' * (3 if x == '1' else 1) + '0' * (3 if y == '1' else 1)
    return out + '111' + '0' + '1'


SOORTEN = {'ean13': ean13, 'ean8': ean8, 'itf': itf}


def beeld(bits, w, h, module, dx=0, dy=0, blur=0.0, hoek=0.0):
    img = Image.new('RGB', (w, h), ACHTERGROND)
    if bits:
        bw = len(bits) * module
        bh = int(bw * 0.45)
        q = module * 12
        lab = Image.new('RGB', (bw + 2 * q, bh + 2 * q), 'white')
        d = ImageDraw.Draw(lab)
        for i, b in enumerate(bits):
            if b == '1':
                d.rectangle([q + i * module, q, q + (i + 1) * module - 1, q + bh], fill='black')
        if hoek:
            lab = lab.rotate(hoek, expand=True, fillcolor=ACHTERGROND, resample=Image.BICUBIC)
        img.paste(lab, ((w - lab.width) // 2 + dx, int(h * 0.38) - lab.height // 2 + dy))
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    return img


def jpeg(img):
    b = io.BytesIO()
    img.save(b, 'JPEG', quality=88)
    return b.getvalue()


def stuk(bits, aantal, module, blur):
    """Geeft `aantal` beelden; de streepjescode beweegt en draait een klein beetje."""
    # Twaalf verschillende beelden is genoeg; daarna herhalen ze zich.
    los = [jpeg(beeld(bits, 1280, 720, module, dx=(i % 5) - 2, dy=(i % 3) - 1, blur=blur, hoek=(i % 4) - 1.5)) for i in range(min(aantal, 12))]
    return [los[i % len(los)] for i in range(aantal)]


def main():
    if sys.argv[1] == 'reeks':
        uit = sys.argv[2]
        beelden = []
        for deel in sys.argv[3:]:
            soort, code, aantal, *rest = deel.split(':')
            bits = SOORTEN[soort](code) if soort != 'leeg' else ''
            beelden += stuk(bits, int(aantal), int(rest[0]) if rest else 4, 0.6)
    else:
        soort, code, uit = sys.argv[1], sys.argv[2], sys.argv[3]
        module = int(sys.argv[4]) if len(sys.argv) > 4 else 4
        blur = float(sys.argv[5]) if len(sys.argv) > 5 else 0.6
        beelden = stuk(SOORTEN[soort](code), 30, module, blur)
    with open(uit, 'wb') as f:
        for b in beelden:
            f.write(b)
    print('ok', uit, len(beelden), 'beelden')


if __name__ == '__main__':
    main()
