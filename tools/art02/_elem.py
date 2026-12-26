import os
from PIL import Image
src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "apps", "web", "public", "assets", "art", "icons-0.2")
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "preview")
rows = [("icon-16.png", 4), ("icon-22.png", 5)]
tiles = []
for name, n in rows:
    im = Image.open(os.path.join(src, name)).convert("RGBA")
    w, h = im.size
    print(name, w, h)
    for i in range(n):
        sub = im.crop((int(w * i / n), 0, int(w * (i + 1) / n), h))
        sub = sub.crop(sub.getchannel("A").point(lambda v: 255 if v > 10 else 0).getbbox())
        tiles.append((name.replace(".png", "") + "-" + str(i), sub.resize((sub.width * 3, sub.height * 3), Image.NEAREST)))
W = sum(t[1].width for t in tiles) + 20 * len(tiles)
H = max(t[1].height for t in tiles) + 30
sheet = Image.new("RGBA", (W, H), (20, 22, 34, 255))
x = 10
from PIL import ImageDraw
d = ImageDraw.Draw(sheet)
for label, t in tiles:
    sheet.alpha_composite(t, (x, 10))
    d.text((x, H - 18), label, fill=(255, 220, 120))
    x += t.width + 20
sheet.convert("RGB").save(os.path.join(out, "elem.png"))
print("ok")
