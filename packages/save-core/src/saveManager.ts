import {
  createRecord,
  decodeRecord,
  type StoredSaveRecord,
} from "./codec";
import {
  componentIds,
  createEnvelope,
  isValidRunId,
  toVersionManifest,
  type ComponentSnapshotMap,
  type SaveEnvelope,
} from "./envelope";
import { MigrationRegistry } from "./migration";
import {
  SnapshotRegistry,
  type CaptureOutcome,
  type ComponentRestoreIssue,
  type RestorePolicy,
  type SnapshotProvider,
} from "./snapshot";
import type { SavePointer, SaveStorageAdapter } from "./storage/types";
import {
  strictVersionPolicy,
  type SaveVersionManifest,
  type VersionPolicy,
} from "./version";

/**
 * 模拟时钟闸门。
 *
 * 存档一致性只能靠 Tick 边界保证：采集期间世界不能推进。
 * 因此 SaveManager 需要两样东西——读当前 Tick（用于采集前后比对）、
 * 以及一个「暂停/恢复」句柄（用于把采集窗口真正冻结）。
 * 这两个职责放在同一个接口里，避免出现「能读 Tick 但停不住模拟」的半吊子接法。
 */
export interface SimulationGate {
  getTick(): number;
  /** 暂停模拟推进，返回恢复函数；必须支持重复调用（嵌套/重入） */
  pause(reason: SaveReason): () => void;
}

export type SaveReason = "manual" | "quit" | "auto" | "tick-boundary";

export interface SaveManagerOptions {
  storage: SaveStorageAdapter;
  /** 当前构建的版本清单，写入每份存档并与读取时比对 */
  versions: SaveVersionManifest;
  gate: SimulationGate;
  /** 迁移链；不提供时遇到旧 schema 会直接报告不兼容 */
  migrations?: MigrationRegistry;
  /** 版本判定策略，默认严格 */
  versionPolicy?: VersionPolicy;
  /** 恢复策略，默认 strict */
  restorePolicy?: RestorePolicy;
  now?: () => Date;
  createCaptureId?: () => string;
}

export type SaveFailureCode =
  | "invalid-request"
  | "tick-advanced"
  | "capture-failed"
  | "serialization-failed"
  | "revision-conflict"
  | "write-failed"
  /** 存储空间不足：必须让玩家/开发者看到明确原因，而不是「保存失败」四个字 */
  | "quota-exceeded"
  | "incompatible-existing";

export type SaveOutcome =
  | { ok: true; envelope: SaveEnvelope; record: StoredSaveRecord; reason: SaveReason }
  | { ok: false; code: SaveFailureCode; message: string; details?: unknown };

export type RecoveryCode =
  | "invalid-request"
  | "not-found"
  | "no-valid-record"
  | "incompatible"
  | "migration-failed"
  | "restore-incomplete";

export interface RecoveryIssue {
  /** 出问题的记录 key；空字符串表示与具体记录无关（例如请求参数非法） */
  key: string;
  code: string;
  message: string;
  path?: string;
}

/**
 * 恢复失败报告。
 * 设计要求是「失败也要可解释」：玩家看到的是「存档已损坏，正在尝试上一版本」，
 * 开发者拿到的是 attemptedKeys + issues，可以直接定位是哪条记录哪个字段。
 */
export interface RecoveryReport {
  code: RecoveryCode;
  message: string;
  runId: string;
  attemptedKeys: string[];
  issues: RecoveryIssue[];
  componentIssues: ComponentRestoreIssue[];
}

export type LoadOutcome =
  | {
      ok: true;
      envelope: SaveEnvelope;
      record: StoredSaveRecord;
      warnings: string[];
      /** true 表示当前记录不可用，实际用的是上一有效版本 */
      fellBackToPrevious: boolean;
      migratedFrom?: number;
      componentIssues: ComponentRestoreIssue[];
      /** 是否真的执行了 provider.restore（apply=false 时为 false，此时世界还没被改动） */
      applied: boolean;
      /**
       * 是否「完整恢复」：所有已存组件都成功写回运行时。
       * 只有 complete === true 才能把结果当作「可继续游玩的完整存档」；
       * best-effort 带缺口恢复（complete === false）必须让玩家知道世界缺了东西。
       */
      complete: boolean;
      /** 未能恢复到运行时的组件 id（缺失 / 未注册 / 版本不匹配 / 校验失败 / 恢复抛错） */
      unrestoredComponents: string[];
    }
  | { ok: false; report: RecoveryReport };

