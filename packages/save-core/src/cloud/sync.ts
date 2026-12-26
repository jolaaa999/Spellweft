import { encodeEnvelope, validateEnvelopeShape } from "../codec";
import type { SaveEnvelope } from "../envelope";
import { toVersionManifest } from "../envelope";
import type { SaveVersionManifest, VersionPolicy } from "../version";
import {
  resolveCloudConflict,
  verifyCloudRecord,
  verifyPushAcceptance,
  type ConflictPolicy,
} from "./conflict";
import type {
  CloudPushAcceptance,
  CloudPushRequest,
  CloudSaveAdapter,
  CloudSaveRecord,
} from "./types";

export interface CloudSyncOptions {
  adapter: CloudSaveAdapter;
  /** 冲突策略；默认 manual（宁可让玩家选，也不要悄悄覆盖别人的冒险） */
  policy?: ConflictPolicy;
  /** 提供版本清单时才做云端版本兼容判定 */
  versions?: SaveVersionManifest;
  versionPolicy?: VersionPolicy;
  now?: () => Date;
  createRequestId?: () => string;
}

export type CloudPushOutcome =
  | { ok: true; action: "pushed" | "skipped"; revision: number; updatedAt: string; checksum: string }
  | {
      ok: false;
      reason:
        | "conflict"
        | "integrity"
        | "manual"
        | "unauthenticated"
        | "forbidden"
        | "quota-exceeded"
        | "payload-too-large"
        | "network"
        | "server-error";
      message: string;
      remoteRevision?: number;
      remoteChecksum?: string;
    };

export type CloudPullOutcome =
  | { ok: true; envelope: SaveEnvelope; record: CloudSaveRecord }
  | { ok: false; reason: "not-found" | "integrity" | "corrupt" | "incompatible" | "network" | "server-error"; message: string };

/**
 * 云端同步门面。
 *
 * 职责边界很清楚：适配器只管传输与鉴权，这里负责
 * 「冲突怎么判、回执怎么验、拉回来的数据怎么信」。
 * 之所以独立成一层，是为了本地存储将来也能复用同一套对账逻辑（例如本地↔云双向镜像）。
 */
export class CloudSync {
  readonly #adapter: CloudSaveAdapter;
  readonly #policy: ConflictPolicy;
  readonly #versions: SaveVersionManifest | undefined;
  readonly #versionPolicy: VersionPolicy | undefined;
  readonly #now: () => Date;
  readonly #createRequestId: () => string;
  #requestSeq = 0;

