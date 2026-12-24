"""Generate the original demo EPUB 《把日子读慢》 from slow-days.md.

Run: python tools/demo/build_epub.py
"""
from __future__ import annotations

import html
import io
import math
import random
import re
import shutil
import uuid
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
CONTENT = ROOT / "tools" / "demo" / "content"
OUT = ROOT / "resources" / "demo"
OUT.mkdir(parents=True, exist_ok=True)

SERIF = "C:/Windows/Fonts/NotoSerifSC-VF.ttf"
SANS = "C:/Windows/Fonts/NotoSansSC-VF.ttf"

INK = (31, 43, 36)
PAPER = (244, 237, 224)
ORANGE = (206, 96, 60)


def font(size: int, family: str = SERIF) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(family, size=size)


def add_grain(img: Image.Image, strength: int = 10) -> Image.Image:
    rng = random.Random(42)
    noise = Image.new("L", img.size)
    px = noise.load()
    for y in range(0, img.height, 2):
        for x in range(0, img.width, 2):
            v = rng.randint(0, strength)
            px[x, y] = v
            if x + 1 < img.width:
                px[x + 1, y] = v
            if y + 1 < img.height:
                px[x, y + 1] = v
                px[x + 1, y + 1] = v
    overlay = Image.new("RGB", img.size, (72, 56, 34))
    return Image.composite(overlay, img, noise.point(lambda p: int(p * 0.55)))


def vertical_text(draw: ImageDraw.ImageDraw, text: str, center_x: int, top: int, size: int, gap: int, fill, fnt=None):
    fnt = fnt or font(size)
    y = top
    for ch in text:
        box = draw.textbbox((0, 0), ch, font=fnt)
        w = box[2] - box[0]
        h = box[3] - box[1]
        draw.text((center_x - w / 2 - box[0], y - box[1]), ch, font=fnt, fill=fill)
        y += h + gap
    return y


