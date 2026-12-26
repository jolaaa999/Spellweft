#!/usr/bin/env python3
"""把 Art 0.2 设计表切成游戏可用的角色图集（RGBA）+ manifest。

设计表是"排版图"：每个动作一行、每帧一格，背景均匀深色、主体带辉光。
本脚本：
1. 按 spec 网格带切帧（实体投影自动对齐槽位 + 上下收紧去掉编号药丸）；
2. 抠成 RGBA（matte.py）；
3. 统一缩放，脚底锚点对齐到 manifest.baseline（换帧不跳、不抖）；
4. 打包等距网格图集并写 character-anim.json（字段与 0.1 一致，渲染层零改动）。

设计表只给了"正面"的完整动作帧，侧/背面只有三视图静帧；
侧/背面动作帧由三视图静帧 + 程序化形变派生（synth_frame），
同一套美术，不额外造形。
"""
from __future__ import annotations

import json
import math
import os
import sys
from typing import Dict, List, Tuple

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import (  # noqa: E402
    clean_crop, content_mask, fit_slots, frame_boxes, load_sheet, matte_box, tighten_band,
)

PACK = os.environ.get("SPELLWEFT_ART02_PACK", os.path.join(os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")), "assets", "source", "art02"))
OUT = os.environ.get(
    "SPELLWEFT_ART02_OUT",
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "apps", "web", "public", "assets", "art", "characters", "anim")),
)

CELL = 160
CONTENT_HEIGHT = 0.78
BASELINE = 0.95
BOTTOM_PAD = 8
COLUMNS = 12            # 大招有 11 帧，取 12 才能一行放完
BODY_PX = int(CELL * CONTENT_HEIGHT)

TIMING = {
    "idle": (180, True),
    "move": (110, True),
    "attack": (90, False),
    "cast": (90, False),
    "castQ": (80, False),
    "castRanged": (120, False),
    "cast": (120, False),
    "hurt": (90, False),
    "dash": (60, False),
    "death": (110, False),
    "victory": (120, False),
}