export interface LoadOptions {
  /** false = 只做校验/迁移并返回信封，不调用 provider.restore（调用方自己挑 Tick 边界应用） */
  apply?: boolean;
  restorePolicy?: RestorePolicy;
  /**
   * 正式进入游戏时必须开启：任何组件缺口都直接判定恢复失败，
   * 而不是把 best-effort 的半份世界当成完整存档继续玩。
   */
  requireComplete?: boolean;
}

export interface SaveNowOptions {
  runId: string;
  reason?: SaveReason;
  /** 覆盖 createdAt（导入外部存档时用）；默认沿用同一 run 的首次保存时间 */
  createdAt?: string;
}

/** 存档列表项：只含索引信息，不含快照本体 */
export interface SaveSummary {
  runId: string;
  revision: number;
  savedAt: string;
  simulationTick: number;
  schemaVersion: number;
  gameContentVersion: string;
  active: boolean;
  /** 当前记录可读 */
  valid: boolean;
  /** 当前记录已损坏，列表数据来自上一有效版本 */
  degraded: boolean;
  componentIds: string[];
  sizeBytes: number;
}

const REASON_PRIORITY: Record<SaveReason, number> = {
  auto: 1,
  "tick-boundary": 2,
  manual: 3,
  quit: 4,
};

/**
 * 存档管理器：把「快照采集 → 一致性校验 → 原子提交 → 恢复」串起来。
 *
 * 它不认识任何具体游戏模块，只依赖 SnapshotProvider / SaveStorageAdapter 两个契约，
 * 因此战斗、法术、世界、成长可以各自接入，互不影响。
 */
export class SaveManager {
  readonly #storage: SaveStorageAdapter;
  readonly #versions: SaveVersionManifest;
  readonly #gate: SimulationGate;
  readonly #registry = new SnapshotRegistry();
  readonly #migrations: MigrationRegistry | undefined;
  readonly #versionPolicy: VersionPolicy;
  readonly #restorePolicy: RestorePolicy;
  readonly #now: () => Date;
  readonly #createCaptureId: () => string;
  /** 待保存队列：按 Tick 边界合并，避免同一 Tick 内重复落盘 */
  readonly #pending = new Map<string, SaveReason>();

