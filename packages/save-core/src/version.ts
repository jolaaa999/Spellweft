/**
 * 存档格式版本与各子系统内容版本的集中定义。
 *
 * 为什么拆成五个版本通道而不是一个版本号：
 * 世界生成器换参数、世界推演改规则、法术引擎改语义、内容表增删，
 * 都会让旧存档无法精确复现，但它们彼此独立，任何一个改动都不该逼其他模块一起跳版本。
 * 而 schemaVersion 只描述 envelope 的结构，由 save-core 独占，与游戏内容无关。
 */

/** 当前 envelope 结构版本；结构发生不兼容变化时才 +1 */
export const SAVE_SCHEMA_VERSION = 1;

/** 低于该值的存档不再支持读取（已经没有通往当前格式的迁移路径） */
export const MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 1;

export type VersionChannel =
  | "schemaVersion"
  | "gameContentVersion"
  | "worldGeneratorVersion"
  | "worldSimulationVersion"
  | "spellEngineVersion";

export const VERSION_CHANNELS: readonly VersionChannel[] = [
  "schemaVersion",
  "gameContentVersion",
  "worldGeneratorVersion",
  "worldSimulationVersion",
  "spellEngineVersion",
];

export interface SaveVersionManifest {
  schemaVersion: number;
  gameContentVersion: string;
  worldGeneratorVersion: string;
  worldSimulationVersion: string;
  spellEngineVersion: string;
}

export interface VersionCompatible {
  compatible: true;
  warnings: string[];
}

export interface VersionIncompatible {
  compatible: false;
  channel: VersionChannel;
  reason: string;
}

export type VersionCheckResult = VersionCompatible | VersionIncompatible;

/**
 * 版本判定策略。
 * 做成可注入接口，是为了让未来「内容热更只改文案」「法术引擎修 bug 但兼容旧数据」
 * 这类场景能在不改 save-core 的前提下放宽判定，同时又保留严格的默认行为。
 */
export interface VersionPolicy {
  check(saved: SaveVersionManifest, current: SaveVersionManifest): VersionCheckResult;
}

/**
 * schemaVersion 的区间校验：太旧（无迁移路径）和太新（未来版本写入的存档）都必须拒绝。
 * 太新被拒绝这一点很关键：旧客户端读到新存档时不能「试试看」，否则会把数据改坏。
 */
export function checkSchemaVersion(
  saved: number,
  current: number,
): VersionIncompatible | null {
  if (!Number.isInteger(saved) || saved < MIN_SUPPORTED_SAVE_SCHEMA_VERSION) {
    return {
      compatible: false,
      channel: "schemaVersion",
      reason: "存档 schemaVersion=" + String(saved) + " 低于最低支持版本 " + String(MIN_SUPPORTED_SAVE_SCHEMA_VERSION),
    };
  }
  if (saved > current) {
    return {
      compatible: false,
      channel: "schemaVersion",
      reason: "存档 schemaVersion=" + String(saved) + " 由更新版本的客户端写入，当前仅支持到 " + String(current),
    };
  }
  return null;
}

/** 严格策略：schemaVersion 落在支持区间内，其余四个版本通道必须完全一致 */
export const strictVersionPolicy: VersionPolicy = {
  check(saved, current) {
    const schemaIssue = checkSchemaVersion(saved.schemaVersion, current.schemaVersion);
    if (schemaIssue) return schemaIssue;

    for (const channel of VERSION_CHANNELS) {
      if (channel === "schemaVersion") continue;
      if (saved[channel] !== current[channel]) {
        return {
          compatible: false,
          channel,
          reason: channel + " 不一致：存档 " + saved[channel] + "，当前 " + current[channel],
        };
      }
    }
    return { compatible: true, warnings: [] };
  },
};

export interface TolerantVersionOptions {
  /** 允许不一致但只在报告里告警的通道 */
  ignore?: readonly VersionChannel[];
  /** 内容表的兼容旧版本白名单（纯文案/数值微调时可放行） */
  compatibleContentVersions?: readonly string[];
  /** 法术引擎的兼容旧版本白名单 */
  compatibleSpellEngineVersions?: readonly string[];
}

/**
 * 宽松策略：仍然严格校验 schemaVersion 与世界相关的两个版本（世界不一致基本等于坏档），
 * 只对内容表 / 法术引擎放开白名单。
 */
export function createTolerantVersionPolicy(options: TolerantVersionOptions = {}): VersionPolicy {
  const ignore = new Set<VersionChannel>(options.ignore ?? []);
  const contentOk = new Set(options.compatibleContentVersions ?? []);
  const spellOk = new Set(options.compatibleSpellEngineVersions ?? []);

  return {
    check(saved, current) {
      const schemaIssue = checkSchemaVersion(saved.schemaVersion, current.schemaVersion);
      if (schemaIssue) return schemaIssue;

      const warnings: string[] = [];
      for (const channel of VERSION_CHANNELS) {
        if (channel === "schemaVersion") continue;
        if (saved[channel] === current[channel]) continue;

        if (ignore.has(channel)) {
          warnings.push(channel + " 被策略忽略：存档 " + saved[channel] + "，当前 " + current[channel]);
          continue;
        }
        if (channel === "gameContentVersion" && contentOk.has(saved[channel])) {
          warnings.push(channel + " 走兼容白名单：存档 " + saved[channel] + "，当前 " + current[channel]);
          continue;
        }
        if (channel === "spellEngineVersion" && spellOk.has(saved[channel])) {
          warnings.push(channel + " 走兼容白名单：存档 " + saved[channel] + "，当前 " + current[channel]);
          continue;
        }
        if (channel === "gameContentVersion" || channel === "spellEngineVersion") {
          return {
            compatible: false,
            channel,
            reason: channel + " 不在兼容范围内：存档 " + saved[channel] + "，当前 " + current[channel],
          };
        }
        return {
          compatible: false,
          channel,
          reason: channel + " 不一致：存档 " + saved[channel] + "，当前 " + current[channel],
        };
      }
      return { compatible: true, warnings };
    },
  };
}