def draw_window_art(size: tuple[int, int], cover: bool = False) -> Image.Image:
    W, H = size
    img = Image.new("RGB", (W, H), PAPER)
    draw = ImageDraw.Draw(img)

    # Warm paper wash and a soft pool of daylight.
    wash = Image.new("RGB", (W, H), PAPER)
    wd = ImageDraw.Draw(wash)
    for y in range(H):
        t = y / H
        c = (int(247 - 9 * t), int(241 - 12 * t), int(230 - 14 * t))
        wd.line((0, y, W, y), fill=c)
    img = wash
    draw = ImageDraw.Draw(img)

    # Arch window geometry (left / centre on the cover; centred lower on the illustration).
    if cover:
        ax1, ay1, ax2, ay2 = 118, 318, 552, 1010
    else:
        ax1, ay1, ax2, ay2 = 190, 150, 940, 770
    arch_r = (ax2 - ax1) / 2

    arch_mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(arch_mask)
    md.rounded_rectangle((ax1, ay1, ax2, ay2), radius=int(arch_r), fill=255)
    # Flatten the bottom corners so the arch reads as a window, not a pill.
    md.rectangle((ax1, ay2 - 60, ax2, ay2), fill=255)

    # Scene seen through the window.
    scene = Image.new("RGB", (W, H), (240, 205, 156))
    sd = ImageDraw.Draw(scene)
    for y in range(ay1, ay2 + 1):
        t = (y - ay1) / max(1, ay2 - ay1)
        c = (int(247 - 20 * t), int(216 - 42 * t), int(174 - 54 * t))
        sd.line((0, y, W, y), fill=c)
    # The sun and hazy hills.
    sun_x = ax1 + (ax2 - ax1) * (0.66 if cover else 0.68)
    sun_y = ay1 + (ay2 - ay1) * 0.27
    sun_r = int((ax2 - ax1) * 0.115)
    sd.ellipse((sun_x - sun_r, sun_y - sun_r, sun_x + sun_r, sun_y + sun_r), fill=(212, 111, 69))
    sd.ellipse((sun_x - sun_r * 1.9, sun_y - sun_r * 1.9, sun_x + sun_r * 1.9, sun_y + sun_r * 1.9), outline=(210, 142, 91), width=2)
    for layer, (base, col) in enumerate([(0.66, (126, 139, 107)), (0.73, (91, 115, 90)), (0.81, (63, 89, 70))]):
        base_y = ay1 + (ay2 - ay1) * base
        pts = [(ax1 - 10, ay2 + 10), (ax1 - 10, base_y + 20)]
        for i in range(0, 22):
            x = ax1 + (ax2 - ax1 + 20) * i / 21
            pts.append((x, base_y + math.sin(i * 0.65 + layer * 1.7) * (26 - layer * 4) + (i * (4 + layer * 1.5))))
        pts.append((ax2 + 10, ay2 + 10))
        sd.polygon(pts, fill=col)
        # Soft light mist.
    # Haze at the bottom of the scene.
    haze = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    hd = ImageDraw.Draw(haze)
    for i in range(60):
        alpha = int(2 + i * 1.2)
        y = ay2 - 120 + i * 2
        hd.line((ax1, y, ax2, y), fill=(255, 235, 203, alpha))
    scene = Image.alpha_composite(scene.convert("RGBA"), haze).convert("RGB")
    img.paste(scene, (0, 0), arch_mask)
    draw = ImageDraw.Draw(img)

    # Window frame and mullions.
    frame = (43, 61, 52)
    if cover:
        draw.rounded_rectangle((ax1, ay1, ax2, ay2), radius=int(arch_r), outline=frame, width=9)
        draw.rectangle((ax1, ay2 - 60, ax2, ay2), outline=frame, width=9)
        mid_x = (ax1 + ax2) // 2
        draw.line((mid_x, ay1 + 28, mid_x, ay2), fill=frame, width=6)
        draw.line((ax1, ay1 + (ay2 - ay1) * 0.54, ax2, ay1 + (ay2 - ay1) * 0.54), fill=frame, width=6)
    else:
        draw.rounded_rectangle((ax1, ay1, ax2, ay2), radius=int(arch_r), outline=frame, width=11)
        draw.rectangle((ax1, ay2 - 40, ax2, ay2), outline=frame, width=11)
        mid_x = (ax1 + ax2) // 2
        draw.line((mid_x, ay1 + 30, mid_x, ay2), fill=frame, width=7)
        draw.line((ax1, ay1 + (ay2 - ay1) * 0.56, ax2, ay1 + (ay2 - ay1) * 0.56), fill=frame, width=7)

    # Table / sill along the bottom with reading things.
    table_y = (ay2 - 46) if cover else (ay2 - 30)
    if cover:
        draw.rectangle((38, table_y, W - 38, H - 38), fill=(32, 47, 39))
        draw.line((38, table_y, W - 38, table_y), fill=(52, 72, 59), width=3)
        # Warm light falling across the table.
        light = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ld = ImageDraw.Draw(light)
        ld.polygon([(ax1 + 30, ay2), (ax2 - 20, ay2), (ax2 + 240, H - 38), (ax1 - 40, H - 38)], fill=(243, 203, 145, 36))
        img = Image.alpha_composite(img.convert("RGBA"), light).convert("RGB")
        draw = ImageDraw.Draw(img)
        # Cup on the table, left.
        cx, cy = 182, table_y - 80
        draw.ellipse((cx - 74, cy - 20, cx + 70, cy + 24), fill=(24, 36, 29))
        draw.rounded_rectangle((cx - 50, cy - 53, cx + 38, cy + 16), radius=16, fill=(241, 232, 214))
        draw.ellipse((cx - 50, cy - 66, cx + 38, cy - 38), fill=(246, 238, 222))
        draw.ellipse((cx - 38, cy - 60, cx + 26, cy - 44), fill=(112, 76, 46))
        draw.arc((cx + 26, cy - 45, cx + 74, cy + 5), 270, 90, fill=(241, 232, 214), width=11)
        # Steam.
        ste = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        std = ImageDraw.Draw(ste)
        for xoff in (-14, 8, 30):
            pts = [(cx + xoff + math.sin(i * 0.8 + xoff) * 8, cy - 74 - i * 13) for i in range(8)]
            std.line(pts, fill=(246, 230, 204, 70), width=4, joint="curve")
        ste = ste.filter(ImageFilter.GaussianBlur(2))
        img = Image.alpha_composite(img.convert("RGBA"), ste).convert("RGB")
        draw = ImageDraw.Draw(img)
        # Open book on the table, lower centre-left.
        bx, by = 390, table_y + 24
        draw.polygon([(bx - 120, by - 8), (bx, by - 34), (bx + 122, by - 8), (bx + 100, by + 52), (bx, by + 30), (bx - 100, by + 52)], fill=(238, 229, 210))
        draw.line((bx, by - 34, bx, by + 30), fill=(201, 185, 158), width=3)
        draw.polygon([(bx - 120, by - 8), (bx, by - 34), (bx, by + 30), (bx - 100, by + 52)], fill=(247, 240, 226))
        for i in range(4):
            draw.line((bx - 96, by + 2 + i * 8, bx - 18, by - 16 + i * 8), fill=(195, 182, 160), width=2)
        # A small sprig in a vase, right side.
        vx = 708
        draw.polygon([(vx - 22, table_y - 84), (vx + 22, table_y - 84), (vx + 13, table_y - 4), (vx - 13, table_y - 4)], fill=(105, 79, 57))
        for i, (dx, dy) in enumerate([(-50, -130), (-18, -158), (24, -148), (54, -112)]):
            draw.line((vx, table_y - 84, vx + dx, table_y - 84 + dy), fill=(71, 99, 76), width=3)
            draw.ellipse((vx + dx - 12, table_y - 84 + dy - 7, vx + dx + 12, table_y - 84 + dy + 7), fill=(80, 109, 83))
    else:
        # Illustration: a quiet still life on the sill.
        draw.rectangle((0, table_y, W, H), fill=(226, 214, 194))
        draw.line((0, table_y, W, table_y), fill=(203, 190, 167), width=3)
        # Book open on the sill.
        bx, by = 650, table_y + 14
        draw.polygon([(bx - 170, by), (bx, by - 34), (bx + 174, by), (bx + 146, by + 64), (bx, by + 30), (bx - 146, by + 64)], fill=(208, 195, 172))
        draw.polygon([(bx - 170, by), (bx, by - 34), (bx, by + 30), (bx - 146, by + 64)], fill=(250, 243, 229))
        draw.polygon([(bx, by - 34), (bx + 174, by), (bx + 146, by + 64), (bx, by + 30)], fill=(244, 235, 219))
        draw.line((bx, by - 34, bx, by + 30), fill=(194, 178, 152), width=3)
        for i in range(4):
            draw.line((bx - 138, by + 7 + i * 10, bx - 26, by - 12 + i * 10), fill=(197, 184, 162), width=2)
            draw.line((bx + 28, by - 12 + i * 10, bx + 132, by + 7 + i * 10), fill=(197, 184, 162), width=2)
        # Tea cup on the left.
        cx, cy = 380, table_y - 16
        draw.ellipse((cx - 94, cy - 18, cx + 88, cy + 28), fill=(204, 189, 164))
        draw.rounded_rectangle((cx - 60, cy - 70, cx + 44, cy + 12), radius=20, fill=(247, 240, 226))
        draw.ellipse((cx - 60, cy - 84, cx + 44, cy - 52), fill=(251, 246, 235))
        draw.ellipse((cx - 46, cy - 77, cx + 30, cy - 59), fill=(118, 78, 45))
        draw.arc((cx + 30, cy - 60, cx + 88, cy), 270, 90, fill=(247, 240, 226), width=13)
        # Steam, blurred.
        ste = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        std = ImageDraw.Draw(ste)
        for xoff in (-18, 10, 38):
            pts = [(cx + xoff + math.sin(i * 0.8 + xoff) * 10, cy - 94 - i * 15) for i in range(9)]
            std.line(pts, fill=(255, 247, 232, 95), width=5, joint="curve")
        ste = ste.filter(ImageFilter.GaussianBlur(3))
        img = Image.alpha_composite(img.convert("RGBA"), ste).convert("RGB")
        draw = ImageDraw.Draw(img)

    # Soft seam shadow and a slight vignette.
    vignette = Image.new("L", (W, H), 0)
    vd = ImageDraw.Draw(vignette)
    for i in range(90):
        vd.rectangle((i, i, W - 1 - i, H - 1 - i), outline=int(30 - i * 0.3), width=1)
    shade = Image.new("RGB", (W, H), (37, 29, 20))
    img = Image.composite(shade, img, vignette.point(lambda p: int(p * 0.48)))
    return img


