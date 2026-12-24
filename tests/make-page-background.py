"""Generate a small synthetic custom page-background image for tests/screenshots."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "page-background.jpg"


def main() -> None:
    w, h = 1400, 1000
    image = Image.new("RGB", (w, h), "#f4ead9")
    draw = ImageDraw.Draw(image)
    # Soft dawn bands.
    for y in range(h):
        t = y / (h - 1)
        r = int(246 - 32 * t)
        g = int(231 - 22 * t)
        b = int(208 - 8 * t)
        draw.line((0, y, w, y), fill=(r, g, b))
    # A warm sun and layered hills, kept low-contrast so text remains readable.
    draw.ellipse((w * 0.64, h * 0.12, w * 0.64 + 250, h * 0.12 + 250), fill="#e8b187")
    draw.polygon([(0, h), (0, int(h * 0.72)), (int(w * 0.2), int(h * 0.6)), (int(w * 0.38), int(h * 0.76)), (int(w * 0.58), int(h * 0.55)), (w, int(h * 0.78)), (w, h)], fill="#c8b79f")
    draw.polygon([(0, h), (0, int(h * 0.83)), (int(w * 0.25), int(h * 0.72)), (int(w * 0.48), int(h * 0.88)), (int(w * 0.7), int(h * 0.7)), (w, int(h * 0.86)), (w, h)], fill="#a6b4a3")
    draw.polygon([(0, h), (0, int(h * 0.93)), (int(w * 0.35), int(h * 0.84)), (int(w * 0.62), int(h * 0.95)), (w, int(h * 0.87)), (w, h)], fill="#879b8f")
    image = image.filter(ImageFilter.GaussianBlur(radius=1.2))
    image.save(OUT, "JPEG", quality=86, optimize=True)
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
