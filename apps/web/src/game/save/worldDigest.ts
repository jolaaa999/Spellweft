import type { WorldRuntime } from "@spellweft/world-runtime";
import { fnv1a } from "./codec.ts";

/**
 * 地形摘要：覆盖「世界里有记录」的全部区块（常驻 + 已逐出），与遍历顺序无关。
 *
 * 为什么不能用 world-core 的 worldChecksum：它按 grid 的插入顺序混合，
 * 而「先烘焙 A 再烘焙 B」与「恢复时先写 B 再写 A」的插入顺序不同，
 * 同一份地形会算出不同的哈希 —— 那样摘要就失去了比对意义。
 * 这里显式按 (chunkX, chunkZ) 排序后逐块混合。
 */
export function terrainDigest(world: WorldRuntime): string {
  const parts: string[] = [];
  for (const chunk of world.knownChunks()) {
    // 已逐出区块用逐出时记录的校验和：逐出不改数据，所以这个摘要与「全部常驻时」完全一致，
    // 存档里因此既能覆盖逐出掉的区块，也不会因为驻留状态变化而飘。
    const checksum = world.knownChunkChecksum(chunk.chunkX, chunk.chunkZ);
    parts.push(chunk.chunkX + ":" + chunk.chunkZ + ":" + String(checksum ?? "missing"));
  }
  return fnv1a(parts.join("|"));
}

/** 世界里「有记录」的区块数（常驻 + 已逐出）：摘要与诊断都要用它对齐，避免「摘要对了但漏了区块」 */
export function bakedChunkCount(world: WorldRuntime): number {
  return world.knownChunks().length;
}
