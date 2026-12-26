/**
 * 统一快照协调器：游戏侧唯一的存档入口。
 *
 * 为什么必须只有这一个入口：一次「保存」实际上是两份数据（envelope + chunk set）在两次
 * 独立的原子提交里落地。如果任何模块能自己调 saveManager 或 chunkService，就会出现
 * 「信封写了 tick=100，区块集写了 tick=104」这种永远查不出来的撕裂存档。
 * 因此这里把顺序钉死：
 *   1. 冻结模拟（gate.pause），取当前整数 Tick；
 *   2. 先写区块集（分片 + manifest + 指针原子提交），拿到 chunkSetId；
 *   3. 把 chunkSetId 登记进 bridge，再让 SaveManager 采集其余组件并写信封；
 *   4. 交叉校验两份数据的 Tick/runId/revision，任何不一致都判定本次保存失败；
 *   5. 只有信封提交成功才向玩家报告「保存成功」。分片写成功而信封失败 = 保存失败
 *      （此时旧信封仍指向旧的区块集，旧存档依然可用，不需要回滚新写下的孤儿数据）。
 */
import {
  ChunkedSaveService,
  ChunkedWorldBridge,
  IndexedDbChunkStorage,
  IndexedDbSaveAdapter,
  SaveManager,
  strictVersionPolicy,
  type ChunkStorageAdapter,
  type ChunkSetManifest,
  type CompressionCodec,
  type LoadOutcome,
  type SaveOutcome,
  type SaveReason,
  type SaveStorageAdapter,
  type SaveSummary,
  type SimulationGate as SimulationGateContract,
  type SnapshotProvider,
  type StoredSaveRecord,
} from "@spellweft/save-core";
import type { ExplorationSnapshot } from "../explorationRuntime.ts";
import { detachOrphanGuards, verifiedEncounters } from "../encounterBook";
import type { CombatState, ControlMode } from "@spellweft/combat-core";
import type { LocationProgress, WorldRuntime } from "@spellweft/world-runtime";
import { createCombatProvider } from "./providers/combatEntities.ts";
import { createWorldMicroProvider } from "./providers/worldMicro.ts";
import { createExplorationProvider } from "./providers/exploration.ts";
import { createLocationProgressProvider } from "./providers/locationProgress.ts";
import { createRunStateProvider } from "./providers/runState.ts";
import { createSpellWandProvider } from "./providers/spellWand.ts";
import { createWorldGenProvider } from "./providers/worldGen.ts";
import { WorldChunksProvider } from "./providers/worldChunks.ts";
import { collectSimulationDigest, type SimulationDigestResult } from "./digest.ts";
import { belongsToProfile, COMPONENT, emptyScratch, runIdFor, type SaveTarget } from "./types.ts";
import { SAVE_VERSIONS } from "./version.ts";
import { terrainDigest } from "./worldDigest.ts";
import { adventureTerrainProvider, withFrozenTerrain } from "./terrainConsistency.ts";
import { createSerialSaveChain } from "./autosave.ts";

/** 允许注入的写入失败类型；只用于验收「写失败不能报告成功」 */
export type SaveFaultKind = "quota-exceeded" | "write-failed" | "revision-conflict";

/** 故障发生在哪一步：分片提交 / 信封提交。两步是独立的原子提交，必须分别验证 */
type FaultStage = "chunks" | "envelope";

interface FaultPlan {
  /** 剩余需要失败的提交次数；0 = 不注入 */
  remaining: number;
  kind: SaveFaultKind;
  stage: FaultStage;
}

/**
 * 存储故障注入装饰器。
 *
 * 为什么在适配器这一层注入：只有拦在**真正确认写入**的那一步，才能验证
 * 「配额不足/事务失败时旧存档仍然有效、且没有被部分覆盖」这条性质。
 * 在业务层假装失败是测不出这个的。
 */
class FaultySaveStorage implements SaveStorageAdapter {
  readonly kind: string;
  readonly #inner: SaveStorageAdapter;
  readonly #plan: FaultPlan;

  constructor(inner: SaveStorageAdapter, plan: FaultPlan) {
    this.#inner = inner;
    this.#plan = plan;
    this.kind = inner.kind + "+fault";
  }

