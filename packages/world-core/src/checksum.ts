/**
 * 数据校验和（FNV-1a 32 位）。
 *
 * 为什么单独一个模块：区块逐出 / 恢复（grid.ts）和快照（snapshot.ts）都要用它，
 * 而 snapshot.ts 依赖 grid.ts。把它抽出来才能避免两个模块互相 import 的循环依赖。
 *
 * 用途有三个，都很具体：
 * 1. 快照确定性测试：同样的世界必须产出同样的校验和。
 * 2. 逐出 / 恢复的一致性：恢复出来的区块必须与逐出时**逐格一致**，
 *    否则玩家来回走动时地形会悄悄变化（这是最难查的一类 bug）。
 * 3. 存储载荷的完整性：Save Core 读回来的数据先算校验和，对不上就报错而不是硬加载。
 */
import type { Chunk } from "./chunk";

/** FNV-1a 32 位偏移基。 */
const FNV_OFFSET_BASIS = 0x811c9dc5;
/** FNV-1a 32 位质数。 */
const FNV_PRIME = 0x01000193;

/** 校验和混合函数：把 16 位值揉进 32 位 FNV-1a。 */
export function mix16(hash: number, value: number): number {
  return Math.imul(hash ^ (value & 0xffff), FNV_PRIME) >>> 0;
}

/** 把 32 位值揉进校验和（低 16 位、高 16 位分两次混）。 */
export function mix32(hash: number, value: number): number {
  let next = mix16(hash, value & 0xffff);
  next = mix16(next, (value >>> 16) & 0xffff);
  return next;
}

/** 校验和的初始值。 */
export function checksumSeed(): number {
  return FNV_OFFSET_BASIS;
}

/** 把一个区块的数据混进校验和（含坐标，因此「同样的数据搬到别的区块」不会碰撞）。 */
export function mixChunkIntoChecksum(hash: number, chunk: ChunkChecksumSource): number {
  let next = mix32(hash, chunk.layer);
  next = mix32(next, chunk.chunkX);
  next = mix32(next, chunk.chunkZ);
  for (let index = 0; index < chunk.material.length; index += 1) {
    next = mix16(next, chunk.material[index]);
  }
  for (let index = 0; index < chunk.damage.length; index += 1) {
    next = mix16(next, chunk.damage[index]);
  }
  return next >>> 0;
}

/** 校验和的输入：只要有坐标与两块平面就够（Chunk、载荷、快照都能满足）。 */
export interface ChunkChecksumSource {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/** 单区块校验和。 */
export function chunkChecksum(chunk: ChunkChecksumSource): number {
  return mixChunkIntoChecksum(checksumSeed(), chunk);
}

/** 微块校验和的输入：只需要位置、revision 与两块平面。 */
export interface MicroBlockChecksumSource {
  readonly mx: number;
  readonly mz: number;
  readonly revision: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/** 把一个微块混进校验和（World Micro 0.2）。 */
export function mixMicroBlockIntoChecksum(hash: number, block: MicroBlockChecksumSource): number {
  let next = mix32(hash, block.mx);
  next = mix32(next, block.mz);
  next = mix32(next, block.revision);
  for (let index = 0; index < block.material.length; index += 1) {
    next = mix16(next, block.material[index]);
  }
  for (let index = 0; index < block.damage.length; index += 1) {
    next = mix16(next, block.damage[index]);
  }
  return next >>> 0;
}

/**
 * 世界校验和：只覆盖**内存中常驻**的区块（逐出区块请用快照 / 存储载荷校验）。
 *
 * 微块在区块之后按 mx / mz 升序混合。没有微块的世界（未开启 World Micro）
 * 算出来的值与旧版完全一致——这条向后兼容性由 world-micro 的回归用例守着。
 */
export function worldChecksum(grid: {
  forEachChunk(callback: (chunk: Chunk) => void): void;
  micro?: { forEachBlock(callback: (block: MicroBlockChecksumSource) => void): void };
}): number {
  let hash = checksumSeed();
  grid.forEachChunk((chunk) => {
    hash = mixChunkIntoChecksum(hash, chunk);
  });
  grid.micro?.forEachBlock((block) => {
    hash = mixMicroBlockIntoChecksum(hash, block);
  });
  return hash >>> 0;
}
