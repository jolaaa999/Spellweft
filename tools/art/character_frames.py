#!/usr/bin/env python3
"""Spellweft 角色帧合成器（Character Frame Synthesizer）。

背景与约束
----------
本轮（Game Art 0.1）需要把占位胶囊换成**有状态动画**的 Q 版角色。
当前环境没有可用的 AI 绘图服务（fal 未鉴权、ChatGPT/Grok 订阅未登录），
所以不能重新生成手绘帧。仓库里已有的 AI 手绘角色图（每种 3~4 个视角单帧）
是唯一的高质量美术资产。

做法：把手绘单帧当作"皮肤"，用确定性的图像空间形变（squash/stretch /
倾斜 / 位移 / 发光 / 闪白 / 溶解）合成出每个状态的动画帧，离线烘焙成
图集，运行期只做普通的逐帧播放。这样：

- 资产是**真实帧序列**，运行期不依赖任何图像处理库；
- 形变参数是数据（POSE_RECIPES），改动作只改参数表，不动渲染代码；
- 所有帧脚底锚点一致，运行期不需要逐帧对位，不会出现"角色上下漂"。

输出：每帧一张 RGBA PNG（--emit-frames）以及一张对照表（--preview）。
"""

from __future__ import annotations

import argparse
import json
import math
import os
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw

# ---------------------------------------------------------------- 基础常量

# 图集格尺寸。角色在 13.2 世界单位高的镜头下约占 130~150 屏幕像素，
# 160 的格子再留出形变余量，既能保清晰度又不至于把显存吃满。
CELL = 160
# 超采样倍数：旋转/缩放用双三次插值，先放大再缩小可以把边缘锯齿压掉
SUPERSAMPLE = 3
# 帧内边距：脚底基线离格子底部留一点，落地残影/阴影不会贴边被裁
BOTTOM_PAD = 8
# 合成帧里角色的目标高度（相对格高）。留出帽子尖与头顶的形变余量。
CONTENT_HEIGHT = 0.78

# 源图集：Art-Integration-0.1 切好的 4×4 角色图集（每格 192，步距 196，边距 2）
SHEET = "apps/web/public/assets/art/characters/characters-atlas.png"
SHEET_CELL = 192
SHEET_PITCH = 196
SHEET_PAD = 2

# 每个角色的源格（col,row）。视角缺失时由 front 派生（见 VIEW_FALLBACK）。
SOURCE_TILES: Dict[str, Dict[str, Tuple[int, int]]] = {
    "wizard": {"front": (0, 0), "side": (1, 0), "back": (2, 0)},
    "slime": {"front": (0, 1)},
    "mage": {"front": (0, 2), "side": (1, 2), "back": (2, 2)},
}

# 角色没有的视角用哪个视角代替（史莱姆是软体，没有朝向概念）
VIEW_FALLBACK: Dict[str, Dict[str, str]] = {
    "slime": {"side": "front", "back": "front"},
}

VIEWS: Tuple[str, ...] = ("front", "side", "back")


# ---------------------------------------------------------------- 姿态参数

@dataclass
class Pose:
    """一帧的全部形变参数（相对角色中立姿态）。

    sx/sy     缩放（1 = 原样），用于压扁/拉伸
    rot       绕脚底旋转角度（度），正数向 +X（画面右）倾倒
    dx/dy     像素位移（dx 正数向右，dy 正数向下）
    glow      施法/蓄力时身后的径向光晕强度 0..1
    glow_hue  光晕颜色 (r,g,b)
    flash     受击闪白强度 0..1
    alpha     整体不透明度 0..1
    dissolve  溶解阈值 0..1（越大碎得越多，死亡用）
    """

    sx: float = 1.0
    sy: float = 1.0
    rot: float = 0.0
    dx: float = 0.0
    dy: float = 0.0
    glow: float = 0.0
    glow_hue: Tuple[int, int, int] = (120, 190, 255)
    flash: float = 0.0
    alpha: float = 1.0
    dissolve: float = 0.0


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _ease_out(t: float) -> float:
    return 1.0 - (1.0 - t) ** 3


# ---------------------------------------------------------------- 帧合成器

def load_sheet() -> Image.Image:
    return Image.open(SHEET).convert("RGBA")


def cut_tile(sheet: Image.Image, col: int, row: int) -> Image.Image:
    x = col * SHEET_PITCH + SHEET_PAD
    y = row * SHEET_PITCH + SHEET_PAD
    return sheet.crop((x, y, x + SHEET_CELL, y + SHEET_CELL))


def trim_alpha(image: Image.Image) -> Image.Image:
    bbox = image.getbbox()
    return image.crop(bbox) if bbox else image


