"""Generate a tiny synthetic manga EPUB for the comic-mode end-to-end test.

The fixture mirrors the structure of real Kmoe-style manga EPUBs:
book-type=comic, fixed-layout, page-progression-direction=rtl, one image per
spine item. Four pages include portrait pages and one landscape spread.
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "comic-sample.epub"
PAGES = [
    ("p1.jpg", 600, 900, "封面", "#f5ead7", "#b95a3d"),
    ("p2.jpg", 600, 900, "第 1 页", "#e8f1ef", "#2c5f56"),
    ("p3.jpg", 1200, 900, "第 2 页 · 跨页", "#f4e7ec", "#8a3f62"),
    ("p4.jpg", 600, 1000, "第 3 页", "#edf1fa", "#334b8b"),
]


def make_image(width: int, height: int, label: str, bg: str, accent: str) -> bytes:
    image = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(image)
    # A few simple shapes make the pages visually distinct without external art.
    for i in range(7):
        x0 = int(width * (0.08 + i * 0.12))
        y0 = int(height * (0.08 + (i % 3) * 0.24))
        draw.ellipse(
            (x0, y0, x0 + int(width * 0.2), y0 + int(width * 0.2)),
            outline=accent,
            width=max(4, width // 120),
        )
    font = None
    for candidate in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/arial.ttf"):
        if Path(candidate).exists():
            try:
                font = ImageFont.truetype(candidate, max(28, width // 12))
                break
            except OSError:
                continue
    if font is None:
        font = ImageFont.load_default()
    box = draw.textbbox((0, 0), label, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    draw.rectangle(
        (int(width * 0.08), int(height * 0.64), int(width * 0.08) + tw + 44, int(height * 0.64) + th + 40),
        fill="#ffffff",
    )
    draw.text((int(width * 0.08) + 22, int(height * 0.64) + 20), label, fill=accent, font=font)
    member = Path(label).stem
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=82, optimize=True)
    return buffer.getvalue()


def xhtml(title: str, image_name: str, alt: str) -> str:
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml">\n'
        f'<head><title>{title}</title><meta name="viewport" content="width=768,height=1024" />'
        '<link rel="stylesheet" href="css/style.css" /></head>\n'
        '<body><div class="page"><img src="images/' + image_name + '" alt="' + alt + '" class="singlePage" /></div></body>\n'
        '</html>\n'
    )


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    images = {name: make_image(w, h, label, bg, accent) for name, w, h, label, bg, accent in PAGES}
    manifest = [
        '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />',
    ]
    for i, (name, *_rest) in enumerate(PAGES, start=1):
        manifest.append(f'    <item id="page{i}" href="page{i}.xhtml" media-type="application/xhtml+xml" />')
        manifest.append(f'    <item id="img{i}" href="images/{name}" media-type="image/jpeg" />')
    spine = "\n".join(f'    <itemref idref="page{i}" />' for i in range(1, len(PAGES) + 1))
    navpoints = "\n".join(
        f'    <navPoint id="nav{i}" playOrder="{i}"><navLabel><text>{label}</text></navLabel>'
        f'<content src="page{i}.xhtml" /></navPoint>'
        for i, (_name, _w, _h, label, _bg, _accent) in enumerate(PAGES, start=1)
    )
    opf = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package version="3.0" unique-identifier="bookid" xmlns="http://www.idpf.org/2007/opf" '
        'prefix="rendition: http://www.idpf.org/vocab/rendition/#">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        '    <dc:identifier id="bookid">zhijian-comic-fixture-1</dc:identifier>\n'
        '    <dc:title>星与海 · 漫画测试</dc:title>\n'
        '    <dc:creator>纸间测试</dc:creator>\n'
        '    <dc:language>zh-CN</dc:language>\n'
        '    <meta property="rendition:layout">pre-paginated</meta>\n'
        '    <meta property="rendition:spread">landscape</meta>\n'
        '    <meta name="book-type" content="comic" />\n'
        '    <meta name="fixed-layout" content="true" />\n'
        '    <meta name="orientation-lock" content="portrait" />\n'
        '    <meta name="original-resolution" content="768x1024" />\n'
        '    <meta name="cover" content="img1" />\n'
        '  </metadata>\n'
        '  <manifest>\n' + "\n".join(manifest) + '\n  </manifest>\n'
        '  <spine page-progression-direction="rtl" toc="ncx">\n' + spine + '\n  </spine>\n'
        '</package>\n'
    )
    ncx = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n'
        '  <head><meta name="dtb:uid" content="zhijian-comic-fixture-1" /><meta name="dtb:depth" content="1" /></head>\n'
        '  <docTitle><text>星与海 · 漫画测试</text></docTitle>\n'
        '  <navMap>\n' + navpoints + '\n  </navMap>\n'
        '</ncx>\n'
    )
    container = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        '  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" /></rootfiles>\n'
        '</container>\n'
    )
    with zipfile.ZipFile(OUT, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", container, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/toc.ncx", ncx, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(
            "OEBPS/css/style.css",
            ".page{margin:0;padding:0;text-align:center}img{max-width:100%;max-height:100vh}",
            compress_type=zipfile.ZIP_DEFLATED,
        )
        for i, (name, _w, _h, label, _bg, _accent) in enumerate(PAGES, start=1):
            z.writestr(f"OEBPS/page{i}.xhtml", xhtml(label, name, label), compress_type=zipfile.ZIP_DEFLATED)
            z.writestr(f"OEBPS/images/{name}", images[name], compress_type=zipfile.ZIP_DEFLATED)
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB, {len(PAGES)} pages)")


if __name__ == "__main__":
    main()
