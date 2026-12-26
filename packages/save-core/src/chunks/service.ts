import { isValidRunId } from "../envelope";
import { checksumBytes, checksumPayload, stableStringify } from "../integrity";
import { codecForEncoding, selectCompressionCodec, type CompressionCodec } from "./compression";
import { chunkFragmentKeyOf, chunkSetIdOf, isValidChunkId } from "./ids";
import { finalizeManifest, sortDescriptors, verifyManifest } from "./manifest";
import type { ChunkContext, ChunkInfo, ChunkedSnapshotProvider } from "./provider";
import type {
  ChunkDescriptor,
  ChunkEncoding,
  ChunkSetManifest,
  ChunkSetPointer,
  ChunkStorageAdapter,
  StoredChunkFragment,
} from "./types";

const encoder = new TextEncoder();

/** 人类可读的字节数，失败信息里要给玩家/开发者看 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "?";
  if (bytes < 1024) return String(Math.round(bytes)) + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

// ---------------------------------------------------------------- 写入

export type ChunkSaveFailureCode =
  | "invalid-request"
  | "capture-failed"
  | "serialization-failed"
  | "compression-failed"
  | "no-chunks"
  | "quota-exceeded"
  | "revision-conflict"
  | "write-failed";

export interface ChunkSaveStats {
  chunkCount: number;
  modifiedCount: number;
  pristineCount: number;
  /** 实际落盘的片段数（= modifiedCount，pristine 不落数据） */
  fragmentCount: number;
  rawBytes: number;
  storedBytes: number;
  /** storedBytes / rawBytes；越小越省 */
  compressionRatio: number;
  savedBytes: number;
  encoding: ChunkEncoding;
  /**
   * 估算：如果把**所有**区块都当 modified 全量存一遍的未压缩体积。
   * 按已修改区块的平均体积外推，只用于给「分片省了多少」一个量级参考，不是精确值。
   */
  estimatedFullRawBytes: number;
  durationMs: number;
}

export type ChunkSaveOutcome =
  | { ok: true; manifest: ChunkSetManifest; stats: ChunkSaveStats }
  | { ok: false; code: ChunkSaveFailureCode; message: string; details?: unknown };

export interface ChunkSaveInput {
  runId: string;
  /** 保存时刻的模拟 Tick（用于诊断与回放，不参与一致性判断） */
  simulationTick: number;
  provider: ChunkedSnapshotProvider;
  worldGeneratorVersion: string;
  /** 覆盖压缩器；默认按环境能力挑最好的 */
  codec?: CompressionCodec;
  /** 覆盖 createdAt（导入外部存档用）；默认取当前时间 */
  createdAt?: string;
  /** 显式指定 setId（导入/迁移用）；默认 runId#c<新 revision> */
  chunkSetId?: string;
}

// ---------------------------------------------------------------- 恢复

export type ChunkRestoreIssueCode =
  | "missing-manifest"
  | "manifest-invalid"
  | "run-mismatch"
  | "generator-version-mismatch"
  | "provider-version-mismatch"
  | "missing-fragment"
  | "checksum-mismatch"
  | "raw-checksum-mismatch"
  | "decode-failed"
  | "restore-failed"
  | "regenerate-failed"
  | "state-mismatch";

export interface ChunkRestoreIssue {
  /** 出问题的区块 id；空字符串表示整个 set 级别的问题 */
  chunkId: string;
  code: ChunkRestoreIssueCode;
  message: string;
  /** 阻断性问题：requireComplete（正式进游戏）下只要有一条就整体失败 */
  blocking: boolean;
}

export type ChunkRecoveryCode =
  | "invalid-request"
  | "not-found"
  | "no-valid-set"
  | "incomplete"
  | "state-mismatch";

export interface ChunkRecoveryReport {
  code: ChunkRecoveryCode;
  message: string;
  runId: string;
  attemptedSetIds: string[];
  issues: ChunkRestoreIssue[];
}

