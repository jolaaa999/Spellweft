# -*- coding: utf-8 -*-
"""
Spellweft 美术资源切片流水线（Art Integration-0.1）

设计要点：
- 源图集是 AI 生成的草稿 sheet：网格不严格、四角有圆角、边缘有 alpha=1 噪点，
  且角色下方带独立的灰色投影椭圆。所以不能"整张图当 atlas 用"。
- 所有裁切窗口都在 CROPS 表里写明（源矩形 → 目标 ID），生成 docs 里的裁切清单。
- 统一清理：噪点归零 → 反预乘去暗边 → 全透明像素清零（避免线性过滤吸出黑边）。
- 三种打包模式：
  * block   ：实心格顶面/侧面，四角补边成不透明（相邻块不会露出底色缝隙）
  * ground  ：地面平铺用，内缩裁掉圆角，配合 MIRROR 平铺保证无缝
  * sprite  ：保留 alpha，脚底对齐到 cell 底部
"""
import json
import os
from PIL import Image, ImageDraw
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC_DIR = os.path.join(ROOT, "assets", "art", "source")
OUT_DIR = os.path.join(ROOT, "apps", "web", "public", "assets", "art")
DOC_DIR = os.path.join(ROOT, "docs", "art-integration")

# alpha 低于此值视为不可见噪点（AI 图集普遍存在 alpha=1 的整片噪声）
NOISE_ALPHA = 6
# 精灵图集每格之间留的透明缝（px）。SpriteManager 需要等距网格，缝只能算进格子步长里
GRID_MARGIN = 2

SHEETS = {
    "terrain": "terrain-sheet-draft.png",
    "character": "character-sheet-draft.png",
    "vfx": "vfx-ui-sheet-draft.png",
}

_cache = {}


def sheet(name):
    if name not in _cache:
        _cache[name] = np.array(Image.open(os.path.join(SRC_DIR, SHEETS[name])).convert("RGBA"))
    return _cache[name]


def clean(cell):
    """去噪 + 反预乘 + 全透明像素清零。

    为什么反预乘：这类图集在生成时被合成到黑底，半透明边缘的 RGB 偏暗，
    直接贴图会看到一圈黑边。按 alpha 反算回直线颜色即可去掉暗边。
    """
    arr = cell.astype(np.float32)
    alpha = arr[..., 3].copy()
    alpha[alpha <= NOISE_ALPHA] = 0
    safe = np.clip(alpha, 1, 255)[..., None]
    rgb = np.clip(arr[..., :3] * 255.0 / safe, 0, 255)
    out = np.dstack([rgb, alpha]).astype(np.uint8)
    out[alpha == 0] = 0
    return out