  constructor(options: SaveManagerOptions) {
    this.#storage = options.storage;
    this.#versions = options.versions;
    this.#gate = options.gate;
    this.#migrations = options.migrations;
    this.#versionPolicy = options.versionPolicy ?? strictVersionPolicy;
    this.#restorePolicy = options.restorePolicy ?? "strict";
    this.#now = options.now ?? (() => new Date());
    let captureSeq = 0;
    this.#createCaptureId =
      options.createCaptureId ??
      (() => {
        captureSeq += 1;
        return "cap-" + String(captureSeq) + "-" + String(this.#now().getTime());
      });
  }

  // ---------------------------------------------------------------- 组件注册

  registerProvider(provider: SnapshotProvider): void {
    this.#registry.register(provider);
  }

  unregisterProvider(id: string): boolean {
    return this.#registry.unregister(id);
  }

  hasProvider(id: string): boolean {
    return this.#registry.has(id);
  }

  get providerIds(): string[] {
    return this.#registry.list().map((provider) => provider.id);
  }

  /** 依赖缺失的组件，便于启动时一次性发现装配错误 */
  missingDependencies(): Array<{ providerId: string; missing: string[] }> {
    return this.#registry.missingDependencies();
  }

  /** 必需组件 id 列表（缺任何一个都不可能完整恢复） */
  get requiredProviderIds(): string[] {
    return this.#registry.list()
      .filter((provider) => provider.required === true)
      .map((provider) => provider.id);
  }

  // ---------------------------------------------------------------- 保存

  /**
   * 请求保存：只登记意图，真正落盘发生在 Tick 边界（flushPendingSaves）。
   * 这是「随时保存并退出」在运行中的正确做法——不能在模拟推进的任意时刻抓状态。
   */
  requestSave(runId: string, reason: SaveReason = "manual"): void {
    if (!isValidRunId(runId)) throw new Error("非法 runId：" + String(runId));
    const existing = this.#pending.get(runId);
    // 同一 run 的多次请求合并为一次，保留优先级更高的理由，便于日志判断这次存档因何触发
    if (existing === undefined || REASON_PRIORITY[reason] > REASON_PRIORITY[existing]) {
      this.#pending.set(runId, reason);
    }
  }

  get pendingSaveCount(): number {
    return this.#pending.size;
  }

  hasPendingSave(runId: string): boolean {
    return this.#pending.has(runId);
  }

  /** 由游戏主循环在每个 Tick 结尾调用；返回本次实际执行的保存结果 */
  async flushPendingSaves(): Promise<SaveOutcome[]> {
    if (this.#pending.size === 0) return [];
    const queue = Array.from(this.#pending.entries());
    this.#pending.clear();

    const outcomes: SaveOutcome[] = [];
    for (const [runId, reason] of queue) {
      outcomes.push(await this.saveNow({ runId, reason }));
    }
    return outcomes;
  }

  /**
   * 立即保存（暂停菜单「保存并退出」）。
   *
   * 一致性保证有两条：
   * 1. 采集全程持有 gate.pause，世界不会推进；
   * 2. 采集前后比对 Tick，只要推进过就整体作废、拒绝写盘。
   *      宁可这次保存失败也不能写进一份撕裂的快照。
   */
  async saveNow(options: SaveNowOptions): Promise<SaveOutcome> {
    const runId = options.runId;
    if (!isValidRunId(runId)) {
      return { ok: false, code: "invalid-request", message: "非法 runId：" + String(runId) };
    }
    const reason: SaveReason = options.reason ?? "manual";

    let tickBefore = 0;
    let tickAfter = 0;
    let capture: CaptureOutcome | null = null;

    const resume = this.#gate.pause(reason);
    try {
      tickBefore = this.#gate.getTick();
      capture = await this.#registry.captureAll({
        runId,
        simulationTick: tickBefore,
        captureId: this.#createCaptureId(),
        startedAt: Date.now(),
      });
      tickAfter = this.#gate.getTick();
    } finally {
      resume();
    }

    if (tickAfter !== tickBefore) {
      return {
        ok: false,
        code: "tick-advanced",
        message:
          "采集期间模拟 Tick 从 " + String(tickBefore) + " 推进到 " + String(tickAfter) + "，快照不一致，已放弃本次保存",
      };
    }
    if (!capture || !capture.ok) {
      return {
        ok: false,
        code: "capture-failed",
        message: capture ? capture.failure.message : "采集没有返回结果",
        details: capture ? capture.failure : undefined,
      };
    }

    // 读现有指针：既用于计算 revision，也用于拒绝覆盖「未来版本写的存档」
    const pointer = await this.#storage.readPointer(runId);
    let previousEnvelope: SaveEnvelope | null = null;
    let existingRecord: StoredSaveRecord | null = null;
    /** 当前记录已损坏时，上一代里仍然可用的那条记录（用于保住最后一份好数据） */
    let survivingFallback: StoredSaveRecord | null = null;

    if (pointer) {
      existingRecord = await this.#storage.readRecord(pointer.currentKey);
      if (existingRecord) {
        const decoded = decodeRecord(existingRecord);
        if (decoded.ok) {
          previousEnvelope = decoded.envelope;
        } else if (pointer.previousKey) {
          // 当前记录读不出来（损坏/缺失）：先确认上一代还好不好，
          // 因为接下来的提交会把 previous 指向它，绝不能让它被踩掉
          const candidate = await this.#storage.readRecord(pointer.previousKey);
          if (candidate && decodeRecord(candidate).ok) survivingFallback = candidate;
        }
      } else if (pointer.previousKey) {
        const candidate = await this.#storage.readRecord(pointer.previousKey);
        if (candidate && decodeRecord(candidate).ok) survivingFallback = candidate;
      }
    }

    const existingSchema = previousEnvelope ? previousEnvelope.schemaVersion : existingRecord?.schemaVersion ?? null;
    if (existingSchema !== null && existingSchema > this.#versions.schemaVersion) {
      // 不兼容存档不得静默覆盖：让玩家自己决定（删除或换版本），而不是悄悄毁掉可能还有救的数据
      return {
        ok: false,
        code: "incompatible-existing",
        message:
          "已存在 schemaVersion=" + String(existingSchema) + " 的存档，当前客户端只能写 " +
          String(this.#versions.schemaVersion) + "，拒绝覆盖",
      };
    }

    const revision = (pointer ? pointer.currentRevision : 0) + 1;
    const savedAt = this.#now().toISOString();
    // createdAt 跟随本次冒险第一次保存；重复保存不能刷新它，否则「这次冒险玩了多久」就失真了
    const createdAt = previousEnvelope?.createdAt ?? options.createdAt ?? savedAt;

    const envelope = createEnvelope({
      schemaVersion: this.#versions.schemaVersion,
      gameContentVersion: this.#versions.gameContentVersion,
      worldGeneratorVersion: this.#versions.worldGeneratorVersion,
      worldSimulationVersion: this.#versions.worldSimulationVersion,
      spellEngineVersion: this.#versions.spellEngineVersion,
      runId,
      simulationTick: tickBefore,
      revision,
      createdAt,
      savedAt,
      components: capture.components as ComponentSnapshotMap,
    });

    let record: StoredSaveRecord;
    try {
      record = createRecord(envelope);
    } catch (error) {
      return {
        ok: false,
        code: "serialization-failed",
        message: error instanceof Error ? error.message : String(error),
        details: error,
      };
    }

    /*
     * previous 指针的选取规则：
     * - 当前记录完好 → 正常轮转（previous = 当前记录）；
     * - 当前记录损坏/缺失 → previous 保留上一代里仍然有效的那条，
     *   并把损坏记录直接淘汰。否则下一次保存会把最后一份可用数据踩掉，
     *   一次损坏就变成永久丢档。
     */
    const currentIsReadable = previousEnvelope !== null;
    const nextPreviousKey = currentIsReadable
      ? (pointer?.currentKey ?? null)
      : (survivingFallback?.key ?? null);

    const evictKeys: string[] = [];
    if (currentIsReadable) {
      if (pointer?.previousKey) evictKeys.push(pointer.previousKey);
    } else if (pointer) {
      // 损坏的当前记录无法恢复，留着只会占用空间并干扰后续判定
      evictKeys.push(pointer.currentKey);
    }

    const nextPointer: SavePointer = {
      runId,
      currentKey: record.key,
      previousKey: nextPreviousKey,
      currentRevision: revision,
      updatedAt: savedAt,
    };

    const commit = await this.#storage.commitSave({
      record,
      pointer: nextPointer,
      // 乐观并发：如果别的标签页在此期间写了新版本，这里必须失败而不是覆盖
      expectedRevision: pointer ? pointer.currentRevision : null,
      activeRunId: runId,
      // 只保留「当前 + 上一」两代记录，避免存档目录无限膨胀
      evictKeys,
    });

    if (!commit.ok) {
      if (commit.reason === "revision-conflict") {
        return {
          ok: false,
          code: "revision-conflict",
          message: commit.message ?? "revision 冲突，可能有其他标签页同时保存",
          details: commit,
        };
      }
      if (commit.reason === "quota-exceeded") {
        // 空间不足是可恢复的外部原因（删旧档/清理空间后能成功），单列一个码便于 UI 给指引
        return { ok: false, code: "quota-exceeded", message: commit.message ?? "存储空间不足，存档未写入", details: commit };
      }
      return { ok: false, code: "write-failed", message: commit.message ?? "写入存档失败", details: commit };
    }

    return { ok: true, envelope, record, reason };
  }