def make_cover() -> Image.Image:
    W, H = 1200, 1600
    art = draw_window_art((W, H), cover=True)
    draw = ImageDraw.Draw(art)

    # Fine frame.
    draw.rectangle((38, 38, W - 38, H - 38), outline=(228, 216, 195), width=2)
    draw.rectangle((50, 50, W - 50, H - 50), outline=(228, 216, 195), width=1)
    # Brand mark, top-left.
    draw.ellipse((78, 82, 100, 104), fill=ORANGE)
    draw.rounded_rectangle((88, 86, 101, 108), radius=3, fill=ORANGE)
    draw.text((112, 78), "纸间", font=font(30), fill=(44, 56, 47))
    draw.text((114, 118), "BETWEEN PAGES", font=font(11, SANS), fill=(117, 102, 81))

    # Right-hand title, set vertically in warm cream for strong contrast.
    title = "把日子读慢"
    x = 1000
    y = 274
    size = 132
    for i, ch in enumerate(title):
        fnt = font(size)
        box = draw.textbbox((0, 0), ch, font=fnt)
        w = box[2] - box[0]
        # Slight warm shadow.
        draw.text((x - w / 2 - box[0] + 3, y - box[1] + 5), ch, font=fnt, fill=(12, 21, 16))
        draw.text((x - w / 2 - box[0], y - box[1]), ch, font=fnt, fill=(246, 236, 218))
        y += 156

    # Subtitle set vertically, left of the title.
    y = 300
    for ch in "七篇关于慢下来的短文":
        fnt = font(24)
        draw.text((902, y), ch, font=fnt, fill=(228, 203, 168))
        y += 37

    # Author at the bottom right.
    draw.text((686, 1324), "纸间编辑部", font=font(30), fill=(242, 231, 211))
    draw.text((686, 1368), "著", font=font(20), fill=(208, 187, 158))
    draw.line((686, 1304, 842, 1304), fill=(202, 168, 124), width=2)

    # A small terracotta seal near the title.
    sx, sy, ss = 944, 1134, 86
    draw.rounded_rectangle((sx, sy, sx + ss, sy + ss), radius=8, fill=(191, 79, 47))
    draw.rounded_rectangle((sx + 6, sy + 6, sx + ss - 6, sy + ss - 6), radius=5, outline=(244, 222, 195), width=2)
    draw.text((sx + 17, sy + 12), "纸", font=font(28), fill=(250, 237, 218))
    draw.text((sx + 47, sy + 44), "间", font=font(28), fill=(250, 237, 218))

    return add_grain(art, 9)