  readPointer = (runId: string) => this.#inner.readPointer(runId);
  listPointers = () => this.#inner.listPointers();
  readRecord = (key: string) => this.#inner.readRecord(key);
  readActiveRunId = () => this.#inner.readActiveRunId();
  writeActiveRunId = (runId: string | null) => this.#inner.writeActiveRunId(runId);
  deleteRun = (runId: string) => this.#inner.deleteRun(runId);
  pruneRecords = (keepKeys?: readonly string[]) => this.#inner.pruneRecords(keepKeys);

  async commitSave(input: Parameters<SaveStorageAdapter["commitSave"]>[0]) {
    if (this.#plan.remaining > 0 && this.#plan.stage === "envelope") {
      this.#plan.remaining -= 1;
      return { ok: false as const, reason: this.#plan.kind, message: "注入故障：" + this.#plan.kind };
    }
    return this.#inner.commitSave(input);
  }
}

class FaultyChunkStorage implements ChunkStorageAdapter {
  readonly kind: string;
  readonly #inner: ChunkStorageAdapter;
  readonly #plan: FaultPlan;

  constructor(inner: ChunkStorageAdapter, plan: FaultPlan) {
    this.#inner = inner;
    this.#plan = plan;
    this.kind = inner.kind + "+fault";
  }

  readChunkPointer = (runId: string) => this.#inner.readChunkPointer(runId);
  listChunkPointers = () => this.#inner.listChunkPointers();
  readManifest = (chunkSetId: string) => this.#inner.readManifest(chunkSetId);
  readFragment = (chunkSetId: string, chunkId: string) => this.#inner.readFragment(chunkSetId, chunkId);
  deleteChunkSet = (chunkSetId: string) => this.#inner.deleteChunkSet(chunkSetId);
  deleteRunChunks = (runId: string) => this.#inner.deleteRunChunks(runId);
  pruneChunks = (keepSetIds?: readonly string[]) => this.#inner.pruneChunks(keepSetIds);