  // ---------------------------------------------------------------- 读取与恢复

  /**
   * 读取并恢复指定 run。
   *
   * 顺序：当前记录 → 上一有效记录。每条候选都走
   * 校验和 → 结构校验 → 版本检查 →（必要时）迁移 → 组件恢复，
   * 任何一步失败都记录下来并尝试下一条候选，最终给出可解释的恢复报告。
   */
  async load(runId: string, options: LoadOptions = {}): Promise<LoadOutcome> {
    const issues: RecoveryIssue[] = [];
    const attemptedKeys: string[] = [];

    if (!isValidRunId(runId)) {
      return {
        ok: false,
        report: {
          code: "invalid-request",
          message: "非法 runId：" + String(runId),
          runId,
          attemptedKeys,
          issues,
          componentIssues: [],
        },
      };
    }

    const pointer = await this.#storage.readPointer(runId);
    if (!pointer) {
      return {
        ok: false,
        report: {
          code: "not-found",
          message: "没有找到 run " + runId + " 的存档",
          runId,
          attemptedKeys,
          issues,
          componentIssues: [],
        },
      };
    }

    const candidateKeys = [pointer.currentKey, pointer.previousKey].filter(
      (key): key is string => typeof key === "string" && key.length > 0,
    );

    for (let index = 0; index < candidateKeys.length; index += 1) {
      const key = candidateKeys[index] as string;
      attemptedKeys.push(key);

      const record = await this.#storage.readRecord(key);
      if (!record) {
        issues.push({ key, code: "missing-record", message: "指针引用的记录不存在" });
        continue;
      }

      const decoded = decodeRecord(record);
      if (!decoded.ok) {
        for (const issue of decoded.issues) {
          issues.push({ key, code: issue.code, message: issue.message, path: issue.path });
        }
        continue;
      }

      let envelope = decoded.envelope;
      const originalSchema = envelope.schemaVersion;

      if (envelope.schemaVersion < this.#versions.schemaVersion) {
        if (!this.#migrations) {
          issues.push({
            key,
            code: "no-migration-path",
            message:
              "存档 schemaVersion=" + String(envelope.schemaVersion) + " 低于当前 " +
              String(this.#versions.schemaVersion) + "，且未配置迁移",
          });
          continue;
        }
        const migration = await this.#migrations.applyTo(envelope, this.#versions.schemaVersion);
        if (!migration.ok) {
          issues.push({ key, code: migration.failure.code, message: migration.failure.message });
          continue;
        }
        envelope = migration.envelope;
      }

      const warnings: string[] = [];
      if (index > 0) {
        // 明确告诉玩家/日志：这次恢复用的是上一版本，当前记录不可用
        warnings.push("当前记录不可用，已回退到上一有效版本（跳过 " + String(index) + " 条候选）");
      }
      const versionCheck = this.#versionPolicy.check(toVersionManifest(envelope), this.#versions);
      if (!versionCheck.compatible) {
        issues.push({
          key,
          code: "incompatible",
          message: versionCheck.channel + "：" + versionCheck.reason,
        });
        continue;
      }
      warnings.push(...versionCheck.warnings);

      const restoreContext = {
        runId: envelope.runId,
        simulationTick: envelope.simulationTick,
        revision: envelope.revision,
        warnings,
      };

      const apply = options.apply ?? true;
      let componentIssues: ComponentRestoreIssue[] = [];
      let unrestoredComponents: string[] = [];

      if (apply) {
        const restored = await this.#registry.restoreAll(
          envelope.components,
          restoreContext,
          options.restorePolicy ?? this.#restorePolicy,
        );
        componentIssues = restored.issues;
        unrestoredComponents = restored.unrestored;

        if (!restored.ok) {
          return {
            ok: false,
            report: {
              code: "restore-incomplete",
              message: "存档已读取但必需组件恢复失败，见 componentIssues",
              runId,
              attemptedKeys,
              issues,
              componentIssues,
            },
          };
        }

        /*
         * best-effort 允许带缺口恢复（ok=true），但绝不能被当成完整存档：
         * requireComplete 打开时（正式进入游戏必须打开），任何组件缺口都直接判失败，
         * 免得缺了世界/战斗/法杖状态还继续玩，越玩数据越崩。
         */
        if (options.requireComplete && !restored.complete) {
          return {
            ok: false,
            report: {
              code: "restore-incomplete",
              message:
                "存档未能完整恢复（缺少或未注册的组件：" + unrestoredComponents.join(", ") + "），拒绝当作完整存档继续",
              runId,
              attemptedKeys,
              issues,
              componentIssues,
            },
          };
        }
      } else {
        // 没有执行恢复：世界还没被改动，谈不上完整
        unrestoredComponents = componentIds(envelope);
      }

      return {
        ok: true,
        envelope,
        record,
        warnings,
        fellBackToPrevious: index > 0,
        migratedFrom: originalSchema < this.#versions.schemaVersion ? originalSchema : undefined,
        componentIssues,
        applied: apply,
        complete: apply && componentIssues.length === 0,
        unrestoredComponents,
      };
    }

    return {
      ok: false,
      report: {
        code: issues.some((issue) => issue.code === "incompatible" || issue.code === "no-migration-path")
          ? "incompatible"
          : issues.some((issue) => issue.code.startsWith("migration"))
            ? "migration-failed"
            : "no-valid-record",
        message: "没有可用记录（已尝试 " + String(attemptedKeys.length) + " 条）",
        runId,
        attemptedKeys,
        issues,
        componentIssues: [],
      },
    };
  }