def _radial_glow(size: int, color: Tuple[int, int, int], strength: float) -> Image.Image:
    """生成一张径向光晕（加法混合用），强度沿半径平方衰减。"""
    yy, xx = np.mgrid[0:size, 0:size]
    cx = cy = (size - 1) / 2.0
    r = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (size / 2.0)
    falloff = np.clip(1.0 - r, 0.0, 1.0) ** 2.2
    alpha = (falloff * 255.0 * max(0.0, min(1.0, strength))).astype(np.uint8)
    rgb = np.zeros((size, size, 3), dtype=np.uint8)
    rgb[:, :, 0] = color[0]
    rgb[:, :, 1] = color[1]
    rgb[:, :, 2] = color[2]
    layer = np.dstack([rgb, alpha])
    return Image.fromarray(layer, "RGBA")


def _noise_mask(size: int, seed: int) -> np.ndarray:
    """确定性噪声，用于死亡溶解（同一帧每次生成都一样，便于复现）。"""
    rng = np.random.default_rng(seed)
    small = rng.random((16, 16))
    mask = Image.fromarray((small * 255).astype(np.uint8), "L").resize((size, size), Image.BICUBIC)
    return np.asarray(mask, dtype=np.float32) / 255.0


def render_frame(base: Image.Image, pose: Pose, seed: int = 0) -> Image.Image:
    """把一帧姿态烘焙成 CELL×CELL 的 RGBA 图（脚底锚定在基线）。"""
    cell = CELL * SUPERSAMPLE
    canvas = Image.new("RGBA", (cell, cell), (0, 0, 0, 0))

    # 1) 统一到目标高度，再叠加姿态缩放
    content = trim_alpha(base)
    scale = (CONTENT_HEIGHT * cell) / content.height
    w = max(1, int(round(content.width * scale * pose.sx)))
    h = max(1, int(round(content.height * scale * pose.sy)))
    sprite = content.resize((w, h), Image.LANCZOS)

    # 2) 绕脚底（底边中点）旋转：先把图像中心挪到脚底再转，转完再挪回去，
    #    这样落地接触点不会因为旋转而浮空或陷地。
    angle = -pose.rot  # PIL 的角度是逆时针为正
    rotated = sprite.rotate(angle, resample=Image.BICUBIC, expand=True)
    rad = math.radians(angle)
    cx, cy = w / 2.0, h / 2.0
    foot = np.array([cx, h]) - np.array([cx, cy])
    fx = foot[0] * math.cos(rad) - foot[1] * math.sin(rad)
    fy = foot[0] * math.sin(rad) + foot[1] * math.cos(rad)
    rcx, rcy = rotated.width / 2.0, rotated.height / 2.0
    foot_x, foot_y = rcx + fx, rcy + fy

    # 3) 目标落点：格子水平居中，脚底贴在基线
    baseline = cell - BOTTOM_PAD * SUPERSAMPLE
    dest_x = cell / 2.0 + pose.dx * SUPERSAMPLE - foot_x
    dest_y = baseline + pose.dy * SUPERSAMPLE - foot_y

    # 4) 身后光晕（施法蓄力）
    if pose.glow > 0.001:
        glow_size = int(cell * 0.95)
        glow = _radial_glow(glow_size, pose.glow_hue, pose.glow * 0.85)
        gx = int(cell / 2.0 - glow_size / 2.0 + pose.dx * SUPERSAMPLE)
        gy = int(baseline - glow_size * 0.55 + pose.dy * SUPERSAMPLE)
        canvas.alpha_composite(glow, (gx, gy))

    canvas.alpha_composite(rotated, (int(dest_x), int(dest_y)))

    # 5) 逐像素后处理：闪白 / 溶解 / 透明度
    if pose.flash > 0.001 or pose.dissolve > 0.001 or pose.alpha < 0.999:
        data = np.asarray(canvas, dtype=np.float32)
        rgb, a = data[:, :, :3], data[:, :, 3]
        if pose.flash > 0.001:
            # 闪白：向白色插值，但保留 alpha（不能用 color 乘法，乘法只会更亮不会变白）
            rgb = rgb + (255.0 - rgb) * pose.flash
        mask = None
        if pose.dissolve > 0.001:
            mask = _noise_mask(cell, seed)  # 0..1
        if mask is not None:
            # 溶解：噪声低于阈值的像素被抠掉，边缘按阈值做软过渡
            keep = np.clip((mask - pose.dissolve * 0.85) / 0.15, 0.0, 1.0)
            a = a * keep
        if pose.alpha < 0.999:
            a = a * pose.alpha
        data[:, :, :3] = np.clip(rgb, 0, 255)
        data[:, :, 3] = np.clip(a, 0, 255)
        canvas = Image.fromarray(data.astype(np.uint8), "RGBA")

    return canvas.resize((CELL, CELL), Image.LANCZOS)