  async commitChunkSet(input: Parameters<ChunkStorageAdapter["commitChunkSet"]>[0]) {
    if (this.#plan.remaining > 0 && this.#plan.stage === "chunks") {
      this.#plan.remaining -= 1;
      return { ok: false as const, reason: this.#plan.kind, message: "注入故障：" + this.#plan.kind };
    }
    return this.#inner.commitChunkSet(input);
  }
}

export interface SaveReport {
  ok: boolean;
  code?: string;
  message?: string;
  runId: string;
  revision?: number;
  tick?: number;
  chunkSetId?: string;
  chunkCount?: number;
  modifiedChunks?: number;
  pristineChunks?: number;
  /** 信封落盘字节数（近似：按 UTF-16 长度计） */
  envelopeBytes?: number;
  /** 区块分片落盘字节数（压缩后） */
  storedChunkBytes?: number;
  rawChunkBytes?: number;
  savedAt?: string;
  durationMs: number;
  /** 保存流程各阶段的时间点（诊断用，报告里会直接给玩家看得懂的措辞） */
  stages: string[];
}

export interface RestoredRuntime {
  kit?: import("./types.ts").AdventureKit;
  wandRun?: SaveTarget["wandRun"];
  runId: string;
  world: WorldRuntime;
  combat: CombatState;
  locationProgress: LocationProgress;
  /** 探索账本快照（区域足迹 / 事件 / 本局采集）；旧档没有这个字段时为 undefined */
  exploration?: ExplorationSnapshot;
  controlMode: ControlMode;
  wandVariantIndex: number;
  presetIndex: number | null;
}

export interface LoadReport {
  ok: boolean;
  code?: string;
  message?: string;
  runId?: string;
  revision?: number;
  tick?: number;
  warnings: string[];
  durationMs: number;
  fellBackToPrevious?: boolean;
  /** 只有 ok === true 且完整恢复（requireComplete）时才有值 */
  restored?: RestoredRuntime;
  /** 恢复后的地形摘要与存档记录值是否一致（false = 地形没恢复对） */
  terrainVerified?: boolean;
}

export interface SaveInfo {
  runId: string;
  revision: number;
  tick: number;
  savedAt: string;
  sizeBytes: number;
  schemaVersion: number;
  active: boolean;
}

export interface AdventureSaveServiceOptions {
  target: SaveTarget;
  /** 只要求 SimulationGate 契约（getTick + 可嵌套 pause），测试可以直接给假门控 */
  gate: SimulationGateContract;
  /** 测试注入：默认用 IndexedDB（浏览器） */
  saveStorage?: SaveStorageAdapter;
  chunkStorage?: ChunkStorageAdapter;
  now?: () => Date;
  codec?: CompressionCodec;
}

/**
 * 一次保存里允许的 tick 偏斜上限（主控裁定契约，ISSUE-107）。
 *
 * 为什么是 4：区块快照在冻结的 tick 采集，信封由 SaveManager 内部再读一次 Gate，
 * 两次取样之间通常只差几个批处理 tick；超过这个量级就不是抖动了，而是「世界快照
 * 与信封描述的不是同一时刻」——继续当成功会写出「HUD 说已保存、世界实际落后上千
 * tick」的坏档（Reviewer F 实测 delta=1207 仍报成功）。
 */
export const TICK_SKEW_TOLERANCE = 4;

/**
 * 信封 tick 与区块集 tick 的关系（四态，ISSUE-107）。
 * - aligned：完全一致；
 * - world-lags：信封比区块集新，且偏斜在容差内 → 可随信封指针恢复，只记警告；
 * - tick-skew-exceeded：信封比区块集新，但超出容差 → 必须失败（新增，P0-2）；
 * - envelope-older：信封比区块集旧 → 提交把指针指回更早的世界，必须失败。
 */
export type TickSkew =
  | { kind: "aligned" }
  | { kind: "world-lags"; delta: number }
  | { kind: "tick-skew-exceeded"; delta: number }
  | { kind: "envelope-older"; delta: number };

export function evaluateTickSkew(envelopeTick: number, chunkTick: number): TickSkew {
  const delta = envelopeTick - chunkTick;
  if (delta === 0) return { kind: "aligned" };
  if (delta < 0) return { kind: "envelope-older", delta: -delta };
  if (delta <= TICK_SKEW_TOLERANCE) return { kind: "world-lags", delta };
  return { kind: "tick-skew-exceeded", delta };
}

/** 提交成功后对 tick 偏斜的处置：失败必须回 #fail，成功最多带一条 stage 警告 */
export type TickSkewDecision =
  | { ok: true; stage?: string }
  | { ok: false; code: "tick-mismatch"; message: string };

/**
 * 把四态关系翻译成「这次保存怎么报」。
 *
 * 单列一个函数是为了能直接测「delta=1207 必须失败」，而又不必搭一整套 SaveTarget
 * （真实区块采集要 8 个 provider 全部成功才走得到提交，仓库里没有现成 harness）。
 */
export function decideTickSkew(envelopeTick: number, chunkTick: number): TickSkewDecision {
  const skew = evaluateTickSkew(envelopeTick, chunkTick);
  if (skew.kind === "aligned") return { ok: true };
  if (skew.kind === "world-lags") {
    return {
      ok: true,
      stage:
        "注意：信封 Tick " + String(envelopeTick) + " 比区块集 Tick " + String(chunkTick) +
        " 新 " + String(skew.delta) + "（在容差 " + String(TICK_SKEW_TOLERANCE) + " 内，信封已提交，指针有效）",
    };
  }
  if (skew.kind === "tick-skew-exceeded") {
    return {
      ok: false,
      code: "tick-mismatch",
      message:
        "信封 Tick " + String(envelopeTick) + " 比区块集 Tick " + String(chunkTick) +
        " 新 " + String(skew.delta) + "，超出容差 " + String(TICK_SKEW_TOLERANCE) +
        "：世界快照与信封不是同一时刻，本次保存不报告成功",
    };
  }
  return {
    ok: false,
    code: "tick-mismatch",
    message:
      "信封 Tick " + String(envelopeTick) + " 早于区块集 Tick " + String(chunkTick) +
      "（提交把指针指回了更早的世界状态）",
  };
}


export class AdventureSaveService {
  readonly #target: SaveTarget;
  readonly #gate: SimulationGateContract;
  readonly #saveManager: SaveManager;
  readonly #chunkService: ChunkedSaveService;
  readonly #bridge: ChunkedWorldBridge;
  readonly #chunkProvider: WorldChunksProvider;
  // 所有 provider 共用一份恢复现场。分片落盘和读档不能交叉，否则会采到半装载的世界。
  readonly #access = createSerialSaveChain();
  readonly #faultPlan: FaultPlan = { remaining: 0, kind: "write-failed", stage: "chunks" };
  readonly #closeHandlers: Array<() => Promise<void>> = [];