  /** 读取「当前冒险」；没有活动 run 时返回 not-found 报告 */
  async loadActive(options: LoadOptions = {}): Promise<LoadOutcome> {
    const activeRunId = await this.#storage.readActiveRunId();
    if (!activeRunId) {
      return {
        ok: false,
        report: {
          code: "not-found",
          message: "没有当前冒险的引用",
          runId: "",
          attemptedKeys: [],
          issues: [],
          componentIssues: [],
        },
      };
    }
    return this.load(activeRunId, options);
  }

  // ---------------------------------------------------------------- 存档管理

  /**
   * 列出有效存档。
   * 「有效」的口径：至少有一条记录能通过校验和与结构校验；
   * 当前记录坏了但上一版本可用时，条目保留并标记 degraded，
   * 这样列表不会因为一次写坏而「整档消失」，玩家仍能回到上一版本。
   */
  async listSaves(): Promise<SaveSummary[]> {
    const pointers = await this.#storage.listPointers();
    const activeRunId = await this.#storage.readActiveRunId();
    const summaries: SaveSummary[] = [];

    for (const pointer of pointers) {
      const current = await this.#storage.readRecord(pointer.currentKey);
      let degraded = false;
      let used = current;

      if (!current || !decodeRecord(current).ok) {
        degraded = true;
        used = pointer.previousKey ? await this.#storage.readRecord(pointer.previousKey) : null;
      }
      if (!used) continue;

      const decoded = decodeRecord(used);
      if (!decoded.ok) continue;

      const envelope = decoded.envelope;
      summaries.push({
        runId: pointer.runId,
        revision: envelope.revision,
        savedAt: envelope.savedAt,
        simulationTick: envelope.simulationTick,
        schemaVersion: envelope.schemaVersion,
        gameContentVersion: envelope.gameContentVersion,
        active: pointer.runId === activeRunId,
        valid: !degraded,
        degraded,
        componentIds: componentIds(envelope),
        sizeBytes: used.payload.length,
      });
    }

    summaries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    return summaries;
  }

  async deleteSave(runId: string): Promise<void> {
    this.#pending.delete(runId);
    await this.#storage.deleteRun(runId);
  }

  async setActiveRun(runId: string | null): Promise<void> {
    if (runId !== null && !isValidRunId(runId)) throw new Error("非法 runId：" + String(runId));
    await this.#storage.writeActiveRunId(runId);
  }

  async getActiveRunId(): Promise<string | null> {
    return this.#storage.readActiveRunId();
  }

  /** 清理写中断残留的孤儿记录；返回删除条数 */
  async pruneOrphanRecords(): Promise<number> {
    return this.#storage.pruneRecords();
  }
}