# ---------------------------------------------------------------- 动作配方

# 每个动作返回一个 Pose 列表。t 为帧内归一化时间 0..1。
# 步态参数（hop 高度 / 压扁方向）按视角分开：侧身看得到前后倾倒，正视只能左右晃。


def pose_idle(i: int, n: int, view: str) -> Pose:
    t = i / n
    breath = math.sin(t * math.tau)
    return Pose(
        sy=1.0 + 0.018 * breath,
        sx=1.0 - 0.010 * breath,
        dy=-1.2 * breath,
        rot=0.6 * math.sin(t * math.tau + 0.8),
    )


def pose_move(i: int, n: int, view: str) -> Pose:
    t = i / n
    lift = max(0.0, math.sin(t * math.tau))  # 0 = 触地，1 = 最高点
    contact = 1.0 - lift
    side = view == "side"
    # 压扁拉伸：触地压扁、空中拉长；侧身的前后倾比正视明显
    sy = 1.0 + 0.055 * lift - 0.075 * contact
    sx = 1.0 + 0.070 * contact - 0.045 * lift
    return Pose(
        sx=sx,
        sy=sy,
        rot=(4.5 if side else 1.8) * math.sin(t * math.tau + math.pi / 2),
        dx=(2.4 if side else 1.1) * math.sin(t * math.tau + math.pi / 2),
        dy=-7.0 * lift,
    )


def pose_cast(i: int, n: int, view: str) -> Pose:
    """施法四段：聚气 → 蓄力 → 释放 → 收势。"""
    phase = [
        # (sx, sy, rot, dx, dy, glow)
        (1.00, 1.00, -2.5, 0.0, 0.0, 0.18),
        (0.97, 1.05, -6.0, -1.0, -2.0, 0.42),
        (1.07, 0.94, 6.0, 2.0, 1.0, 1.0),
        (1.02, 0.99, 2.0, 0.5, 0.0, 0.30),
    ]
    sx, sy, rot, dx, dy, glow = phase[min(i, len(phase) - 1)]
    return Pose(
        sx=sx,
        sy=sy,
        rot=rot if view != "back" else -rot,
        dx=dx * (1.0 if view != "back" else -1.0),
        dy=dy,
        glow=glow,
    )


def pose_attack(i: int, n: int, view: str) -> Pose:
    """近战挥击：后仰蓄力 → 前冲 → 收势（骷髅用）。"""
    phase = [
        (1.03, 0.98, -7.0, -2.0, -1.0),
        (0.95, 1.04, -11.0, -3.0, -2.0),
        (1.10, 0.93, 9.0, 4.0, 1.5),
        (1.02, 0.99, 3.0, 1.5, 0.0),
    ]
    sx, sy, rot, dx, dy = phase[min(i, len(phase) - 1)]
    return Pose(
        sx=sx,
        sy=sy,
        rot=rot if view != "back" else -rot,
        dx=dx * (1.0 if view != "back" else -1.0),
        dy=dy,
    )


def pose_hurt(i: int, n: int, view: str) -> Pose:
    t = [0.0, 0.55, 1.0][min(i, 2)]
    return Pose(
        sx=1.0 + 0.10 * (1 - t),
        sy=1.0 - 0.10 * (1 - t),
        rot=(-9.0 * (1 - t)) if view != "back" else (9.0 * (1 - t)),
        dx=(-3.5 * (1 - t)) if view != "back" else (3.5 * (1 - t)),
        dy=1.5 * (1 - t),
        # 闪白别拉满：0.9 会把整个角色糊成白块，看不出剪影
        flash=0.62 * (1 - t) + 0.10,
    )


def pose_dash(i: int, n: int, view: str) -> Pose:
    # 冲刺：横向拉长 + 前倾，三帧里中间一帧最夸张
    k = [0.55, 1.0, 0.45][min(i, 2)]
    return Pose(
        sx=1.0 + 0.20 * k,
        sy=1.0 - 0.12 * k,
        rot=9.0 * k if view != "back" else -9.0 * k,
        dx=2.5 * k,
        dy=1.0 * k,
    )


def pose_death(i: int, n: int, view: str) -> Pose:
    """死亡：塌陷、倒地、淡出并溶解。最后一帧几乎透明，交给粒子收尾。"""
    t = i / max(1, n - 1)
    ease = _ease_out(t)
    return Pose(
        sx=1.0 + 0.22 * ease,
        sy=1.0 - 0.62 * ease,
        rot=68.0 * ease * (1.0 if view != "back" else -1.0),
        dx=6.0 * ease * (1.0 if view != "back" else -1.0),
        dy=2.0 * ease,
        # 淡出 + 轻微溶解：完全碎掉交给运行期粒子，帧内保留可辨认的残骸
        alpha=1.0 - 0.78 * ease,
        dissolve=0.30 * ease,
    )


