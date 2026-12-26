import { describe, expect, it } from "vitest";
import { WorldRuntime } from "../src/index.ts";

/**
 * 区块原始状态基线（存档区分 pristine / modified 的唯一依据）。
 * 为什么不能直接用 WorldGrid 的 modified 标志：烘焙本身就是写格子，
 * 所以「加载过的区块」在 grid 眼里天然是 modified，这个标志没法和「被玩家炸过」区分开。
 */
describe("区块原始状态基线", () => {
  it("烘焙后记录基线，未破坏时判定为 pristine", () => {
    const world = new WorldRuntime({ seedInput: "pristine-baseline" });
    const spawn = world.findSpawnPoint();
    world.ensureAround(spawn.x, spawn.z, 0);
    const chunks = world.bakedChunks();
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(world.baselineChunkChecksum(chunk.chunkX, chunk.chunkZ)).not.toBeNull();
      expect(world.isChunkPristine(chunk.chunkX, chunk.chunkZ)).toBe(true);
    }
  });

  it("挖掉一格后该区块不再是 pristine，其它区块不受影响", () => {
    const world = new WorldRuntime({ seedInput: "pristine-baseline" });
    const spawn = world.findSpawnPoint();
    world.ensureAround(spawn.x, spawn.z, 0);
    const chunks = world.bakedChunks();
    const target = chunks[0]!;
    const span = world.grid.layout.chunkSize;
    const originCellX = target.chunkX * span;
    const originCellZ = target.chunkZ * span;

    // 在这一块里找一个实心格挖掉
    let dug = false;
    for (let dz = 0; dz < span && !dug; dz += 1) {
      for (let dx = 0; dx < span && !dug; dx += 1) {
        const cellX = originCellX + dx;
        const cellZ = originCellZ + dz;
        if (world.grid.getCellStatus(cellX, cellZ) === "solid") {
          world.grid.setMaterial(cellX, cellZ, 0);
          dug = true;
        }
      }
    }
    expect(dug).toBe(true);
    expect(world.isChunkPristine(target.chunkX, target.chunkZ)).toBe(false);
    for (const chunk of chunks.slice(1)) {
      expect(world.isChunkPristine(chunk.chunkX, chunk.chunkZ)).toBe(true);
    }
  });

  it("没有基线的区块按 modified 处理（宁可多存，不可当可重建）", () => {
    const world = new WorldRuntime({ seedInput: "pristine-baseline" });
    expect(world.isChunkPristine(0, 0)).toBe(false);
    expect(world.baselineChunkChecksum(0, 0)).toBeNull();
  });

  it("恢复时可以用存档记录的基线回填，之后再次判定仍是 modified", () => {
    const world = new WorldRuntime({ seedInput: "pristine-baseline" });
    const spawn = world.findSpawnPoint();
    world.ensureAround(spawn.x, spawn.z, 0);
    const chunk = world.bakedChunks()[0]!;
    const baseline = world.baselineChunkChecksum(chunk.chunkX, chunk.chunkZ)!;
    const span = world.grid.layout.chunkSize;
    // 先挖一格，再按项目层面的恢复流程回填基线
    for (let dz = 0; dz < span; dz += 1) {
      for (let dx = 0; dx < span; dx += 1) {
        const cellX = chunk.chunkX * span + dx;
        const cellZ = chunk.chunkZ * span + dz;
        if (world.grid.getCellStatus(cellX, cellZ) === "solid") {
          world.grid.setMaterial(cellX, cellZ, 0);
          dz = span;
          break;
        }
      }
    }
    world.setChunkBaseline(chunk.chunkX, chunk.chunkZ, baseline);
    expect(world.baselineChunkChecksum(chunk.chunkX, chunk.chunkZ)).toBe(baseline);
    expect(world.isChunkPristine(chunk.chunkX, chunk.chunkZ)).toBe(false);
  });
});
