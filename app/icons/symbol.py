# Zeichnet die Programmsymbole: vier Winkel um ein dicht gepacktes Quadrat.
# Aufruf: python3 app/icons/symbol.py   (braucht Pillow)
# Die Kopfzeile zeigt dasselbe Logo als SVG, siehe ui/index.html.
from math import cos, radians, sin
from pathlib import Path

from PIL import Image, ImageDraw

HELL, GRUND = "#e9e9e9", "#2e2e2e"
FEIN = 16  # so viel größer zeichnen, dann verkleinern
ordner = Path(__file__).parent

# Raster 48 × 48. Jeder Strich ist ein Linienzug mit runden Enden.
MITTE, KERNMITTE, RUNDUNG, FARBE = 24, 24, 6, "#e8505b"
WINKEL = [(6, 15), (6, 9), (6.9, 6.9), (9, 6), (15, 6)]
drehe = lambda p, a: (24 + (p[0] - 24) * cos(a) - (p[1] - 24) * sin(a), 24 + (p[0] - 24) * sin(a) + (p[1] - 24) * cos(a))
STRICHE = [[drehe(p, radians(90 * i)) for p in WINKEL] for i in range(4)]
KERN = [(19.5, 19.5), (28.5, 19.5), (28.5, 28.5), (19.5, 28.5)]


def symbol(px):
    s = px * FEIN
    bild = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(bild)
    d.rounded_rectangle((0, 0, s - 1, s - 1), s * 0.22, fill=GRUND)
    # Kleine Symbole füllen die Fläche stärker und haben dickere Striche.
    groesse, strich, kern = (0.9, 5.2, 1.15) if px <= 24 else (0.82, 4.6, 1.08) if px <= 48 else (0.74, 4, 1)
    k = s * groesse / 48
    punkt = lambda p, f=1: (s / 2 + (p[0] - 24) * k * f, s / 2 + (p[1] - MITTE) * k * f)

    def rund(punkte, breite, farbe):  # Linienzug mit runden Enden und Ecken
        d.line(punkte, fill=farbe, width=round(breite))
        for x, y in punkte:
            d.ellipse((x - breite / 2, y - breite / 2, x + breite / 2, y + breite / 2), fill=farbe)

    for zug in STRICHE:
        rund([punkt(p) for p in zug], strich * k, HELL)
    ecken = [(24 + (x - 24) * kern, KERNMITTE + (y - KERNMITTE) * kern) for x, y in KERN]
    ecken = [punkt(p) for p in ecken]
    d.polygon(ecken, fill=FARBE)
    rund(ecken + ecken[:1], RUNDUNG * k, FARBE)
    return bild.resize((px, px), Image.LANCZOS)


groessen = [256, 128, 64, 48, 40, 32, 24, 20, 16]
bilder = [symbol(p) for p in groessen]
bilder[0].save(ordner / "icon.ico", sizes=[(p, p) for p in groessen], append_images=bilder[1:])
symbol(32).save(ordner / "32x32.png")
symbol(128).save(ordner / "128x128.png")
symbol(512).save(ordner / "icon.png")
