#!/usr/bin/env python3
"""按 docs/VFX_0.3_ASSET_CONTRACT.md 生成四个命中特效图集（Art 0.3R.1）。

契约要点（逐条对齐）：
- 单帧 64x64，PNG-32，内容贴边（最大留 1px 透明边）；
- 图集为横向单行，最多 8 列；frameCount 允许 6~8；
- 火 8 帧 / 冰 7 帧 / 雷 6 帧 / 爆 8 帧，fps 分别为 24 / 20 / 26 / 18；
- 锚点 [0.5, 0.5]，命中点即原点；
- 命中闪光 additive（火/冰/雷），爆炸碎屑 normal；
- 世界尺寸 0.6~1.2。

素材来源：本次为**新绘制的程序化图元**（无第三方素材、无版权负担），
因为设计表 04_spell_vfx.png 是排版预览图，逐帧无法干净切出。
"""
from __future__ import annotations

import json
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "assets", "art"))
S = 64


def blank():
    return Image.new("RGBA", (S, S), (0, 0, 0, 0))


def glow(img, radius=3, gain=1.0):
    """把图像自身当发光源做一次模糊叠加，得到"闪一下就散"的边缘。"""
    g = img.filter(ImageFilter.GaussianBlur(radius))
    return Image.blend(img, Image.alpha_composite(img, g), min(1.0, 0.55 * gain))


def frame_fire(i, n):
    t = i / (n - 1)
    im = blank()
    d = ImageDraw.Draw(im)
    r = 6 + 22 * math.sin(min(1.0, t * 1.15) * math.pi / 2)
    alpha = int(255 * (1 - t) ** 1.4)
    for k, col in ((1.0, (255, 96, 24, alpha)), (0.62, (255, 176, 48, alpha)), (0.32, (255, 245, 190, alpha))):
        rr = r * k
        d.ellipse((32 - rr, 32 - rr, 32 + rr, 32 + rr), fill=col)
    rnd = random.Random(1000 + i)
    for _ in range(10):
        a = rnd.random() * math.tau
        dist = r * (0.9 + rnd.random() * 1.5)
        x, y = 32 + math.cos(a) * dist, 32 + math.sin(a) * dist - 6 * t
        rad = 1.6 + rnd.random() * 1.6
        d.ellipse((x - rad, y - rad, x + rad, y + rad), fill=(255, 208, 120, int(alpha * 0.8)))
    return glow(im, 2.5)


def frame_frost(i, n):
    t = i / (n - 1)
    im = blank()
    d = ImageDraw.Draw(im)
    alpha = int(255 * (1 - t) ** 1.2)
    rnd = random.Random(2000 + i)
    # 八角冰刺向外张开
    for k in range(8):
        a = k * math.tau / 8 + 0.2
        inner, outer = 4 + 10 * t, 10 + 22 * t
        w = 3.2 * (1 - t) + 0.8
        x1, y1 = 32 + math.cos(a) * inner, 32 + math.sin(a) * inner
        x2, y2 = 32 + math.cos(a) * outer, 32 + math.sin(a) * outer
        d.line((x1, y1, x2, y2), fill=(170, 240, 255, alpha), width=int(max(1, w)))
    core = 8 * (1 - t * 0.6)
    d.ellipse((32 - core, 32 - core, 32 + core, 32 + core), fill=(235, 250, 255, alpha))
    for _ in range(6):
        a = rnd.random() * math.tau
        dist = 8 + 18 * rnd.random() * (0.5 + t)
        x, y = 32 + math.cos(a) * dist, 32 + math.sin(a) * dist
        d.point((x, y), fill=(210, 245, 255, int(alpha * 0.9)))
    return glow(im, 2.0)


def frame_lightning(i, n):
    t = i / (n - 1)
    im = blank()
    d = ImageDraw.Draw(im)
    alpha = int(255 * (1 - t) ** 0.8)
    rnd = random.Random(3000 + i)
    # 中心炸开的三条主电弧 + 一条远端折线
    for k in range(4):
        a = k * math.tau / 4 + 0.5
        pts = [(32, 32)]
        seg = 4
        for s in range(1, seg + 1):
            rr = (6 + 20 * t) * s / seg
            jitter = (rnd.random() - 0.5) * 7 * (1 - t * 0.4)
            pts.append((32 + math.cos(a) * rr + jitter, 32 + math.sin(a) * rr + jitter))
        d.line(pts, fill=(226, 210, 255, alpha), width=2)
        d.line(pts, fill=(255, 255, 255, alpha), width=1)
    r = 5 + 4 * (1 - t)
    d.ellipse((32 - r, 32 - r, 32 + r, 32 + r), fill=(255, 255, 255, alpha))
    return glow(im, 2.2)