def pose_victory(i: int, n: int, view: str) -> Pose:
    """胜利庆祝：两下小跳 + 光晕，最后一帧站稳。"""
    t = i / n
    hop = max(0.0, math.sin(t * math.tau))
    return Pose(
        sy=1.0 + 0.06 * hop,
        sx=1.0 - 0.04 * hop,
        dy=-11.0 * hop,
        rot=3.0 * math.sin(t * math.tau * 2.0),
        glow=0.15 + 0.25 * hop,
        glow_hue=(255, 214, 120),
    )


STATE_RECIPES = {
    "idle": (pose_idle, 4, 220),
    "move": (pose_move, 6, 90),
    "cast": (pose_cast, 4, 85),
    "attack": (pose_attack, 4, 110),
    "hurt": (pose_hurt, 3, 90),
    "dash": (pose_dash, 3, 70),
    "death": (pose_death, 6, 95),
    "victory": (pose_victory, 4, 160),
}

# 每种角色实际需要哪些状态（史莱姆没有朝向，也没有"挥击"）
CHARACTER_STATES: Dict[str, Tuple[str, ...]] = {
    "wizard": ("idle", "move", "cast", "hurt", "dash", "death", "victory"),
    "slime": ("idle", "move", "attack", "hurt", "death"),
    "mage": ("idle", "move", "cast", "hurt", "death"),
}

CHARACTER_VIEWS: Dict[str, Tuple[str, ...]] = {
    "wizard": VIEWS,
    "slime": ("front",),
    "mage": VIEWS,
}


def build_character_frames(name: str, sheet: Image.Image) -> Dict[str, Dict[str, List[Image.Image]]]:
    """返回 {state: {view: [frames]}}。"""
    out: Dict[str, Dict[str, List[Image.Image]]] = {}
    fallback = VIEW_FALLBACK.get(name, {})
    for state in CHARACTER_STATES[name]:
        recipe, count, _ = STATE_RECIPES[state]
        out[state] = {}
        for view in CHARACTER_VIEWS[name]:
            src_view = fallback.get(view, view)
            col, row = SOURCE_TILES[name][src_view]
            base = cut_tile(sheet, col, row)
            out[state][view] = [
                render_frame(base, recipe(i, count, view), seed=hash((name, state, view)) & 0xFFFF)
                for i in range(count)
            ]
    return out


# ---------------------------------------------------------------- 预览对照表

def write_preview(frames: Dict[str, Dict[str, List[Image.Image]]], name: str, path: str) -> None:
    states = list(frames.keys())
    max_frames = max(len(v) for s in states for v in frames[s].values())
    pad = 6
    label_w = 96
    cols = max_frames
    rows = sum(len(frames[s]) for s in states)
    W = label_w + cols * (CELL + pad) + pad
    H = rows * (CELL + pad) + pad
    sheet = Image.new("RGBA", (W, H), (28, 26, 40, 255))
    draw = ImageDraw.Draw(sheet)
    y = pad
    for state in states:
        for view, flist in frames[state].items():
            draw.text((6, y + CELL // 2), f"{state}\n{view}", fill=(230, 226, 255, 255))
            for i, frame in enumerate(flist):
                x = label_w + i * (CELL + pad)
                # 深色棋盘格底，便于看透明边缘是否正确
                for gy in range(0, CELL, 20):
                    for gx in range(0, CELL, 20):
                        shade = 58 if (gx // 20 + gy // 20) % 2 == 0 else 42
                        draw.rectangle([x + gx, y + gy, x + gx + 19, y + gy + 19], fill=(shade, shade, shade + 6, 255))
                sheet.alpha_composite(frame, (x, y))
            y += CELL + pad
    os.makedirs(os.path.dirname(path), exist_ok=True)
    sheet.save(path)
    print(f"preview -> {path} ({W}x{H})")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--out", default="_scratch/character-preview")
    parser.add_argument("--only", default=None)
    args = parser.parse_args()

    sheet = load_sheet()
    names = [args.only] if args.only else list(CHARACTER_STATES)
    for name in names:
        frames = build_character_frames(name, sheet)
        if args.preview:
            write_preview(frames, name, os.path.join(args.out, f"{name}.png"))
        total = sum(len(v) for s in frames.values() for v in s.values())
        print(f"{name}: {total} frames")


if __name__ == "__main__":
    main()