# (y0, y1, x0, x1, n)
SPECS: Dict[str, dict] = {
    "wizard": {
        "sheet": "01_original_design_sheets/01_silver_hair_wizard.png",
        "height": 2.0,
        "bands": {
            "views":      (45, 210, 280, 950, 5),
            "idle_front": (246, 352, 390, 655, 4),
            "idle_side":  (246, 352, 770, 1035, 4),
            "idle_back":  (246, 352, 1150, 1425, 4),
            "move":       (354, 462, 415, 1145, 8),
            "cast":       (456, 570, 435, 1185, 8),
            "cast_q":     (564, 720, 415, 1425, 11),
            "dash":       (712, 822, 400, 800, 5),
            "hurt":       (712, 822, 985, 1355, 4),
            "victory":    (856, 1002, 375, 830, 6),
            "death":      (856, 1002, 945, 1430, 6),
        },
        "states": {
            "idle":    {"front": "idle_front", "n": 4},
            "move":    {"front": "move", "n": 8},
            "cast":    {"front": "cast", "n": 8},
            "castQ":   {"front": "cast_q", "n": 11},
            "hurt":    {"front": "hurt", "n": 4},
            "dash":    {"front": "dash", "n": 5},
            "death":   {"front": "death", "n": 6},
            "victory": {"front": "victory", "n": 6},
        },
    },
    "slime": {
        "sheet": "01_original_design_sheets/02_enemy_roster.png",
        "height": 1.05,
        "bands": {
            "views":  (95, 180, 445, 930, 5),
            "idle":   (183, 228, 500, 750, 4),
            "move":   (183, 232, 945, 1430, 5),
            "attack": (238, 290, 440, 720, 5),
            "hurt":   (238, 285, 910, 1105, 3),
            "death":  (232, 280, 1170, 1430, 4),
        },
        "states": {
            "idle":   {"front": "idle", "n": 4},
            "move":   {"front": "move", "n": 5},
            "attack": {"front": "attack", "n": 5},
            "hurt":   {"front": "hurt", "n": 3},
            "death":  {"front": "death", "n": 4},
        },
    },
    "skeleton": {
        "sheet": "01_original_design_sheets/02_enemy_roster.png",
        "height": 2.0,
        "bands": {
            "views":  (340, 435, 445, 905, 5),
            "idle":   (428, 485, 495, 755, 4),
            "move":   (428, 485, 945, 1430, 6),
            "attack": (482, 545, 440, 820, 6),
            "hurt":   (482, 535, 910, 1105, 3),
            "death":  (476, 530, 1170, 1430, 4),
        },
        "states": {
            "idle":   {"front": "idle", "n": 4},
            "move":   {"front": "move", "n": 6},
            "attack": {"front": "attack", "n": 6},
            "cast":   {"front": "attack", "n": 6},
            "hurt":   {"front": "hurt", "n": 3},
            "death":  {"front": "death", "n": 4},
        },
    },
    "mage": {
        "sheet": "01_original_design_sheets/02_enemy_roster.png",
        "height": 1.75,
        "bands": {
            "views":  (595, 680, 440, 920, 5),
            "idle":   (685, 750, 500, 760, 4),
            "move":   (685, 750, 945, 1430, 5),
            "cast":   (745, 812, 460, 855, 7),
            "hurt":   (745, 805, 910, 1105, 3),
            "death":  (740, 800, 1170, 1430, 4),
        },
        "states": {
            "idle":  {"front": "idle", "n": 4},
            "move":  {"front": "move", "n": 5},
            "cast":  {"front": "cast", "n": 7},
            "hurt":  {"front": "hurt", "n": 3},
            "death": {"front": "death", "n": 4},
        },
    },
    "guardian": {
        "sheet": "01_original_design_sheets/03_boss_and_elites.png",
        "height": 6.8,
        "bands": {
            "views":     (30, 180, 880, 1435, 5),
            "idle":      (365, 435, 395, 665, 4),
            "move":      (365, 435, 930, 1205, 4),
            "attack":    (495, 590, 350, 620, 3),
            "telegraph": (495, 590, 1130, 1425, 3),
            "hurt":      (565, 625, 385, 625, 3),
            "death":     (550, 620, 825, 1125, 5),
        },
        "states": {
            "idle":   {"front": "idle", "n": 4},
            "move":   {"front": "move", "n": 4},
            "attack": {"front": "attack", "n": 3},
            "cast":   {"front": "telegraph", "n": 3},
            "hurt":   {"front": "hurt", "n": 3},
            "death":  {"front": "death", "n": 5},
        },
    },
}

# 三视图索引：0 正面 / 1 3-4 正面 / 2 侧面 / 3 3-4 背面 / 4 背面
# 游戏是 3/4 俯视，正面取 3/4 正面更像游戏里的观感；背面取 3/4 背面。
VIEW_INDEX = {"front": 1, "side": 2, "back": 3}


def band_crops(arr, mask, band, n: int) -> List[Image.Image]:
    """整条带一次性切出 n 帧：几何用内容掩码取框，成品在框内单独抠图。"""
    return [clean_crop(matte_box(arr, b)) for b in frame_boxes(mask, band, n)]


def trim(frame: Image.Image, alpha_cut: int = 12) -> Image.Image:
    alpha = frame.getchannel("A").point(lambda v: 255 if v > alpha_cut else 0)
    box = alpha.getbbox()
    return frame.crop(box) if box else frame


