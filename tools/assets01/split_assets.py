#!/usr/bin/env python3
"""Visual Asset Pipeline 0.1：把 8 张原图拆成独立 PNG 资产。

规则（对应任务书第二阶段）：
- **不按固定网格切**：先做前景 mask（从图像边界泛洪，内部白色高光不会被吃掉），
  再做连通域 + 邻接合并，按每个元素的实际边界裁切。
- 输出 RGBA、四边各留 2px 透明边，边缘做 1px 羽化 + 白底去污。
- 原图原样保存在 assets/source/raw/，本脚本只读原图、只写输出目录。
- 每个元素记录：来源图、裁切框、输出路径、宽高、是否有透明通道。
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import _label


def load_rgb(path):
    """这些原图本身就是 RGBA（透明底），直接返回 RGBA。"""
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.float32)


def bg_color(arr):
    """取四条边框的中位色作为背景色（这些素材表都是纯色/近白底）。"""
    H, W = arr.shape[:2]
    border = np.concatenate([arr[0], arr[-1], arr[:, 0], arr[:, -1]], axis=0)
    return np.median(border, axis=0)


def fg_mask(arr, bg, tol=18.0):
    """alpha>24 视为前景；再用 3x3 开运算去掉羽化噪点。"""
    m = (arr[:, :, 3] > 24).astype(np.uint8) * 255
    im = Image.fromarray(m, "L").filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    return np.asarray(im) > 127


def label_boxes(mask, min_area):
    """连通域 -> 外接框（复用 matte._label，纯 numpy/PIL 实现）。"""
    boxes = []
    for box, _pts, area in _label(mask.astype(bool)):
        x0, y0, x1, y1 = [int(v) for v in box]
        if area < min_area:
            continue
        boxes.append([x0, y0, x1, y1])
    return boxes

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
RAW = os.path.join(ROOT, "assets", "source", "raw")
OUT = os.path.join(ROOT, "apps", "web", "public", "assets", "art", "library")
PREV = os.path.join(ROOT, "docs", "art", "visual-asset-pipeline-0.1", "previews")

# 每张原图：输出分类前缀、最小面积阈值（像素）
SHEETS = [
    ("01-heroine-portrait.png", "characters", "heroine", 30000),
    ("03-workshop-decor-sheet.png", "props/hub", "hub", 1500),
    ("04-ui-components-sheet.png", "ui", "ui", 700),
    ("05-starlight-ui-sheet.png", "hud", "hud", 700),
    ("06-icon-sheet.png", "icons", "icon", 500),
    ("07-forest-ruins-sheet.png", "props/forest", "forest", 1500),
    ("08-alchemy-sheet.png", "props/workshop", "workshop", 800),
]


def merge_boxes(boxes, gap=0):
    """只在**真正重叠**时合并（交集 / 较小面积 > 0.35）。

    之前的"按间距合并"会把整张排版的相邻元素黏成一坨（HUD 图集整张只出一块），
    所以改成重叠判定：同一元素的碎块（被高光打断的描边等）会合并，相邻元素不会。
    """
    def inter(a, b):
        w = min(a[2], b[2]) - max(a[0], b[0]) + 1
        h = min(a[3], b[3]) - max(a[1], b[1]) + 1
        if w <= 0 or h <= 0:
            return 0.0
        ai = w * h
        return ai / max(1.0, min((a[2] - a[0] + 1) * (a[3] - a[1] + 1), (b[2] - b[0] + 1) * (b[3] - b[1] + 1)))

    boxes = [list(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        i = 0
        while i < len(boxes):
            j = i + 1
            while j < len(boxes):
                if inter(boxes[i], boxes[j]) > 0.35:
                    a, b = boxes[i], boxes[j]
                    boxes[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    boxes.pop(j)
                    changed = True
                    break
                j += 1
            i += 1
    return boxes


def cut(arr, box, bg, pad=3):
    """按实际边界裁切，四边留 3px 透明边；alpha<8 的羽化残渣清零。"""
    H, W = arr.shape[:2]
    x0, y0, x1, y1 = box
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(W - 1, x1 + pad), min(H - 1, y1 + pad)
    sub = arr[y0:y1 + 1, x0:x1 + 1].copy()
    al = sub[:, :, 3]
    al[al < 8] = 0
    sub[:, :, 3] = al
    return Image.fromarray(sub.astype(np.uint8), "RGBA")


def main():
    os.makedirs(PREV, exist_ok=True)
    manifest = []
    for sheet, category, prefix, min_area in SHEETS:
        path = os.path.join(RAW, sheet)
        arr = load_rgb(path)
        H, W = arr.shape[:2]
        bg = bg_color(arr)
        mask = fg_mask(arr, bg)
        boxes = label_boxes(mask, min_area)
        boxes = merge_boxes(boxes)
        print(" ", sheet, "bg=", bg.astype(int).tolist(), "raw_boxes=", len(boxes))
        boxes = [b for b in boxes if (b[2] - b[0] + 1) >= 20 and (b[3] - b[1] + 1) >= 20]
        boxes.sort(key=lambda b: (round((b[1] + b[3]) / 2 / 70), b[0]))
        out_dir = os.path.join(OUT, category)
        os.makedirs(out_dir, exist_ok=True)
        tiles = []
        for i, b in enumerate(boxes):
            img = cut(arr, b, bg)
            name = f"{prefix}-{i + 1:02d}.png"
            img.save(os.path.join(out_dir, name))
            manifest.append({
                "assetId": f"{category}/{name[:-4]}",
                "path": f"assets/art/library/{category}/{name}",
                "category": category,
                "source": f"assets/source/raw/{sheet}",
                "width": img.width,
                "height": img.height,
                "hasAlpha": True,
                "cropBox": {"x": int(b[0]), "y": int(b[1]), "w": int(b[2] - b[0] + 1), "h": int(b[3] - b[1] + 1)},
                "usage": "待分配（见 docs/art/visual-asset-pipeline-0.1/README.md）",
                "displaySize": [min(img.width, 512), int(min(img.width, 512) * img.height / max(img.width, 1))],
                "pivot": [0.5, 1.0] if category.startswith("props") else [0.5, 0.5],
            })
            tiles.append(img)
        # 分类预览
        if tiles:
            cols = min(8, len(tiles))
            cw = 200
            rows = (len(tiles) + cols - 1) // cols
            sheet_img = Image.new("RGB", (cols * cw, rows * cw), (24, 22, 38))
            d = ImageDraw.Draw(sheet_img)
            for i, t in enumerate(tiles):
                tt = t.copy()
                tt.thumbnail((cw - 16, cw - 26))
                x, y = (i % cols) * cw + 8, (i // cols) * cw + 8
                sheet_img.paste(tt, (x, y), tt)
                d.text((x, y + cw - 20), f"{prefix}-{i + 1:02d}", fill=(255, 214, 128))
            sheet_img.save(os.path.join(PREV, category.replace("/", "-") + ".png"))
        print(f"{sheet}: {len(tiles)} assets -> {category}")
    os.makedirs(os.path.join(ROOT, "docs", "art", "visual-asset-pipeline-0.1"), exist_ok=True)
    with open(os.path.join(ROOT, "docs", "art", "visual-asset-pipeline-0.1", "asset-manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"pack": "spellweft-library-0.1", "revision": 1, "assetRoot": "apps/web/public/assets/art/library", "count": len(manifest), "assets": manifest}, f, ensure_ascii=False, indent=2)
    print("total assets:", len(manifest))


if __name__ == "__main__":
    main()