def bbox_of(arr, thr=12):
    mask = arr[..., 3] > thr
    if not mask.any():
        return None
    ys, xs = np.where(mask)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def fit_into(img, size, mode="contain", anchor="bottom"):
    """把裁切结果放进 size×size 的方框；contain 保持宽高比，不留拉伸变形。"""
    w, h = img.size
    if mode == "contain":
        s = min(size / w, size / h)
        nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))
        img = img.resize((nw, nh), Image.LANCZOS)
    elif mode == "fill":
        img = img.resize((size, size), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    x = (size - img.width) // 2
    y = size - img.height if anchor == "bottom" else (size - img.height) // 2
    canvas.alpha_composite(img, (x, y))
    return canvas


def opaque_edge_fill(img, rounds=96):
    """把圆角透明区用最近的不透明像素颜色补满。

    实心格如果直接用带圆角的图块，相邻格之间会漏出底色形成网格缝隙；
    补边之后相邻块拼在一起就是连续的方块群，圆角阴影仍在，观感更像「堆起来的块」。
    """
    arr = np.array(img.convert("RGBA"))
    rgb = arr[..., :3].astype(np.uint16)
    alpha = arr[..., 3]
    known = alpha > 8
    for _ in range(rounds):
        if known.all():
            break
        grown = known.copy()
        acc = np.zeros_like(rgb, dtype=np.uint32)
        cnt = np.zeros(known.shape, dtype=np.uint16)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            shifted_rgb = np.roll(rgb, (dy, dx), axis=(0, 1))
            shifted_known = np.roll(known, (dy, dx), axis=(0, 1))
            take = shifted_known & ~known
            acc[take] += shifted_rgb[take]
            cnt[take] += 1
            grown |= take
        fill = (cnt > 0)
        rgb[fill] = (acc[fill] // cnt[fill][:, None]).astype(np.uint16)
        known = grown
    out = np.dstack([rgb.astype(np.uint8), np.full(alpha.shape, 255, dtype=np.uint8)])
    return Image.fromarray(out, "RGBA")


def flatten_lowfreq(img, strength=0.85):
    """压掉图块里的低频明暗渐变，只保留高频细节（草叶、碎石）。

    为什么需要：源图集每格都带一点"中心亮、四周暗"的光晕，
    镜像拼合后这个光晕会在每个拼缝处形成可见的横向/纵向条纹。
    先减掉低频（用极小的缩略图当模糊模板），再加回整体均值，
    拼缝就看不出来了，草叶细节不受影响。
    """
    w, h = img.size
    arr = np.array(img).astype(np.float32)
    rgb, alpha = arr[..., :3], arr[..., 3:]
    blurred = Image.fromarray(rgb.clip(0, 255).astype(np.uint8)).resize((6, 6), Image.BILINEAR)
    low = np.array(blurred.resize((w, h), Image.BICUBIC)).astype(np.float32)
    mean = rgb.reshape(-1, 3).mean(axis=0)
    out = rgb - (low - mean) * strength
    merged = np.concatenate([out.clip(0, 255), alpha], axis=2).astype(np.uint8)
    return Image.fromarray(merged, "RGBA")


def mirror_quad(img):
    """把一张图块拼成 2×2 的镜像组合。

    这样拼出来的贴图在四边都严格连续（右边缘列 == 左边缘列，上下同理），
    用普通 WRAP 平铺就不会出现接缝，也不需要给每个格子单独贴图。
    这是"程序化处理不可无缝素材"的标准做法。
    """
    w, h = img.size
    fx = img.transpose(Image.FLIP_LEFT_RIGHT)
    fy = img.transpose(Image.FLIP_TOP_BOTTOM)
    fxy = fx.transpose(Image.FLIP_TOP_BOTTOM)
    out = Image.new("RGBA", (w * 2, h * 2), (0, 0, 0, 0))
    out.paste(img, (0, 0))
    out.paste(fx, (w, 0))
    out.paste(fy, (0, h))
    out.paste(fxy, (w, h))
    return out


def crop_source(sheet_name, rect, pad=0):
    arr = sheet(sheet_name)
    x0, y0, x1, y1 = rect
    x0 = max(0, x0 - pad); y0 = max(0, y0 - pad)
    x1 = min(arr.shape[1], x1 + pad); y1 = min(arr.shape[0], y1 + pad)
    return clean(arr[y0:y1, x0:x1])


def trim(arr):
    bb = bbox_of(arr)
    if bb is None:
        return arr
    x0, y0, x1, y1 = bb
    return arr[y0:y1 + 1, x0:x1 + 1]

# ---------------------------------------------------------------------------
# 裁切表：源图集 → 目标 ID
# 地形图集是 12 列 × 8 行，列起点见 XS，行区间见 YS（由 alpha 投影实测得到）
# ---------------------------------------------------------------------------
XS = [25, 142, 258, 376, 494, 612, 730, 846, 965, 1083, 1201, 1319]
YS = [(35, 145), (155, 262), (275, 411), (412, 548), (549, 663), (671, 782), (795, 907), (925, 1038)]


def tile(col, row, inset=0):
    """取地形图集第 row 行第 col 列（1 基）的格子；inset 收缩边缘像素"""
    y0, y1 = YS[row - 1]
    x0 = XS[col - 1] - 3
    return (x0 + inset, y0 + inset, x0 + 110 - inset, y1 - inset)


# 地形图块：id -> (源矩形, 打包模式, 说明)
TERRAIN_TILES = {
    # 实心格顶面（方块感）
    # 内缩 4px：源图集每格自带一圈浅色描边，不去掉会在方块之间形成亮框
    "block.soil":      (tile(2, 5, 9), "block", "泥土方块顶面（森林土壤）"),
    "block.soil.dark": (tile(1, 5, 9), "block", "深色泥土方块顶面"),
    "block.stone":     (tile(7, 5, 9), "block", "巨石方块顶面（岩石）"),
    "block.stone.rune": (tile(1, 7, 9), "block", "石砖方块顶面（墙体/遗迹）"),
    "block.wood":      (tile(7, 7, 9), "block", "木纹方块顶面（树木/木栅）"),
    "block.wood.dark": (tile(8, 7, 9), "block", "深色木纹方块顶面"),
    "block.foliage":   (tile(2, 2, 9), "block", "灌木丛顶面（荆棘墙体）"),
    "block.foliage.moss": (tile(1, 2, 9), "block", "苔草顶面（荆棘/植被）"),
    # 说明：不做独立侧壁贴图。侧面复用同物质顶面贴图 + 顶点色压暗，
    # 这样方块各面材质连续，也不会因为侧面图裁切不一致出现色差。
    # 地面（平铺，内缩去掉圆角后用 MIRROR 平铺）
    "ground.grass":    (tile(1, 1, 8), "ground", "森林草地主贴图"),
    "ground.grass.b":  (tile(4, 1, 8), "ground", "草地变体（打破重复感）"),
    "ground.moss":     (tile(2, 2, 8), "ground", "苔藓地面"),
    "ground.dirt":     (tile(7, 1, 8), "ground", "泥土地面（小径）"),
    "ground.gravel":   (tile(8, 1, 8), "ground", "含碎石的土地"),
    "ground.stone":    (tile(4, 2, 8), "ground", "卵石地面"),
    "ground.dark":     (tile(6, 2, 8), "ground", "暗岩地面（洞穴）"),
}

def isolate_main_components(arr, keep_ratio=0.15):
    """只保留主连通块，去掉裁切窗口里串进来的邻格碎片。

    第 8 行道具不是等距摆放的，固定网格裁切必然带进邻居的边角；
    按连通块过滤比手工对每个道具量尺寸更稳。
    """
    mask = arr[..., 3] > 12
    if not mask.any():
        return arr
    labels = np.zeros(mask.shape, dtype=np.int32)
    remaining = mask.copy()
    comps = []
    current = 0
    while remaining.any():
        ys, xs = np.nonzero(remaining)
        stack = [(int(ys[0]), int(xs[0]))]
        grow = np.zeros(mask.shape, dtype=bool)
        current += 1
        while stack:
            y, x = stack.pop()
            if not remaining[y, x]:
                continue
            remaining[y, x] = False
            grow[y, x] = True
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < mask.shape[0] and 0 <= nx < mask.shape[1] and remaining[ny, nx]:
                    stack.append((ny, nx))
        labels[grow] = current
        comps.append((current, int(grow.sum())))
    if not comps:
        return arr
    largest = max(area for _, area in comps)
    keep = {label for label, area in comps if area >= largest * keep_ratio}
    out = arr.copy()
    out[~np.isin(labels, list(keep))] = 0
    return out


# 植被装饰（第 8 行的道具）
PROP_TILES = {
    "prop.rock":      tile(1, 8),
    "prop.rock.small": tile(2, 8),
    "prop.plant":     tile(3, 8),
    "prop.bush":      tile(4, 8),
    "prop.bush.leaf": tile(5, 8),
    "prop.bush.flower": tile(6, 8),
    "prop.flower":    tile(7, 8),
    "prop.mushroom":  tile(9, 8),
    "prop.stump":     tile(11, 8),
}

# 角色：4 行 × 2 组，每组 4 个朝向/姿态；身体行与投影椭圆行分开
CHAR_ROWS = {
    "wizard": (60, 253, "group1"),
    "slime": (60, 253, "group2"),
    "shroom": (342, 518, "group1"),
    "bat": (342, 518, "group2"),
}
CHAR_COL_WINDOWS = {
    "group1": [(20, 213), (213, 388), (388, 554), (554, 720)],
    "group2": [(740, 918), (918, 1084), (1084, 1253), (1253, 1435)],
}

# 特效：火球序列 / 爆炸序列（左半区按行带切）
FIREBALL_FRAMES = [(39, 76), (97, 159), (173, 248), (259, 368), (370, 482), (497, 632)]
FIREBALL_ROW = (38, 158)
EXPLOSION_FRAMES = [(38, 96), (110, 225), (234, 389), (399, 546), (551, 700), (791, 884)]
EXPLOSION_ROW = (269, 409)


def write_png(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, "PNG", optimize=True)
    return os.path.relpath(path, OUT_DIR).replace("\\", "/")


def build_atlas(entries, cell, cols, pad, name, rel_dir, grid=False):
    """把若干正方形图块打包成一张 atlas。

    grid=False（默认）：每格内容把整格填满、四周留 pad（地形图集用，运行时按 UV 采样）。
    grid=True：格子步长 = cell + 2*GRID_MARGIN，图与图之间留一条透明缝。
      这是给 Babylon SpriteManager 用的——它按"等距网格"用 cellIndex 反推 UV，
      图集若带 pad，取到的就会是隔壁格子的内容（角色会被切掉一半）。
    """
    rows = (len(entries) + cols - 1) // cols
    margin = GRID_MARGIN if grid else pad
    pad = margin
    pitch = cell + pad * 2
    atlas = Image.new("RGBA", (cols * pitch, rows * pitch), (0, 0, 0, 0))
    tiles = {}
    for index, (tile_id, img) in enumerate(entries):
        col = index % cols
        row = index // cols
        atlas.alpha_composite(img, (col * pitch + pad, row * pitch + pad))
        # 记录「实际内容」在格子里的像素大小：渲染层据此把不同尺寸的角色
        # 换算成统一的世界显示尺寸（否则史莱姆会被当成和小巫师一样高）
        arr = np.array(img)
        mask = arr[..., 3] > 8
        if mask.any():
            ys, xs = np.where(mask)
            content = [int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)]
        else:
            content = [cell, cell]
        tiles[tile_id] = {
            "col": col, "row": row, "cell": cell, "pad": pad, "pitch": pitch,
            "contentW": content[0], "contentH": content[1],
        }
    path = os.path.join(OUT_DIR, rel_dir, name)
    rel = write_png(atlas, path)
    # gridCell：SpriteManager 必须用它当 cellSize，才能和 atlas 的等距网格对齐
    return {"file": rel, "cell": cell, "pad": pad, "pitch": pitch, "gridCell": pitch, "columns": cols, "rows": rows, "width": atlas.width, "height": atlas.height, "tiles": tiles}


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(DOC_DIR, exist_ok=True)
    manifest = {
        "atlasVersion": "art-integration-0.1",
        "generator": "tools/art/slice_art_assets.py",
        "sourceSheets": SHEETS,
        "notes": [
            "所有图块来自 AI 草稿图集的实测裁切窗口，未直接整张贴图。",
            "block 模式已做四角补边，避免相邻方块之间露出底色。",
            "ground 模式内缩 4px 去圆角，运行时用 MIRROR 平铺，避免接缝。",
            "sprite 模式保留 alpha 并做反预乘去暗边，脚底对齐 cell 底部。",
        ],
        "cropList": [],
        "atlases": {},
        "ui": {},
    }

    # ---- 地形 ----
    CELL = 128
    block_entries = []
    ground_entries = []
    for tile_id, (rect, mode, note) in TERRAIN_TILES.items():
        arr = crop_source("terrain", rect)
        trimmed = trim(arr)
        img = Image.fromarray(trimmed, "RGBA")
        if mode == "block":
            img = fit_into(img, CELL, "fill")
            img = opaque_edge_fill(img)
            block_entries.append((tile_id, img))
        else:
            img = fit_into(img, CELL, "fill")
            ground_entries.append((tile_id, img))
        manifest["cropList"].append({
            "id": tile_id, "sheet": "terrain", "sourceRect": list(rect), "mode": mode, "note": note,
        })

    manifest["atlases"]["terrain"] = build_atlas(block_entries, CELL, 5, 4, "terrain-atlas.png", "terrain")
    manifest["atlases"]["ground"] = build_atlas(ground_entries, CELL, 4, 0, "ground-atlas.png", "terrain")

    # ---- 植被 ----
    prop_entries = []
    for prop_id, rect in PROP_TILES.items():
        arr = crop_source("terrain", rect)
        arr = isolate_main_components(arr)
        img = fit_into(Image.fromarray(trim(arr), "RGBA"), CELL, "contain", "bottom")
        prop_entries.append((prop_id, img))
        manifest["cropList"].append({"id": prop_id, "sheet": "terrain", "sourceRect": list(rect), "mode": "sprite", "note": "植被装饰"})
    manifest["atlases"]["props"] = build_atlas(prop_entries, CELL, 5, 0, "props-atlas.png", "props", grid=True)

    # ---- 角色 ----
    CHAR_CELL = 192
    char_entries = []
    for char_id, (y0, y1, group) in CHAR_ROWS.items():
        for index, (x0, x1) in enumerate(CHAR_COL_WINDOWS[group]):
            arr = crop_source("character", (x0, y0, x1, y1))
            arr = trim(arr)
            img = fit_into(Image.fromarray(arr, "RGBA"), CHAR_CELL, "contain", "bottom")
            sprite_id = "%s.v%d" % (char_id, index)
            char_entries.append((sprite_id, img))
            manifest["cropList"].append({
                "id": sprite_id, "sheet": "character", "sourceRect": [x0, y0, x1, y1], "mode": "sprite",
                "note": "角色朝向/姿态（具体语义见 docs 说明）",
            })
    manifest["atlases"]["characters"] = build_atlas(char_entries, CHAR_CELL, 4, 6, "characters-atlas.png", "characters", grid=True)

    # ---- 火球 / 爆炸 ----
    fb = []
    for index, (x0, x1) in enumerate(FIREBALL_FRAMES):
        arr = crop_source("vfx", (x0, FIREBALL_ROW[0], x1, FIREBALL_ROW[1]))
        fb.append(("fireball.%d" % index, fit_into(Image.fromarray(trim(arr), "RGBA"), CELL, "contain")))
    manifest["atlases"]["fireball"] = build_atlas(fb, CELL, 6, 4, "fireball-atlas.png", "vfx", grid=True)

    ex = []
    for index, (x0, x1) in enumerate(EXPLOSION_FRAMES):
        arr = crop_source("vfx", (x0, EXPLOSION_ROW[0], x1, EXPLOSION_ROW[1]))
        ex.append(("explosion.%d" % index, fit_into(Image.fromarray(trim(arr), "RGBA"), 160, "contain")))
    manifest["atlases"]["explosion"] = build_atlas(ex, 160, 6, 4, "explosion-atlas.png", "vfx", grid=True)

    # ---- UI ----
    ui_jobs = {
        "panel-main": (975, 18, 1436, 196),
        "panel-small": (985, 201, 1436, 371),
        "panel-dialog": (967, 833, 1436, 1051),
    }
    for name, rect in ui_jobs.items():
        arr = crop_source("vfx", rect)
        img = Image.fromarray(trim(arr), "RGBA")
        path = os.path.join(OUT_DIR, "ui", name + ".png")
        manifest["ui"][name] = write_png(img, path)
        manifest["cropList"].append({"id": "ui." + name, "sheet": "vfx", "sourceRect": list(rect), "mode": "ui", "note": "面板九宫格底图"})

    bars = {
        "bar-hp": (1004, 373, 1420, 424),
        "bar-mana": (1004, 429, 1420, 482),
        "bar-xp": (1004, 484, 1420, 537),
    }
    for name, rect in bars.items():
        arr = crop_source("vfx", rect)
        img = Image.fromarray(trim(arr), "RGBA")
        path = os.path.join(OUT_DIR, "ui", name + ".png")
        manifest["ui"][name] = write_png(img, path)
        manifest["cropList"].append({"id": "ui." + name, "sheet": "vfx", "sourceRect": list(rect), "mode": "ui", "note": "状态条带图标"})

    icon_ids = ["arcane-swirl", "arcane-burst", "flame", "crystal", "lightning", "holy-light", "heal", "rune"]
    icon_index = 0
    for row_y in ((574, 683), (689, 801)):
        for col in range(4):
            x0 = 982 + col * 112
            rect = (x0, row_y[0], x0 + 108, row_y[1])
            arr = crop_source("vfx", rect)
            img = Image.fromarray(trim(arr), "RGBA")
            img = fit_into(img, 96, "contain")
            name = "icon-" + icon_ids[icon_index]
            icon_index += 1
            path = os.path.join(OUT_DIR, "ui", "icons", name + ".png")
            manifest["ui"]["icon-" + icon_ids[icon_index - 1]] = write_png(img, path)
            manifest["cropList"].append({"id": "ui.icon." + icon_ids[icon_index - 1], "sheet": "vfx", "sourceRect": list(rect), "mode": "ui", "note": "技能图标"})

    # 地面主贴图：输出 2×2 镜像无缝版本，运行时用普通 WRAP 平铺（见 mirror_quad 注释）
    for ground_id in ("ground.grass", "ground.grass.b", "ground.moss", "ground.dirt", "ground.stone", "ground.dark", "ground.gravel"):
        entry = next(img for tid, img in ground_entries if tid == ground_id)
        seamless = mirror_quad(flatten_lowfreq(entry))
        path = os.path.join(OUT_DIR, "terrain", ground_id.replace(".", "-") + "-seamless.png")
        manifest["ui"]["groundfile:" + ground_id] = write_png(seamless, path)
        manifest["cropList"].append({
            "id": "groundfile." + ground_id, "sheet": "terrain", "sourceRect": list(TERRAIN_TILES[ground_id][0]),
            "mode": "ground-seamless", "note": "2×2 镜像拼合，保证 WRAP 平铺无缝",
        })

    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)

    # ---- QA 拼图 ----
    def qa(atlas_key, out_name):
        atlas_info = manifest["atlases"][atlas_key]
        im = Image.open(os.path.join(OUT_DIR, atlas_info["file"])).convert("RGBA")
        bg = Image.new("RGBA", im.size, (24, 24, 28, 255))
        d = ImageDraw.Draw(bg)
        for id_, t in atlas_info["tiles"].items():
            px = t["col"] * t["pitch"] + t["pad"]
            py = t["row"] * t["pitch"] + t["pad"]
            d.text((px + 2, py + 2), id_, fill=(255, 240, 140, 255))
        bg.alpha_composite(im)
        bg.save(os.path.join(DOC_DIR, out_name))

    for key, name in (("terrain", "_qa-terrain-atlas.png"), ("ground", "_qa-ground-atlas.png"),
                      ("props", "_qa-props-atlas.png"), ("characters", "_qa-characters-atlas.png"),
                      ("fireball", "_qa-fireball-atlas.png"), ("explosion", "_qa-explosion-atlas.png")):
        qa(key, name)

    print("done. atlases:", list(manifest["atlases"].keys()))
    print("crop entries:", len(manifest["cropList"]))


if __name__ == "__main__":
    main()