export type ChunkRestoreOutcome =
  | {
      ok: true;
      manifest: ChunkSetManifest;
      /** 是否真的把世界写回运行时（目前总是 true，留给将来「只校验不应用」） */
      applied: true;
      /**
       * 是否完整恢复。只有 complete === true 才能当作「可继续游玩的完整存档」；
       * best-effort 下允许 complete === false，调用方必须自己决定要不要接受。
       */
      complete: boolean;
      fellBackToPrevious: boolean;
      restoredChunks: number;
      regeneratedChunks: number;
      issues: ChunkRestoreIssue[];
    }
  | { ok: false; report: ChunkRecoveryReport };

export interface ChunkRestoreInput {
  runId: string;
  provider: ChunkedSnapshotProvider;
  /**
   * 正式进入游戏必须为 true：
   * 缺任何一个区块、任何一个校验和不对、恢复后状态摘要不一致，都直接失败。
   */
  requireComplete?: boolean;
  /** 精确恢复某一份 set（信封里存了 setId 时走这条路） */
  chunkSetId?: string;
  /** 当前记录不可用时是否回退到上一份完整 set；默认 true */
  allowFallback?: boolean;
  /** 传入当前世界生成器版本：与 manifest 记录的不一致时拒绝恢复（pristine 区块会重建成错误的地形） */
  worldGeneratorVersion?: string;
}

// ---------------------------------------------------------------- 服务

export interface ChunkedSaveServiceOptions {
  storage: ChunkStorageAdapter;
  /** 默认压缩器；不传则按环境能力挑（deflate-raw > gzip > 不压缩） */
  codec?: CompressionCodec;
  now?: () => Date;
  /**
   * 写入前的空间预检阈值：预计占用超过 quota * ratio 就直接失败。
   * 默认 0.9：留 10% 余量，避免把存储写满导致其他系统（浏览器缓存、其他存档）连带失败。
   */
  quotaSafetyRatio?: number;
}

interface ApplyResult {
  issues: ChunkRestoreIssue[];
  restoredChunks: number;
  regeneratedChunks: number;
}

/**
 * 分片存档服务：把「大世界」拆成独立区块片段写入/读取。
 *
 * 关键保证（与信封存档一致的语义）：
 * 1. 原子可见性：片段先写，manifest + 指针在一个事务里发布。
 *    写一半崩掉时，未发布的片段对外完全不可见 —— 不存在「半完成快照」。
 * 2. 保留上一份完整快照：指针同时记 current/previous，当前损坏时回退。
 * 3. 空间不足明确失败：不写、不发布、不吞错，旧快照原样可用。
 * 4. 恢复后一致性：manifest 里存 stateDigest，恢复后重算比对，不一致就判失败。
 */
export class ChunkedSaveService {
  readonly #storage: ChunkStorageAdapter;
  readonly #codec: CompressionCodec | undefined;
  readonly #now: () => Date;
  readonly #quotaSafetyRatio: number;

  constructor(options: ChunkedSaveServiceOptions) {
    this.#storage = options.storage;
    this.#codec = options.codec;
    this.#now = options.now ?? (() => new Date());
    this.#quotaSafetyRatio = options.quotaSafetyRatio ?? 0.9;
  }

  get storage(): ChunkStorageAdapter {
    return this.#storage;
  }

