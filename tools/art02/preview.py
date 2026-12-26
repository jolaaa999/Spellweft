#!/usr/bin/env python3
"""切图校对工具：把网格带和切出来的帧画出来，肉眼确认没有切歪。

用法：
  python preview.py overlay wizard     # 在设计表上画网格
  python preview.py frames wizard      # 输出切好的帧对照表
"""
from __future__ import annotations

import os
import sys

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import content_mask, fit_slots, load_sheet, tighten_band  # noqa: E402
import build_characters as bc  # noqa: E402

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "preview")


def overlay(name: str) -> str:
    spec = bc.SPECS[name]
    path = os.path.join(bc.PACK, spec["sheet"])
    arr = load_sheet(path)
    mask = content_mask(arr)
    im = Image.open(path).convert("RGB")
    draw = ImageDraw.Draw(im)
    for band_name, band in spec["bands"].items():
        y0, y1, x0, x1, n = band
        ty0, ty1 = tighten_band(mask, y0, y1, x0, x1)
        centers = fit_slots(mask, ty0, ty1, x0, x1, n)
        step = (x1 - x0) / n
        for cx in centers:
            draw.rectangle([cx - step / 2, y0, cx + step / 2, y1], outline=(255, 70, 70), width=2)
        draw.text((x0 + 2, max(0, y0 - 12)), f"{band_name} n={n}", fill=(255, 230, 90))
    out = os.path.join(OUT_DIR, f"overlay-{name}.png")
    im.save(out)
    return out


def frames(name: str) -> str:
    built = bc.build(name, bc.SPECS[name], overlay_only=True)
    rows = built["rows"]
    cell = bc.CELL
    maxn = max(len(r[2]) for r in rows)
    canvas = Image.new("RGBA", (maxn * cell, len(rows) * cell), (22, 26, 38, 255))
    for r, (state, view, frs) in enumerate(rows):
        for i, fr in enumerate(frs):
            cellimg = bc.place(fr, built["scale"])
            canvas.alpha_composite(cellimg, (i * cell, r * cell))
        ImageDraw.Draw(canvas).text((4, r * cell + 4), f"{state}/{view}", fill=(255, 220, 120))
    canvas = canvas.resize((canvas.width * 2, canvas.height * 2), Image.LANCZOS)
    out = os.path.join(OUT_DIR, f"frames-{name}.png")
    canvas.convert("RGB").save(out)
    return out


if __name__ == "__main__":
    os.makedirs(OUT_DIR, exist_ok=True)
    mode, target = sys.argv[1], sys.argv[2]
    print(overlay(target) if mode == "overlay" else frames(target))
