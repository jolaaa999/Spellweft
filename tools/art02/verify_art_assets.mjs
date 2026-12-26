#!/usr/bin/env node
/**
 * 美术资源最小校验（Art 0.3R.2）。
 *
 * 为什么需要：Art 0.3/0.3R 两次「素材已经在仓库里、画面却没有」的故障，根因都不是代码，
 * 而是**清单与真实 PNG 对不上**（行数/尺寸不符、新图元格子越界、被引用的 ID 不在清单里）。
 * 这类错误光看文件大小、光看 git 有没有提交发现不了，必须真的把像素解出来数。
 *
 * 校验项：
 * 1. PNG 真实尺寸 == manifest 的 size，且 cols*cell == width、rows*cell == height
 * 2. manifest 里每个图元的 cell 都落在网格内
 * 3. 每个图元的格子内必须有不透明像素，且内容没有贴死格子边缘（防裁切）
 * 4. propBiomes.ts 引用的每个道具 ID 必须在 manifest 里存在（否则永远刷不出来）
 * 5. VFX 图集（若存在清单）同样检查尺寸与帧格非空
 *
 * 用法：node tools/art02/verify_art_assets.mjs
 * 失败返回退出码 1。
 */
import { readFileSync } from "node:fs";
import { decodePng } from "./read-png.mjs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const errors = [];
const notes = [];