def markdown_inline(text: str) -> str:
    escaped = html.escape(text, quote=False)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)", r"<em>\1</em>", escaped)
    return escaped


def build_xhtml(title: str, body: str, extra_head: str = "") -> str:
    return f'''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css" />
  {extra_head}
</head>
<body>
{body}
</body>
</html>'''


EPUB_CSS = '''@charset "utf-8";
html, body { margin: 0; padding: 0; }
body { font-family: "Noto Serif SC", serif; color: #2c2a25; background: #fbf8f2; line-height: 1.95; }
.chapter { padding: 2em 1.5em; max-width: 38em; margin: 0 auto; }
h1 { font-size: 1.7em; font-weight: 600; margin: 1.2em 0 1em; line-height: 1.5; letter-spacing: .03em; }
h2 { font-size: 1.2em; font-weight: 600; margin: 1.6em 0 .7em; }
p { margin: 0 0 .8em; text-indent: 2em; text-align: justify; }
blockquote { margin: 1.4em 0; padding: .2em 0 .2em 1.2em; border-left: 2px solid #be5a38; color: #6b6255; }
blockquote p { text-indent: 0; margin: 0; }
figure { margin: 1.6em 0; text-align: center; }
img { max-width: 100%; height: auto; }
figcaption { color: #8d8577; font-size: .8em; margin-top: .6em; }
.cover-page { margin: 0; padding: 0; text-align: center; }
.cover-page img { display: block; width: 100%; max-height: 100vh; object-fit: contain; margin: 0 auto; }
'''


