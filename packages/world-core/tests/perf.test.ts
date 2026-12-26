import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  RleChunkStore,
  WorldGrid,
  createWorldSnapshot,
  restoreWorldSnapshot,
  validateWorld,
} from "../src/index";
import { mulberry32 } from "./helpers";

const ROCK = DEFAULT_MATERIAL_IDS.rock;

/**
 * 性能基准。
 *
 * 这些断言故意放得很松（只拦灾难性退化），真正有意义的是控制台里打印的数值：
 * 它们会被记录到 docs/PERFORMANCE.md，方便后续对比。
 */

function makeDenseWorld(chunksPerAxis: number, fill = ROCK): WorldGrid {
  const grid = new WorldGrid();
  for (let chunkX = 0; chunkX < chunksPerAxis; chunkX += 1) {
    for (let chunkZ = 0; chunkZ < chunksPerAxis; chunkZ += 1) {
      grid.ensureChunk(chunkX, chunkZ, 0, fill);
    }
  }
  return grid;
}

describe("性能基准", () => {
  it("64 个区块（26 万单元）的构建、爆炸、射线、碰撞、快照开销", { timeout: 180000 }, () => {
    const startedFill = performance.now();
    const grid = makeDenseWorld(8);
    const fillMs = performance.now() - startedFill;
    const cells = grid.chunkCount * 64 * 64;
    expect(grid.chunkCount).toBe(64);

    // ── 圆形爆炸 ──
    const random = mulberry32(1234);
    const explosions = 1000;
    let removed = 0;
    const startedExplosion = performance.now();
    for (let index = 0; index < explosions; index += 1) {
      const x = random() * 500;
      const z = random() * 500;
      removed += grid.damageCircle(x, z, 6, 1500).cellsRemoved;
    }
    const explosionMs = performance.now() - startedExplosion;

    // ── 地形射线 ──
    const rays = 200_000;
    let hits = 0;
    const startedRay = performance.now();
    for (let index = 0; index < rays; index += 1) {
      const x = random() * 512;
      const z = random() * 512;
      const angle = random() * Math.PI * 2;
      const result = grid.castTerrainRay(
        { x, z },
        { x: Math.cos(angle), z: Math.sin(angle) },
        96,
      );
      if (result.hit) hits += 1;
    }
    const rayMs = performance.now() - startedRay;

    // ── 固体查询 ──
    const queries = 1_000_000;
    let solidHits = 0;
    const startedSolid = performance.now();
    for (let index = 0; index < queries; index += 1) {
      if (grid.isSolid(random() * 512, random() * 512)) solidHits += 1;
    }
    const solidMs = performance.now() - startedSolid;

    // ── 快照 / 恢复 ──
    const startedSnapshot = performance.now();
    const snapshot = createWorldSnapshot(grid);
    const snapshotMs = performance.now() - startedSnapshot;
    const startedRestore = performance.now();
    const restored = restoreWorldSnapshot(snapshot);
    const restoreMs = performance.now() - startedRestore;

    // ── 全量校验 ──
    const startedValidate = performance.now();
    const report = validateWorld(restored);
    const validateMs = performance.now() - startedValidate;

    const lines = [
      "── world-core 性能基准（" + cells + " 单元 / " + grid.chunkCount + " 区块）──",
      `构建 ${cells} 单元            : ${fillMs.toFixed(1)} ms`,
      `圆形爆炸 × ${explosions}（半径 6）: ${explosionMs.toFixed(1)} ms（均值 ${((explosionMs / explosions) * 1000).toFixed(1)} µs/次，摧毁 ${removed} 格）`,
      `地形射线 × ${rays}         : ${rayMs.toFixed(1)} ms（均值 ${((rayMs / rays) * 1000).toFixed(2)} µs/次，命中 ${hits}）`,
      `固体查询 × ${queries}      : ${solidMs.toFixed(1)} ms（均值 ${((solidMs / queries) * 1000).toFixed(4)} µs/次，实心 ${solidHits}）`,
      `快照导出                   : ${snapshotMs.toFixed(1)} ms（${snapshot.chunks.length} 区块）`,
      `快照恢复                   : ${restoreMs.toFixed(1)} ms`,
      `全量数据校验               : ${validateMs.toFixed(1)} ms（${report.cellsChecked} 单元，valid=${report.valid}）`,
    ];
    console.log(lines.join("\n"));

    expect(report.valid).toBe(true);
    expect(hits).toBeGreaterThan(0);
    expect(solidHits).toBeGreaterThan(0);
    // 宽松上界：只拦住量级级别的退化（正常机器比这里快 1~2 个数量级）
    expect(explosionMs).toBeLessThan(60000);
    expect(rayMs).toBeLessThan(60000);
    expect(solidMs).toBeLessThan(60000);
    expect(snapshotMs).toBeLessThan(60000);
    expect(restoreMs).toBeLessThan(60000);
  });

  it("单格破坏开销（最热的写路径）", { timeout: 60000 }, () => {
    const grid = makeDenseWorld(2);
    const random = mulberry32(4321);
    const iterations = 200_000;
    const started = performance.now();
    for (let index = 0; index < iterations; index += 1) {
      grid.damageCell(random() * 128, random() * 128, 1000);
    }
    const elapsed = performance.now() - started;
    console.log(
      `单格破坏 × ${iterations}: ${elapsed.toFixed(1)} ms（均值 ${((elapsed / iterations) * 1000).toFixed(3)} µs/次）`,
    );
    expect(elapsed).toBeLessThan(60000);
  });

  it("区块逐出 / 恢复开销与内存账目", { timeout: 60000 }, () => {
    const store = new RleChunkStore();
    const grid = new WorldGrid({ chunkStore: store });
    const chunksPerAxis = 16; // 256 区块 = 1 MiB 单元 × 4 字节 = 4 MiB 逐格数据
    for (let chunkX = 0; chunkX < chunksPerAxis; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < chunksPerAxis; chunkZ += 1) {
        grid.ensureChunk(chunkX, chunkZ, 0, ROCK);
      }
    }
    const usageBefore = grid.memoryUsage();

    const startedEvict = performance.now();
    for (let chunkX = 0; chunkX < chunksPerAxis; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < chunksPerAxis; chunkZ += 1) {
        grid.evictChunk(chunkX, chunkZ);
      }
    }
    const evictMs = performance.now() - startedEvict;
    const usageAfter = grid.memoryUsage();

    const startedLoad = performance.now();
    for (let chunkX = 0; chunkX < chunksPerAxis; chunkX += 1) {
      for (let chunkZ = 0; chunkZ < chunksPerAxis; chunkZ += 1) {
        grid.loadChunk(chunkX, chunkZ);
      }
    }
    const loadMs = performance.now() - startedLoad;
    const usageReloaded = grid.memoryUsage();

    const chunkCount = chunksPerAxis * chunksPerAxis;
    console.log(
      [
        `逐出 ${chunkCount} 区块            : ${evictMs.toFixed(1)} ms（均值 ${((evictMs / chunkCount) * 1000).toFixed(1)} µs/区块）`,
        `读回 ${chunkCount} 区块            : ${loadMs.toFixed(1)} ms（均值 ${((loadMs / chunkCount) * 1000).toFixed(1)} µs/区块）`,
        `常驻逐格内存              : ${(usageBefore.residentCellBytes / 1048576).toFixed(2)} MiB → ${(usageAfter.residentCellBytes / 1048576).toFixed(2)} MiB`,
        `逐出索引（估算）          : ${usageAfter.evictedIndexBytes} B（${((usageAfter.evictedIndexBytes / usageBefore.residentCellBytes) * 100).toFixed(1)}%）`,
        `RLE 载荷实际字节          : ${store.byteSize} B（压缩比 ${(usageBefore.residentCellBytes / store.byteSize).toFixed(0)}:1）`,
      ].join("\n"),
    );

    // 逐出必须真的把 core 持有的逐格数据交出去
    expect(usageAfter.residentCellBytes).toBe(0);
    expect(usageAfter.evictedChunkCount).toBe(chunkCount);
    expect(usageAfter.evictedIndexBytes).toBeLessThan(usageBefore.residentCellBytes / 10);
    // 读回来之后账目要完全恢复原状
    expect(usageReloaded.residentCellBytes).toBe(usageBefore.residentCellBytes);
    expect(evictMs).toBeLessThan(60000);
    expect(loadMs).toBeLessThan(60000);
  });
});