def frame_explosion(i, n):
    t = i / (n - 1)
    im = blank()
    d = ImageDraw.Draw(im)
    # 冲击环（很快消失）
    if t < 0.5:
        rr = 8 + 26 * (t / 0.5)
        a = int(200 * (1 - t / 0.5))
        d.ellipse((32 - rr, 32 - rr, 32 + rr, 32 + rr), outline=(255, 236, 200, a), width=2)
    # 碎屑：normal 混合，不发亮
    rnd = random.Random(4000)
    for _ in range(16):
        a0 = rnd.random() * math.tau
        dist = (6 + rnd.random() * 10) * (1 + 2.2 * t)
        x, y = 32 + math.cos(a0) * dist, 32 + math.sin(a0) * dist + 6 * t * t
        rad = max(0.8, (2.6 - 1.6 * t) * (0.6 + rnd.random()))
        shade = 60 + int(70 * rnd.random())
        alpha = int(235 * (1 - t) ** 1.1)
        d.ellipse((x - rad, y - rad, x + rad, y + rad), fill=(shade + 40, shade + 16, shade, alpha))
    return im


SPECS = [
    ("fire", "vfx.hit.fire", 8, 24, "additive", frame_fire),
    ("frost", "vfx.hit.frost", 7, 20, "additive", frame_frost),
    ("lightning", "vfx.hit.lightning", 6, 26, "additive", frame_lightning),
    ("explosion", "vfx.hit.explosion", 8, 18, "normal", frame_explosion),
]


def main():
    out_dir = os.path.join(ART, "vfx", "hit")
    os.makedirs(out_dir, exist_ok=True)
    entries = []
    for name, effect_id, count, fps, blend, fn in SPECS:
        d = os.path.join(out_dir, name)
        os.makedirs(d, exist_ok=True)
        sheet = Image.new("RGBA", (S * 8, S), (0, 0, 0, 0))
        for i in range(count):
            f = fn(i, count)
            sheet.alpha_composite(f, (i * S, 0))
        path = os.path.join(d, name + ".png")
        sheet.save(path)
        entries.append({
            "effectId": effect_id,
            "key": "vfx.hit." + name,
            "file": "hit/" + name + "/" + name + ".png",
            "atlas": {"columns": 8, "rows": 1, "frameSize": [S, S], "frameCount": count},
            "fps": fps,
            "loop": False,
            "anchor": [0.5, 0.5],
            "blendMode": blend,
            "worldScale": [0.6, 1.2],
            "source": "程序化绘制（tools/art02/build_vfx.py），无第三方素材",
        })
    manifest = {
        "pack": "spellweft-vfx-hit-v0.3",
        "revision": 1,
        "generatedBy": "tools/art02/build_vfx.py",
        "note": "命中特效增强层；素材缺失时 VfxManager 的程序化实现必须仍能独立出效果。",
        "version": "vfx03-1",
        "effects": entries,
    }
    with open(os.path.join(ART, "vfx", "vfx-hit-manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    # 放大 4 倍的预览，便于人工核对
    prev = Image.new("RGB", (S * 8 * 2, S * 4 * 3), (12, 14, 22))
    y = 0
    for name, effect_id, count, fps, blend, fn in SPECS:
        p = Image.open(os.path.join(out_dir, name, name + ".png")).convert("RGBA")
        big = p.resize((S * 8 * 2, S * 2), Image.LANCZOS)
        prev.paste(big, (0, y), big)
        y += S * 2 + 4
    os.makedirs(os.path.join(HERE, "preview"), exist_ok=True)
    prev.save(os.path.join(HERE, "preview", "vfx-hit.png"))
    print("vfx sheets: " + ", ".join(e["key"] + "=" + str(e["atlas"]["frameCount"]) for e in entries))


if __name__ == "__main__":
    main()
