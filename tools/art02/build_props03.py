#!/usr/bin/env python3
"""把 05 环境设计表里的物件加工成道具图元，并追加进森林道具图集（0.3）。

工艺（按任务要求"手工选取 + 不可用就淘汰"，不靠无限调阈值）：
1. 人工给定每个物件的搜索框；
2. 框内做连通域分析，挑"面积够大 + 彩色饱和度高 + 长宽比合理"的那一个连通域
   —— 板块标题是低饱和的文字，相邻小样是另一个连通域，这样能自动剔掉；
3. 只对这个连通域做局部泛光抠图，再等比缩放、底边对齐进 256px 格。
被淘汰的物件直接不写，不为了凑数量塞废图。
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import _label, content_mask, load_sheet, matte_box

HERE = os.path.dirname(os.path.abspath(__file__))
PACK = os.environ.get("SPELLWEFT_ART02_PACK", os.path.join(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")), "assets", "source", "art02"))
ART = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "assets", "art"))
MAT = os.path.join(ART, "materials", "forest-v0.3")

# (id, 世界高度(米), bulky, 搜索框, 左/上/右/下 额外裁切)
PROPS = [
    ("env.tree_canopy_01", 2.6, True, (14, 538, 116, 668), (0, 0, 0, 0)),
    ("env.tree_arcane_01", 2.2, True, (188, 642, 275, 718), (0, 0, 0, 0)),
    ("env.rock_mossy_01", 0.9, True, (334, 538, 418, 668), (0, 0, 0, 0)),
    ("env.magic_plant_01", 0.8, False, (278, 652, 352, 708), (0, 0, 0, 0)),
    ("mine.ore_rock_01", 1.1, True, (482, 626, 556, 708), (0, 0, 0, 0)),
    ("mine.crystal_violet_01", 1.4, True, (554, 626, 628, 708), (0, 0, 0, 0)),
    ("mine.crystal_blue_01", 1.4, True, (470, 532, 570, 640), (0, 0, 0, 0)),
    ("ruin.pillar_01", 2.8, True, (12, 740, 118, 878), (0, 0, 0, 0)),
    ("ruin.runestone_01", 1.3, True, (690, 738, 760, 825), (0, 0, 0, 0)),
]


def pick_component(sub):
    """在搜索框里挑一个"像物件"的连通域；没有合格的就返回 None。"""
    mask = content_mask(sub)
    comps = [c for c in _label(mask) if c[2] >= 300]
    if not comps:
        return None
    rgb = sub[:, :, :3].astype(np.float32)
    mx, mn = rgb.max(axis=2), rgb.min(axis=2)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1) * 255, 0)
    best = None
    for b, area, _ in comps:
        x0, y0, x1, y1 = b
        w, h = x1 - x0 + 1, y1 - y0 + 1
        if w < 28 or h < 24 or not (0.3 < w / h < 3.0):
            continue
        ms = float(sat[y0:y1 + 1, x0:x1 + 1].mean())
        if ms < 45:
            continue
        score = area * (1.0 + ms / 120.0)
        if best is None or score > best[0]:
            best = (score, b)
    return best[1] if best else None


def main():
    cell = 256
    base = Image.open(os.path.join(MAT, "derived", "props-atlas.png")).convert("RGBA")
    cols = base.width // cell
    src = load_sheet(os.path.join(PACK, "01_original_design_sheets", "05_biomes_and_props.png"))
    rows_needed = (len(PROPS) + cols - 1) // cols
    merged = Image.new("RGBA", (base.width, base.height + rows_needed * cell), (0, 0, 0, 0))
    merged.alpha_composite(base, (0, 0))
    start_cell = (base.width // cell) * (base.height // cell)
    items, tiles, dropped = [], [], []
    for pid, height, bulky, box, shrink in PROPS:
        sub = src[box[1]:box[3], box[0]:box[2]]
        comp = pick_component(sub)
        if comp is None:
            dropped.append(pid)
            continue
        m = 3
        gbox = (box[0] + comp[0] - m, box[1] + comp[1] - m, box[0] + comp[2] + 1 + m, box[1] + comp[3] + 1 + m)
        img = matte_box(src, gbox)
        if any(shrink):
            l, t, r, b = shrink
            w0, h0 = img.size
            img = img.crop((min(l, w0 - 2), min(t, h0 - 2), max(w0 - r, 2), max(h0 - b, 2)))
        bb = img.getchannel("A").point(lambda v: 255 if v > 12 else 0).getbbox()
        if not bb:
            dropped.append(pid)
            continue
        img = img.crop(bb)
        k = min((cell - 16) / img.width, (cell - 20) / img.height)
        w, h = max(1, int(img.width * k)), max(1, int(img.height * k))
        img = img.resize((w, h), Image.LANCZOS)
        idx = start_cell + len(items)
        cx, cy = (idx % cols) * cell, (idx // cols) * cell
        merged.alpha_composite(img, (cx + (cell - w) // 2, cy + cell - 10 - h))
        items.append({"id": pid, "cell": idx, "contentH": h, "worldHeight": height, "bulky": bulky})
        tiles.append((pid, img))
    merged.save(os.path.join(MAT, "derived", "props-atlas-v03.png"))
    with open(os.path.join(HERE, "prop-manifest-v03.json"), "w", encoding="utf-8") as f:
        json.dump({"atlas": "derived/props-atlas-v03.png", "cell": cell, "bottomMargin": 10, "props": items}, f, ensure_ascii=False, indent=2)
    cols_p, cw, ch = 6, 190, 200
    rows_p = (len(tiles) + cols_p - 1) // cols_p
    sheet = Image.new("RGB", (cols_p * cw, max(1, rows_p) * ch), (18, 20, 30))
    d = ImageDraw.Draw(sheet)
    for i, (pid, img) in enumerate(tiles):
        t = img.copy(); t.thumbnail((170, 170))
        x, y = (i % cols_p) * cw + 8, (i // cols_p) * ch + 8
        sheet.paste(t, (x, y), t)
        d.text((x, y + 176), pid.split(".")[-1][:22], fill=(255, 220, 120))
    os.makedirs(os.path.join(HERE, "preview"), exist_ok=True)
    sheet.save(os.path.join(HERE, "preview", "props03.png"))
    print(f"built={len(items)} dropped={dropped} cells={items[0]['cell'] if items else '-'}..{items[-1]['cell'] if items else '-'}")


if __name__ == "__main__":
    main()
