#!/usr/bin/env python3
"""设计表 → RGBA 图元。

设计表是 AI 生成的精修排版图：背景是深色，主体带半透明辉光，
敌人/Boss 表还带"卡片边框"（卡片内部的底色跟表底不一样）。

两阶段处理：
1. **几何阶段**用"内容掩码"（饱和度或亮度明显高于卡片的像素）找每一帧的位置，
   这样不会被卡片底色和边框干扰；
2. **成品阶段**按帧裁剪框单独抠图：以该框自身边缘的中位色当作局部背景色，
   从框边缘泛洪，泛洪到不了的就是角色实体；实体外按"亮度高出背景多少"给
   半透明 alpha，辉光自然保留，最后对 a<1 的像素去底色。

逐帧局部抠图的好处：卡片底色、渐变、标题文字都只影响各自框内，
不会像整表抠图那样因为卡片边框挡住泛洪而把整块卡片当成角色。
"""
from __future__ import annotations

from collections import deque

import numpy as np
from PIL import Image, ImageFilter


def load_sheet(path):
    return np.asarray(Image.open(path).convert("RGB")).astype(np.float32)


def content_mask(arr, sat_min=30.0, lum_min=125.0):
    """几何用的"内容掩码"：彩色像素或高亮像素。

    敌人/Boss 表是卡片排版，卡片底色和表底不一样、还有发光边框，
    整表泛洪会被边框挡住，把整张卡片当成前景。改用色彩饱和度判角色最稳。
    """
    mx = arr.max(axis=2)
    mn = arr.min(axis=2)
    sat = mx - mn
    lum = arr[:, :, 0] * 0.299 + arr[:, :, 1] * 0.587 + arr[:, :, 2] * 0.114
    return (sat > sat_min) | (lum > lum_min)


def flood_background(diff, tol, seeds=None):
    """从边框（或给定种子）泛洪，返回背景布尔图。"""
    h, w = diff.shape
    low = diff <= tol
    bg = np.zeros((h, w), bool)
    q = deque()

    def push(y, x):
        if low[y, x] and not bg[y, x]:
            bg[y, x] = True
            q.append((y, x))

    if seeds is None:
        for x in range(w):
            push(0, x)
            push(h - 1, x)
        for y in range(h):
            push(y, 0)
            push(y, w - 1)
    else:
        for y, x in seeds:
            push(y, x)
    while q:
        y, x = q.popleft()
        if y > 0:
            push(y - 1, x)
        if y < h - 1:
            push(y + 1, x)
        if x > 0:
            push(y, x - 1)
        if x < w - 1:
            push(y, x + 1)
    return bg


