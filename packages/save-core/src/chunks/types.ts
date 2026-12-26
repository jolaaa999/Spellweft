/**
 * 基于 Chunk 的分片快照模型。
 *
 * 为什么要把世界切成区块单独存：
 * 1. 一个大型随机可破坏世界（几万个区块）整体序列化会有几十 MB，
 *    每次保存都全量重写既慢又容易在写入中途失败；
 * 2. 绝大多数区块从来没被玩家碰过，用世界种子 + 生成器版本就能**确定性重新生成**，
 *    存下来纯属浪费空间；
 * 3. 分片之后可以只改一个区块就只重写一片，也为将来云端增量同步铺路。
 *
 * 因此这里把区块分成两类：
 * - modified：玩家改动过，必须落盘（含地形/材料/掉落/建筑等差异）；
 * - pristine：未修改，只记录「它存在」的元信息，恢复时用种子重新生成。
 */

export type ChunkKind = "modified" | "pristine";

/** 片段编码：json = 未压缩文本；其余为压缩后的字节 */
export type ChunkEncoding = "json" | "json+deflate-raw" | "json+gzip";

/** 一个区块在 manifest 里的描述（不含数据本体） */
export interface ChunkDescriptor {
  /** 稳定区块 id：与世界坐标一一对应，与遍历顺序、revision 无关 */
  chunkId: string;
  kind: ChunkKind;
  /** 该区块数据格式版本；单区块结构变化时 +1 */
  chunkVersion: number;
  /** 产出该区块的 provider id，便于诊断「哪块模块写坏了」 */
  providerId: string;
  /** pristine 区块没有片段，encoding 记为 json、长度为 0、校验和为空串 */
  encoding: ChunkEncoding;
  /** 未压缩 JSON 文本的 UTF-8 字节数 */
  rawByteLength: number;
  /** 实际落盘字节数（压缩后） */
  storedByteLength: number;
  /** 落盘字节的校验和；pristine 为空串 */
  checksum: string;
  /** 未压缩 JSON 文本的校验和；pristine 为空串。用于发现解压/编码不一致 */
  rawChecksum: string;
}

/**
 * 一份 chunk set = 某个 revision 下所有区块的完整描述。
 *
 * manifest 是「发布凭据」：片段可以先写、写到一半崩掉也无所谓，
 * 因为只有 manifest 落盘（且指针指向它）之后这一代快照才对外可见。
 */
export interface ChunkSetManifest {
  /** 稳定 id：默认 runId#c<revision> */
  chunkSetId: string;
  runId: string;
  revision: number;
  simulationTick: number;
  providerId: string;
  providerVersion: number;
  /** pristine 区块重新生成依赖它：生成器变了就不能用旧种子重建，必须整体重存 */
  worldGeneratorVersion: string;
  createdAt: string;
  /** 按 chunkId 升序排列，保证 checksum 与哈希稳定 */
  chunks: ChunkDescriptor[];
  chunkCount: number;
  modifiedCount: number;
  pristineCount: number;
  /** 全部区块未压缩体积之和 */
  rawBytes: number;
  /** 实际落盘体积之和 */
  storedBytes: number;
  /**
   * 恢复完成后的运行时状态摘要。
   * 只校验分片校验和是不够的：分片都对、拼装顺序/应用逻辑错了，世界仍然是错的。
   * 恢复后重算 digest 与这里比对，才能真正保证「恢复后模拟状态一致」。
   */
  stateDigest: string;
  /** manifest 自身的校验和（对除本字段外的稳定序列化求 FNV-1a 64） */
  checksum: string;
}

/** 落盘的单个片段 */
export interface StoredChunkFragment {
  /** 存储主键 "setId#chunkId" */
  key: string;
  chunkSetId: string;
  chunkId: string;
  encoding: ChunkEncoding;
  /** 落盘字节的校验和，读取时先比对再解码 */
  checksum: string;
  bytes: Uint8Array;
}

/** 某个 run 当前/上一份 chunk set 的指针（与信封存档的指针相互独立） */
export interface ChunkSetPointer {
  runId: string;
  currentSetId: string;
  /** 上一份完整有效的 set：当前 set 损坏时回退用 */
  previousSetId: string | null;
  currentRevision: number;
  updatedAt: string;
}

export type ChunkCommitFailureReason = "revision-conflict" | "quota-exceeded" | "write-failed";

export type ChunkCommitResult =
  | { ok: true }
  | { ok: false; reason: ChunkCommitFailureReason; message?: string; actualRevision?: number | null };

export interface CommitChunkSetInput {
  manifest: ChunkSetManifest;
  fragments: readonly StoredChunkFragment[];
  pointer: ChunkSetPointer;
  /**
   * 期望的旧 revision（乐观并发）：
   * null = 该 run 还没有任何 chunk set；数字 = 我读到的是这个版本。
   */
  expectedRevision: number | null;
  /**
   * 提交成功后再尽力删除的旧 set id（保留上一份完整快照用）。
   * 删不掉也不影响正确性：孤儿数据由 pruneChunks 兜底回收。
   */
  evictSetIds?: readonly string[];
}

/** 存储占用估算；用于写入前的空间预检 */
export interface ChunkStorageEstimate {
  usageBytes?: number;
  quotaBytes?: number;
}

/**
 * 分片存储契约。
 *
 * 实现方必须保证 commitChunkSet 的原子性：片段、manifest、指针要么一起可见，
 * 要么全都不可见。仅写了一半片段的 set 不允许被任何读取接口看到。
 */
export interface ChunkStorageAdapter {
  readonly kind: string;
  readChunkPointer(runId: string): Promise<ChunkSetPointer | null>;
  listChunkPointers(): Promise<ChunkSetPointer[]>;
  readManifest(chunkSetId: string): Promise<ChunkSetManifest | null>;
  readFragment(chunkSetId: string, chunkId: string): Promise<StoredChunkFragment | null>;
  commitChunkSet(input: CommitChunkSetInput): Promise<ChunkCommitResult>;
  deleteChunkSet(chunkSetId: string): Promise<void>;
  deleteRunChunks(runId: string): Promise<void>;
  /** 回收不可见/无引用的片段（未发布的 set、被淘汰后残留的 set），返回清理统计 */
  pruneChunks(keepSetIds?: readonly string[]): Promise<{ sets: number; fragments: number }>;
  /** 可选：查询配额与占用，用于写入前预检 */
  estimateUsage?(): Promise<ChunkStorageEstimate | null>;
}
