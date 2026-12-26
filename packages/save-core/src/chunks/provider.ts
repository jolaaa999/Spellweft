import type { ChunkKind } from "./types";

/**
 * 分片快照 provider 契约。
 *
 * 这是「World Core 侧需要实现的东西」，本轮只提供契约 + 模拟实现（src/testing/simulatedWorld.ts）。
 * 真实接入要求：世界模块能按区块枚举、能单独采集/写回某一块、
 * 能用世界种子重新生成未修改的区块，并能给出一个只依赖区块内容的状态摘要。
 */

export interface ChunkInfo {
  /** 稳定区块 id（见 ids.ts），与世界坐标一一对应 */
  chunkId: string;
  kind: ChunkKind;
  /** 该区块当前的数据格式版本 */
  chunkVersion: number;
}

export interface ChunkContext {
  runId: string;
  simulationTick: number;
  /** pristine 区块的重新生成依赖它；manifest 里也记了一份 */
  worldGeneratorVersion: string;
  /** 采集/恢复过程中的告警，调用方会把它汇总到存档报告里 */
  warnings: string[];
}

export interface ChunkedSnapshotProvider<TChunk = unknown> {
  readonly id: string;
  /** provider 级数据版本；与 manifest.providerVersion 比对，不一致视为不可恢复 */
  readonly version: number;

  /**
   * 枚举当前世界的全部区块并分类。
   * 必须是纯函数式的读取：不能因为调用顺序不同而给出不同的 kind。
   */
  enumerateChunks(context: ChunkContext): readonly ChunkInfo[] | Promise<readonly ChunkInfo[]>;

  /** 采集一个 modified 区块的数据（只对 kind === "modified" 调用） */
  captureChunk(chunkId: string, context: ChunkContext): TChunk | Promise<TChunk>;

  /** 把一个 modified 区块写回运行时 */
  restoreChunk(chunkId: string, data: TChunk, context: ChunkContext): void | Promise<void>;

  /** 用世界种子重新生成一个未修改区块（不读存档） */
  regenerateChunk(chunk: ChunkInfo, context: ChunkContext): void | Promise<void>;

  /**
   * 运行时状态摘要：只依赖区块内容，与遍历顺序无关。
   * 恢复后重新计算并与 manifest.stateDigest 比对，才能保证「恢复后模拟状态一致」。
   */
  digest(context: ChunkContext): string;
}
