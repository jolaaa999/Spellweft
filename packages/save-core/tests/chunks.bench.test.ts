import { describe, expect, it } from "vitest";
import {
  createDeflateRawCodec,
  createGzipCodec,
  detectCompressionSupport,
  plainCodec,
  type CompressionCodec,
} from "../src/chunks/compression";
import { formatBytes, ChunkedSaveService } from "../src/chunks/service";
import { MemoryChunkStorage } from "../src/chunks/storageMemory";
import { createLargeSimulatedWorld, createSimulatedChunkProvider, SimulatedWorld } from "../src/testing/simulatedWorld";

/**
 * 体积与性能实测（用模拟的大型世界，不是真实 World Core）。
 *
 * 目的：回答「分片 + 压缩到底省多少」，并给后续云端分块同步一个量级参考。
 * 数据是模拟地形（相邻区块平滑、材料以 0 为主），比真实世界更规整，
 * 因此压缩率偏乐观；真实世界请用同样的脚本复测（把 provider 换成真实 World Core）。
 */

const RUN_ID = "run-bench";
const GENERATOR = "worldgen-bench-1";
const MODIFIED_CHUNKS = 40;

function buildWorld(): { world: SimulatedWorld; modified: string[] } {
  // radius 10 → 21×21 = 441 个区块：量级足够，digest 成本可控
  const world = createLargeSimulatedWorld({ seed: 20261028, radius: 10 });
  const ids = world.listChunkIds();
  // 均匀撒点而不是只改一片：更接近玩家一路挖过去留下的痕迹
  const step = Math.max(1, Math.floor(ids.length / MODIFIED_CHUNKS));
  const modified: string[] = [];
  for (let index = 0; index < MODIFIED_CHUNKS; index += 1) {
    const chunkId = ids[(index * step) % ids.length] as string;
    if (modified.includes(chunkId)) continue;
    world.edit(chunkId, { tiles: 120 });
    modified.push(chunkId);
  }
  world.advance(3600);
  return { world, modified };
}

async function measure(codec: CompressionCodec, world: SimulatedWorld) {
  const storage = new MemoryChunkStorage();
  const service = new ChunkedSaveService({ storage, codec });
  const started = Date.now();
  const outcome = await service.save({
    runId: RUN_ID,
    simulationTick: world.tick,
    provider: createSimulatedChunkProvider(world),
    worldGeneratorVersion: GENERATOR,
  });
  const saveMs = Date.now() - started;
  if (!outcome.ok) throw new Error("保存失败：" + outcome.message);
  const manifestBytes = JSON.stringify(outcome.manifest).length;

  const restoreStarted = Date.now();
  const freshWorld = createLargeSimulatedWorld({ seed: 20261028, radius: 10 });
  const restored = await service.restore({
    runId: RUN_ID,
    provider: createSimulatedChunkProvider(freshWorld),
    requireComplete: true,
    allowFallback: false,
    worldGeneratorVersion: GENERATOR,
  });
  const restoreMs = Date.now() - restoreStarted;
  if (!restored.ok) throw new Error("恢复失败：" + restored.report.message);

  return {
    codec: codec.encoding,
    stats: outcome.stats,
    manifestBytes,
    saveMs,
    restoreMs,
    digestMatches: freshWorld.digest() === world.digest(),
  };
}

describe("分片快照的体积与性能实测", () => {
  it("模拟大世界：分片、压缩、恢复的实际数据", async () => {
    const { world, modified } = buildWorld();
    expect(modified.length).toBeGreaterThan(30);

    const support = detectCompressionSupport();
    const codecs: CompressionCodec[] = [plainCodec];
    if (support["json+deflate-raw"]) codecs.push(createDeflateRawCodec());
    if (support["json+gzip"]) codecs.push(createGzipCodec());

    const results = [];
    for (const codec of codecs) results.push(await measure(codec, world));

    const plain = results[0];
    if (!plain) throw new Error("缺少基准结果");

    console.log("\n===== 分片快照体积实测（模拟大世界）=====");
    console.log(
      "世界规模: " +
        String(plain.stats.chunkCount) +
        " 个区块，每块 " +
        String(world.chunkSize) +
        "×" +
        String(world.chunkSize) +
        " tile；已修改区块 " +
        String(plain.stats.modifiedCount) +
        " 个，未修改 " +
        String(plain.stats.pristineCount) +
        " 个（不落盘，靠种子重建）",
    );
    console.log("环境支持压缩: " + JSON.stringify(support));
    console.log("");
    console.log("编码".padEnd(18) + "原始".padStart(12) + "落盘".padStart(12) + "比例".padStart(10) + "保存ms".padStart(9) + "恢复ms".padStart(9) + "一致性".padStart(8));
    for (const result of results) {
      console.log(
        result.codec.padEnd(18) +
          formatBytes(result.stats.rawBytes).padStart(12) +
          formatBytes(result.stats.storedBytes).padStart(12) +
          (result.stats.compressionRatio * 100).toFixed(1).padStart(9) +
          "%" +
          String(result.saveMs).padStart(8) +
          String(result.restoreMs).padStart(9) +
          (result.digestMatches ? "   一致" : "   不一致"),
      );
    }
    console.log("");
    console.log("manifest 体积: " + formatBytes(plain.manifestBytes) + "（只含区块描述，不含数据）");
    console.log(
      "若全量保存（" +
        String(plain.stats.chunkCount) +
        " 个区块都当已修改，未压缩）估算: " +
        formatBytes(plain.stats.estimatedFullRawBytes) +
        "（按已修改区块均值外推）",
    );
    const best = results[results.length - 1] ?? plain;
    console.log(
      "分片 + 未修改区块重生成的收益: 全量 " +
        formatBytes(plain.stats.estimatedFullRawBytes) +
        " → 实际落盘 " +
        formatBytes(best.stats.storedBytes) +
        "（约 " +
        (plain.stats.estimatedFullRawBytes / Math.max(1, best.stats.storedBytes)).toFixed(1) +
        " 倍）",
    );
    console.log("");

    // 断言（防止实现退化：只存了未修改区块、或压缩没生效）
    expect(plain.stats.fragmentCount).toBe(plain.stats.modifiedCount);
    expect(plain.stats.pristineCount).toBe(plain.stats.chunkCount - plain.stats.modifiedCount);
    expect(results.every((result) => result.digestMatches)).toBe(true);
    // 压缩必须真有收益，否则「评估压缩方案」就没有意义
    if (support["json+deflate-raw"]) {
      const deflate = results.find((result) => result.codec === "json+deflate-raw");
      expect(deflate).toBeDefined();
      if (deflate) {
        expect(deflate.stats.storedBytes).toBeLessThan(plain.stats.storedBytes * 0.5);
        console.log("deflate-raw 相对未压缩的压缩率: " + (deflate.stats.compressionRatio * 100).toFixed(1) + "%");
      }
    }
    // 分片必须显著小于「全量保存」
    expect(best.stats.storedBytes).toBeLessThan(plain.stats.estimatedFullRawBytes * 0.2);
  }, 180_000);
});
