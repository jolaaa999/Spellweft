/**
 * IndexedDB 的库名、版本与表名。
 *
 * 单独抽一个模块，是因为存档信封与 chunk 分片必须落在**同一个数据库**里：
 * 将来要把「信封 + 分片 + 指针」放进同一个事务做跨实体原子提交时，
 * 只有同库同事务才能保证这一点。两个适配器共用这里的一份 schema 定义。
 */

export const DEFAULT_DATABASE_NAME = "spellweft-saves";

/**
 * v1：records / pointers / meta（信封存档）
 * v2：新增 chunks / chunksets / chunkpointers（大型世界的分片快照）
 * v3：新增 chunk-scratch（会话内区块暂存：逐出时的「受保护待写区」）
 *
 * 升级时 onupgradeneeded 只会补建缺失的表，老数据原样保留。
 * 加到 v3 而不是另开数据库，是因为暂存与正式存档必须能被同一段代码巡检
 * （「哪些是已发布、哪些是可回收的孤儿」这件事必须在一个库里看得清楚）。
 */
export const DEFAULT_DATABASE_VERSION = 3;

export const STORE_RECORDS = "records";
export const STORE_POINTERS = "pointers";
export const STORE_META = "meta";
/** 单个 chunk 片段：主键 "setId#chunkId" → StoredChunkFragment（含压缩后字节） */
export const STORE_CHUNKS = "chunks";
/** chunk set 的 manifest：主键 setId → ChunkSetManifest */
export const STORE_CHUNK_SETS = "chunksets";
/** 某个 run 当前/上一份 chunk set：主键 runId → ChunkSetPointer */
export const STORE_CHUNK_POINTERS = "chunkpointers";
/**
 * 会话内区块暂存：主键 "runId|layer:chunkX:chunkZ" → ScratchChunkRecord。
 *
 * 它不是正式存档：正式存档只认信封 + manifest + 指针。这里存的是「逐出时已经确认
 * 落盘、但还没被任何一次正式发布覆盖」的区块副本，用于同一会话内快速恢复，
 * 以及异常关闭后的巡检线索（绝不能拿它冒充「最近一次完整存档」）。
 */
export const STORE_CHUNK_SCRATCH = "chunk-scratch";

/** 元信息库里存放「当前冒险」的 runId */
export const ACTIVE_RUN_KEY = "activeRunId";

export const SAVE_DATABASE_STORES: readonly string[] = [
  STORE_RECORDS,
  STORE_POINTERS,
  STORE_META,
  STORE_CHUNKS,
  STORE_CHUNK_SETS,
  STORE_CHUNK_POINTERS,
  STORE_CHUNK_SCRATCH,
];

/**
 * 建表（必须在 onupgradeneeded 里调用，且必须幂等）。
 * 主键一律走外部键（out-of-line）：key 的语义由 codec / chunks 模块决定，
 * 不让 IDB 的 keyPath 规则参与，避免将来改 key 结构时被迫做 schema 升级。
 */
export function ensureSaveStores(db: IDBDatabase): void {
  for (const store of SAVE_DATABASE_STORES) {
    if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
  }
}
