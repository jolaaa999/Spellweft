import type { ComponentSnapshot, SaveEnvelope } from "./envelope";
import { isIsoTimestamp, isValidRunId } from "./envelope";
import { INTEGRITY_ALGORITHM, checksumPayload, stableStringify } from "./integrity";

/** 一条校验问题；path 指向数据位置，便于把「哪个组件坏了」直接抛给玩家/日志 */
export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

/**
 * 落盘记录：信封 + 完整性戳 + 少量索引字段。
 *
 * 索引字段（runId / revision / savedAt / schemaVersion）是为了「列出存档」时不必解析 payload：
 * 解析整份世界快照很贵，而存档列表要频繁刷新。
 */
export interface StoredSaveRecord {
  key: string;
  runId: string;
  revision: number;
  schemaVersion: number;
  savedAt: string;
  algorithm: string;
  checksum: string;
  /** 稳定序列化后的 envelope 文本；读取方必须先校验 checksum 再解析 */
  payload: string;
}

/**
 * 记录主键：runId + 自增 revision。
 * 因为 revision 单调递增，新保存永远不会覆盖旧记录，
 * 「保留上一有效版本」因此不需要复制数据，只是指针指向不同 key。
 */
export function recordKeyOf(runId: string, revision: number): string {
  return runId + "#r" + revision;
}

export interface EncodedEnvelope {
  payload: string;
  checksum: string;
  algorithm: string;
}

/** 序列化 + 计算校验和；非 JSON 数据会在这里抛 SaveSerializationError */
export function encodeEnvelope(envelope: SaveEnvelope): EncodedEnvelope {
  const payload = stableStringify(envelope);
  return { payload, checksum: checksumPayload(payload), algorithm: INTEGRITY_ALGORITHM };
}

export function createRecord(envelope: SaveEnvelope): StoredSaveRecord {
  const encoded = encodeEnvelope(envelope);
  return {
    key: recordKeyOf(envelope.runId, envelope.revision),
    runId: envelope.runId,
    revision: envelope.revision,
    schemaVersion: envelope.schemaVersion,
    savedAt: envelope.savedAt,
    algorithm: encoded.algorithm,
    checksum: encoded.checksum,
    payload: encoded.payload,
  };
}

