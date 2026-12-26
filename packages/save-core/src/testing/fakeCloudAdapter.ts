import { checksumPayload } from "../integrity";
import type {
  CloudDeleteRequest,
  CloudDeleteResult,
  CloudPullResult,
  CloudPushAcceptance,
  CloudPushRequest,
  CloudPushResult,
  CloudSaveAdapter,
  CloudSaveRecord,
  CloudSaveSummary,
} from "../cloud/types";

export interface FakeCloudAdapterOptions {
  /** 模拟服务端回显被中间层篡改（用于测试上传确认校验） */
  corruptAcceptanceChecksum?: boolean;
  /** 模拟服务端不回显 revision 前进（幂等重放场景） */
  ignoreRevisionBump?: boolean;
  now?: () => Date;
  /** 模拟断网 */
  offline?: boolean;
}

/**
 * 内存版云存档适配器。
 *
 * 它的价值在于把「服务端语义」写死成可测的参照实现：
 * revision 单调递增、baseRevision 不匹配即 conflict、写入后回显 checksum。
 * 未来的真实 HTTP 适配器应当能通过同一批契约测试。
 */
export class FakeCloudAdapter implements CloudSaveAdapter {
  readonly id = "fake-cloud";
  readonly #records = new Map<string, CloudSaveRecord>();
  readonly #options: FakeCloudAdapterOptions;
  #revisionSeq = 0;
  #pushCount = 0;

  constructor(options: FakeCloudAdapterOptions = {}) {
    this.#options = options;
  }

  get pushCount(): number {
    return this.#pushCount;
  }

  setOffline(offline: boolean): void {
    this.#options.offline = offline;
  }

  async pull(runId: string): Promise<CloudPullResult> {
    if (this.#options.offline) return { found: false };
    const record = this.#records.get(runId);
    return record ? { found: true, record: { ...record } } : { found: false };
  }

  async push(request: CloudPushRequest): Promise<CloudPushResult> {
    this.#pushCount += 1;
    if (this.#options.offline) {
      return { ok: false, reason: "network", message: "模拟断网" };
    }

    const existing = this.#records.get(request.runId);
    const actualRevision = existing ? existing.revision : null;
    if (actualRevision !== request.baseRevision) {
      return {
        ok: false,
        reason: "conflict",
        message: "baseRevision 不匹配",
        remote: existing
          ? { revision: existing.revision, updatedAt: existing.updatedAt, checksum: existing.checksum }
          : undefined,
      };
    }

    const revision = this.#options.ignoreRevisionBump ? (existing?.revision ?? 0) : this.#nextRevision();
    const updatedAt = (this.#options.now ?? (() => new Date()))().toISOString();
    // 服务端「原样保存」payload：任何重编码都会让 checksum 失效，这里连 trim 都不做
    const checksum = this.#options.corruptAcceptanceChecksum
      ? checksumPayload(request.payload.payload + " ")
      : request.payload.checksum;

    const record: CloudSaveRecord = {
      runId: request.runId,
      revision,
      updatedAt,
      algorithm: request.payload.algorithm,
      checksum: request.payload.checksum,
      payload: request.payload.payload,
    };
    this.#records.set(request.runId, record);

    const acceptance: CloudPushAcceptance = { revision, updatedAt, checksum };
    return { ok: true, acceptance };
  }

  async remove(request: CloudDeleteRequest): Promise<CloudDeleteResult> {
    const existing = this.#records.get(request.runId);
    if (!existing) return { ok: false, reason: "not-found" };
    if (existing.revision !== request.baseRevision) return { ok: false, reason: "conflict" };
    this.#records.delete(request.runId);
    return { ok: true, deletedRevision: existing.revision };
  }

  async list(): Promise<CloudSaveSummary[]> {
    return Array.from(this.#records.values()).map((record) => ({
      runId: record.runId,
      revision: record.revision,
      updatedAt: record.updatedAt,
      checksum: record.checksum,
      sizeBytes: record.payload.length,
    }));
  }

  /** 测试辅助：直接读一条记录（绕过 pull 的 online 检查） */
  peek(runId: string): CloudSaveRecord | null {
    const record = this.#records.get(runId);
    return record ? { ...record } : null;
  }

  /** 测试辅助：外部设备写入一份记录，制造 revision 冲突 */
  putRemoteRecord(record: CloudSaveRecord): void {
    this.#records.set(record.runId, { ...record });
    this.#revisionSeq = Math.max(this.#revisionSeq, record.revision);
  }

  #nextRevision(): number {
    this.#revisionSeq += 1;
    return this.#revisionSeq;
  }
}
