import { checksumBytes } from "../integrity";
import type { ChunkSetManifest } from "../chunks/types";
import type {
  ChunkTransportItem,
  ChunkTransportResult,
  CloudChunkSetAck,
  CloudChunkTransport,
  CloudChunkTransportCapabilities,
} from "../cloud/chunkTransport";

/**
 * 内存版云分块传输：只用于测试契约与失败路径。
 *
 * 能模拟的坏情况与真实后端一致：离线、服务端拒绝、回执校验和被改写、
 * revision 不前进（提交其实没生效）、分片上限。
 */
export class FakeChunkTransport implements CloudChunkTransport {
  readonly kind = "fake";
  offline = false;
  /** 分片写入直接失败 */
  failChunkIds = new Set<string>();
  /** 提交时把回执里的 checksum 改掉（模拟服务端内容被改写） */
  corruptAckChecksum = false;
  /** 提交成功但 revision 不前进（模拟「回执说成功其实没生效」） */
  freezeRevision = false;
  maxChunkBytes: number | undefined;

  readonly #chunks = new Map<string, Map<string, ChunkTransportItem>>();
  readonly #manifests = new Map<string, ChunkSetManifest>();
  readonly #revisions = new Map<string, number>();
  /** 记录 putChunk 被调用的 chunkId 顺序，用于断言「增量上传只传了缺的」 */
  readonly uploadedLog: string[] = [];

  describe(): CloudChunkTransportCapabilities {
    return {
      maxChunkBytes: this.maxChunkBytes,
      supportsIncremental: true,
      supportsResumableUpload: true,
    };
  }

  async listChunkChecksums(setId: string): Promise<ChunkTransportResult<Record<string, string>>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };
    const stored = this.#chunks.get(setId) ?? new Map<string, ChunkTransportItem>();
    const result: Record<string, string> = {};
    for (const [chunkId, item] of stored) result[chunkId] = item.checksum;
    return { ok: true, value: result };
  }

  async putChunk(setId: string, item: ChunkTransportItem): Promise<ChunkTransportResult<{ checksum: string }>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };
    if (this.failChunkIds.has(item.chunkId)) {
      return { ok: false, reason: "server-error", message: "模拟分片写入失败" };
    }
    if (this.maxChunkBytes !== undefined && item.bytes.byteLength > this.maxChunkBytes) {
      return { ok: false, reason: "rejected", message: "分片过大" };
    }
    const set = this.#chunks.get(setId) ?? new Map<string, ChunkTransportItem>();
    // 服务端会自己算一遍校验和：与客户端不一致就说明传输有问题
    const checksum = checksumBytes(item.bytes);
    set.set(item.chunkId, { ...item, checksum: checksum ?? item.checksum });
    this.#chunks.set(setId, set);
    this.uploadedLog.push(item.chunkId);
    return { ok: true, value: { checksum } };
  }

  async getChunk(setId: string, chunkId: string): Promise<ChunkTransportResult<ChunkTransportItem>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };
    const item = this.#chunks.get(setId)?.get(chunkId);
    if (!item) return { ok: false, reason: "rejected", message: "分片不存在" };
    return { ok: true, value: item };
  }

  async getManifest(setId: string): Promise<ChunkTransportResult<ChunkSetManifest>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };
    const manifest = this.#manifests.get(setId);
    if (!manifest) return { ok: false, reason: "rejected", message: "set 不存在" };
    return { ok: true, value: manifest };
  }

  async commitSet(
    setId: string,
    manifest: ChunkSetManifest,
    expectedRevision: number | null,
  ): Promise<ChunkTransportResult<CloudChunkSetAck>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };

    const currentRevision = this.#revisions.get(setId) ?? null;
    if (currentRevision !== expectedRevision) {
      return { ok: false, reason: "conflict", message: "服务端 revision 已变化" };
    }

    this.#manifests.set(setId, manifest);
    const revision = this.freezeRevision ? (currentRevision ?? 0) : (currentRevision ?? 0) + 1;
    this.#revisions.set(setId, revision);

    const storedChunkIds = Array.from(this.#chunks.get(setId)?.keys() ?? []);
    let storedBytes = 0;
    for (const item of this.#chunks.get(setId)?.values() ?? []) storedBytes += item.bytes.byteLength;

    return {
      ok: true,
      value: {
        setId,
        revision,
        manifestChecksum: this.corruptAckChecksum ? "deadbeefdeadbeef" : manifest.checksum,
        storedChunkIds,
        storedBytes,
      },
    };
  }

  async deleteSet(setId: string): Promise<ChunkTransportResult<void>> {
    if (this.offline) return { ok: false, reason: "offline", message: "离线" };
    this.#chunks.delete(setId);
    this.#manifests.delete(setId);
    this.#revisions.delete(setId);
    return { ok: true, value: undefined };
  }
}