export type DecodeResult =
  | { ok: true; envelope: SaveEnvelope }
  | { ok: false; issues: ValidationIssue[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVersionString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

/**
 * 结构校验：不信任任何来自存储的字节。
 *
 * 除了「字段缺失」这类明显问题，这里还强制两条一致性约束：
 * 1. 每个组件的 simulationTick 必须等于 envelope.simulationTick —— 否则这份存档就是
 *    在不同 Tick 上拼出来的撕裂快照，恢复后世界会自相矛盾；
 * 2. revision / simulationTick 必须是非负整数 —— 它们是排序与冲突判定的依据，
 *    出现 1.5 或 -1 说明数据已经被改坏。
 */
export function validateEnvelopeShape(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainObject(value)) {
    return [{ path: "$", code: "not-an-object", message: "存档根节点不是对象" }];
  }

  const push = (path: string, code: string, message: string) => issues.push({ path, code, message });

  if (!Number.isInteger(value.schemaVersion)) {
    push("schemaVersion", "invalid-field", "schemaVersion 必须是整数");
  }
  for (const field of ["gameContentVersion", "worldGeneratorVersion", "worldSimulationVersion", "spellEngineVersion"] as const) {
    if (!isVersionString(value[field])) {
      push(field, "invalid-field", field + " 必须是非空版本字符串");
    }
  }
  if (!isValidRunId(value.runId)) {
    push("runId", "invalid-field", "runId 缺失或含有非法字符");
  }
  if (!Number.isInteger(value.simulationTick) || (value.simulationTick as number) < 0) {
    push("simulationTick", "invalid-field", "simulationTick 必须是非负整数");
  }
  if (!Number.isInteger(value.revision) || (value.revision as number) < 1) {
    push("revision", "invalid-field", "revision 必须是从 1 开始的正整数");
  }
  if (!isIsoTimestamp(value.createdAt)) {
    push("createdAt", "invalid-field", "createdAt 必须是 ISO 8601 时间戳");
  }
  if (!isIsoTimestamp(value.savedAt)) {
    push("savedAt", "invalid-field", "savedAt 必须是 ISO 8601 时间戳");
  }

  const components = value.components;
  if (!isPlainObject(components)) {
    push("components", "invalid-field", "components 必须是对象");
    return issues;
  }
  if (Object.keys(components).length === 0) {
    push("components", "empty", "存档不含任何组件快照");
    return issues;
  }

  const envelopeTick = value.simulationTick;
  for (const [id, snapshot] of Object.entries(components)) {
    const path = "components." + id;
    if (!isPlainObject(snapshot)) {
      push(path, "invalid-field", "组件快照必须是对象");
      continue;
    }
    if (snapshot.providerId !== id) {
      push(path + ".providerId", "mismatch", "providerId 与组件键不一致");
    }
    if (!Number.isInteger(snapshot.providerVersion) || (snapshot.providerVersion as number) < 1) {
      push(path + ".providerVersion", "invalid-field", "providerVersion 必须是正整数");
    }
    if (snapshot.simulationTick !== envelopeTick) {
      push(
        path + ".simulationTick",
        "tick-mismatch",
        "组件 Tick(" + String(snapshot.simulationTick) + ") 与信封 Tick(" + String(envelopeTick) + ") 不一致，快照被撕裂",
      );
    }
    if (!("data" in snapshot)) {
      push(path + ".data", "missing", "组件缺少 data 字段");
    }
  }

  return issues;
}

/**
 * 解码落盘记录：校验和 → 解析 → 结构校验 → 与索引字段自洽。
 *
 * 校验和放在最前面：损坏的 payload 解析出来可能是任意形状，
 * 先确认字节没被动过，后面的校验才有意义。
 */
export function decodeRecord(record: StoredSaveRecord): DecodeResult {
  const issues: ValidationIssue[] = [];

  if (record.algorithm !== INTEGRITY_ALGORITHM) {
    issues.push({
      path: "algorithm",
      code: "unsupported-algorithm",
      message: "不支持的校验算法：" + String(record.algorithm),
    });
    return { ok: false, issues };
  }

  const actual = checksumPayload(record.payload);
  if (actual !== record.checksum) {
    issues.push({
      path: "checksum",
      code: "checksum-mismatch",
      message: "校验和不匹配（记录 " + record.checksum + "，实际 " + actual + "），数据已损坏或被改动",
    });
    return { ok: false, issues };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(record.payload);
  } catch {
    issues.push({ path: "$", code: "invalid-json", message: "存档内容不是合法 JSON" });
    return { ok: false, issues };
  }

  issues.push(...validateEnvelopeShape(parsed));
  if (issues.length > 0) return { ok: false, issues };

  const envelope = parsed as SaveEnvelope;
  // 索引字段与信封必须自洽，否则说明记录是被拼接/串档出来的
  if (envelope.runId !== record.runId) {
    issues.push({ path: "runId", code: "record-mismatch", message: "record.runId 与信封 runId 不一致" });
  }
  if (envelope.revision !== record.revision) {
    issues.push({ path: "revision", code: "record-mismatch", message: "record.revision 与信封 revision 不一致" });
  }
  if (envelope.schemaVersion !== record.schemaVersion) {
    issues.push({ path: "schemaVersion", code: "record-mismatch", message: "record.schemaVersion 与信封 schemaVersion 不一致" });
  }
  if (issues.length > 0) return { ok: false, issues };

  return { ok: true, envelope };
}

/**
 * 迁移后的信封自检：迁移写错字段是最容易发生的 bug，必须在写盘/恢复前拦住。
 * 目标 schemaVersion 的合法性由 MigrationRegistry 逐步校验，这里只管结构一致性。
 */
export function assertEnvelopeConsistent(envelope: SaveEnvelope): ValidationIssue[] {
  return validateEnvelopeShape(envelope);
}

/** 深拷贝组件数据：给测试与迁移用，避免调用方共享可变引用 */
export function cloneComponent<TData>(snapshot: ComponentSnapshot<TData>): ComponentSnapshot<TData> {
  return JSON.parse(JSON.stringify(snapshot)) as ComponentSnapshot<TData>;
}
