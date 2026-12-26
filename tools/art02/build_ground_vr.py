#!/usr/bin/env python3
"""Visual Reboot 0.1R：重绘地面/岩壁基础贴图。

目标（对应用户反馈）：
- 地面不再只有单一高频平铺纹理 → 用 FFT 合成的**可平铺** fBm 做中低频大块变化，
  高频只保留少量颗粒，避免"噪点地毯"。
- 明度整体提亮、色相拉开（草地偏黄绿、土壤偏暖褐、岩石偏冷灰），
  让主角/敌人/投射物在俯视战斗里更容易分辨。
- 所有贴图**可平铺**（频域合成天然周期），不改 worldgen、不改 UV。

来源：完全程序化生成（numpy + PIL），无第三方素材。
"""
from __future__ import annotations

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "assets", "art", "materials", "forest-v0.3"))
N = 512


def tile_fbm(seed, exponent=2.1):
    """频域合成：天然可平铺的分形噪声，返回 0..1。"""
    rng = np.random.default_rng(seed)
    fx = np.fft.fftfreq(N)[None, :]
    fy = np.fft.fftfreq(N)[:, None]
    f = np.sqrt(fx ** 2 + fy ** 2)
    f[0, 0] = 1e-6
    amp = 1.0 / (f ** exponent)
    amp[0, 0] = 0.0
    phase = rng.normal(size=(N, N)) + 1j * rng.normal(size=(N, N))
    img = np.real(np.fft.ifft2(amp * phase))
    img -= img.min()
    img /= max(img.max(), 1e-9)
    return img


def norm(a):
    a = a - a.min()
    return a / max(a.max(), 1e-9)


def colorize(mask, dark, light, gamma=1.0):
    m = (norm(mask) ** gamma)[..., None]
    d = np.array(dark, dtype=np.float32)
    l = np.array(light, dtype=np.float32)
    rgb = d + (l - d) * m
    return np.clip(rgb, 0, 255).astype(np.uint8)


def add_speckles(rgb, seed, count, color, rmin=0.6, rmax=2.2, alpha=0.5):
    """撒颗粒：用图集叠加而不是逐点画，保证可平铺（越界坐标取模）。"""
    rng = np.random.default_rng(seed)
    layer = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for _ in range(count):
        x, y = rng.random() * N, rng.random() * N
        r = rmin + rng.random() * (rmax - rmin)
        a = int(255 * alpha * (0.5 + rng.random() * 0.5))
        for ox in (-N, 0, N):
            for oy in (-N, 0, N):
                d.ellipse((x + ox - r, y + oy - r, x + ox + r, y + oy + r), fill=color + (a,))
    base = Image.fromarray(rgb, "RGB").convert("RGBA")
    return np.array(Image.alpha_composite(base, layer).convert("RGB"))


def grass(seed, dark, light, litter=None):
    big = tile_fbm(seed, 2.35)
    mid = tile_fbm(seed + 7, 1.6)
    fine = tile_fbm(seed + 13, 0.9)
    m = 0.62 * big + 0.28 * mid + 0.10 * fine
    rgb = colorize(m, dark, light, gamma=1.05)
    rgb = add_speckles(rgb, seed + 21, 900, (236, 244, 190), 0.5, 1.5, 0.30)   # 草尖高光
    rgb = add_speckles(rgb, seed + 22, 520, (52, 74, 40), 0.8, 2.0, 0.28)      # 阴影颗粒
    if litter:
        rgb = add_speckles(rgb, seed + 23, 160, litter, 1.2, 3.0, 0.22)
    return rgb


def soil(seed, dark, light, pebble=(150, 132, 110)):
    big = tile_fbm(seed, 2.4)
    mid = tile_fbm(seed + 3, 1.5)
    m = 0.7 * big + 0.3 * mid
    rgb = colorize(m, dark, light, gamma=1.15)
    rgb = add_speckles(rgb, seed + 5, 700, pebble, 0.7, 2.4, 0.35)
    rgb = add_speckles(rgb, seed + 6, 300, (40, 30, 22), 1.0, 2.6, 0.30)
    return rgb


def rock(seed):
    big = tile_fbm(seed, 2.6)
    cracks = tile_fbm(seed + 9, 1.15)
    m = 0.75 * big + 0.25 * cracks
    rgb = colorize(m, (62, 66, 78), (168, 172, 186), gamma=0.95)
    # 裂纹：低频脊线
    ridge = norm(1.0 - np.abs(cracks - 0.5) * 2.0) ** 6
    rgb = np.clip(rgb.astype(np.float32) - (ridge[..., None] * 46), 0, 255).astype(np.uint8)
    rgb = add_speckles(rgb, seed + 11, 420, (206, 210, 222), 0.6, 1.8, 0.30)
    return rgb


def save(rel, arr):
    p = os.path.join(BASE, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    Image.fromarray(arr, "RGB").save(p)
    print("wrote", rel)


def main():
    save("ground/grass_base_clean.png", grass(101, (58, 96, 52), (156, 196, 104), litter=(196, 178, 104)))
    save("ground/grass_shadow_clean.png", grass(211, (34, 62, 44), (104, 146, 84), litter=(120, 110, 70)))
    save("ground/grass_meadow_01.png", grass(311, (72, 118, 58), (182, 216, 122), litter=(240, 226, 140)))
    save("ground/grass_herbs_02.png", grass(411, (48, 88, 46), (140, 186, 96), litter=(226, 214, 124)))
    save("ground/forest_soil_clean.png", soil(511, (66, 48, 34), (152, 116, 78)))
    save("ground/dirt_base_clean.png", soil(611, (74, 56, 42), (168, 132, 92), pebble=(178, 158, 132)))
    save("ground/leaf_mull_clean.png", soil(711, (58, 52, 30), (146, 124, 70), pebble=(206, 160, 92)))
    save("ground/rock_base_clean.png", rock(811))
    save("cliff/cliff_rock_face_01.png", rock(911))
    save("cliff/cliff_rock_face_02.png", rock(921))
    # 校对表
    names = ["ground/grass_base_clean.png", "ground/grass_shadow_clean.png", "ground/forest_soil_clean.png",
             "ground/dirt_base_clean.png", "ground/leaf_mull_clean.png", "ground/rock_base_clean.png",
             "cliff/cliff_rock_face_01.png", "cliff/cliff_rock_face_02.png"]
    sheet = Image.new("RGB", (4 * 200, 2 * 200), (12, 14, 22))
    for i, n in enumerate(names):
        im = Image.open(os.path.join(BASE, n)).resize((190, 190), Image.LANCZOS)
        sheet.paste(im, ((i % 4) * 200 + 5, (i // 4) * 200 + 5))
    os.makedirs(os.path.join(HERE, "preview"), exist_ok=True)
    sheet.save(os.path.join(HERE, "preview", "vr-ground.png"))
    print("preview written")


if __name__ == "__main__":
    main()