# 侧/背面程序化形变参数：只求"动起来不呆"，幅度刻意保守，避免穿帮
SYNTH = {
    "idle":    dict(bob=1.4, lean=0.0, squash=0.010, sway=0.5, rot=1.0, fall=0.0),
    "move":    dict(bob=3.0, lean=3.0, squash=0.018, sway=2.0, rot=2.0, fall=0.0),
    "cast":    dict(bob=1.0, lean=-2.0, squash=0.010, sway=0.4, rot=1.2, fall=0.0),
    "castRanged": dict(bob=0.6, lean=1.0, squash=0.006, sway=0.2, rot=0.8, fall=0.0),
    "castQ":   dict(bob=1.4, lean=-3.0, squash=0.014, sway=0.5, rot=1.6, fall=0.0),
    "attack":  dict(bob=1.6, lean=5.0, squash=0.018, sway=1.0, rot=2.6, fall=0.0),
    "hurt":    dict(bob=0.8, lean=-4.0, squash=0.012, sway=1.2, rot=3.0, fall=0.0),
    "dash":    dict(bob=0.6, lean=8.0, squash=0.026, sway=1.8, rot=2.6, fall=0.0),
    "death":   dict(bob=0.0, lean=0.0, squash=0.020, sway=0.0, rot=0.0, fall=80.0),
    "victory": dict(bob=3.4, lean=0.0, squash=0.010, sway=0.5, rot=1.4, fall=0.0),
}


