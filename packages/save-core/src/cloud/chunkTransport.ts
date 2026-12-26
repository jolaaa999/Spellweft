import type { ChunkEncoding, ChunkSetManifest, StoredChunkFragment } from "../chunks/types";

/**
 * 云端分块同步契约（预留）。
 *
 * 本轮不接真实后端，只把契约与校验逻辑定死，理由：
 * 大型世界的上传必然是「分片 + 增量 + 可恢复」的，
 * 如果等后端就绪再定契约，客户端一定会被迫做全量重传。
 *
 * 三条不可妥协的要求：
 * 1. 分片按**内容校验和**寻址：同一个区块重复上传应被服务端去重，
 *    客户端只需要上传「服务端没有的 checksum」，因此可以增量/断点续传；
 * 2. set 的发布必须是**原子提交**：先传所有分片，最后提交 manifest；
 *    提交前这些分片对别的设备不可见；
 * 3. 提交回执必须回显 manifest checksum 且 revision 必须前进 ——
 *    否则「上传成功」只是客户端的一厢情愿（与信封存档的 ack 校验同一原则）。
 */

export interface ChunkTransportItem {
  chunkId: string;
  encoding: ChunkEncoding;
  /** 落盘（压缩后）字节的校验和，同时充当服务端去重键 */
  checksum: string;
  rawChecksum: string;
  bytes: Uint8Array;
}

export interface CloudChunkSetAck {
  setId: string;
  /** 服务端记录的 revision；必须比提交前的更新 */
  revision: number;
  /** 服务端回显的 manifest checksum；与本地不一致说明内容在传输中被改动 */
  manifestChecksum: string;
  storedChunkIds: string[];
  storedBytes: number;
}

export type ChunkTransportFailureReason =
  | "offline"
  | "quota-exceeded"
  | "conflict"
  | "rejected"
  | "server-error";

export type ChunkTransportResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: ChunkTransportFailureReason; message?: string };

export interface CloudChunkTransportCapabilities {
  /** 单个分片的大小上限（字节）；超过时要客户端再切分 */
  maxChunkBytes?: number;
  /** 是否支持断点续传（分片级别重试） */
  supportsResumableUpload?: boolean;
  /** 是否支持增量上传（服务端能告知已有 checksum） */
  supportsIncremental?: boolean;
}

export interface CloudChunkTransport {
  readonly kind: string;
  describe(): CloudChunkTransportCapabilities;
  /** setId 下服务端已存在的分片：chunkId → checksum */
  listChunkChecksums(setId: string): Promise<ChunkTransportResult<Record<string, string>>>;
  putChunk(setId: string, item: ChunkTransportItem): Promise<ChunkTransportResult<{ checksum: string }>>;
  getChunk(setId: string, chunkId: string): Promise<ChunkTransportResult<ChunkTransportItem>>;
  getManifest(setId: string): Promise<ChunkTransportResult<ChunkSetManifest>>;
  /** 原子发布整个 set；提交前分片不可见 */
  commitSet(
    setId: string,
    manifest: ChunkSetManifest,
    expectedRevision: number | null,
  ): Promise<ChunkTransportResult<CloudChunkSetAck>>;
  deleteSet(setId: string): Promise<ChunkTransportResult<void>>;
}

/** 上传回执校验：与信封存档的 verifyPushAcceptance 同一套原则 */
export function verifyChunkSetAck(
  manifest: ChunkSetManifest,
  ack: CloudChunkSetAck,
  previousRevision: number | null,
): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (ack.setId !== manifest.chunkSetId) {
    issues.push("回执的 setId 与提交的不一致：" + ack.setId + " ≠ " + manifest.chunkSetId);
  }
  if (ack.manifestChecksum !== manifest.checksum) {
    issues.push("服务端回显的 manifest checksum 不一致（内容可能被截断或改写）");
  }
  const expectedMinimum = (previousRevision ?? 0) + 1;
  if (!Number.isInteger(ack.revision) || ack.revision < expectedMinimum) {
    issues.push("服务端 revision 没有前进：" + String(ack.revision) + " < " + String(expectedMinimum));
  }
  const missing = manifest.chunks
    .filter((chunk) => chunk.kind === "modified" && !ack.storedChunkIds.includes(chunk.chunkId))
    .map((chunk) => chunk.chunkId);
  if (missing.length > 0) {
    issues.push("回执缺少已上传的分片：" + missing.slice(0, 5).join(",") + (missing.length > 5 ? " 等" : ""));
  }
  return { ok: issues.length === 0, issues };
}

