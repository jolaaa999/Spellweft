import { describe, expect, it } from "vitest";
import {
  DEFAULT_CELL_SIZE,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_LAYER_COUNT,
  cellToChunk,
  cellToLocal,
  cellToWorldCenter,
  chunkOriginCell,
  createGridLayout,
  layerForHeight,
  worldToCell,
} from "../src/index";

/**
 * 坐标转换测试。
 *
 * 这些是整包最容易埋雷的地方：负数坐标、单元边界、块边界。
 * 一旦这里错了，破坏/碰撞/射线会同时错，所以单独覆盖一遍。
 */

describe("世界坐标 → 单元", () => {
  it("单元 [n, n+1) 归 n，边界值落到右侧单元", () => {
    expect(worldToCell(0)).toBe(0);
    expect(worldToCell(0.999)).toBe(0);
    expect(worldToCell(1)).toBe(1);
    expect(worldToCell(63.999)).toBe(63);
    expect(worldToCell(64)).toBe(64);
  });

  it("负坐标使用 floor，与正坐标对称", () => {
    expect(worldToCell(-0.001)).toBe(-1);
    expect(worldToCell(-1)).toBe(-1);
    expect(worldToCell(-1.5)).toBe(-2);
    expect(worldToCell(-64)).toBe(-64);
    expect(worldToCell(-64.5)).toBe(-65);
  });

  it("支持非 1 的单元尺寸", () => {
    expect(worldToCell(1.0, 0.5)).toBe(2);
    expect(worldToCell(0.49, 0.5)).toBe(0);
    expect(worldToCell(-0.01, 0.25)).toBe(-1);
  });

  it("非有限世界坐标直接抛错，不允许 NaN 静默进入网格", () => {
    expect(() => worldToCell(Number.NaN)).toThrow(RangeError);
    expect(() => worldToCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => worldToCell(1, 0)).toThrow(RangeError);
  });

  it("单元中心 = (n + 0.5) × cellSize", () => {
    expect(cellToWorldCenter(0)).toBeCloseTo(0.5, 10);
    expect(cellToWorldCenter(64)).toBeCloseTo(64.5, 10);
    expect(cellToWorldCenter(-1)).toBeCloseTo(-0.5, 10);
    expect(cellToWorldCenter(3, 0.5)).toBeCloseTo(1.75, 10);
  });
});

describe("单元 → 区块与区块内局部索引", () => {
  it("默认区块是 64×64", () => {
    expect(DEFAULT_CHUNK_SIZE).toBe(64);
    expect(DEFAULT_CELL_SIZE).toBe(1);
    expect(DEFAULT_LAYER_COUNT).toBe(1);
  });

  it("区块边界：0..63 属于区块 0，64..127 属于区块 1", () => {
    expect(cellToChunk(0)).toBe(0);
    expect(cellToLocal(0)).toBe(0);
    expect(cellToChunk(63)).toBe(0);
    expect(cellToLocal(63)).toBe(63);
    expect(cellToChunk(64)).toBe(1);
    expect(cellToLocal(64)).toBe(0);
    expect(cellToChunk(127)).toBe(1);
    expect(cellToLocal(127)).toBe(63);
    expect(cellToChunk(128)).toBe(2);
  });

  it("负坐标：-1 属于区块 -1 的最后一个单元，-64 属于区块 -1 的第一个单元", () => {
    expect(cellToChunk(-1)).toBe(-1);
    expect(cellToLocal(-1)).toBe(63);
    expect(cellToChunk(-64)).toBe(-1);
    expect(cellToLocal(-64)).toBe(0);
    expect(cellToChunk(-65)).toBe(-2);
    expect(cellToLocal(-65)).toBe(63);
  });

  it("区块原点单元 = 区块索引 × 区块边长", () => {
    expect(chunkOriginCell(0)).toBe(0);
    expect(chunkOriginCell(1)).toBe(64);
    expect(chunkOriginCell(-1)).toBe(-64);
    expect(chunkOriginCell(-2)).toBe(-128);
  });

  it("区块坐标 + 局部坐标可以无损还原单元坐标", () => {
    for (const cell of [-130, -65, -64, -63, -1, 0, 1, 63, 64, 65, 200]) {
      const chunk = cellToChunk(cell);
      const local = cellToLocal(cell);
      expect(chunk * DEFAULT_CHUNK_SIZE + local).toBe(cell);
      expect(local).toBeGreaterThanOrEqual(0);
      expect(local).toBeLessThan(DEFAULT_CHUNK_SIZE);
    }
  });

  it("自定义区块尺寸同样成立", () => {
    expect(cellToChunk(7, 8)).toBe(0);
    expect(cellToChunk(8, 8)).toBe(1);
    expect(cellToLocal(-1, 8)).toBe(7);
    expect(cellToLocal(-9, 8)).toBe(7);
  });
});

describe("布局与预留接口", () => {
  it("默认布局并冻结", () => {
    const layout = createGridLayout();
    expect(layout.chunkSize).toBe(64);
    expect(layout.cellSize).toBe(1);
    expect(layout.layerCount).toBe(1);
    expect(Object.isFrozen(layout)).toBe(true);
  });

  it("非法布局抛错", () => {
    expect(() => createGridLayout({ chunkSize: 0 })).toThrow(RangeError);
    expect(() => createGridLayout({ chunkSize: 1000 })).toThrow(RangeError);
    expect(() => createGridLayout({ chunkSize: 64.5 })).toThrow(RangeError);
    expect(() => createGridLayout({ cellSize: -1 })).toThrow(RangeError);
    expect(() => createGridLayout({ layerCount: 0 })).toThrow(RangeError);
  });

  it("高度 → 层号：v1 恒为 0（Y 暂不参与空间划分）", () => {
    expect(layerForHeight(0)).toBe(0);
    expect(layerForHeight(-100)).toBe(0);
    expect(layerForHeight(9999)).toBe(0);
  });
});
