from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
BUILD.mkdir(exist_ok=True)

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# Deep forest-green rounded tile with a subtle vertical gradient.
r = 224
draw.rounded_rectangle((36, 36, S - 36, S - 36), radius=r, fill=(30, 44, 37, 255))
grad = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(grad)
for y in range(S):
    t = y / S
    col = (
        int(36 - 10 * t),
        int(55 - 12 * t),
        int(46 - 10 * t),
        int(120 * (1 - abs(t - 0.42))),
    )
    gd.line((0, y, S, y), fill=col)
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle((36, 36, S - 36, S - 36), radius=r, fill=255)
img = Image.composite(grad, img, mask)
draw = ImageDraw.Draw(img)

# Warm sun / seal behind the pages.
sun = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(sun)
sd.ellipse((672, 176, 824, 328), fill=(210, 96, 58, 255))
img.alpha_composite(sun.filter(ImageFilter.GaussianBlur(0.8)))
draw = ImageDraw.Draw(img)
# A fine ring around the sun.
draw.arc((646, 150, 850, 354), 205, 325, fill=(232, 196, 145, 150), width=5)

CREAM = (245, 238, 224, 255)
CREAM_SOFT = (229, 217, 196, 255)
INK = (31, 43, 36, 255)
ORANGE = (210, 96, 58, 255)

# Open book: two slightly curved leaf shapes.
left = [
    (496, 466), (458, 448), (408, 424), (340, 400), (266, 388),
    (248, 394), (240, 420), (240, 662), (248, 690), (268, 704),
    (338, 720), (408, 744), (458, 760), (496, 772),
]
right = [(S - x, y) for x, y in left]
# Shadow under the book.
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
shd = ImageDraw.Draw(shadow)
shd.rounded_rectangle((218, 698, 812, 840), radius=70, fill=(7, 17, 12, 115))
img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(26)))
draw = ImageDraw.Draw(img)
draw.polygon(left, fill=CREAM)
draw.polygon(right, fill=CREAM)
# Soft shading near the gutter.
draw.polygon([(496, 466), (526, 486), (526, 776), (496, 772)], fill=CREAM_SOFT)
# Page edge lines.
for i, off in enumerate((0, 24, 48)):
    alpha = 90 - i * 24
    draw.line([(292, 448 + off), (438, 500 + off)], fill=(31, 43, 36, alpha), width=6)
    draw.line([(S - 292, 448 + off), (S - 438, 500 + off)], fill=(31, 43, 36, alpha), width=6)
# A terracotta ribbon hanging out of the right leaf.
draw.polygon([(604, 466), (636, 450), (636, 668), (620, 646), (604, 668)], fill=ORANGE)
# Gutter: a slim negative-space line that gives the "between pages" feeling.
draw.line([(512, 476), (512, 762)], fill=(31, 43, 36, 210), width=12)
draw.ellipse((506, 450, 518, 462), fill=(232, 196, 145, 255))

# Downsample for crisp anti-aliasing.
icon = img.resize((512, 512), Image.LANCZOS)
icon.save(BUILD / "icon.png")
icon.save(BUILD / "icon.ico", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
# UI-friendly transparent mark, used on the library sidebar.
mark = img.resize((256, 256), Image.LANCZOS)
mark.save(BUILD / "mark.png")
print("icon written", (BUILD / "icon.ico").stat().st_size)