  constructor(options: CloudSyncOptions) {
    this.#adapter = options.adapter;
    this.#policy = options.policy ?? "manual";
    this.#versions = options.versions;
    this.#versionPolicy = options.versionPolicy;
    this.#now = options.now ?? (() => new Date());
    this.#createRequestId =
      options.createRequestId ??
      (() => {
        this.#requestSeq += 1;
        return "req-" + String(this.#requestSeq) + "-" + String(this.#now().getTime());
      });
  }

  get adapterId(): string {
    return this.#adapter.id;
  }

  /**
   * 上传一份存档。
   *
   * 流程：先按 baseRevision 直接 push；服务端返回 conflict 时才拉回远端头部信息，
   * 交给策略决定覆盖/拉取/人工确认。这样正常路径只有一次往返。
   * 服务端确认（acceptance）必须逐项校验，不通过一律视为失败。
   */
  async push(envelope: SaveEnvelope, options: { baseRevision: number | null; policy?: ConflictPolicy }): Promise<CloudPushOutcome> {
    const encoded = encodeEnvelope(envelope);
    const payload = {
      runId: envelope.runId,
      localRevision: envelope.revision,
      savedAt: envelope.savedAt,
      algorithm: encoded.algorithm,
      checksum: encoded.checksum,
      payload: encoded.payload,
    };

    const request: CloudPushRequest = {
      runId: envelope.runId,
      baseRevision: options.baseRevision,
      payload,
      requestId: this.#createRequestId(),
    };

    const first = await this.#adapter.push(request);
    if (first.ok) return this.#finishPush(request, first.acceptance);

    if (first.reason !== "conflict" || !first.remote) {
      return { ok: false, reason: first.reason, message: first.message ?? first.reason };
    }

    const remote = first.remote;
    const decision = resolveCloudConflict({
      local: { revision: envelope.revision, savedAt: envelope.savedAt, checksum: encoded.checksum },
      remote,
      baseRevision: options.baseRevision,
      policy: options.policy ?? this.#policy,
    });

    if (decision.action === "noop") {
      return {
        ok: true,
        action: "skipped",
        revision: remote.revision,
        updatedAt: remote.updatedAt,
        checksum: remote.checksum,
      };
    }
    if (decision.action === "pull") {
      return {
        ok: false,
        reason: "conflict",
        message: "冲突策略判定以远端为准：" + decision.note,
        remoteRevision: remote.revision,
        remoteChecksum: remote.checksum,
      };
    }
    if (decision.action === "manual") {
      return {
        ok: false,
        reason: "manual",
        message: "需要人工确认保留哪一份：" + decision.note,
        remoteRevision: remote.revision,
        remoteChecksum: remote.checksum,
      };
    }

    // client-wins / newer-wins：以远端当前 revision 作为新的 baseRevision 再推一次。
    // 仍然带上 baseRevision 而不是盲写，这样即使远端在我们判定后又变了，服务端还会拦一次。
    const retryRequest: CloudPushRequest = {
      ...request,
      baseRevision: decision.baseRevision,
      requestId: this.#createRequestId(),
    };
    const retry = await this.#adapter.push(retryRequest);
    if (!retry.ok) {
      return {
        ok: false,
        reason: retry.reason,
        message: retry.message ?? retry.reason,
        remoteRevision: retry.remote?.revision,
        remoteChecksum: retry.remote?.checksum,
      };
    }
    return this.#finishPush(retryRequest, retry.acceptance);
  }

  #finishPush(request: CloudPushRequest, acceptance: CloudPushAcceptance): CloudPushOutcome {
    const check = verifyPushAcceptance(request, acceptance);
    if (!check.ok) {
      // 上传状态未知：绝不能报成功，否则本地会以为云端已有一份其实不存在/被改过的档
      return {
        ok: false,
        reason: check.reason === "integrity" ? "integrity" : "server-error",
        message: check.message,
      };
    }
    return {
      ok: true,
      action: "pushed",
      revision: acceptance.revision,
      updatedAt: acceptance.updatedAt,
      checksum: acceptance.checksum,
    };
  }

  /** 从云端拉取：先验完整性，再验结构，最后（可选）验版本 */
  async pull(runId: string): Promise<CloudPullOutcome> {
    const result = await this.#adapter.pull(runId);
    if (!result.found) return { ok: false, reason: "not-found", message: "云端没有该存档" };

    const record = result.record;
    const check = verifyCloudRecord(record);
    if (!check.ok) return { ok: false, reason: "integrity", message: check.message };

    let parsed: unknown;
    try {
      parsed = JSON.parse(record.payload);
    } catch {
      return { ok: false, reason: "corrupt", message: "云端存档不是合法 JSON" };
    }

    const issues = validateEnvelopeShape(parsed);
    if (issues.length > 0) {
      return {
        ok: false,
        reason: "corrupt",
        message: "云端存档结构非法：" + issues.map((issue) => issue.path + " " + issue.message).join("; "),
      };
    }
    const envelope = parsed as SaveEnvelope;
    // record.runId 与信封必须一致，防止服务端把别的存档塞进来
    if (envelope.runId !== record.runId) {
      return { ok: false, reason: "corrupt", message: "云端记录 runId 与信封不一致" };
    }

    if (this.#versions && this.#versionPolicy) {
      const versionCheck = this.#versionPolicy.check(toVersionManifest(envelope), this.#versions);
      if (!versionCheck.compatible) {
        return { ok: false, reason: "incompatible", message: versionCheck.channel + "：" + versionCheck.reason };
      }
    }

    return { ok: true, envelope, record };
  }
}
