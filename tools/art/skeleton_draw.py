#!/usr/bin/env python3
"""Spellweft 骷髅敌人绘制器（Skeleton rig renderer）。

为什么用代码画而不是 AI 生成：
本环境没有可用的 AI 绘图服务（fal 未鉴权、ChatGPT/Grok 未登录），
而仓库里已有的三张 AI 手绘图集不含骷髅。为了让「近战骷髅」这个敌人
也能有真实的逐帧动画，这里用一套 2D 关节骨架直接绘制：
骨骼、眼窝、短剑分部件画在独立蒙版上，再套描边和垂直渐变，
这样既有卡通厚描边，也能用关节角度做出挥剑、走路、倒地的动作。

比例：2.2 头身（头骨占全高 45%），和手绘角色的 Q 版比例对齐。
输出与手绘角色保持同一套规格：CELL×CELL RGBA、脚底锚定、超采样后缩小。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import List, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFilter

CELL = 160
S = 4  # 超采样倍数
BOTTOM_PAD = 8
# 角色总高（相对格高）。与手绘角色合成的 CONTENT_HEIGHT 保持一致
CONTENT_HEIGHT = 0.78

# 设计坐标系：以脚底为原点、身高 = 1.0、y 向上
TOP = 1.0
SKULL_C = 0.815          # 颅骨中心高度
SKULL_RX, SKULL_RY = 0.185, 0.185
JAW_TOP, JAW_BOTTOM = 0.665, 0.585
NECK_Y = 0.60
SHOULDER_Y = 0.565
CHEST_TOP, CHEST_BOTTOM = 0.575, 0.375
PELVIS_Y = 0.355
HIP_Y = 0.335
KNEE_Y = 0.175
FOOT_Y = 0.02

BONE_TOP = (250, 246, 234, 255)
BONE_BOTTOM = (206, 196, 172, 255)
OUTLINE = (30, 24, 42, 255)
SOCKET = (16, 12, 22, 255)
GLOW = (135, 244, 255, 255)
STEEL_TOP = (226, 236, 244, 255)
STEEL_BOTTOM = (140, 154, 174, 255)
RUST_TOP = (176, 124, 82, 255)
RUST_BOTTOM = (104, 68, 44, 255)
CLOTH_TOP = (74, 48, 96, 255)
CLOTH_BOTTOM = (44, 28, 60, 255)


@dataclass
class SkelPose:
    """一帧的关节参数（角度单位为度；0 = 竖直向下，正 = 朝画面右偏）。"""

    bob: float = 0.0        # 上下浮动（相对身高）
    lean: float = 0.0       # 整体倾斜（正 = 向画面右倒）
    head: float = 0.0       # 头部相对身体的倾斜
    arm_l: float = 0.0      # 左臂（屏幕左）大臂角度
    arm_l2: float = 0.0     # 左臂小臂相对大臂的追加角度
    arm_r: float = 0.0      # 右臂（持剑手）
    arm_r2: float = 0.0
    sword: float = 0.0      # 剑刃角度（0 = 竖直向上）
    leg_l: float = 0.0
    leg_r: float = 0.0
    squash: float = 0.0     # 0..1 压扁
    alpha: float = 1.0
    glow: float = 0.0       # 眼窝鬼火强度 0..1


def _rotate(point: Tuple[float, float], degrees: float) -> Tuple[float, float]:
    rad = math.radians(degrees)
    c, s = math.cos(rad), math.sin(rad)
    return (point[0] * c - point[1] * s, point[0] * s + point[1] * c)


def _gradient(width: int, height: int, top, bottom) -> Image.Image:
    """垂直渐变填充：让扁平色块有体积感，贴近手绘角色的柔光。"""
    grad = Image.new("RGBA", (width, height))
    draw = ImageDraw.Draw(grad)
    for y in range(height):
        t = y / max(1, height - 1)
        draw.line(
            [(0, y), (width, y)],
            fill=(
                int(top[0] + (bottom[0] - top[0]) * t),
                int(top[1] + (bottom[1] - top[1]) * t),
                int(top[2] + (bottom[2] - top[2]) * t),
                255,
            ),
        )
    return grad


def _stamp(canvas: Image.Image, mask: Image.Image, top, bottom, outline_px: int) -> None:
    """把蒙版渲染成「描边 + 渐变填充」的一层，按顺序叠到画布上。"""
    if outline_px > 0:
        dilated = mask.filter(ImageFilter.MaxFilter(outline_px * 2 + 1))
        canvas.paste(OUTLINE, (0, 0), dilated)
    canvas.paste(_gradient(*canvas.size, top, bottom), (0, 0), mask)


class SkeletonRenderer:
    """把一组关节角画成一张骷髅帧。"""

    def __init__(self, view: str) -> None:
        self.view = view
        self.size = CELL * S
        self.scale = self.size * CONTENT_HEIGHT  # 身高 1.0 → 像素
        self.canvas = Image.new("RGBA", (self.size, self.size), (0, 0, 0, 0))
        self.origin = (self.size / 2.0, self.size - BOTTOM_PAD * S)

    # -- 坐标与绘制工具 ------------------------------------------------

    def _p(self, x: float, y: float) -> Tuple[float, float]:
        """设计坐标 → 画布坐标（不叠加姿态）。"""
        return (self.origin[0] + x * self.scale, self.origin[1] - y * self.scale)

    def _pose_xf(self, point: Tuple[float, float], pose: SkelPose) -> Tuple[float, float]:
        """设计坐标叠加整体姿态（浮动 / 倾斜 / 压扁）后转到画布坐标。"""
        x, y = point[0], point[1] + pose.bob
        x, y = _rotate((x, y), -pose.lean)
        y *= 1.0 - 0.30 * pose.squash
        x *= 1.0 + 0.18 * pose.squash
        return self._p(x, y)

    def _mask(self) -> Image.Image:
        return Image.new("L", (self.size, self.size), 0)

    def _seg(self, mask: Image.Image, a, b, width: float, pose: SkelPose) -> None:
        draw = ImageDraw.Draw(mask)
        p0 = self._pose_xf(a, pose)
        p1 = self._pose_xf(b, pose)
        w = max(2, int(width * self.scale))
        draw.line([p0, p1], fill=255, width=w)
        # 关节球：骨骼两端要有球头，否则像两根棍子拼起来
        for p in (p0, p1):
            draw.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=255)

    def _ellipse(self, mask: Image.Image, cx, cy, rx, ry, pose: SkelPose, angle: float = 0.0) -> None:
        draw = ImageDraw.Draw(mask)
        c = self._pose_xf((cx, cy), pose)
        rx_px, ry_px = rx * self.scale, ry * self.scale
        if abs(angle) > 0.01:
            tmp = Image.new("L", (int(rx_px * 2 + 8), int(ry_px * 2 + 8)), 0)
            ImageDraw.Draw(tmp).ellipse([4, 4, rx_px * 2 + 3, ry_px * 2 + 3], fill=255)
            rotated = tmp.rotate(-angle, resample=Image.BICUBIC, expand=True)
            mask.paste(255, (int(c[0] - rotated.width / 2), int(c[1] - rotated.height / 2)), rotated)
        else:
            draw.ellipse([c[0] - rx_px, c[1] - ry_px, c[0] + rx_px, c[1] + ry_px], fill=255)

    def _poly(self, mask: Image.Image, points: Sequence[Tuple[float, float]], pose: SkelPose) -> None:
        ImageDraw.Draw(mask).polygon([self._pose_xf(p, pose) for p in points], fill=255)

    def _circle(self, mask: Image.Image, cx, cy, r, pose: SkelPose) -> None:
        self._ellipse(mask, cx, cy, r, r, pose)

    # -- 角色部件 ------------------------------------------------------

    def draw(self, pose: SkelPose) -> Image.Image:
        # 层次：远侧腿/臂 → 躯干 → 近侧腿/臂 → 头骨
        self._draw_leg(pose, side=-1)
        self._draw_leg(pose, side=1)
        self._draw_arm(pose, side=-1, sword=False)
        self._draw_torso(pose)
        # 破布短裙：给剪影一个下摆，也让"骷髅兵"不至于是一根光溜溜的骨头棒
        self._draw_cloth(pose)
        self._draw_arm(pose, side=1, sword=True)
        self._draw_skull(pose)
        if pose.alpha < 0.999:
            r, g, b, a = self.canvas.split()
            a = a.point(lambda v: int(v * pose.alpha))
            self.canvas = Image.merge("RGBA", (r, g, b, a))
        return self.canvas.resize((CELL, CELL), Image.LANCZOS)

    def _draw_leg(self, pose: SkelPose, side: int) -> None:
        """腿：髋 → 膝 → 脚。侧身时两腿前后错开，正视时左右分开。"""
        swing = pose.leg_l if side < 0 else pose.leg_r
        lateral = 0.055 if self.view != "side" else 0.0
        hip = (side * lateral * 0.8, HIP_Y)
        upper_deg = swing
        knee = (
            hip[0] + math.sin(math.radians(upper_deg)) * 0.16 + side * lateral * 0.2,
            HIP_Y - 0.16 * math.cos(math.radians(upper_deg)),
        )
        shin_deg = upper_deg - swing * 0.45
        foot = (
            knee[0] + math.sin(math.radians(shin_deg)) * 0.15,
            max(FOOT_Y, knee[1] - 0.15 * math.cos(math.radians(shin_deg))),
        )
        mask = self._mask()
        self._seg(mask, hip, knee, 0.066, pose)
        self._seg(mask, knee, foot, 0.058, pose)
        # 脚掌
        self._ellipse(mask, foot[0] + 0.028, FOOT_Y + 0.012, 0.05, 0.022, pose)
        _stamp(self.canvas, mask, BONE_TOP, BONE_BOTTOM, int(0.008 * self.scale))

    def _draw_arm(self, pose: SkelPose, side: int, sword: bool) -> None:
        angle = pose.arm_r if side > 0 else pose.arm_l
        extra = pose.arm_r2 if side > 0 else pose.arm_l2
        lateral = 0.135 if self.view != "side" else 0.0
        shoulder = (side * lateral, SHOULDER_Y)
        elbow = (
            shoulder[0] + math.sin(math.radians(angle)) * 0.11 + side * 0.02,
            SHOULDER_Y - 0.11 * math.cos(math.radians(angle)) + 0.02,
        )
        fore_deg = angle + extra
        hand = (
            elbow[0] + math.sin(math.radians(fore_deg)) * 0.10,
            elbow[1] - 0.10 * math.cos(math.radians(fore_deg)),
        )
        mask = self._mask()
        self._seg(mask, shoulder, elbow, 0.056, pose)
        self._seg(mask, elbow, hand, 0.048, pose)
        _stamp(self.canvas, mask, BONE_TOP, BONE_BOTTOM, int(0.007 * self.scale))

        if sword:
            # 短剑：以剑柄为原点，剑刃朝 pose.sword 方向（0 = 向上）
            rad = math.radians(pose.sword)
            blade_dir = (math.sin(rad), math.cos(rad))
            hilt = (hand[0] - blade_dir[0] * 0.03, hand[1] - blade_dir[1] * 0.03)
            tip = (hilt[0] + blade_dir[0] * 0.30, hilt[1] + blade_dir[1] * 0.30)
            blade = self._mask()
            self._seg(blade, hilt, tip, 0.040, pose)
            # 剑尖三角
            p_tip = self._pose_xf(tip, pose)
            perp = (-blade_dir[1], blade_dir[0])
            tri = [
                (tip[0] + blade_dir[0] * 0.05, tip[1] + blade_dir[1] * 0.05),
                (tip[0] + perp[0] * 0.024, tip[1] + perp[1] * 0.024),
                (tip[0] - perp[0] * 0.024, tip[1] - perp[1] * 0.024),
            ]
            draw = ImageDraw.Draw(blade)
            draw.polygon([self._pose_xf(p, pose) for p in tri], fill=255)
            _ = p_tip
            _stamp(self.canvas, blade, STEEL_TOP, STEEL_BOTTOM, int(0.007 * self.scale))
            # 护手 + 剑柄
            guard = self._mask()
            g0 = (hilt[0] + perp[0] * 0.055, hilt[1] + perp[1] * 0.055)
            g1 = (hilt[0] - perp[0] * 0.055, hilt[1] - perp[1] * 0.055)
            self._seg(guard, g0, g1, 0.020, pose)
            _stamp(self.canvas, guard, RUST_TOP, RUST_BOTTOM, int(0.005 * self.scale))

    def _draw_torso(self, pose: SkelPose) -> None:
        mask = self._mask()
        # 脊柱
        self._seg(mask, (0.0, PELVIS_Y), (0.0, NECK_Y - 0.01), 0.050, pose)
        # 胸腔：三根骨性肋箍 + 中间胸骨
        #
        # 早先版本是一块实心"骨板 + 两道暗线"，缩到 40px 高时整块糊成一根骨头棒，
        # 敌人看不出是骷髅。改成真正的弧形肋箍后，小尺寸下也能读出"骨架"的结构。
        draw = ImageDraw.Draw(mask)
        for y, half, ry in (
            (CHEST_TOP - 0.004, 0.172, 0.058),
            (CHEST_TOP - 0.082, 0.152, 0.052),
            (CHEST_TOP - 0.158, 0.126, 0.046),
        ):
            center = self._pose_xf((0.0, y), pose)
            rx = half * self.scale
            ry_px = ry * self.scale
            draw.arc(
                [center[0] - rx, center[1] - ry_px, center[0] + rx, center[1] + ry_px],
                start=192,
                end=348,
                fill=255,
                width=int(0.030 * self.scale),
            )
        # 胸骨：把三根肋箍串起来
        self._seg(mask, (0.0, CHEST_TOP - 0.004), (0.0, CHEST_BOTTOM + 0.012), 0.034, pose)
        # 骨盆：小碗
        self._poly(
            mask,
            [(-0.108, PELVIS_Y + 0.035), (0.108, PELVIS_Y + 0.035), (0.078, PELVIS_Y - 0.045), (-0.078, PELVIS_Y - 0.045)],
            pose,
        )
        _stamp(self.canvas, mask, BONE_TOP, BONE_BOTTOM, int(0.009 * self.scale))
        # 肩胛/锁骨
        clav = self._mask()
        for sign in (-1, 1):
            self._seg(clav, (0.0, NECK_Y - 0.005), (sign * 0.13, CHEST_TOP - 0.01), 0.030, pose)
        _stamp(self.canvas, clav, BONE_TOP, BONE_BOTTOM, int(0.007 * self.scale))

    def _draw_cloth(self, pose: SkelPose) -> None:
        """腰间的破烂短裙：下摆参差，让剪影在远处也能和史莱姆拉开差别。"""
        mask = self._mask()
        self._poly(
            mask,
            [
                (-0.120, PELVIS_Y + 0.032),
                (0.120, PELVIS_Y + 0.032),
                (0.140, PELVIS_Y - 0.120),
                (0.060, PELVIS_Y - 0.078),
                (0.005, PELVIS_Y - 0.140),
                (-0.062, PELVIS_Y - 0.072),
                (-0.142, PELVIS_Y - 0.118),
            ],
            pose,
        )
        _stamp(self.canvas, mask, CLOTH_TOP, CLOTH_BOTTOM, int(0.008 * self.scale))

    def _draw_skull(self, pose: SkelPose) -> None:
        cx, cy = 0.0, SKULL_C
        tilt = pose.head
        mask = self._mask()
        self._ellipse(mask, cx, cy, SKULL_RX, SKULL_RY, pose, angle=tilt)
        # 下颌
        self._poly(
            mask,
            [
                (cx - 0.135, cy - 0.10),
                (cx + 0.135, cy - 0.10),
                (cx + 0.085, JAW_BOTTOM),
                (cx - 0.085, JAW_BOTTOM),
            ],
            pose,
        )
        _stamp(self.canvas, mask, BONE_TOP, BONE_BOTTOM, int(0.011 * self.scale))

        if self.view == "back":
            # 背面：只有颅顶的一道骨缝
            seam = self._mask()
            d = ImageDraw.Draw(seam)
            p0 = self._pose_xf((cx, cy + 0.09), pose)
            p1 = self._pose_xf((cx, cy - 0.09), pose)
            d.line([p0, p1], fill=255, width=int(0.012 * self.scale))
            self.canvas.paste((196, 186, 162, 255), (0, 0), seam)
            return

        face = self._mask()
        draw = ImageDraw.Draw(face)
        eye_y = cy + 0.015
        eyes = [(cx + 0.075, eye_y)] if self.view == "side" else [(cx - 0.075, eye_y), (cx + 0.075, eye_y)]
        for ex, ey in eyes:
            self._ellipse(face, ex, ey, 0.062, 0.066, pose, angle=tilt)
        # 鼻腔
        nose = self._poly(
            face,
            [(cx, cy - 0.075), (cx - 0.026, cy - 0.028), (cx + 0.026, cy - 0.028)],
            pose,
        )
        _ = nose
        # 牙缝
        jaw_y = cy - 0.145
        for i in range(-3, 4):
            x = cx + i * 0.030
            draw.line(
                [self._pose_xf((x, jaw_y + 0.028), pose), self._pose_xf((x, jaw_y - 0.012), pose)],
                fill=255,
                width=max(1, int(0.008 * self.scale)),
            )
        self.canvas.paste(SOCKET, (0, 0), face)

        # 眼窝鬼火：骷髅"活着"的信号，同时也是敌我识别的颜色编码
        if pose.glow > 0.02:
            # 鬼火分两层：外圈很淡的冷光 + 内圈小瞳孔，避免整只眼被点亮成"白眼球"
            halo = self._mask()
            hd = ImageDraw.Draw(halo)
            core = self._mask()
            cd = ImageDraw.Draw(core)
            for ex, ey in eyes:
                c = self._pose_xf((ex, ey), pose)
                rh = 0.052 * self.scale * (0.75 + 0.25 * pose.glow)
                rc = 0.021 * self.scale * (0.8 + 0.4 * pose.glow)
                hd.ellipse([c[0] - rh, c[1] - rh, c[0] + rh, c[1] + rh], fill=int(70 * pose.glow))
                cd.ellipse([c[0] - rc, c[1] - rc * 1.05, c[0] + rc, c[1] + rc * 1.05], fill=255)
            self.canvas.paste(GLOW, (0, 0), halo)
            self.canvas.paste((210, 252, 255, 255), (0, 0), core)


# ---------------------------------------------------------------- 动作配方


def pose_idle(i: int, n: int, view: str) -> SkelPose:
    t = i / n
    breath = math.sin(t * math.tau)
    return SkelPose(
        bob=0.008 * breath,
        lean=0.8 * breath,
        head=1.5 * breath,
        arm_l=6.0 + 1.5 * breath,
        arm_r=-14.0 - 2.0 * breath,
        arm_r2=-26.0,
        sword=-34.0,
        glow=0.55 + 0.25 * breath,
    )


def pose_move(i: int, n: int, view: str) -> SkelPose:
    t = i / n
    step = math.sin(t * math.tau)
    return SkelPose(
        bob=0.030 * abs(step),
        lean=4.0 * step,
        head=-2.5 * step,
        arm_l=-20.0 * step,
        arm_l2=10.0,
        arm_r=16.0 * step - 6.0,
        arm_r2=-14.0,
        sword=-10.0 + 8.0 * step,
        leg_l=26.0 * step,
        leg_r=-26.0 * step,
        glow=0.6,
    )


def pose_attack(i: int, n: int, view: str) -> SkelPose:
    """挥剑：抬手蓄力 → 下劈 → 收势。"""
    if i == 0:
        return SkelPose(bob=0.008, lean=-4.0, arm_r=-95.0, arm_r2=-30.0, sword=-125.0, head=4.0, arm_l=15.0, glow=0.75)
    if i == 1:
        return SkelPose(bob=0.012, lean=-8.0, arm_r=-115.0, arm_r2=-25.0, sword=-150.0, head=6.0, arm_l=18.0, glow=0.95)
    if i == 2:
        return SkelPose(bob=-0.008, lean=9.0, arm_r=60.0, arm_r2=25.0, sword=55.0, head=-5.0, arm_l=-14.0, leg_l=12.0, glow=0.85)
    return SkelPose(bob=0.0, lean=3.0, arm_r=25.0, arm_r2=5.0, sword=10.0, arm_l=-4.0, glow=0.6)


def pose_hurt(i: int, n: int, view: str) -> SkelPose:
    t = [0.0, 0.5, 1.0][min(i, 2)]
    k = 1.0 - t
    return SkelPose(
        bob=-0.008 * k,
        lean=-11.0 * k,
        head=-9.0 * k,
        arm_l=-22.0 * k,
        arm_r=-18.0 * k,
        arm_r2=-10.0 * k,
        sword=-8.0 - 10.0 * k,
        squash=0.35 * k,
        alpha=1.0 - 0.22 * k,
        glow=0.9 - 0.3 * t,
    )


def pose_death(i: int, n: int, view: str) -> SkelPose:
    t = i / max(1, n - 1)
    return SkelPose(
        lean=84.0 * (t ** 1.35),
        bob=-0.03 * t,
        arm_l=-30.0 * t,
        arm_r=-38.0 * t,
        arm_r2=-20.0 * t,
        sword=20.0 * t,
        leg_l=24.0 * t,
        leg_r=-14.0 * t,
        squash=0.40 * t,
        alpha=1.0 - 0.9 * (t ** 1.5),
        glow=0.9 * (1.0 - t),
    )


SKELETON_STATES = {
    "idle": (pose_idle, 4),
    "move": (pose_move, 6),
    "attack": (pose_attack, 4),
    "hurt": (pose_hurt, 3),
    "death": (pose_death, 6),
}

SKELETON_VIEWS = ("front", "side", "back")


def build_skeleton_frames():
    out = {}
    for state, (recipe, count) in SKELETON_STATES.items():
        out[state] = {}
        for view in SKELETON_VIEWS:
            out[state][view] = [SkeletonRenderer(view).draw(recipe(i, count, view)) for i in range(count)]
    return out
