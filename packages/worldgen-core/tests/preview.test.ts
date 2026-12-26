import { describe, expect, it } from "vitest";
import {
  LOCATION_ASCII_MARKERS,
  renderChunkAscii,
  renderLocationList,
  renderRegionList,
  renderTileAscii,
  renderWorldAscii,
  renderWorldPng,
} from "../src/preview/index.ts";
import { worldChunkRange } from "../src/index.ts";
import { makeWorld } from "./helpers.ts";

describe("地图预览工具", () => {
  it("世界 ASCII 预览：行数等于 chunk 行数，字符集合法", () => {
    const world = makeWorld("preview-world");
    const range = worldChunkRange(world);
    const text = renderWorldAscii(world);
    const lines = text.split("\n");
    expect(lines.length).toBe(range.maxChunkZ - range.minChunkZ + 1);
    for (const line of lines) {
      expect(line.length).toBe(range.maxChunkX - range.minChunkX + 1);
      // 字符集：区域首字母 + 边界带 + 通路 + 疑似场景 + 特殊地点标记
      expect(/^[FMGIRA.+#S@XH$AVN*]*$/.test(line)).toBe(true);
    }
  });

  it("地形 ASCII 预览可以按步长降采样", () => {
    const world = makeWorld("preview-tiles");
    const text = renderTileAscii(world, 8);
    const lines = text.split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(/^[#.~%=]*$/.test(lines[0]!)).toBe(true);
  });

  it("世界 ASCII 预览标出特殊地点，地点清单包含抵达方式", () => {
    const world = makeWorld("preview-locations");
    const text = renderWorldAscii(world);
    const spawn = world.locations.find((location) => location.kind === "spawn")!;
    const boss = world.locations.find((location) => location.kind === "boss_lair")!;
    // 出生区与 Boss 的 chunk 必须用对应标记画出来（Integration/美术靠这张图对位）
    const lines = text.split("\n");
    const range = worldChunkRange(world);
    const charAt = (chunkX: number, chunkZ: number): string =>
      lines[chunkZ - range.minChunkZ]![chunkX - range.minChunkX]!;
    expect(charAt(spawn.chunk.chunkX, spawn.chunk.chunkZ)).toBe(LOCATION_ASCII_MARKERS.spawn);
    expect(charAt(boss.chunk.chunkX, boss.chunk.chunkZ)).toBe(LOCATION_ASCII_MARKERS.boss_lair);

    const list = renderLocationList(world);
    expect(list).toContain(spawn.id);
    expect(list).toContain(boss.id);
    expect(list).toContain("普通可达");
  });

  it("Chunk ASCII 预览用 * 区分特殊地点与普通场景", () => {
    const world = makeWorld("preview-chunk-locations");
    const spawn = world.locations.find((location) => location.kind === "spawn")!;
    const text = renderChunkAscii(world, spawn.chunk.chunkX, spawn.chunk.chunkZ);
    expect(text).toContain(spawn.id);
    expect(text).toContain("*");
  });

  it("Chunk ASCII 预览包含头部信息与图例", () => {
    const world = makeWorld("preview-chunk");
    const text = renderChunkAscii(world, 4, 4);
    expect(text).toContain("chunk(4,4)");
    expect(text).toContain("图例");
    const lines = text.split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(world.chunkSizeTiles + 2);
  });

  it("区域清单包含起始与 Boss 信息", () => {
    const world = makeWorld("preview-list");
    const text = renderRegionList(world);
    expect(text).toContain(world.startRegionId);
    expect(text).toContain(world.bossRegionId);
    for (const region of world.regions) expect(text).toContain(region.id);
  });

  it("PNG 输出是合法 PNG 且尺寸与声明一致", () => {
    const world = makeWorld("preview-png");
    const result = renderWorldPng(world, { pixelsPerTile: 1, maxDimension: 256 });
    const png = result.png;
    // PNG 签名
    expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // IHDR 尺寸
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect(view.getUint32(16)).toBe(result.width);
    expect(view.getUint32(20)).toBe(result.height);
    // IEND 结尾
    expect(Array.from(png.subarray(png.length - 8, png.length - 4))).toEqual([0x49, 0x45, 0x4e, 0x44]);
    expect(png.length).toBeGreaterThan(64);
  });

  it("同一世界两次渲染输出完全一致（预览也是确定性的）", () => {
    const world = makeWorld("preview-stable");
    const a = renderWorldPng(world, { pixelsPerTile: 1, maxDimension: 128 });
    const b = renderWorldPng(world, { pixelsPerTile: 1, maxDimension: 128 });
    expect(a.width).toBe(b.width);
    expect(a.height).toBe(b.height);
    expect(Array.from(a.png.subarray(0, 64))).toEqual(Array.from(b.png.subarray(0, 64)));
  });
});
