#!/usr/bin/env python3
"""Spellweft 角色动画图集构建器。

把两张来源合成一套运行期资产：

1. 手绘角色（巫师 / 史莱姆 / 法师蘑菇）：以 AI 手绘单帧为皮肤，
   用 character_frames.py 的确定性形变烘焙出各状态帧；
2. 骷髅：由 skeleton_draw.py 用关节骨架逐帧绘制。

输出：
  apps/web/public/assets/art/characters/anim/<char>-atlas.png
  apps/web/public/assets/art/characters/anim/character-anim.json

图集布局：每行一个「状态 × 视角」的连续帧，列数固定（COLUMNS），
短的行右侧留透明。运行期 cellIndex = row * COLUMNS + frame，
所以列数必须写进 manifest，且**不能**按行打包（SpriteManager 只认等距网格）。

用法：
  python tools/art/build_character_atlas.py            # 生成
  python tools/art/build_character_atlas.py --preview  # 额外输出对照表到 _scratch
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import character_frames as cf  # noqa: E402
import skeleton_draw as sk  # noqa: E402

COLUMNS = 6  # 最长动作（move）的帧数；所有行共用这个列数
CELL = cf.CELL

PUBLIC_DIR = "apps/web/public/assets/art/characters/anim"
MANIFEST_NAME = "character-anim.json"

# 每个状态的播放参数：(每帧毫秒, 是否循环)
# 这些数字就是"手感"：走路 90ms/帧 ≈ 11fps 的步频，施法 85ms/帧 读起来更急
STATE_TIMING = {
    "idle": (220, True),
    "move": (90, True),
    "cast": (85, False),
    "attack": (105, False),
    "hurt": (85, False),
    "dash": (70, False),
    "death": (95, False),
    "victory": (160, True),
}

# 角色在世界里的基准身高（世界单位），和旧版 CharacterSprites 的取值对齐，
# 保证换成新系统后角色大小不跳变。
CHARACTER_HEIGHT = {
    "wizard": 2.0,
    "slime": 1.05,
    "mage": 1.7,
    "skeleton": 1.62,
}


def build_frames() -> dict:
    """返回 {char: {state: {view: [Image]}}}。"""
    sheet = cf.load_sheet()
    frames = {}
    for name in ("wizard", "slime", "mage"):
        frames[name] = cf.build_character_frames(name, sheet)
    frames["skeleton"] = sk.build_skeleton_frames()
    return frames


def pack(frames: dict, out_dir: str) -> dict:
    os.makedirs(out_dir, exist_ok=True)
    manifest = {
        "version": "characters-0.1",
        "cell": CELL,
        # 角色实际占格高比例：运行期用它把"格子世界尺寸"换算成"角色世界身高"
        "contentHeight": cf.CONTENT_HEIGHT,
        # 脚底在格子里的位置（从格子顶部算的比例）：运行期靠它把精灵底边
        # 换算成"站在地面上"，否则角色会浮空或陷进地里
        "baseline": 1.0 - sk.BOTTOM_PAD / CELL,
        "columns": COLUMNS,
        "characters": {},
    }

    for name, states in frames.items():
        rows = []
        layout = {}
        for state in states:
            layout[state] = {}
            for view, flist in states[state].items():
                if len(flist) > COLUMNS:
                    raise SystemExit(f"{name}.{state}.{view}: {len(flist)} frames > COLUMNS={COLUMNS}")
                layout[state][view] = {"row": len(rows), "frames": len(flist)}
                rows.append(flist)

        atlas = Image.new("RGBA", (COLUMNS * CELL, len(rows) * CELL), (0, 0, 0, 0))
        for row, flist in enumerate(rows):
            for i, frame in enumerate(flist):
                atlas.alpha_composite(frame, (i * CELL, row * CELL))

        file_name = f"{name}-atlas.png"
        atlas.save(os.path.join(out_dir, file_name), optimize=True)

        clips = {}
        for state, views in layout.items():
            frame_ms, loop = STATE_TIMING[state]
            clips[state] = {
                "frameMs": frame_ms,
                "loop": loop,
                "views": views,
            }
        manifest["characters"][name] = {
            "file": file_name,
            "height": CHARACTER_HEIGHT[name],
            "width": atlas.width,
            "heightPx": atlas.height,
            "clips": clips,
        }
        print(f"{name}: {len(rows)} rows, atlas {atlas.width}x{atlas.height}")

    with open(os.path.join(out_dir, MANIFEST_NAME), "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2, ensure_ascii=False)
    print(f"manifest -> {os.path.join(out_dir, MANIFEST_NAME)}")
    return manifest


def write_preview(frames: dict, out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    for name, states in frames.items():
        max_frames = COLUMNS
        rows = sum(len(states[s]) for s in states)
        pad = 6
        sheet = Image.new("RGBA", (pad + max_frames * (CELL + pad), pad + rows * (CELL + pad)), (26, 24, 36, 255))
        y = pad
        for state in states:
            for view, flist in states[state].items():
                for i, frame in enumerate(flist):
                    sheet.alpha_composite(frame, (pad + i * (CELL + pad), y))
                y += CELL + pad
        path = os.path.join(out_dir, f"{name}.png")
        sheet.save(path)
        print(f"preview -> {path}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--preview-dir", default="_scratch/atlas-preview")
    args = parser.parse_args()

    frames = build_frames()
    total = sum(len(f) for states in frames.values() for v in states.values() for f in v.values())
    print(f"total frames: {total}")
    pack(frames, PUBLIC_DIR)
    if args.preview:
        write_preview(frames, args.preview_dir)


if __name__ == "__main__":
    main()
