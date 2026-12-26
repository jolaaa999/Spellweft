import {
  chunkSetRefOfManifest, isChunkSetRef, verifyManifest, worldChunkId, type ChunkSetRef,
  type ChunkedSaveService, type ChunkedWorldBridge, type RestoreContext, type SnapshotProvider,
} from "@spellweft/save-core";
import { WORLD_FORMAT_VERSION } from "@spellweft/world-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { COMPONENT, type SaveTarget } from "./types.ts";
import { SAVE_VERSIONS } from "./version.ts";
import type { WorldChunksProvider } from "./providers/worldChunks.ts";

/**
 * 驻留调度的暂停标志不是计数器。只在存档服务的串行任务内持有，避免更早的一笔
 * 保存结束时，提前解开下一笔的保护。调用方已有的暂停由原持有者释放。
 */
export async function withFrozenTerrain<T>(world: WorldRuntime, action: () => Promise<T>): Promise<T> {
  const residency = world.residency;
  const owned = !residency.paused;
  if (owned) residency.pause();
  try {
    return await action();
  } finally {
    if (owned) residency.resume();
  }
}

/**
 * 旧版本在异步写盘时可能已经预取了新的原始区块。它们出现在 world.gen 与
 * 两份最终地形摘要中，却没赶上最初的分片枚举。只接受能用原种子逐块验证的差集。
 */
async function prepareTerrain(
  target: SaveTarget, ref: ChunkSetRef, context: RestoreContext, service: ChunkedSaveService,
  provider: WorldChunksProvider, tickAllowed: (envelope: number, chunks: number) => boolean,
) {
  const { world, terrainChunks, terrainDigest } = target.scratch;
  if (!world || !terrainChunks || !isChunkSetRef(ref) || ref.stateDigest !== terrainDigest) {
    throw Error("世界清单与区块引用不一致");
  }
  const checked = verifyManifest(await service.storage.readManifest(ref.chunkSetId));
  if (!checked.ok) throw Error("分片快照清单无效：" + checked.message);
  const manifest = checked.manifest;
  const expected = chunkSetRefOfManifest(manifest);
  const keys = Object.keys(expected) as Array<keyof ChunkSetRef>;
  if (manifest.runId !== context.runId || manifest.providerId !== provider.id ||
      manifest.providerVersion !== provider.version || manifest.worldGeneratorVersion !== SAVE_VERSIONS.worldGeneratorVersion ||
      !Number.isSafeInteger(manifest.simulationTick) || manifest.simulationTick < 0 ||
      !tickAllowed(context.simulationTick, manifest.simulationTick) ||
      keys.some(key => expected[key] !== ref[key]) ||
      manifest.chunkCount !== manifest.chunks.length || manifest.modifiedCount + manifest.pristineCount !== manifest.chunkCount) {
    throw Error("分片快照与冒险引用或版本不一致");
  }

  const missing = new Map<string, boolean>();
  for (const entry of terrainChunks) {
    const { chunkX, chunkZ, baseline, pristine } = entry;
    if (!Number.isSafeInteger(chunkX) || !Number.isSafeInteger(chunkZ) || !world.isInsideWorld(chunkX, chunkZ) ||
        typeof pristine !== "boolean" || !Number.isSafeInteger(baseline) || baseline === null ||
        baseline < 0 || baseline > 0xffffffff) throw Error("世界区块的坐标、类型或原始校验和非法");
    const id = worldChunkId(chunkX, chunkZ);
    if (missing.has(id)) throw Error("世界区块坐标重复");
    missing.set(id, pristine);
  }
  let modified = 0;
  for (const part of manifest.chunks) {
    if (part.providerId !== provider.id || part.chunkVersion !== WORLD_FORMAT_VERSION ||
        missing.get(part.chunkId) !== (part.kind === "pristine")) {
      throw Error("分片坐标、类型或格式与世界清单不一致");
    }
    if (part.kind === "modified") modified++;
    missing.delete(part.chunkId);
  }
  if (modified !== ref.modifiedCount || [...missing.values()].some(pristine => !pristine)) {
    throw Error("缺少已改造区块的分片，拒绝重建");
  }
  if (missing.size === 0) return;
  if (manifest.simulationTick !== context.simulationTick) throw Error("跨时刻的区块清单不能补齐");
  const audit = { runId: context.runId, simulationTick: context.simulationTick,
    worldGeneratorVersion: manifest.worldGeneratorVersion, warnings: context.warnings };
  for (const chunkId of missing.keys()) {
    provider.regenerateChunk({ chunkId, kind: "pristine", chunkVersion: WORLD_FORMAT_VERSION }, audit);
  }
  context.warnings.push("已按原种子补齐并逐块校验 " + missing.size + " 个旧档预取区块");
}

/** 精确使用此信封引用的分片。上一版的信封不能与另一版的世界混合。 */
export function adventureTerrainProvider(
  target: SaveTarget, bridge: ChunkedWorldBridge, service: ChunkedSaveService,
  provider: WorldChunksProvider, tickAllowed: (envelope: number, chunks: number) => boolean,
): SnapshotProvider<ChunkSetRef> {
  return {
    ...bridge.provider,
    requires: [COMPONENT.worldGen],
    async restore({ data }, context) {
      await prepareTerrain(target, data, context, service, provider, tickAllowed);
      const outcome = await service.restore({
        runId: context.runId, chunkSetId: data.chunkSetId, provider, requireComplete: true,
        allowFallback: false, worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion,
      });
      if (!outcome.ok) throw Error("分片快照恢复失败（" + outcome.report.code + "）：" + outcome.report.message);
      if (!outcome.complete || outcome.fellBackToPrevious ||
          outcome.restoredChunks + outcome.regeneratedChunks !== data.chunkCount) {
        throw Error("未完整恢复指定的区块快照");
      }
    },
  };
}