  /**
   * 写入一份新的 chunk set。
   *
   * 顺序刻意是「先采集全部数据、再一次性提交」：
   * 采集阶段任何失败（序列化、压缩）都不会留下任何落盘痕迹。
   */
  async save(input: ChunkSaveInput): Promise<ChunkSaveOutcome> {
    const started = Date.now();
    const invalid = this.#validateSaveInput(input);
    if (invalid) return invalid;

    const context: ChunkContext = {
      runId: input.runId,
      simulationTick: input.simulationTick,
      worldGeneratorVersion: input.worldGeneratorVersion,
      warnings: [],
    };

    let enumerated: readonly ChunkInfo[];
    try {
      enumerated = await input.provider.enumerateChunks(context);
    } catch (error) {
      return { ok: false, code: "capture-failed", message: "枚举区块失败：" + messageOf(error) };
    }
    const checked = this.#validateChunks(enumerated, input.provider.id);
    if (!checked.ok) return { ok: false, code: "invalid-request", message: checked.message };
    const chunks = checked.chunks;
    if (chunks.length === 0) {
      return { ok: false, code: "no-chunks", message: "世界枚举不到任何区块，拒绝写入空快照" };
    }

    const codec = selectCompressionCodec(input.codec ?? this.#codec);
    const pointer = await this.#storage.readChunkPointer(input.runId);
    const revision = (pointer?.currentRevision ?? 0) + 1;
    const chunkSetId = input.chunkSetId ?? chunkSetIdOf(input.runId, revision);

    const fragments: StoredChunkFragment[] = [];
    const descriptors: ChunkDescriptor[] = [];
    let rawBytes = 0;
    let storedBytes = 0;

    for (const chunk of chunks) {
      if (chunk.kind === "pristine") {
        // 未修改区块只登记元信息：恢复时靠种子重新生成，一个字节都不落盘
        descriptors.push({
          chunkId: chunk.chunkId,
          kind: "pristine",
          chunkVersion: chunk.chunkVersion,
          providerId: input.provider.id,
          encoding: "json",
          rawByteLength: 0,
          storedByteLength: 0,
          checksum: "",
          rawChecksum: "",
        });
        continue;
      }

      let data: unknown;
      try {
        data = await input.provider.captureChunk(chunk.chunkId, context);
      } catch (error) {
        return {
          ok: false,
          code: "capture-failed",
          message: "区块 " + chunk.chunkId + " 采集失败：" + messageOf(error),
        };
      }

      let text: string;
      try {
        // 稳定序列化：同一个快照任何时候序列化都必须得到同样的字节，
        // 否则 checksum 会随机不匹配，把好档判成坏档
        text = stableStringify(data);
      } catch (error) {
        return {
          ok: false,
          code: "serialization-failed",
          message: "区块 " + chunk.chunkId + " 无法序列化：" + messageOf(error),
        };
      }

      let bytes: Uint8Array;
      try {
        bytes = await codec.compress(text);
      } catch (error) {
        return {
          ok: false,
          code: "compression-failed",
          message: "区块 " + chunk.chunkId + " 压缩失败：" + messageOf(error),
        };
      }

      const rawByteLength = encoder.encode(text).byteLength;
      const fragment: StoredChunkFragment = {
        key: chunkFragmentKeyOf(chunkSetId, chunk.chunkId),
        chunkSetId,
        chunkId: chunk.chunkId,
        encoding: codec.encoding,
        checksum: checksumBytes(bytes),
        bytes,
      };
      fragments.push(fragment);
      descriptors.push({
        chunkId: chunk.chunkId,
        kind: "modified",
        chunkVersion: chunk.chunkVersion,
        providerId: input.provider.id,
        encoding: codec.encoding,
        rawByteLength,
        storedByteLength: bytes.byteLength,
        checksum: fragment.checksum,
        rawChecksum: checksumPayload(text),
      });
      rawBytes += rawByteLength;
      storedBytes += bytes.byteLength;
    }

    let stateDigest: string;
    try {
      stateDigest = input.provider.digest(context);
    } catch (error) {
      return { ok: false, code: "capture-failed", message: "计算世界状态摘要失败：" + messageOf(error) };
    }

    // 空间预检：宁可提前失败，也不要在写入中途把别人的存档空间挤爆
    const preflight = await this.#preflightQuota(storedBytes);
    if (preflight) return preflight;

    const createdAt = input.createdAt ?? this.#now().toISOString();
    const sortedDescriptors = sortDescriptors(descriptors);
    const manifest = finalizeManifest({
      chunkSetId,
      runId: input.runId,
      revision,
      simulationTick: input.simulationTick,
      providerId: input.provider.id,
      providerVersion: input.provider.version,
      worldGeneratorVersion: input.worldGeneratorVersion,
      createdAt,
      chunks: sortedDescriptors,
      chunkCount: sortedDescriptors.length,
      modifiedCount: fragments.length,
      pristineCount: sortedDescriptors.length - fragments.length,
      rawBytes,
      storedBytes,
      stateDigest,
    });

    const nextPointer: ChunkSetPointer = {
      runId: input.runId,
      currentSetId: chunkSetId,
      previousSetId: pointer?.currentSetId ?? null,
      currentRevision: revision,
      updatedAt: createdAt,
    };

    const commit = await this.#storage.commitChunkSet({
      manifest,
      fragments,
      pointer: nextPointer,
      // 乐观并发：别的标签页抢先写过就整笔失败，不覆盖
      expectedRevision: pointer?.currentRevision ?? null,
      evictSetIds: pointer?.previousSetId ? [pointer.previousSetId] : [],
    });
    if (!commit.ok) {
      const code: ChunkSaveFailureCode =
        commit.reason === "revision-conflict"
          ? "revision-conflict"
          : commit.reason === "quota-exceeded"
            ? "quota-exceeded"
            : "write-failed";
      return {
        ok: false,
        code,
        message: commit.message ?? "分片快照提交失败",
        details: commit,
      };
    }

