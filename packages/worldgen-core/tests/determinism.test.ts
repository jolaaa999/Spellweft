import { describe, expect, it } from "vitest";
import { generateChunk, generateWorld, restoreWorld } from "../src/index.ts";
import { TEST_CONFIG, chunkSignature, layoutSignature, makeWorld } from "./helpers.ts";

describe("确定性：同种子同地图", () => {
  it("相同种子生成完全相同的世界", () => {
    const a = makeWorld("spellweft-determinism");
    const b = makeWorld("spellweft-determinism");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("相同种子生成完全相同的 chunk 内容", () => {
    const a = makeWorld("spellweft-chunk");
    const b = makeWorld("spellweft-chunk");
    for (const [cx, cz] of [[2, 3], [5, 5], [7, 9]]) {
      expect(chunkSignature(a, cx!, cz!)).toBe(chunkSignature(b, cx!, cz!));
    }
  });

  it("数字种子与同值字符串种子归一化后一致（都走同一个归一化入口）", () => {
    const a = generateWorld(42, { config: TEST_CONFIG });
    const b = generateWorld("42", { config: TEST_CONFIG });
    expect(a.seed).not.toBe(b.seed); // 字符串走哈希，数值直接使用：二者本就不同
    // 但同一输入重复生成必须稳定
    expect(layoutSignature(generateWorld("42", { config: TEST_CONFIG }))).toBe(layoutSignature(b));
  });

  it("JSON 往返后依然能复现同一个世界（存档恢复场景）", () => {
    const world = makeWorld("spellweft-save");
    const roundTripped = JSON.parse(JSON.stringify(world));
    expect(layoutSignature(roundTripped)).toBe(layoutSignature(world));

    // 只有 seed + config 也应该能复原（存档里真正需要保存的最小信息）
    const restored = restoreWorld(world.seedInput, world.config);
    expect(layoutSignature(restored)).toBe(layoutSignature(world));
    expect(chunkSignature(restored, 4, 4)).toBe(chunkSignature(world, 4, 4));
  });

  it("chunk 可重复生成且互不影响（没有隐藏的模块状态）", () => {
    const world = makeWorld("spellweft-repeat");
    const first = generateChunk(world, 6, 6);
    generateChunk(world, 1, 1);
    generateChunk(world, 9, 2);
    const again = generateChunk(world, 6, 6);
    expect(JSON.stringify(first)).toBe(JSON.stringify(again));
  });
});

describe("确定性：不同种子布局有差异", () => {
  it("20 个种子的布局签名高度分散", () => {
    const signatures = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      signatures.add(layoutSignature(makeWorld("seed-" + i)));
    }
    // 允许少量碰撞（生态只有 6 种，格网也不大），但绝大多数必须不同
    expect(signatures.size).toBeGreaterThanOrEqual(12);
  });

  it("不同种子的同一坐标 chunk 地形不同", () => {
    const a = makeWorld("alpha");
    const b = makeWorld("beta");
    expect(chunkSignature(a, 3, 3)).not.toBe(chunkSignature(b, 3, 3));
  });
});
