#!/usr/bin/env python3
"""把设计表里的图标 / 道具 / 特效瓦片切成独立透明 PNG。

这些表不是严格网格（有标题、说明文字、色板、尺寸对比条），
所以按"内容连通域 → 邻近合并 → 排除整块面板"的顺序切，
再按 (行, 列) 排序编号，输出 JSON 索引和一张对照表方便肉眼校对。
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import _label, content_mask, load_sheet, matte_box  # noqa: E402

PACK = os.environ.get("SPELLWEFT_ART02_PACK", os.path.join(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")), "assets", "source", "art02"))
PUBLIC = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "apps", "web", "public", "assets", "art"))
PREVIEW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "preview")


def merge_boxes(boxes, gap):
    """把相邻的小连通域合并成同一个图元（图标常有分离的高光/阴影碎块）。"""
    boxes = [list(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        out = []
        while boxes:
            a = boxes.pop()
            i = 0
            while i < len(boxes):
                b = boxes[i]
                if (a[0] - gap <= b[2] and b[0] - gap <= a[2]) and (a[1] - gap <= b[3] and b[1] - gap <= a[3]):
                    a = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    boxes.pop(i)
                    changed = True
                else:
                    i += 1
            out.append(a)
        boxes = out
    return boxes


def cut_sheet(sheet_rel, out_dir, prefix, min_area=260, gap=10, margin=6, max_frac=0.55):
    arr = load_sheet(os.path.join(PACK, sheet_rel))
    mask = content_mask(arr)
    H, W = mask.shape
    comps = [c for c in _label(mask) if c[2] >= min_area]
    raw = [c[0] for c in comps]
    merged = merge_boxes(raw, gap)
    keep = []
    for b in merged:
        w = b[2] - b[0] + 1
        h = b[3] - b[1] + 1
        if w < 12 or h < 12:
            continue
        if w > W * max_frac or h > H * max_frac:
            continue  # 整块面板/大插图，不是图元
        keep.append(b)
    # 按行聚类再按列排序，编号与表上阅读顺序一致
    keep.sort(key=lambda b: (b[1] + b[3]) / 2)
    rows = []
    for b in keep:
        cy = (b[1] + b[3]) / 2
        for r in rows:
            if abs(r["cy"] - cy) < max(24, (b[3] - b[1]) * 0.6):
                r["items"].append(b)
                r["cy"] = sum((i[1] + i[3]) / 2 for i in r["items"]) / len(r["items"])
                break
        else:
            rows.append({"cy": cy, "items": [b]})
    ordered = []
    for r in rows:
        r["items"].sort(key=lambda b: b[0])
        ordered.extend(r["items"])

    os.makedirs(out_dir, exist_ok=True)
    index = []
    tiles = []
    for i, b in enumerate(ordered):
        box = (max(0, b[0] - margin), max(0, b[1] - margin), min(W, b[2] + margin), min(H, b[3] + margin))
        img = matte_box(arr, box)
        img = img.crop(img.getchannel("A").point(lambda v: 255 if v > 12 else 0).getbbox() or (0, 0, img.width, img.height))
        name = f"{prefix}-{i:02d}.png"
        img.save(os.path.join(out_dir, name))
        index.append({"file": name, "w": img.width, "h": img.height, "src": [int(v) for v in box]})
        tiles.append((name, img))
    # 对照表
    if tiles:
        cols = 8
        cw = max(t[1].width for t in tiles) + 16
        ch = max(t[1].height for t in tiles) + 26
        rowsn = (len(tiles) + cols - 1) // cols
        sheet = Image.new("RGBA", (cols * cw, rowsn * ch), (24, 27, 38, 255))
        d = ImageDraw.Draw(sheet)
        for i, (name, img) in enumerate(tiles):
            x = (i % cols) * cw + 8
            y = (i // cols) * ch + 8
            sheet.alpha_composite(img, (x, y))
            d.text((x, y + ch - 18), name.replace(prefix + "-", ""), fill=(255, 220, 120))
        sheet.convert("RGB").save(os.path.join(PREVIEW, f"cut-{prefix}.png"))
    with open(os.path.join(out_dir, f"{prefix}-index.json"), "w", encoding="utf-8") as f:
        json.dump({"sheet": sheet_rel, "tiles": index}, f, ensure_ascii=False, indent=2)
    return len(index)


if __name__ == "__main__":
    jobs = [
        ("01_original_design_sheets/06_ui_icons_and_hud.png", os.path.join(PUBLIC, "icons-0.2"), "icon"),
        ("01_original_design_sheets/05_biomes_and_props.png", os.path.join(PUBLIC, "props-0.2"), "prop"),
    ]
    for rel, out, prefix in jobs:
        n = cut_sheet(rel, out, prefix)
        print(f"{prefix}: {n} tiles")
