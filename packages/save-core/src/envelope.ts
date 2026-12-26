import type { SaveVersionManifest } from "./version";

/**
 * 单个模块的状态快照。
 *
 * 每个组件自带 providerId / providerVersion：
 * 任意模块都能独立演进自己的数据格式（比如战斗状态加字段），
 * 不需要抬升整个存档的 schemaVersion，也不会连累其他模块的迁移。
 */
export interface ComponentSnapshot<TData = unknown> {
  providerId: string;
  providerVersion: number;
  /** 采集该组件时的模拟 Tick；必须与 envelope.simulationTick 一致，否则快照是撕裂的 */
  simulationTick: number;
  data: TData;
}

export type ComponentSnapshotMap = Record<string, ComponentSnapshot>;

/**
 * 版本化存档信封。
 *
 * 刻意设计成「元信息 + 组件集合」，而不是一个扁平的巨大游戏状态对象：
 * 新模块接入只需要注册 provider；旧存档缺少某组件时，由该 provider 是否 required
 * 决定「降级带着缺口恢复」还是「直接拒绝恢复」，而不是让整个存档格式重来一次。
 */
export interface SaveEnvelope {
  schemaVersion: number;
  gameContentVersion: string;
  worldGeneratorVersion: string;
  worldSimulationVersion: string;
  spellEngineVersion: string;
  runId: string;
  /** 快照对应的模拟 Tick：所有组件都在这个 Tick 边界上采集 */
  simulationTick: number;
  /** 同一 run 的保存序号，从 1 开始单调递增；用于本地乐观并发与云端冲突判定 */
  revision: number;
  /** 本次冒险第一次保存的时间；同一 run 后续保存保持不变 */
  createdAt: string;
  /** 本次写入时间，每次保存都会刷新 */
  savedAt: string;
  components: ComponentSnapshotMap;
}

export interface CreateEnvelopeInput extends SaveVersionManifest {
  runId: string;
  simulationTick: number;
  revision: number;
  createdAt: string;
  savedAt: string;
  components: ComponentSnapshotMap;
}

/** 组装信封；只做字段搬运与浅拷贝，不做校验（校验在 codec 里统一做） */
export function createEnvelope(input: CreateEnvelopeInput): SaveEnvelope {
  return {
    schemaVersion: input.schemaVersion,
    gameContentVersion: input.gameContentVersion,
    worldGeneratorVersion: input.worldGeneratorVersion,
    worldSimulationVersion: input.worldSimulationVersion,
    spellEngineVersion: input.spellEngineVersion,
    runId: input.runId,
    simulationTick: input.simulationTick,
    revision: input.revision,
    createdAt: input.createdAt,
    savedAt: input.savedAt,
    components: { ...input.components },
  };
}

/** 组件 id 列表（排序后输出，便于日志与测试比较） */
export function componentIds(envelope: SaveEnvelope): string[] {
  return Object.keys(envelope.components).sort();
}

/** 从信封里抽出四个内容版本 + schemaVersion，用于版本判定 */
export function toVersionManifest(envelope: SaveEnvelope): SaveVersionManifest {
  return {
    schemaVersion: envelope.schemaVersion,
    gameContentVersion: envelope.gameContentVersion,
    worldGeneratorVersion: envelope.worldGeneratorVersion,
    worldSimulationVersion: envelope.worldSimulationVersion,
    spellEngineVersion: envelope.spellEngineVersion,
  };
}

/**
 * runId 允许字符：写进记录主键，也参与云端路径，必须避免分隔符与转义问题。
 * 记录主键格式是 runId + "#r" + revision，所以 "#" 不能出现在 runId 里。
 */
const RUN_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function isValidRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID_PATTERN.test(value);
}

/**
 * 宽松 ISO 8601 时间戳判定。
 * 只要求「能被 Date.parse 解析且带 T」，因为存档时间戳只用于排序与展示，
 * 不参与一致性判定，没必要引入严格的格式解析器。
 */
export function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !value.includes("T")) return false;
  return Number.isFinite(Date.parse(value));
}