  constructor(options: AdventureSaveServiceOptions) {
    this.#target = options.target;
    this.#gate = options.gate;
    const saveInner = options.saveStorage ?? new IndexedDbSaveAdapter();
    const chunkInner = options.chunkStorage ?? new IndexedDbChunkStorage();
    if (options.saveStorage === undefined) {
      this.#closeHandlers.push(async () => {
        await (saveInner as IndexedDbSaveAdapter).close();
      });
    }
    if (options.chunkStorage === undefined) {
      this.#closeHandlers.push(() => (chunkInner as IndexedDbChunkStorage).close());
    }
    const saveStorage: SaveStorageAdapter = new FaultySaveStorage(saveInner, this.#faultPlan);
    const chunkStorage: ChunkStorageAdapter = new FaultyChunkStorage(chunkInner, this.#faultPlan);

    this.#chunkService = new ChunkedSaveService({
      storage: chunkStorage,
      codec: options.codec,
      now: options.now,
    });
    this.#chunkProvider = new WorldChunksProvider(this.#target);
    this.#bridge = new ChunkedWorldBridge({
      service: this.#chunkService,
      provider: this.#chunkProvider,
      worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion,
      id: COMPONENT.worldChunks,
      version: 1,
      // 没有世界区块就没有冒险：缺它必须直接拒绝恢复
      required: true,
    });

    this.#saveManager = new SaveManager({
      storage: saveStorage,
      versions: SAVE_VERSIONS,
      gate: options.gate,
      versionPolicy: strictVersionPolicy,
      now: options.now,
    });
    for (const provider of this.#providers()) this.#saveManager.registerProvider(provider);
  }

  #providers(): SnapshotProvider[] {
    return [
      createWorldGenProvider(this.#target, runId => this.#bridge.peek(runId)),
      adventureTerrainProvider(this.#target, this.#bridge, this.#chunkService, this.#chunkProvider,
        (envelope, chunks) => decideTickSkew(envelope, chunks).ok),
      // 微块必须在区块分片之后恢复：restoreMicro 会校验每块覆盖的区块是否存在
      createWorldMicroProvider(this.#target),
      createSpellWandProvider(this.#target),
      createCombatProvider(this.#target),
      createRunStateProvider(this.#target),
      createLocationProgressProvider(this.#target),
      // 探索账本依赖 world.gen：区域 id 必须绑在同一张地图上
      createExplorationProvider(this.#target),
    ] as SnapshotProvider[];
  }

  /** 已注册的组件 id（与 envelope.components 的顺序/内容对齐，供报告与测试核对） */
  get componentIds(): string[] {
    return this.#saveManager.providerIds.slice().sort();
  }

  /** 依赖缺失（requires 指向未注册组件）——正常必须为空 */
  get missingDependencies(): Array<{ providerId: string; missing: string[] }> {
    return this.#saveManager.missingDependencies();
  }

  get saveManager(): SaveManager {
    return this.#saveManager;
  }

  get chunkService(): ChunkedSaveService {
    return this.#chunkService;
  }

  /** 当前权威状态摘要（场景 E 的比对基准） */
  digest(): SimulationDigestResult {
    return collectSimulationDigest(this.#target);
  }

  /**
   * 注入写入失败（验收用）。null 表示清除。
   *
   * stage 决定失败发生在「分片提交」还是「信封提交」：
   * 前者是「世界写失败」，后者是「世界写成功但主存档没成」——两者的用户可见语义必须一致，
   * 但数据侧的结果不同（后者会留下一个没有信封引用的孤儿区块集），必须分别验证。
   */
  injectFailure(kind: SaveFaultKind | null, options: { times?: number; stage?: FaultStage } = {}): void {
    this.#faultPlan.kind = kind ?? "write-failed";
    this.#faultPlan.stage = options.stage ?? "chunks";
    this.#faultPlan.remaining = kind === null ? 0 : Math.max(1, options.times ?? 1);
  }

  /**
   * 只保留「真正的冒险存档」。
   *
   * 大厅档案（runId = hub.*）与冒险存档共用同一个 IndexedDB，它们各自是一份合法记录，
   * 但大厅档案只含 hub.profile 组件。历史上 latestSummary() 直接取 listSaves() 里
   * active 或最新的那条，于是「继续冒险」会把大厅档案当成冒险存档读，
   * requireComplete 立刻判 restore-incomplete —— 表现为「点继续冒险却开了新局」
   * （ISSUE-20261102-002 的真实断点）。
   *
   * 判定用两条：本局 runId（runId 由世界种子派生，刷新后同种子即相同），
   * 或记录里确实带 world.chunks 组件（另一张地图的冒险存档也允许接管）。
   */
  #adventureSummaries(summaries: SaveSummary[]): SaveSummary[] {
    return summaries.filter(
      (summary) =>
        summary.valid && belongsToProfile(summary.runId, this.#target.profileKey, this.#target.legacySlot) &&
        (summary.runId === this.#target.runId || summary.componentIds.includes(COMPONENT.worldChunks)),
    );
  }

  /** 是否存在可继续的存档 */
  async hasSave(): Promise<boolean> {
    return (await this.latestSummary()) !== null;
  }

  /** 存档摘要（主菜单展示「继续冒险」用） */
  async latestSummary(requestedId?: string): Promise<SaveSummary | null> {
    return this.#access.run(() => this.#readSummary(requestedId));
  }

  /** 仅自持有串行队列时读取。避免 loadLatest 在队列中等待自己。 */
  async #readSummary(requestedId?: string): Promise<SaveSummary | null> {
    const summaries = await this.#saveManager.listSaves();
    const adventures = this.#adventureSummaries(summaries);
    if (adventures.length === 0) return null;
    // 大厅明确选择的槽已消失时，不可回退到另一局。无选择才取保存时间最新的冒险。
    if (requestedId) return adventures.find(summary => summary.runId === requestedId) ?? null;
    return adventures[0] ?? null;
  }

  /**
   * 保存当前冒险。
   * 顺序见文件头注释；任何一步失败都不会让玩家看到「保存成功」。
   */
  async saveNow(reason: SaveReason = "manual"): Promise<SaveReport> {
    const startedAt = Date.now();
    const stages: string[] = [];
    const runId = this.#target.runId;
    if (!belongsToProfile(runId, this.#target.profileKey, this.#target.legacySlot)) {
      return this.#fail(runId, "run-changed", "存档与当前档案不一致", startedAt, stages);
    }
    // 冻结模拟：整个采集 + 写盘期间世界不推进（异常路径由 finally 解冻）
    const world = this.#target.world;
    const resume = this.#gate.pause(reason);
    return this.#access.run<SaveReport>(() => withFrozenTerrain(world, async () => {
      if (runId !== this.#target.runId || world !== this.#target.world) {
        return this.#fail(runId, "run-changed", "存档排队期间冒险已切换", startedAt, stages);
      }
      const tick = this.#gate.getTick();
      stages.push("冻结模拟@tick " + String(tick));

      const chunkOutcome = await this.#chunkService.save({
        runId,
        simulationTick: tick,
        provider: this.#chunkProvider,
        worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion,
      });
      if (!chunkOutcome.ok) {
        return this.#fail(runId, chunkOutcome.code, "区块快照写入失败：" + chunkOutcome.message, startedAt, stages);
      }
      const manifest: ChunkSetManifest = chunkOutcome.manifest;
      if (manifest.simulationTick !== tick) {
        return this.#fail(
          runId,
          "tick-mismatch",
          "区块快照的 Tick " + String(manifest.simulationTick) + " 与采集 Tick " + String(tick) + " 不一致",
          startedAt,
          stages,
        );
      }
      stages.push(
        "区块集已发布 " + manifest.chunkSetId +
          "（" + String(manifest.chunkCount) + " 块 / modified " + String(manifest.modifiedCount) + "）",
      );
      // 先登记引用，再采集信封：envelope 里的 world 组件只是这个 chunkSetId
      this.#bridge.attach(runId, manifest);

      const outcome: SaveOutcome = await this.#saveManager.saveNow({ runId, reason });
      if (!outcome.ok) {
        // 主存档没成：不报告成功。新区块集可能已落盘，但没有任何信封指向它，
        // 旧信封仍指向旧区块集 → 旧存档可用（不需要也不应该删掉新数据）
        return this.#fail(runId, outcome.code, outcome.message, startedAt, stages);
      }
      // 信封已经提交成功（指针指向它），但 tick 偏斜必须按契约判定：
      // 容差内只记警告；超出容差或信封更旧一律回到 #fail，绝不把坏档报成「已保存」。
      const decision = decideTickSkew(outcome.envelope.simulationTick, manifest.simulationTick);
      if (!decision.ok) {
        return this.#fail(runId, decision.code, decision.message, startedAt, stages);
      }
      if (decision.stage) stages.push(decision.stage);
      if (outcome.envelope.revision !== manifest.revision) {
        stages.push(
          "注意：信封 revision " + String(outcome.envelope.revision) +
            " 与区块集 revision " + String(manifest.revision) + " 不同（两者独立计数，靠 chunkSetId 关联）",
        );
      }
      stages.push("信封已提交 revision " + String(outcome.envelope.revision));
      // 最后一次写入「当前冒险」引用：只有真的发布成功才更新它
      await this.#saveManager.setActiveRun(runId);
      stages.push("当前冒险引用已更新");
      return {
        ok: true,
        runId,
        revision: outcome.envelope.revision,
        tick: outcome.envelope.simulationTick,
        chunkSetId: manifest.chunkSetId,
        chunkCount: manifest.chunkCount,
        modifiedChunks: manifest.modifiedCount,
        pristineChunks: manifest.pristineCount,
        envelopeBytes: approximateBytes(outcome.record),
        storedChunkBytes: manifest.storedBytes,
        rawChunkBytes: manifest.rawBytes,
        savedAt: outcome.envelope.savedAt,
        durationMs: Date.now() - startedAt,
        stages,
      };
    })).finally(resume);
  }

  /**
   * 恢复最近一次冒险。
   *
   * requireComplete 与 strict 策略在正式入口写死：任何组件缺口都必须失败，
   * 「恢复了一半的世界」绝不允许进入游戏。
   */
  async loadLatest(): Promise<LoadReport> {
    return this.#access.run<LoadReport>(async () => {
      const summary = await this.#readSummary();
      if (!summary) return { ok: false, code: "not-found", message: "没有可继续的存档", warnings: [], durationMs: 0 };
      return this.#readRun(summary.runId);
    });
  }

  async loadRun(runId: string): Promise<LoadReport> {
    return this.#access.run(() => this.#readRun(runId));
  }

  async #readRun(runId: string): Promise<LoadReport> {
    if (!belongsToProfile(runId, this.#target.profileKey, this.#target.legacySlot)) {
      return { ok: false, code: "not-found", message: "此冒险不属于当前档案", runId, warnings: [], durationMs: 0 };
    }
    try {
      return await this.#restore(runId);
    } finally {
      // 存储适配器异常也不能让下一次写入误用临时世界。
      this.#target.scratch = emptyScratch();
    }
  }

  async #restore(runId: string): Promise<LoadReport> {
    const startedAt = Date.now();
    // 每次恢复都从干净的 scratch 开始：上一次失败的残留绝不能混进新世界
    this.#target.scratch = emptyScratch();
    const outcome: LoadOutcome = await this.#saveManager.load(runId, {
      apply: true,
      restorePolicy: "strict",
      requireComplete: true,
    });
    const durationMs = Date.now() - startedAt;
    if (!outcome.ok) {
      return {
        ok: false,
        code: outcome.report.code,
        message: outcome.report.message,
        runId,
        warnings: [...outcome.report.issues, ...outcome.report.componentIssues].map(issue => issue.message),
        durationMs,
      };
    }
    const scratch = this.#target.scratch;
    if (!outcome.complete || !scratch.world || !scratch.combat || !scratch.locationProgress) {
      return {
        ok: false,
        code: "restore-incomplete",
        message:
          "恢复不完整：未恢复组件 " + outcome.unrestoredComponents.join(",") +
            "（requireComplete=true 时不允许进入游戏）",
        runId,
        warnings: outcome.warnings,
        durationMs,
      };
    }
    // 后置校验：地形摘要必须与存档记录一致。
    // 分片校验和对了也不代表拼装对了（顺序/重映射/基线错位都可能让世界「看起来正常」）
    if (this.#target.profileKey && runId !== runIdFor(scratch.world.world.seedInput,
        this.#target.profileKey, this.#target.legacySlot)) {
      return { ok: false, code: "not-found", message: "冒险槽与世界种子不一致", runId, warnings: [], durationMs };
    }
    const actualDigest = terrainDigest(scratch.world);
    const expectedDigest = scratch.terrainDigest;
    if (expectedDigest !== undefined && actualDigest !== expectedDigest) {
      return {
        ok: false,
        code: "terrain-mismatch",
        message: "地形摘要不一致：存档 " + expectedDigest + "，恢复后 " + actualDigest,
        runId,
        warnings: outcome.warnings,
        durationMs,
      };
    }
    // 只信本次恢复的地图、领取记录和守卫。旧局可能恰好有同号敌人，不得用作旁证。
    const exploration = scratch.exploration;
    const raw = exploration?.version === 2 ? exploration.encounters : undefined;
    const encounters = verifiedEncounters(raw, scratch.combat.enemies, {
      directory: scratch.world.locations,
      progress: scratch.locationProgress,
      choices: exploration?.choices,
    });
    const detached = detachOrphanGuards(scratch.combat.enemies, encounters);
    if (detached || (raw !== undefined && (!Array.isArray(raw) || raw.length !== encounters.length))) {
      scratch.notes.push("部分守卫归属无法核实，已保留敌人与原进度，请回到对应地点重新挑战。");
    }
    const restored: RestoredRuntime = {
      runId,
      world: scratch.world,
      combat: scratch.combat,
      wandRun: scratch.wandRun,
      kit: scratch.kit,
      locationProgress: scratch.locationProgress,
      exploration: exploration && { ...exploration, encounters },
      controlMode: this.#target.controlMode,
      wandVariantIndex: this.#target.wandVariantIndex,
      presetIndex: this.#target.presetIndex,
    };
    const warnings = [...outcome.warnings, ...scratch.notes];
    await this.#saveManager.setActiveRun(runId);
    return {
      ok: true,
      runId,
      revision: outcome.envelope.revision,
      tick: outcome.envelope.simulationTick,
      warnings,
      durationMs,
      fellBackToPrevious: outcome.fellBackToPrevious,
      restored,
      terrainVerified: expectedDigest !== undefined,
    };
  }

  /** 删除该 run 的全部存档（只清本地） */
  async deleteSave(runId: string = this.#target.runId): Promise<void> {
    await this.#access.run(async () => {
      if (!belongsToProfile(runId, this.#target.profileKey, this.#target.legacySlot)) {
        throw new Error("拒绝清理其他档案的冒险");
      }
      await this.#saveManager.deleteSave(runId);
      await this.#chunkService.storage.deleteRunChunks(runId);
    });
  }

  /** 关闭底层连接（页面卸载时调用） */
  async close(): Promise<void> {
    await this.#access.run(async () => {
      await Promise.all(this.#closeHandlers.map(close => close()));
    });
  }

  #fail(runId: string, code: string, message: string, startedAt: number, stages: string[]): SaveReport {
    return { ok: false, code, message, runId, durationMs: Date.now() - startedAt, stages };
  }

}

/** 信封落盘体积的近似值：payload 是 UTF-16 字符串，ASCII 场景与字节数一致 */
function approximateBytes(record: StoredSaveRecord): number {
  return record.payload.length + record.checksum.length + record.key.length + 64;
}