    const modifiedCount = fragments.length;
    return {
      ok: true,
      manifest,
      stats: {
        chunkCount: sortedDescriptors.length,
        modifiedCount,
        pristineCount: sortedDescriptors.length - modifiedCount,
        fragmentCount: fragments.length,
        rawBytes,
        storedBytes,
        compressionRatio: rawBytes === 0 ? 1 : storedBytes / rawBytes,
        savedBytes: Math.max(0, rawBytes - storedBytes),
        encoding: codec.encoding,
        // 按已修改区块的平均体积外推「全量保存」的量级，只作对照参考
        estimatedFullRawBytes:
          modifiedCount === 0 ? 0 : Math.round((rawBytes / modifiedCount) * sortedDescriptors.length),
        durationMs: Date.now() - started,
      },
    };
  }

  /**
   * 恢复世界。
   *
   * candidates 顺序是「当前 → 上一份」：当前 set 的 manifest 缺失/损坏、
   * 或任一区块校验失败时（且开了 allowFallback），自动退到上一份完整快照。
   */
  async restore(input: ChunkRestoreInput): Promise<ChunkRestoreOutcome> {
    if (!isValidRunId(input.runId)) {
      return {
        ok: false,
        report: {
          code: "invalid-request",
          message: "非法 runId：" + String(input.runId),
          runId: String(input.runId),
          attemptedSetIds: [],
          issues: [],
        },
      };
    }

    const pointer = await this.#storage.readChunkPointer(input.runId);
    if (!pointer) {
      return {
        ok: false,
        report: {
          code: "not-found",
          message: "该 run 没有分片快照",
          runId: input.runId,
          attemptedSetIds: [],
          issues: [],
        },
      };
    }

    const allowFallback = input.allowFallback ?? true;
    const candidates: string[] = [];
    if (input.chunkSetId) {
      candidates.push(input.chunkSetId);
      // 指定了 set 但仍允许回退时，把当前/上一份也作为后备
      if (allowFallback && input.chunkSetId !== pointer.currentSetId) candidates.push(pointer.currentSetId);
    } else {
      candidates.push(pointer.currentSetId);
      if (allowFallback && pointer.previousSetId) candidates.push(pointer.previousSetId);
    }

    const issues: ChunkRestoreIssue[] = [];
    const requireComplete = input.requireComplete === true;

    for (let index = 0; index < candidates.length; index += 1) {
      const setId = candidates[index] as string;
      const raw = await this.#storage.readManifest(setId);
      if (!raw) {
        issues.push({
          chunkId: "",
          code: "missing-manifest",
          message: "缺少 set " + setId + " 的 manifest（未发布或已被清理）",
          blocking: true,
        });
        continue;
      }

      const verification = verifyManifest(raw);
      if (!verification.ok) {
        issues.push({
          chunkId: "",
          code: "manifest-invalid",
          message: "set " + setId + " 的 manifest 不可信：" + verification.message,
          blocking: true,
        });
        continue;
      }
      const manifest = verification.manifest;

      if (manifest.runId !== input.runId) {
        issues.push({
          chunkId: "",
          code: "run-mismatch",
          message: "set " + setId + " 属于 run " + manifest.runId + "，与请求不一致",
          blocking: true,
        });
        continue;
      }
      if (input.worldGeneratorVersion && manifest.worldGeneratorVersion !== input.worldGeneratorVersion) {
        // 生成器变了，pristine 区块会重建成完全不同的地形：宁可失败也不能假装恢复成功
        issues.push({
          chunkId: "",
          code: "generator-version-mismatch",
          message:
            "世界生成器版本不一致（存档 " +
            manifest.worldGeneratorVersion +
            "，当前 " +
            input.worldGeneratorVersion +
            "），未修改区块无法确定性重建",
          blocking: true,
        });
        continue;
      }
      if (manifest.providerVersion !== input.provider.version) {
        issues.push({
          chunkId: "",
          code: "provider-version-mismatch",
          message:
            "区块数据版本不一致（存档 " + String(manifest.providerVersion) + "，当前 " + String(input.provider.version) + "）",
          blocking: true,
        });
        continue;
      }

      const context: ChunkContext = {
        runId: input.runId,
        simulationTick: manifest.simulationTick,
        worldGeneratorVersion: manifest.worldGeneratorVersion,
        warnings: [],
      };
      const applied = await this.#applySet(manifest, input.provider, context, requireComplete);

      if (applied.issues.length > 0) {
        issues.push(...applied.issues);
        const blocking = applied.issues.some((issue) => issue.blocking);
        if (blocking) continue;
        return {
          ok: true,
          manifest,
          applied: true,
          complete: false,
          fellBackToPrevious: index > 0,
          restoredChunks: applied.restoredChunks,
          regeneratedChunks: applied.regeneratedChunks,
          issues: applied.issues,
        };
      }

      return {
        ok: true,
        manifest,
        applied: true,
        complete: true,
        fellBackToPrevious: index > 0,
        restoredChunks: applied.restoredChunks,
        regeneratedChunks: applied.regeneratedChunks,
        issues: [],
      };
    }

    const stateMismatch = issues.some((issue) => issue.code === "state-mismatch");
    const chunkLevel = issues.some((issue) => issue.chunkId !== "");
    return {
      ok: false,
      report: {
        code: stateMismatch ? "state-mismatch" : chunkLevel ? "incomplete" : "no-valid-set",
        message:
          "没有可用的分片快照（已尝试 " + String(candidates.length) + " 份）：" + (issues[0]?.message ?? ""),
        runId: input.runId,
        attemptedSetIds: candidates,
        issues,
      },
    };
  }

  /** 列出该 run 当前与上一份 set 的指针信息（存档界面用） */
  async describe(runId: string): Promise<{ pointer: ChunkSetPointer | null; current: ChunkSetManifest | null; previous: ChunkSetManifest | null }> {
    const pointer = await this.#storage.readChunkPointer(runId);
    if (!pointer) return { pointer: null, current: null, previous: null };
    const current = await this.#storage.readManifest(pointer.currentSetId);
    const previous = pointer.previousSetId ? await this.#storage.readManifest(pointer.previousSetId) : null;
    return { pointer, current, previous };
  }

  /** 清理孤儿分片（未发布的半成品、被淘汰后残留），返回清理统计 */
  async prune(keepSetIds: readonly string[] = []): Promise<{ sets: number; fragments: number }> {
    return this.#storage.pruneChunks(keepSetIds);
  }

  async deleteRunChunks(runId: string): Promise<void> {
    await this.#storage.deleteRunChunks(runId);
  }

  // ------------------------------------------------------------ 内部

  #validateSaveInput(input: ChunkSaveInput): { ok: false; code: ChunkSaveFailureCode; message: string } | null {
    if (!isValidRunId(input.runId)) {
      return { ok: false, code: "invalid-request", message: "非法 runId：" + String(input.runId) };
    }
    if (!Number.isInteger(input.simulationTick) || input.simulationTick < 0) {
      return { ok: false, code: "invalid-request", message: "非法 simulationTick：" + String(input.simulationTick) };
    }
    if (typeof input.worldGeneratorVersion !== "string" || input.worldGeneratorVersion === "") {
      return { ok: false, code: "invalid-request", message: "worldGeneratorVersion 不能为空" };
    }
    return null;
  }

  #validateChunks(
    enumerated: readonly ChunkInfo[],
    providerId: string,
  ): { ok: true; chunks: ChunkInfo[] } | { ok: false; message: string } {
    if (!Array.isArray(enumerated)) return { ok: false, message: "enumerateChunks 必须返回数组" };
    const seen = new Set<string>();
    const chunks: ChunkInfo[] = [];
    for (const info of enumerated) {
      if (!info || typeof info !== "object") return { ok: false, message: "区块描述不是对象" };
      if (!isValidChunkId(info.chunkId)) {
        return { ok: false, message: providerId + " 枚举到非法区块 id：" + String(info.chunkId) };
      }
      if (seen.has(info.chunkId)) {
        // 重复的 chunkId 会让 checksum 与恢复顺序都失去意义，必须当场拦下
        return { ok: false, message: "区块 id 重复：" + info.chunkId };
      }
      if (info.kind !== "modified" && info.kind !== "pristine") {
        return { ok: false, message: "区块 " + info.chunkId + " 的 kind 非法：" + String(info.kind) };
      }
      if (!Number.isInteger(info.chunkVersion) || info.chunkVersion < 1) {
        return { ok: false, message: "区块 " + info.chunkId + " 的 chunkVersion 非法" };
      }
      seen.add(info.chunkId);
      chunks.push({ chunkId: info.chunkId, kind: info.kind, chunkVersion: info.chunkVersion });
    }
    return { ok: true, chunks };
  }

  async #preflightQuota(neededBytes: number): Promise<{ ok: false; code: ChunkSaveFailureCode; message: string } | null> {
    if (!this.#storage.estimateUsage) return null;
    let estimate: { usageBytes?: number; quotaBytes?: number } | null = null;
    try {
      estimate = await this.#storage.estimateUsage();
    } catch {
      // 估算失败不影响保存本身：真正的配额错误会在提交事务里抛出来
      return null;
    }
    if (!estimate) return null;
    const { usageBytes, quotaBytes } = estimate;
    if (typeof usageBytes !== "number" || typeof quotaBytes !== "number" || quotaBytes <= 0) return null;

    const remaining = Math.max(0, quotaBytes - usageBytes);
    const projected = usageBytes + neededBytes;
    if (neededBytes > remaining || projected > quotaBytes * this.#quotaSafetyRatio) {
      return {
        ok: false,
        code: "quota-exceeded",
        message:
          "存储空间不足：本次需要 " +
          formatBytes(neededBytes) +
          "，剩余约 " +
          formatBytes(remaining) +
          "（配额 " +
          formatBytes(quotaBytes) +
          "）",
      };
    }
    return null;
  }

  /**
   * 把一份 manifest 描述的 set 应用到运行时，并做状态一致性校验。
   *
   * 注意：状态摘要只在「所有区块都成功应用」时才比较 ——
   * 缺块时摘要必然不同，那是「不完整」而不是「不一致」，两者要给不同的错误码。
   */
  async #applySet(
    manifest: ChunkSetManifest,
    provider: ChunkedSnapshotProvider,
    context: ChunkContext,
    requireComplete: boolean,
  ): Promise<ApplyResult> {
    const issues: ChunkRestoreIssue[] = [];
    let restoredChunks = 0;
    let regeneratedChunks = 0;

    for (const descriptor of manifest.chunks) {
      if (descriptor.kind === "pristine") {
        try {
          await provider.regenerateChunk(
            { chunkId: descriptor.chunkId, kind: "pristine", chunkVersion: descriptor.chunkVersion },
            context,
          );
          regeneratedChunks += 1;
        } catch (error) {
          issues.push({
            chunkId: descriptor.chunkId,
            code: "regenerate-failed",
            message: "未修改区块重新生成失败：" + messageOf(error),
            blocking: requireComplete,
          });
        }
        continue;
      }

      const fragment = await this.#storage.readFragment(manifest.chunkSetId, descriptor.chunkId);
      if (!fragment) {
        issues.push({
          chunkId: descriptor.chunkId,
          code: "missing-fragment",
          message: "缺少区块片段（存储被清理或写入未完成）",
          blocking: requireComplete,
        });
        continue;
      }

      if (checksumBytes(fragment.bytes) !== descriptor.checksum) {
        // 先校验落盘字节：截断、位翻转、被别的进程改写都能在这一步拦下
        issues.push({
          chunkId: descriptor.chunkId,
          code: "checksum-mismatch",
          message: "区块片段校验和不匹配（数据已损坏）",
          blocking: requireComplete,
        });
        continue;
      }

      let text: string;
      try {
        text = await codecForEncoding(fragment.encoding).decompress(fragment.bytes);
      } catch (error) {
        issues.push({
          chunkId: descriptor.chunkId,
          code: "decode-failed",
          message: "区块片段解码失败：" + messageOf(error),
          blocking: requireComplete,
        });
        continue;
      }

      if (checksumPayload(text) !== descriptor.rawChecksum) {
        // 解压后再校验一次：压缩器/解码器本身有问题时也能发现
        issues.push({
          chunkId: descriptor.chunkId,
          code: "raw-checksum-mismatch",
          message: "区块内容校验和不匹配（解压后内容与存档记录不一致）",
          blocking: requireComplete,
        });
        continue;
      }

      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch (error) {
        issues.push({
          chunkId: descriptor.chunkId,
          code: "decode-failed",
          message: "区块内容不是合法 JSON：" + messageOf(error),
          blocking: requireComplete,
        });
        continue;
      }

      try {
        await provider.restoreChunk(descriptor.chunkId, data, context);
        restoredChunks += 1;
      } catch (error) {
        issues.push({
          chunkId: descriptor.chunkId,
          code: "restore-failed",
          message: "区块写回运行时失败：" + messageOf(error),
          blocking: requireComplete,
        });
      }
    }

    if (issues.length === 0) {
      // 全部区块都应用成功后才校验整体状态：世界拼错、应用顺序错、字段漏写都能被发现
      let digest: string;
      try {
        digest = provider.digest(context);
      } catch (error) {
        issues.push({
          chunkId: "",
          code: "state-mismatch",
          message: "恢复后无法计算世界状态摘要：" + messageOf(error),
          blocking: true,
        });
        return { issues, restoredChunks, regeneratedChunks };
      }
      if (digest !== manifest.stateDigest) {
        issues.push({
          chunkId: "",
          code: "state-mismatch",
          message: "恢复后世界状态与存档记录不一致（digest " + digest + " ≠ " + manifest.stateDigest + "）",
          blocking: true,
        });
      }
    }

    return { issues, restoredChunks, regeneratedChunks };
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
