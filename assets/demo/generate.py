"""Images of the in-app demo mode (src/lib/demo/): a fake student card, its barcode and an Izly payment QR code.

Same drawings as tests/mock-api/images/generate.py, labelled "DEMO": no university or Izly branding, nothing that
could pass for a real card or a payable code. Run `python3 assets/demo/generate.py` (Pillow) after changing them.
"""
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent


def font(size, bold=False):
    names = ["DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", "Arial Bold.ttf" if bold else "Arial.ttf",
             "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf"]
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


def card():
    w, h = 1012, 638
    img = Image.new("RGB", (w, h), "#f1f5f9")
    d = ImageDraw.Draw(img)
    # Diagonal stripes: never mistaken for a real card.
    for x in range(-h, w, 120):
        d.line([(x, h), (x + h, 0)], fill="#e2e8f0", width=36)
    d.rectangle([0, 0, w, 120], fill="#475569")
    d.text((40, 32), "DEMO STUDENT CARD", font=font(48, True), fill="white")
    d.rounded_rectangle([40, 170, 290, 470], radius=18, fill="#cbd5e1")
    d.ellipse([115, 210, 215, 310], fill="#94a3b8")
    d.rounded_rectangle([85, 330, 245, 460], radius=60, fill="#94a3b8")
    d.text((330, 190), "Étudiant Démo", font=font(52, True), fill="#0f172a")
    d.text((330, 270), "Beacon demo mode", font=font(36), fill="#334155")
    d.text((330, 320), "Not a real card", font=font(36), fill="#334155")
    d.text((330, 400), "N° DEMO-0000000", font=font(34, True), fill="#0f172a")
    d.text((40, 560), "Fictional demo data — not issued by any university", font=font(28), fill="#64748b")
    img.save(HERE / "card.png", optimize=True)


def barcode():
    rng = random.Random(42)
    w, h = 900, 260
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    x = 40
    while x < w - 60:
        bar = rng.choice([3, 3, 6, 9])
        d.rectangle([x, 20, x + bar - 1, 200], fill="black")
        x += bar + rng.choice([3, 6, 9])
    d.text((w // 2, 230), "DEMO-0000000", font=font(30, True), fill="black", anchor="mm")
    img.save(HERE / "barcode.png", optimize=True)


def qr():
    rng = random.Random(7)
    n, cell, quiet = 29, 12, 4
    size = (n + 2 * quiet) * cell
    img = Image.new("RGB", (size, size), "white")
    d = ImageDraw.Draw(img)

    def module(r, c):
        x, y = (c + quiet) * cell, (r + quiet) * cell
        d.rectangle([x, y, x + cell - 1, y + cell - 1], fill="black")

    finders = [(0, 0), (0, n - 7), (n - 7, 0)]
    def in_finder(r, c):
        return any(fr - 1 <= r <= fr + 7 and fc - 1 <= c <= fc + 7 for fr, fc in finders)
    for fr, fc in finders:
        for r in range(7):
            for c in range(7):
                if r in (0, 6) or c in (0, 6) or (2 <= r <= 4 and 2 <= c <= 4):
                    module(fr + r, fc + c)
    for r in range(n):
        for c in range(n):
            if not in_finder(r, c) and rng.random() < 0.5:
                module(r, c)
    # Not a scannable payment code: a "DEMO" label in the middle.
    m = size // 2
    d.rectangle([m - 70, m - 26, m + 70, m + 26], fill="white")
    d.text((m, m), "DEMO", font=font(36, True), fill="black", anchor="mm")
    img.save(HERE / "qr.png", optimize=True)


if __name__ == "__main__":
    card()
    barcode()
    qr()
