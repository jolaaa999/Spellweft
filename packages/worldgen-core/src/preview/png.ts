/**
 * 极简 PNG 编码器（只用 node:zlib，不引入任何图像库）。
 *
 * 为什么自己写：预览工具要能在 CI / 纯 Node 环境跑，
 * 不想为了"看一眼地图"引入 Babylon.js 或 canvas 依赖。
 */

import { deflateSync } from "node:zlib";
import type { GeneratedWorld } from "../types.ts";
import { sampleTile } from "../chunk/tileField.ts";

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunkChunk(type: string, data: Uint8Array): Uint8Array {
  const length = data.length;
  const out = new Uint8Array(12 + length);
  const view = new DataView(out.buffer);
  view.setUint32(0, length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + length);
  crcInput.set(out.subarray(4, 8 + length), 0);
  view.setUint32(8 + length, crc32(crcInput));
  return out;
}

/** 把 RGBA 像素编码为 PNG（8bit RGB，无 alpha，压缩级别默认） */
export function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type 0
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 2; // color type: truecolor
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [
    signature,
    chunkChunk("IHDR", header),
    chunkChunk("IDAT", deflateSync(raw)),
    chunkChunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

function parseHex(color: string): [number, number, number] {
  const hex = color.replace("#", "");
  const value = parseInt(hex, 16);
  if (Number.isNaN(value) || hex.length !== 6) return [255, 0, 255];
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

export interface WorldPngOptions {
  /** 单个 tile 对应多少像素（默认 2） */
  pixelsPerTile?: number;
  /** 输出最大边长（像素），超过则自动降采样，避免生成几十兆的图 */
  maxDimension?: number;
  /** 是否给特殊地点打标记（默认开启） */
  showLocations?: boolean;
}

export interface WorldPngResult {
  png: Uint8Array;
  width: number;
  height: number;
  /** 实际使用的 tile 步长（>1 表示降采样） */
  step: number;
}

/** 特殊地点在图上的标记色：和 ASCII 的字母一一对应，方便两边对照 */
const LOCATION_PNG_COLORS: Record<string, [number, number, number]> = {
  spawn: [80, 255, 120],
  boss_lair: [255, 60, 60],
  extraction: [80, 200, 255],
  hidden_vault: [255, 215, 0],
  arcane_ruin: [185, 120, 255],
  ore_vein: [255, 160, 40],
  elite_nest: [255, 80, 200],
};

/** 把整个世界渲染成 PNG：每个像素取一个 tile 的颜色，主通路提亮，特殊地点打标记 */
export function renderWorldPng(world: GeneratedWorld, options: WorldPngOptions = {}): WorldPngResult {
  const pixelsPerTile = options.pixelsPerTile ?? 2;
  const maxDimension = options.maxDimension ?? 1024;
  const bounds = world.worldBounds;
  const worldWidthTiles = bounds.maxX - bounds.minX + 1;
  const worldHeightTiles = bounds.maxZ - bounds.minZ + 1;
  let step = 1;
  while ((worldWidthTiles / step) * pixelsPerTile > maxDimension || (worldHeightTiles / step) * pixelsPerTile > maxDimension) {
    step += 1;
  }
  const width = Math.ceil(worldWidthTiles / step) * pixelsPerTile;
  const height = Math.ceil(worldHeightTiles / step) * pixelsPerTile;
  const rgb = new Uint8Array(width * height * 3);

  for (let pixelZ = 0; pixelZ < height; pixelZ += 1) {
    for (let pixelX = 0; pixelX < width; pixelX += 1) {
      const worldX = bounds.minX + Math.floor(pixelX / pixelsPerTile) * step;
      const worldZ = bounds.minZ + Math.floor(pixelZ / pixelsPerTile) * step;
      const sample = sampleTile(world, worldX, worldZ);
      let color = parseHex(sample.color);
      if (sample.path) {
        // 主通路用偏亮的混合色标出来，方便肉眼检查连通性
        color = [
          Math.min(255, color[0] + 70),
          Math.min(255, color[1] + 70),
          Math.min(255, color[2] + 40),
        ];
      }
      const offset = (pixelZ * width + pixelX) * 3;
      rgb[offset] = color[0];
      rgb[offset + 1] = color[1];
      rgb[offset + 2] = color[2];
    }
  }

  // 特殊地点：在锚点位置画一个小方标（降采样后仍能一眼看到，不至于淹没在地形色里）
  if (options.showLocations ?? true) {
    const span = Math.max(2, pixelsPerTile + 1);
    for (const location of world.locations) {
      const color = LOCATION_PNG_COLORS[location.kind] ?? [255, 255, 255];
      const baseX = Math.floor((location.anchor.x - bounds.minX) / step) * pixelsPerTile;
      const baseZ = Math.floor((location.anchor.z - bounds.minZ) / step) * pixelsPerTile;
      for (let dz = -1; dz <= span; dz += 1) {
        for (let dx = -1; dx <= span; dx += 1) {
          const pixelX = baseX + dx;
          const pixelZ = baseZ + dz;
          if (pixelX < 0 || pixelZ < 0 || pixelX >= width || pixelZ >= height) continue;
          const offset = (pixelZ * width + pixelX) * 3;
          rgb[offset] = color[0];
          rgb[offset + 1] = color[1];
          rgb[offset + 2] = color[2];
        }
      }
    }
  }

  return { png: encodePng(width, height, rgb), width, height, step };
}