export type ChunkPushFailureCode =
  | "offline"
  | "quota-exceeded"
  | "conflict"
  | "rejected"
  | "server-error"
  | "ack-invalid"
  | "chunk-too-large";

export type ChunkPushOutcome =
  | {
      ok: true;
      setId: string;
      uploadedChunks: number;
      skippedChunks: number;
      storedBytes: number;
      ack: CloudChunkSetAck;
    }
  | { ok: false; code: ChunkPushFailureCode; message: string; issues?: string[] };

export interface ChunkedCloudSyncOptions {
  transport: CloudChunkTransport;
  /** set 提交前的 revision 来源（本地已知的服务端版本）；null = 首次上传 */
  previousRevision?: number | null;
}

/**
 * 分块同步门面：只负责「增量上传 + 原子提交 + 回执校验」。
 *
 * 之所以单独抽出来：真正的云端接入还没做，
 * 但客户端最容易被写错的就是「上传循环早早返回成功」——
 * 这里把失败路径全部显式暴露，UI 才有可能如实告诉玩家「还没同步上」。
 */
export class ChunkedCloudSync {
  readonly #transport: CloudChunkTransport;
  readonly #previousRevision: number | null;

  constructor(options: ChunkedCloudSyncOptions) {
    this.#transport = options.transport;
    this.#previousRevision = options.previousRevision ?? null;
  }

  async push(input: {
    manifest: ChunkSetManifest;
    fragments: readonly StoredChunkFragment[];
  }): Promise<ChunkPushOutcome> {
    const { manifest, fragments } = input;
    const capabilities = this.#transport.describe();

    const existing = await this.#transport.listChunkChecksums(manifest.chunkSetId);
    if (!existing.ok) {
      return { ok: false, code: existing.reason, message: existing.message ?? "无法读取服务端已有分片" };
    }

    let uploadedChunks = 0;
    let skippedChunks = 0;

    for (const fragment of fragments) {
      const remoteChecksum = existing.value[fragment.chunkId];
      if (remoteChecksum === fragment.checksum) {
        // 服务端已有同样内容：跳过上传（增量同步的核心）
        skippedChunks += 1;
        continue;
      }
      if (capabilities.maxChunkBytes !== undefined && fragment.bytes.byteLength > capabilities.maxChunkBytes) {
        return {
          ok: false,
          code: "chunk-too-large",
          message:
            "分片 " +
            fragment.chunkId +
            " 大小 " +
            String(fragment.bytes.byteLength) +
            " 超过服务端上限 " +
            String(capabilities.maxChunkBytes),
        };
      }
      const item: ChunkTransportItem = {
        chunkId: fragment.chunkId,
        encoding: fragment.encoding,
        checksum: fragment.checksum,
        rawChecksum: manifest.chunks.find((chunk) => chunk.chunkId === fragment.chunkId)?.rawChecksum ?? "",
        bytes: fragment.bytes,
      };
      const put = await this.#transport.putChunk(manifest.chunkSetId, item);
      if (!put.ok) {
        return {
          ok: false,
          code: put.reason,
          message: "分片 " + fragment.chunkId + " 上传失败：" + (put.message ?? ""),
        };
      }
      if (put.value.checksum !== fragment.checksum) {
        return {
          ok: false,
          code: "ack-invalid",
          message: "分片 " + fragment.chunkId + " 上传后服务端回显的校验和不一致",
        };
      }
      uploadedChunks += 1;
    }

    const committed = await this.#transport.commitSet(manifest.chunkSetId, manifest, this.#previousRevision);
    if (!committed.ok) {
      return { ok: false, code: committed.reason, message: committed.message ?? "set 提交失败" };
    }

    const verification = verifyChunkSetAck(manifest, committed.value, this.#previousRevision);
    if (!verification.ok) {
      // 回执不可信时绝不能报成功：宁可让玩家重试，也不能显示「已同步」
      return {
        ok: false,
        code: "ack-invalid",
        message: "服务端回执校验失败，上传状态未知",
        issues: verification.issues,
      };
    }

    return {
      ok: true,
      setId: manifest.chunkSetId,
      uploadedChunks,
      skippedChunks,
      storedBytes: committed.value.storedBytes,
      ack: committed.value,
    };
  }
}
