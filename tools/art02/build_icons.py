#!/usr/bin/env python3
"""把 icons-0.2 的图元加工成可直接被 UI 使用的图标。

规则（按任务要求）：
- 只挑**没有文字、没有卡片底**的图元；带标题/数值/按钮文字的格子一律不用。
- 统一画到 96x96（技能）与 64x64（POI）的正方形画布，等比缩放 + 居中，四周留 6% 安全边。
- 输出真透明 RGBA；缩小时用 LANCZOS，避免辉光出现硬边。
- 元素图标里没有干净的"火焰/雷电/圣光"图元，就**不硬塞**：继续用 0.1 的旧图，宁可少替换。
"""
from __future__ import annotations

import os

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "assets", "art"))
SRC = os.path.join(PUBLIC, "icons-0.2")
ICON_OUT = os.path.join(PUBLIC, "ui", "icons")
POI_OUT = os.path.join(PUBLIC, "ui", "poi")

# 需要切成子图的行图元：(文件名, 分几格, 取第几格 0-based)
ROW_CROPS = {
    "ore-rock": ("icon-22.png", 5, 0),      # 石块矿簇
    "gem-cluster": ("icon-22.png", 5, 1),   # 紫色晶簇
    "arcane-orb": ("icon-22.png", 5, 2),    # 奥术宝珠
    "potion": ("icon-22.png", 5, 4),        # 药瓶
    "pouch": ("icon-16.png", 5, 2),         # 布袋（采样/补给）
}

# 整格图元直接缩放
WHOLE = {
    "comet": "icon-38.png",
    "portal-ring": "icon-39.png",
    "swirl": "icon-40.png",
    "shield": "icon-41.png",
    "heal-cross": "icon-42.png",
    "alert": "icon-44.png",
    "crossed-swords": "icon-45.png",
    "skull": "icon-46.png",
    "thorn-crown": "icon-47.png",
    "chest": "icon-24.png",
    "map-pin": "icon-33.png",
    "speaker": "icon-27.png",
    "trophy": "icon-28.png",
    "gate": "icon-35.png",
    "book": "icon-25.png",
    "scroll": "icon-32.png",
    "bag": "icon-23.png",
}

# 技能图标：id 与现有 UI 里 `ArtLibrary.iconUrl(id)` 完全对齐
SPELL_MAP = {
    "crystal": "gem-cluster",
    "heal": "potion",
    "rune": "portal-ring",
    "arcane-swirl": "swirl",
    "arcane-burst": "comet",
}

# POI 标记：kind 与 HUD 里 `poi-<kind>` 的 kind 对齐
POI_MAP = {
    "ore": "ore-rock",
    "ruin": "gate",
    "vault": "chest",
    "nest": "thorn-crown",
    "boss": "skull",
    "exit": "map-pin",
    "sample": "pouch",
    "spawn": "arcane-orb",
    "noise": "speaker",
    "tone": "trophy",
}


def load_whole(name: str) -> Image.Image:
    return Image.open(os.path.join(SRC, WHOLE[name])).convert("RGBA")


def load_row(key: str) -> Image.Image:
    fname, n, idx = ROW_CROPS[key]
    im = Image.open(os.path.join(SRC, fname)).convert("RGBA")
    w, h = im.size
    cell = im.crop((int(w * idx / n), 0, int(w * (idx + 1) / n), h))
    return cell


def trim(im: Image.Image) -> Image.Image:
    box = im.getchannel("A").point(lambda v: 255 if v > 10 else 0).getbbox()
    return im.crop(box) if box else im


def fit(im: Image.Image, size: int, pad: float = 0.06) -> Image.Image:
    """等比缩放并居中到正方形画布，四周留 pad 比例的安全边。"""
    im = trim(im)
    inner = int(size * (1 - 2 * pad))
    scale = min(inner / im.width, inner / im.height)
    w = max(1, int(im.width * scale))
    h = max(1, int(im.height * scale))
    im = im.resize((w, h), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(im, ((size - w) // 2, (size - h) // 2))
    return canvas


def build() -> list[str]:
    os.makedirs(ICON_OUT, exist_ok=True)
    os.makedirs(POI_OUT, exist_ok=True)
    cache: dict[str, Image.Image] = {}
    for key in ROW_CROPS:
        cache[key] = load_row(key)
    for key in WHOLE:
        cache[key] = load_whole(key)
    written = []
    for icon_id, key in SPELL_MAP.items():
        out = os.path.join(ICON_OUT, f"icon-{icon_id}.png")
        fit(cache[key], 96).save(out)
        written.append(out)
    for kind, key in POI_MAP.items():
        out = os.path.join(POI_OUT, f"poi-{kind}.png")
        fit(cache[key], 64, pad=0.04).save(out)
        written.append(out)
    # 顺带把候选图元也导一份到 preview，方便人工复核
    prev = os.path.join(HERE, "preview")
    os.makedirs(prev, exist_ok=True)
    cols, cell = 6, 110
    keys = list(cache)
    rows = (len(keys) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cell, rows * (cell + 14)), (18, 20, 30, 255))
    from PIL import ImageDraw
    d = ImageDraw.Draw(sheet)
    for i, k in enumerate(keys):
        sheet.alpha_composite(fit(cache[k], 96), ((i % cols) * cell + 7, (i // cols) * (cell + 14) + 7))
        d.text(((i % cols) * cell + 7, (i // cols) * (cell + 14) + cell), k, fill=(255, 220, 120))
    sheet.convert("RGB").save(os.path.join(prev, "icons-final.png"))
    return written


if __name__ == "__main__":
    out = build()
    print(f"icons written: {len(out)}")
    for o in out:
        print(" ", os.path.relpath(o, PUBLIC))
