import type { ComponentSnapshot } from "../envelope";
import type { RestoreContext, SnapshotContext, SnapshotProvider } from "../snapshot";
import type { ChunkSetManifest } from "./types";
import type { ChunkedSaveService } from "./service";
import type { ChunkedSnapshotProvider } from "./provider";

/**
 * 分片快照与信封存档的接缝。
 *
 * 为什么要接缝而不是把区块数据塞进 envelope：
 * envelope 是「小而全的索引」，存档列表、revision 比对、云端提交都靠它，
 * 一旦把几十 MB 的区块数据塞进去，列表查询、校验、上传全会跟着变慢。
 * 所以让 envelope 里的 world 组件只保存一个**引用**（ChunkSetRef），
 * 真正的区块数据走分片存储。
 *
 * 保存顺序（必须遵守，否则会出现「信封指向不存在的 set」）：
 * 1. chunkedSave.save() 先把区块写好并发布 chunk set；
 * 2. bridge.attach(runId, manifest) 把引用登记到内存；
 * 3. saveManager.saveNow() 采集 envelope，此时 world 组件读到的是上一步登记的引用。
 * 若第 3 步失败，第 1 步写入的 set 会成为 current，上一份仍在 previous，
 * 而旧 envelope 引用的 set 依旧可读 —— 不会出现「引用悬空」。
 */

export interface ChunkSetRef {
  /** 指向 chunk set；恢复时按它精确读取，而不是「读当前」 */
  chunkSetId: string;
  chunkCount: number;
  modifiedCount: number;
  rawBytes: number;
  storedBytes: number;
  /** 与 manifest 一致的运行时状态摘要，用于恢复后快速比对 */
  stateDigest: string;
  providerVersion: number;
  worldGeneratorVersion: string;
}

export function chunkSetRefOfManifest(manifest: ChunkSetManifest): ChunkSetRef {
  return {
    chunkSetId: manifest.chunkSetId,
    chunkCount: manifest.chunkCount,
    modifiedCount: manifest.modifiedCount,
    rawBytes: manifest.rawBytes,
    storedBytes: manifest.storedBytes,
    stateDigest: manifest.stateDigest,
    providerVersion: manifest.providerVersion,
    worldGeneratorVersion: manifest.worldGeneratorVersion,
  };
}

export function isChunkSetRef(value: unknown): value is ChunkSetRef {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ChunkSetRef>;
  return (
    typeof candidate.chunkSetId === "string" &&
    candidate.chunkSetId !== "" &&
    typeof candidate.chunkCount === "number" &&
    typeof candidate.modifiedCount === "number" &&
    typeof candidate.stateDigest === "string"
  );
}

export class ChunkRefMissingError extends Error {
  constructor(runId: string) {
    super(
      "run " + runId + " 没有可用的 chunk set 引用：请先调用 ChunkedSaveService.save() 再保存信封存档",
    );
    this.name = "ChunkRefMissingError";
  }
}

export class ChunkRestoreFailedError extends Error {
  readonly report: unknown;
  constructor(message: string, report: unknown) {
    super(message);
    this.name = "ChunkRestoreFailedError";
    this.report = report;
  }
}

/**
 * 把分片世界接入信封存档：envelope 只存 ChunkSetRef，恢复时展开成真实区块。
 */
export class ChunkedWorldBridge {
  readonly #service: ChunkedSaveService;
  readonly #provider: ChunkedSnapshotProvider;
  readonly #worldGeneratorVersion: string;
  readonly #refs = new Map<string, ChunkSetRef>();
  readonly provider: SnapshotProvider<ChunkSetRef>;

  constructor(options: {
    service: ChunkedSaveService;
    provider: ChunkedSnapshotProvider;
    worldGeneratorVersion: string;
    /** envelope 里的组件 id，默认 "world" */
    id?: string;
    /** 组件数据版本，默认 1 */
    version?: number;
    required?: boolean;
  }) {
    this.#service = options.service;
    this.#provider = options.provider;
    this.#worldGeneratorVersion = options.worldGeneratorVersion;

    const self = this;
    this.provider = {
      id: options.id ?? "world",
      version: options.version ?? 1,
      required: options.required ?? true,
      capture(context: SnapshotContext): ChunkSetRef {
        const ref = self.#refs.get(context.runId);
        if (!ref) throw new ChunkRefMissingError(context.runId);
        return ref;
      },
      async restore(snapshot: ComponentSnapshot<ChunkSetRef>, context: RestoreContext): Promise<void> {
        const ref = snapshot.data;
        if (!isChunkSetRef(ref)) throw new ChunkRestoreFailedError("world 组件的 chunk 引用格式非法", ref);
        const outcome = await self.#service.restore({
          runId: context.runId,
          provider: self.#provider,
          chunkSetId: ref.chunkSetId,
          // 走信封恢复就是正式恢复：任何区块缺口都必须失败，绝不能拿半份世界继续玩
          requireComplete: true,
          worldGeneratorVersion: self.#worldGeneratorVersion,
        });
        if (!outcome.ok) {
          throw new ChunkRestoreFailedError(
            "分片快照恢复失败（" + outcome.report.code + "）：" + outcome.report.message,
            outcome.report,
          );
        }
        if (!outcome.complete) {
          throw new ChunkRestoreFailedError(
            "分片快照只恢复了部分区块，拒绝当作完整存档（缺口 " + String(outcome.issues.length) + " 项）",
            outcome.issues,
          );
        }
      },
    };
  }

  /** 保存流程第 2 步：登记本次要写进 envelope 的引用 */
  attach(runId: string, manifest: ChunkSetManifest): ChunkSetRef {
    const ref = chunkSetRefOfManifest(manifest);
    this.#refs.set(runId, ref);
    return ref;
  }

  /** 读取当前登记的引用（诊断/UI 用） */
  peek(runId: string): ChunkSetRef | undefined {
    return this.#refs.get(runId);
  }

  clear(runId: string): void {
    this.#refs.delete(runId);
  }
}
