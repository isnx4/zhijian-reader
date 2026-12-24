from pypdf import PdfReader, PdfWriter
from pathlib import Path
root = Path(__file__).resolve().parents[2]
pdf = root / "resources" / "demo" / "zhijian-manual.pdf"
reader = PdfReader(str(pdf))
writer = PdfWriter()
for page in reader.pages:
    writer.add_page(page)
writer.add_metadata({
    "/Title": "纸间使用手册",
    "/Author": "纸间编辑部",
    "/Subject": "纸间阅读器 · 只留书页",
    "/Keywords": "纸间, 阅读器, EPUB, TXT, PDF, 纯净阅读, 使用手册",
    "/Creator": "纸间 · Between Pages",
})
chapters = [
    ("封面", 0),
    ("目录", 1),
    ("01 · 把书放上书架", 2),
    ("02 · 翻开一本书，开始读", 3),
    ("03 · 只留书页", 4),
    ("04 · 随意改变书页的大小", 5),
    ("05 · 让文字更像你", 6),
    ("06 · 留下读过的痕迹", 7),
    ("07 · 快捷键与本地数据", 8),
]
for title, index in chapters:
    writer.add_outline_item(title, index)
tmp = root / "resources" / "demo" / "zhijian-manual.outline.pdf"
with open(tmp, "wb") as fh:
    writer.write(fh)
tmp.replace(pdf)
check = PdfReader(str(pdf))
print("pages", len(check.pages), "title", check.metadata.title if check.metadata else None)
for i, page in enumerate(check.pages):
    text = (page.extract_text() or "").replace("\n", " ").strip()
    print(i + 1, len(text), text[:52])
print("outline", len(check.outline))
print("size", pdf.stat().st_size)