def main():
    md = (CONTENT / "slow-days.md").read_text(encoding="utf-8")
    lines = md.splitlines()

    chapters = []
    current = None
    for raw in lines:
        line = raw.rstrip()
        if line.startswith("# "):
            if current:
                chapters.append(current)
            current = {"title": line[2:].strip(), "lines": []}
        elif current is not None:
            current["lines"].append(line)
    if current:
        chapters.append(current)

    cover = make_cover()
    cover.save(OUT / "_cover-slow-days.png", optimize=True)
    illustration = draw_window_art((1400, 900), cover=False)
    illustration = add_grain(illustration, 7)
    illustration.save(OUT / "_illustration-window.png", optimize=True)

    chapter_docs = []
    for idx, ch in enumerate(chapters):
        title = ch["title"]
        chunks = []
        for raw in ch["lines"]:
            line = raw.strip()
            if not line:
                continue
            if line.startswith("## "):
                chunks.append(f"<h2>{markdown_inline(line[3:].strip())}</h2>")
            elif line.startswith("> "):
                chunks.append(f"<blockquote><p>{markdown_inline(line[2:].strip())}</p></blockquote>")
            else:
                chunks.append(f"<p>{markdown_inline(line)}</p>")
        # Keep the illustration at the end of its chapter: a tall plate that
        # cannot fit into a partly filled column then lands on a fresh page,
        # rather than creating a large blank gap mid-chapter.
        if idx == 2:
            chunks.append(
                '<figure><img src="window-light.png" alt="窗边的光，落在读到一半的书页上。" />'
                "<figcaption>窗边的光，落在读到一半的书页上。</figcaption></figure>"
            )
        body = f'<div class="chapter"><h1 id="start">{html.escape(title)}</h1>\n' + "\n".join(chunks) + "\n</div>"
        doc = build_xhtml(title + " · 把日子读慢", body)
        filename = f"chapter-{idx:02d}.xhtml"
        chapter_docs.append((filename, title, doc, idx == 0))

    cover_doc = build_xhtml(
        "封面 · 把日子读慢",
        '<div class="cover-page"><img src="cover.png" alt="《把日子读慢》封面" /></div>',
    )

    title = "把日子读慢"
    author = "纸间编辑部"
    book_id = "urn:uuid:" + str(uuid.uuid5(uuid.NAMESPACE_URL, "zhijian://books/slow-days"))
    description = "七篇关于慢下来的短文。写一碗粥、一扇窗、一条走了很多年的路，也写那些不赶时间的时刻。"

    # Table of contents (EPUB3 nav).
    toc_lis = "\n".join(
        f'      <li><a href="{filename}#start">{html.escape(ch_title)}</a></li>'
        for filename, ch_title, _, _ in chapter_docs
    )
    nav_doc = f'''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head><meta charset="utf-8" /><title>目录 · 把日子读慢</title><link rel="stylesheet" type="text/css" href="style.css" /></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
{toc_lis}
    </ol>
  </nav>
  <nav epub:type="landmarks" id="landmarks">
    <h2>导航</h2>
    <ol>
      <li><a epub:type="cover" href="cover.xhtml">封面</a></li>
      <li><a epub:type="bodymatter" href="{chapter_docs[0][0]}#start">正文</a></li>
    </ol>
  </nav>
</body>
</html>'''

    ncx_points = []
    order = 1
    for filename, ch_title, _, _ in chapter_docs:
        ncx_points.append(
            f'''    <navPoint id="navpoint-{order}" playOrder="{order}">
      <navLabel><text>{html.escape(ch_title)}</text></navLabel>
      <content src="{filename}#start" />
    </navPoint>'''
        )
        order += 1
    ncx_doc = f'''<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="zh-CN">
  <head>
    <meta name="dtb:uid" content="{book_id}" />
    <meta name="dtb:depth" content="1" />
    <meta name="dtb:totalPageCount" content="0" />
    <meta name="dtb:maxPageNumber" content="0" />
  </head>
  <docTitle><text>{title}</text></docTitle>
  <docAuthor><text>{author}</text></docAuthor>
  <navMap>
{chr(10).join(ncx_points)}
  </navMap>
</ncx>'''

    manifest_items = [
        '<item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image" />',
        '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml" />',
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />',
        '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />',
        '<item id="style" href="style.css" media-type="text/css" />',
        '<item id="window-light" href="window-light.png" media-type="image/png" />',
    ]
    spine_items = ['<itemref idref="cover" />']
    for idx, (filename, ch_title, _, _) in enumerate(chapter_docs):
        item_id = f"chapter{idx:02d}"
        manifest_items.append(f'<item id="{item_id}" href="{filename}" media-type="application/xhtml+xml" />')
        spine_items.append(f'<itemref idref="{item_id}" />')

    opf = f'''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">{book_id}</dc:identifier>
    <dc:title id="title">{title}</dc:title>
    <meta refines="#title" property="title-type">main</meta>
    <dc:creator id="creator">{author}</dc:creator>
    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>纸间</dc:publisher>
    <dc:date>2026-12-01</dc:date>
    <dc:description>{html.escape(description)}</dc:description>
    <dc:subject>散文</dc:subject>
    <dc:subject>生活美学</dc:subject>
    <meta property="dcterms:modified">2026-12-01T00:00:00Z</meta>
    <meta name="cover" content="cover-image" />
  </metadata>
  <manifest>
    {chr(10).join("    " + item for item in manifest_items).strip()}
  </manifest>
  <spine toc="ncx">
    {chr(10).join("    " + item for item in spine_items).strip()}
  </spine>
</package>'''

    container = '''<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>'''

    out_path = OUT / "slow-days.epub"
    with zipfile.ZipFile(out_path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr("META-INF/container.xml", container, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/nav.xhtml", nav_doc, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/toc.ncx", ncx_doc, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/style.css", EPUB_CSS, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/cover.xhtml", cover_doc, compress_type=zipfile.ZIP_DEFLATED)
        for filename, ch_title, doc, _ in chapter_docs:
            zf.writestr(f"OEBPS/{filename}", doc, compress_type=zipfile.ZIP_DEFLATED)
        zf.write(OUT / "_cover-slow-days.png", "OEBPS/cover.png", compress_type=zipfile.ZIP_DEFLATED)
        zf.write(OUT / "_illustration-window.png", "OEBPS/window-light.png", compress_type=zipfile.ZIP_DEFLATED)

    shutil.copy2(OUT / "_cover-slow-days.png", OUT / "slow-days-cover.png")
    # Keep generated images out of the demo book list (only epub/txt/pdf are imported).
    print(f"EPUB written: {out_path} ({out_path.stat().st_size} bytes), chapters={len(chapter_docs)}, title={title}")


if __name__ == "__main__":
    main()