def matte_box(arr, box, tol=26, glow_gain=0.9, pad=0):
    """按框抠图：局部背景色取自框边缘，泛洪 + 辉光 alpha + 去底色。"""
    x0, y0, x1, y1 = box
    x0 = max(0, int(x0)); y0 = max(0, int(y0))
    x1 = min(arr.shape[1], int(x1)); y1 = min(arr.shape[0], int(y1))
    sub = arr[y0:y1, x0:x1]
    if sub.size == 0:
        return Image.new("RGBA", (1, 1), (0, 0, 0, 0))
    h, w = sub.shape[:2]
    band = max(1, min(4, h // 4, w // 4))
    ring = np.concatenate([
        sub[:band, :, :].reshape(-1, 3),
        sub[-band:, :, :].reshape(-1, 3),
        sub[:, :band, :].reshape(-1, 3),
        sub[:, -band:, :].reshape(-1, 3),
    ])
    bg = np.median(ring, axis=0)
    diff = np.abs(sub - bg).max(axis=2)
    solid = ~flood_background(diff, tol)

    lum = sub[:, :, 0] * 0.299 + sub[:, :, 1] * 0.587 + sub[:, :, 2] * 0.114
    bg_lum = bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114
    near = np.asarray(
        Image.fromarray((solid * 255).astype(np.uint8), "L").filter(ImageFilter.MaxFilter(31))
    ).astype(np.float32) / 255.0
    excess = np.clip((lum - bg_lum - 8.0) / 90.0, 0.0, 1.0) * glow_gain
    glow = excess * near * np.clip((diff - 8.0) / 24.0, 0.0, 1.0)
    alpha = np.where(solid, 1.0, glow)
    alpha = np.asarray(
        Image.fromarray((alpha * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.6))
    ).astype(np.float32) / 255.0

    a3 = alpha[..., None]
    safe = np.maximum(alpha, 1e-4)[..., None]
    color = np.clip((sub - bg * (1.0 - a3)) / safe, 0, 255)
    out = np.concatenate([color, (alpha * 255)[..., None]], axis=2).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def _label(mask):
    """8 连通域标记 → [(bbox, centroid_x, area)]。纯 numpy，不依赖 scipy。"""
    h, w = mask.shape
    seen = np.zeros((h, w), bool)
    out = []
    ys, xs = np.nonzero(mask)
    for k in range(len(ys)):
        sy, sx = ys[k], xs[k]
        if seen[sy, sx]:
            continue
        stack = [(sy, sx)]
        seen[sy, sx] = True
        miny = maxy = sy
        minx = maxx = sx
        area = 0
        sumx = 0
        while stack:
            y, x = stack.pop()
            area += 1
            sumx += x
            if y < miny: miny = y
            if y > maxy: maxy = y
            if x < minx: minx = x
            if x > maxx: maxx = x
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        out.append(((minx, miny, maxx, maxy), sumx / area, area))
    return out


def tighten_band(mask, y0, y1, x0, x1, pad=4, thin=26):
    """把横向带上下收紧到"真正有角色"的行。

    每格上面是动作标题、下面是编号药丸（1/2/3…），都是很薄的一条，
    角色本体是厚得多的连续带。按每行内容像素切连续带，丢掉薄带。
    """
    band = mask[y0:y1, x0:x1]
    rows = band.sum(axis=1)
    if rows.size == 0:
        return y0, y1
    thresh = max(2, int(rows.max() * 0.04))
    runs = []
    start = None
    for i, v in enumerate(rows):
        if v > thresh and start is None:
            start = i
        elif v <= thresh and start is not None:
            runs.append((start, i - 1))
            start = None
    if start is not None:
        runs.append((start, len(rows) - 1))
    if not runs:
        return y0, y1
    thick = [r for r in runs if (r[1] - r[0] + 1) >= thin]
    chosen = thick[0] if thick else max(runs, key=lambda r: r[1] - r[0])
    return max(y0, y0 + chosen[0] - pad), min(y1, y0 + chosen[1] + pad)


def fit_slots(mask, y0, y1, x0, x1, n, min_run=8):
    """在一个横向带里找 n 个等距槽位的中心 x（先用内容列投影找首尾，再等分）。"""
    band = mask[y0:y1, x0:x1]
    col = band.sum(axis=0)
    thresh = max(2, int(band.shape[0] * 0.02))
    runs = []
    run_start = None
    for i, v in enumerate(col):
        if v > thresh and run_start is None:
            run_start = i
        elif v <= thresh and run_start is not None:
            if i - run_start >= min_run:
                runs.append((run_start, i - 1))
            run_start = None
    if run_start is not None and len(col) - run_start >= min_run:
        runs.append((run_start, len(col) - 1))
    if not runs:
        step = (x1 - x0) / n
        return [int(x0 + step * (i + 0.5)) for i in range(n)]
    left = x0 + runs[0][0]
    right = x0 + runs[-1][1]
    step = (right - left) / n
    return [int(round(left + step * (i + 0.5))) for i in range(n)]


def frame_boxes(mask, band, n, margin=0.28, min_area=120):
    """按连通域给出每一帧的裁剪框。

    同一动作各帧宽度差别很大（法杖辉光、冲刺拖影、史莱姆重砸），
    等分槽位会切掉宽帧；这里以等分中心为锚，合并附近的连通域取 bbox，
    再向外留 margin 让辉光进来，并夹在相邻帧中线之内。
    """
    y0, y1, x0, x1 = band[:4]
    ty0, ty1 = tighten_band(mask, y0, y1, x0, x1)
    centers = fit_slots(mask, ty0, ty1, x0, x1, n)
    step = (x1 - x0) / n
    comps = [c for c in _label(mask[ty0:ty1, x0:x1]) if c[2] >= min_area]
    boxes = []
    for i, cx in enumerate(centers):
        near = [c for c in comps if abs((c[0][0] + c[0][2]) / 2 + x0 - cx) <= step * 0.6]
        if near:
            minx = min(c[0][0] for c in near) + x0
            maxx = max(c[0][2] for c in near) + x0
            miny = min(c[0][1] for c in near) + ty0
            maxy = max(c[0][3] for c in near) + ty0
        else:
            minx = int(cx - step * 0.4)
            maxx = int(cx + step * 0.4)
            miny, maxy = ty0, ty1
        pad_x = int((maxx - minx) * margin)
        pad_y = int((maxy - miny) * margin * 0.6)
        lo = x0 if i == 0 else int((centers[i - 1] + cx) / 2)
        hi = x1 if i == n - 1 else int((cx + centers[i + 1]) / 2)
        boxes.append((
            max(x0, min(lo, minx - pad_x)),
            max(ty0, miny - pad_y),
            min(x1, max(hi, maxx + pad_x)),
            min(ty1, maxy + pad_y),
        ))
    return boxes


def clean_crop(frame, keep_center=0.62, min_area=260, min_h_ratio=0.30):
    """去掉裁剪框里"不是角色"的东西：邻居碎片、动作标题、编号。

    规则：
    1. 只看与画面中线区域相交的连通域（角色本体、法杖、辉光都在中线上，
       邻居碎片贴在左右边缘）；
    2. 高度不足画面 30% 且面积很小的孤立小块一律丢掉 —— 设计表的动作标题
       （"攻击 Attack"、"待机 Idle"）和编号就是这个尺寸，被一起抠进来会跟着
       角色一起动，非常出戏。
    """
    a = np.asarray(frame.getchannel("A"))
    mask = a > 14
    if not mask.any():
        return frame
    h, w = mask.shape
    lo = int(w * (0.5 - keep_center / 2))
    hi = int(w * (0.5 + keep_center / 2))
    keep = np.zeros_like(mask)
    for (minx, miny, maxx, maxy), _cx, area in _label(mask):
        ch = maxy - miny + 1
        if area < min_area:
            continue
        if ch < h * min_h_ratio and area < 1800:
            continue
        if maxx >= lo and minx <= hi:
            keep[miny:maxy + 1, minx:maxx + 1] |= mask[miny:maxy + 1, minx:maxx + 1]
    if not keep.any():
        return frame
    out = frame.copy()
    out.putalpha(Image.fromarray((a * keep).astype(np.uint8), "L"))
    return out
