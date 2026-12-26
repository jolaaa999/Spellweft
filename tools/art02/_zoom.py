import os, json
from PIL import Image, ImageDraw
src = os.path.join(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")), "apps", "web", "public", "assets", "art", "icons-0.2")
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "preview")
os.makedirs(out, exist_ok=True)
files = sorted(f for f in os.listdir(src) if f.endswith(".png"))
parts = [files[:27], files[27:]]
for pi, part in enumerate(parts):
    cols = 7
    cw, ch = 180, 190
    rows = (len(part) + cols - 1) // cols
    sheet = Image.new("RGB", (cols*cw, rows*ch), (18, 20, 30))
    d = ImageDraw.Draw(sheet)
    for i, f in enumerate(part):
        im = Image.open(os.path.join(src, f)).convert("RGBA")
        im.thumbnail((150, 150))
        x = (i % cols) * cw + 15
        y = (i // cols) * ch + 10
        sheet.paste(im, (x, y), im)
        d.text((x, y + 152), f.replace(".png", ""), fill=(255, 220, 120))
    sheet.save(os.path.join(out, f"zoom-{pi}.png"))
    print("wrote", pi, len(part))