def synth_frame(base: Image.Image, state: str, i: int, n: int) -> Image.Image:
    p = SYNTH.get(state, SYNTH["idle"])
    t = i / max(1, n)
    phase = 2.0 * math.pi * t
    out = base
    squash = 1.0 - math.cos(phase * 2.0) * p["squash"]
    if abs(squash - 1.0) > 1e-4:
        w, h = out.size
        out = out.resize((max(1, int(w * (2.0 - squash))), max(1, int(h * squash))), Image.LANCZOS)
    w, h = out.size
    canvas = Image.new("RGBA", (w * 2, h * 2), (0, 0, 0, 0))
    canvas.alpha_composite(out, (w // 2, h))
    rot = math.sin(phase) * p["rot"] + p["lean"]
    if p["fall"]:
        rot = -p["fall"] * (t ** 1.6)
        canvas = canvas.rotate(rot, resample=Image.BICUBIC, center=(w, h + h // 2))
        a = canvas.getchannel("A").point(lambda v: int(v * max(0.06, 1.0 - 0.85 * t)))
        canvas.putalpha(a)
    elif abs(rot) > 0.01:
        canvas = canvas.rotate(-rot, resample=Image.BICUBIC, center=(w, h + h // 2))
    return canvas


def feet_anchor(frame: Image.Image) -> float:
    """取脚底 25% 区域的 alpha 质心，作为水平锚点。

    用 bbox 中心会让法杖一挥就左右跳；脚底质心稳得多。
    """
    a = np.asarray(frame.getchannel("A")).astype(np.float32)
    h = a.shape[0]
    rows = a[int(h * 0.75):, :]
    if rows.size == 0:
        return frame.width / 2.0
    col = rows.sum(axis=0)
    total = col.sum()
    if total <= 0:
        return frame.width / 2.0
    xs = np.arange(col.size, dtype=np.float32)
    return float((col * xs).sum() / total)


def place(frame: Image.Image, scale: float, dx: float = 0.0, dy: float = 0.0) -> Image.Image:
    w = max(1, int(round(frame.width * scale)))
    h = max(1, int(round(frame.height * scale)))
    img = frame.resize((w, h), Image.LANCZOS)
    anchor = feet_anchor(frame) * scale
    cell = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    feet = CELL - BOTTOM_PAD
    x = int(round(CELL / 2 - anchor + dx))
    y = int(round(feet - h + dy))
    cell.alpha_composite(img, (max(-w, min(CELL, x)), max(-h, min(CELL, y))))
    return cell


def build(name: str, spec: dict, overlay_only: bool = False) -> dict:
    sheet_path = os.path.join(PACK, spec["sheet"])
    arr = load_sheet(sheet_path)
    mask = content_mask(arr)
    bands = spec["bands"]

    vy0, vy1, vx0, vx1, vn = bands["views"]
    ty0, ty1 = tighten_band(mask, vy0, vy1, vx0, vx1)
    vcenters = fit_slots(mask, ty0, ty1, vx0, vx1, vn)
    vstep = (vx1 - vx0) / vn
    view_base = {}
    for view, idx in VIEW_INDEX.items():
        cx = vcenters[idx]
        box = (int(max(0, cx - vstep / 2)), int(ty0), int(min(arr.shape[1], cx + vstep / 2)), int(ty1))
        view_base[view] = trim(matte_box(arr, box))

    ref_state = "idle" if "idle" in spec["states"] else list(spec["states"])[0]
    ref_band = bands[spec["states"][ref_state]["front"]]
    ref = trim(band_crops(arr, mask, ref_band, spec["states"][ref_state]["n"])[0])
    scale = BODY_PX / max(1, ref.height)

    # 三视图静帧在设计表里画得比动作帧大，直接同倍缩放会撑出格子。
    # 先把每个视角归一化到"正面站立帧"的高度，再走统一缩放。
    for view, img in list(view_base.items()):
        k = ref.height / max(1, img.height)
        view_base[view] = img.resize((max(1, int(img.width * k)), max(1, int(img.height * k))), Image.LANCZOS)

    rows: List[Tuple[str, str, List[Image.Image]]] = []
    for state, meta in spec["states"].items():
        band = bands[meta["front"]]
        n = meta["n"]
        rows.append((state, "front", [trim(f) for f in band_crops(arr, mask, band, n)]))
        for view in ("side", "back"):
            base = view_base[view]
            rows.append((state, view, [trim(synth_frame(base, state, i, n)) for i in range(n)]))

    # 光靠"身高"定缩放会让宽帧（法杖+宝珠+施法辉光）超出格子被切边。
    # 所以再用"最宽帧"给一个上限，取两者较小值：宁可比理想小一点，也不能切掉美术。
    # 宽帧（施法辉光、冲刺拖影、史莱姆重砸）比站立帧宽得多，
    # 若按最宽帧定缩放会把角色缩成一点点。这里按"站立帧宽度 + 25% 余量"限宽：
    # 常规帧一定完整，个别特效帧的外圈光晕允许溢出（本来就是半透明的）。
    scale = min(scale, (CELL * 0.95) / max(1.0, ref.width * 1.25))

    if overlay_only:
        return {"rows": rows, "scale": scale}

    atlas = Image.new("RGBA", (COLUMNS * CELL, len(rows) * CELL), (0, 0, 0, 0))
    clips: Dict[str, dict] = {}
    for r, (state, view, frames) in enumerate(rows):
        for i, fr in enumerate(frames):
            atlas.alpha_composite(place(fr, scale), (i * CELL, r * CELL))
        frame_ms, loop = TIMING.get(state, (100, False))
        clip = clips.setdefault(state, {"frameMs": frame_ms, "loop": loop, "views": {}})
        clip["views"][view] = {"row": r, "frames": len(frames)}

    file_name = f"{name}-atlas.png"
    atlas.save(os.path.join(OUT, file_name), optimize=True)
    return {
        "file": file_name,
        "height": spec["height"],
        "width": atlas.width,
        "heightPx": atlas.height,
        "clips": clips,
    }


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    only = sys.argv[1:] or list(SPECS)
    manifest_path = os.path.join(OUT, "character-anim.json")
    manifest = {
        "version": "characters-0.2",
        "cell": CELL,
        "contentHeight": CONTENT_HEIGHT,
        "baseline": BASELINE,
        "columns": COLUMNS,
        "characters": {},
    }
    for name in only:
        if name in SPECS:
            manifest["characters"][name] = build(name, SPECS[name])
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("built:", ",".join(manifest["characters"]))


if __name__ == "__main__":
    main()