/** 统计某个格子里的不透明像素数与内容包围盒 */
function inspectCell(img, cell, cols) {
  const cx = (cell % cols) * img.cellW;
  const cy = Math.floor(cell / cols) * img.cellH;
  let opaque = 0;
  let minX = img.cellW;
  let minY = img.cellH;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.cellH; y += 1) {
    for (let x = 0; x < img.cellW; x += 1) {
      const px = cx + x;
      const py = cy + y;
      if (px >= img.width || py >= img.height) continue;
      const a = img.data[(py * img.width + px) * 4 + 3];
      if (a > 8) {
        opaque += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { opaque, minX, minY, maxX, maxY };
}

// ---------- 1) 道具图集 ----------
const manifestPath = join(root, "apps/web/public/assets/art/materials/forest-v0.3/material-manifest.json");
const atlasDir = dirname(manifestPath);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
const props = manifest.atlases?.props;
if (!props) {
  errors.push("清单缺少 atlases.props");
} else {
  const pngPath = join(atlasDir, props.url);
  const img = decodePng(pngPath);
  img.cellW = props.cell;
  img.cellH = props.cell;
  if (img.width !== props.size[0] || img.height !== props.size[1]) {
    errors.push("PNG 真实尺寸 " + img.width + "x" + img.height + " ≠ 清单 size " + props.size.join("x"));
  }
  if (props.cols * props.cell !== props.size[0]) errors.push("cols*cell " + props.cols * props.cell + " ≠ 宽度 " + props.size[0]);
  if (props.rows * props.cell !== props.size[1]) errors.push("rows*cell " + props.rows * props.cell + " ≠ 高度 " + props.size[1]);
  const gridCells = props.cols * props.rows;
  for (const item of props.props) {
    if (item.cell < 0 || item.cell >= gridCells) {
      errors.push(item.id + " 的 cell=" + item.cell + " 超出网格 " + gridCells);
      continue;
    }
    const info = inspectCell(img, item.cell, props.cols);
    if (info.opaque === 0) {
      errors.push(item.id + "（cell " + item.cell + "）格子内没有不透明像素");
      continue;
    }
    // 贴边 = 可能被裁切；留 1px 余量
    if (info.minX === 0 || info.minY === 0 || info.maxX === props.cell - 1 || info.maxY === props.cell - 1) {
      errors.push(item.id + "（cell " + item.cell + "）内容贴死格子边缘，可能被裁切");
    }
    notes.push(item.id + " 不透明像素 " + info.opaque);
  }
}

// ---------- 2) 群系注册表引用的 ID 必须在清单里 ----------
const propBiomesPath = join(root, "apps/web/src/game/propBiomes.ts");
const source = readFileSync(propBiomesPath, "utf8");
const declared = [...source.matchAll(/"([a-z]+\.[a-z0-9_]+)":\s*\{\s*height:/g)].map((m) => m[1]);
const manifestIds = new Set((props?.props ?? []).map((p) => p.id));
const missing = [...new Set(declared)].filter((id) => !manifestIds.has(id));
if (missing.length) errors.push("propBiomes 引用了清单里不存在的道具：" + missing.join(", "));
notes.push("群系注册表引用 " + new Set(declared).size + " 个道具，全部存在于清单");

// ---------- 3) VFX 图集（按契约 docs/VFX_0.3_ASSET_CONTRACT.md） ----------
const vfxManifestPath = join(root, "apps/web/public/assets/art/vfx/vfx-hit-manifest.json");
try {
  const vfx = JSON.parse(readFileSync(vfxManifestPath, "utf8").replace(/^\uFEFF/, ""));
  const effects = vfx.effects ?? [];
  if (effects.length === 0) errors.push("VFX 清单里没有任何 effectId");
  const ids = new Set();
  for (const effect of effects) {
    if (ids.has(effect.effectId)) errors.push("VFX effectId 重复：" + effect.effectId);
    ids.add(effect.effectId);
    const atlas = effect.atlas ?? {};
    const frameW = atlas.frameSize?.[0];
    const frameH = atlas.frameSize?.[1];
    const cols = atlas.columns ?? 1;
    const rows = atlas.rows ?? 1;
    const count = atlas.frameCount ?? cols * rows;
    if (!frameW || !frameH) {
      errors.push(effect.effectId + " 缺少 atlas.frameSize");
      continue;
    }
    // 契约要求 64×64 帧
    if (frameW !== 64 || frameH !== 64) errors.push(effect.effectId + " 帧尺寸 " + frameW + "x" + frameH + " ≠ 契约 64x64");
    if (count > cols * rows) errors.push(effect.effectId + " frameCount=" + count + " 超过网格 " + cols * rows);
    if (!effect.fps || effect.fps <= 0) errors.push(effect.effectId + " 缺少有效 fps");
    if (!Array.isArray(effect.anchor) || effect.anchor.length !== 2) errors.push(effect.effectId + " 缺少 anchor");
    if (!["additive", "normal"].includes(effect.blendMode)) errors.push(effect.effectId + " blendMode 非法：" + effect.blendMode);
    const img = decodePng(join(dirname(vfxManifestPath), effect.file));
    if (img.width !== cols * frameW || img.height !== rows * frameH) {
      errors.push(effect.effectId + " 图集尺寸 " + img.width + "x" + img.height + " ≠ " + cols + "x" + rows + " 帧网格 " + cols * frameW + "x" + rows * frameH);
      continue;
    }
    img.cellW = frameW;
    img.cellH = frameH;
    const perFrame = [];
    for (let f = 0; f < count; f += 1) perFrame.push(inspectCell(img, f, cols).opaque);
    const nonEmpty = perFrame.filter((n) => n > 0).length;
    // 末尾允许淡出到全透明（后缀空帧），但**中间**空帧会造成闪烁，必须报错
    let lastFilled = -1;
    for (let f = 0; f < count; f += 1) if (perFrame[f] > 0) lastFilled = f;
    for (let f = 0; f < lastFilled; f += 1) {
      if (perFrame[f] === 0) errors.push(effect.effectId + " 第 " + f + " 帧是空帧（中间空帧会导致闪烁）");
    }
    if (nonEmpty === 0) errors.push(effect.effectId + " 全部帧都是空的");
    notes.push(effect.effectId + " 非空帧 " + nonEmpty + "/" + count + "（末尾淡出空帧 " + (count - 1 - lastFilled) + "），fps " + effect.fps + "，" + effect.blendMode);
  }
  // 契约文档里点名的 effectId 必须都已交付
  const contractPath = join(root, "docs/VFX_0.3_ASSET_CONTRACT.md");
  const contract = readFileSync(contractPath, "utf8");
  for (const line of contract.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    if (line.includes("可选")) continue; // P2 可选条目不算本批必须交付
    for (const hit of line.matchAll(/vfx\.[a-z]+\.[a-z]+/g)) {
      if (!ids.has(hit[0])) errors.push("契约要求但未交付：" + hit[0]);
    }
  }
} catch (error) {
  errors.push("VFX 清单检查失败：" + error.message);
}

if (errors.length) {
  console.error("美术资源校验失败（" + errors.length + " 项）：");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
console.log("美术资源校验通过（" + notes.length + " 项）：");
for (const n of notes) console.log("  - " + n);
