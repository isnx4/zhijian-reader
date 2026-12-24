"""Generate two tiny EPUBs that reproduce real-world cover-page structures.

* cover-svg.epub: the cover XHTML wraps the image in inline <svg><image ...>.
  (like books produced by Sigil / 多看的漫画 or some z-library rips)
* cover-linear-no.epub: the cover XHTML is marked linear="no" in the spine and
  named through the OPF guide (like EasyPub output).
Both must still show the cover as the first page in 纸间.
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "tests" / "fixtures"


def cover_jpeg(title: str, accent: str) -> bytes:
    w, h = 600, 800
    image = Image.new("RGB", (w, h), "#e9e0ce")
    draw = ImageDraw.Draw(image)
    draw.rectangle((34, 34, w - 34, h - 34), outline=accent, width=8)
    for i in range(5):
        draw.ellipse((90 + i * 86, 120 + (i % 2) * 60, 160 + i * 86, 190 + (i % 2) * 60), outline=accent, width=5)
    font = None
    for candidate in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/arial.ttf"):
        if Path(candidate).exists():
            try:
                font = ImageFont.truetype(candidate, 58)
                break
            except OSError:
                continue
    if font is None:
        font = ImageFont.load_default()
    box = draw.textbbox((0, 0), title, font=font)
    draw.text(((w - (box[2] - box[0])) // 2, 520), title, fill=accent, font=font)
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=84, optimize=True)
    return buf.getvalue()


def container() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
        '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n'
    )


def make_book(name: str, title: str, cover_body: str, cover_linear_no: bool, accent: str) -> None:
    cover_img = cover_jpeg("封面", accent)
    cover_linear = ' linear="no"' if cover_linear_no else ''
    chapter = lambda i: (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第 %d 章</title></head>'
        '<body><h1>第 %d 章</h1><p>这是用于验证封面页之后的正文。</p></body></html>\n' % (i, i)
    )
    opf = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<package version="2.0" unique-identifier="bookid" xmlns="http://www.idpf.org/2007/opf">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        f'    <dc:identifier id="bookid">{name}-fixture</dc:identifier>\n'
        f'    <dc:title>{title}</dc:title><dc:creator>纸间测试</dc:creator><dc:language>zh-CN</dc:language>\n'
        '    <meta name="cover" content="cover-image"/>\n'
        '  </metadata>\n'
        '  <manifest>\n'
        '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n'
        '    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>\n'
        '    <item id="cover-image" href="images/cover.jpg" media-type="image/jpeg"/>\n'
        '    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>\n'
        '    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>\n'
        '  </manifest>\n'
        '  <spine toc="ncx">\n'
        f'    <itemref idref="cover"{cover_linear}/>\n'
        '    <itemref idref="ch1"/><itemref idref="ch2"/>\n'
        '  </spine>\n'
        '  <guide><reference href="cover.xhtml" type="cover" title="封面"/></guide>\n'
        '</package>\n'
    )
    ncx = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>' + title + '</text></docTitle><navMap>'
        '<navPoint id="n1" playOrder="1"><navLabel><text>封面</text></navLabel><content src="cover.xhtml"/></navPoint>'
        '<navPoint id="n2" playOrder="2"><navLabel><text>第 1 章</text></navLabel><content src="chapter1.xhtml"/></navPoint>'
        '<navPoint id="n3" playOrder="3"><navLabel><text>第 2 章</text></navLabel><content src="chapter2.xhtml"/></navPoint>'
        '</navMap></ncx>\n'
    )
    cover_page = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">'
        '<head><title>封面</title></head><body>' + cover_body + '</body></html>\n'
    )
    out = OUT_DIR / name
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", container(), compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/toc.ncx", ncx, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/cover.xhtml", cover_page, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/images/cover.jpg", cover_img, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/chapter1.xhtml", chapter(1), compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/chapter2.xhtml", chapter(2), compress_type=zipfile.ZIP_DEFLATED)
    print(f"Wrote {out} ({out.stat().st_size / 1024:.1f} KB)")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    make_book(
        "cover-svg.epub",
        "封面测试 · SVG 封面",
        '<div style="text-align:center"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800" width="100%" height="100%">'
        '<image width="600" height="800" xlink:href="images/cover.jpg"/></svg></div>',
        cover_linear_no=False,
        accent="#8a3f35",
    )
    make_book(
        "cover-linear-no.epub",
        "封面测试 · linear=no 封面",
        '<div style="text-align:center"><img src="images/cover.jpg" alt="封面" /></div>',
        cover_linear_no=True,
        accent="#2c5f56",
    )


if __name__ == "__main__":
    main()
