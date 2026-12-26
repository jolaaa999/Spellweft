/**
 * 存档版本清单。
 *
 * 为什么集中在一个文件：Save Core 的严格版本策略要求五个通道各自独立比对，
 * 每个通道的错误都必须能在同一处对齐到「哪个模块的哪套数据」。散落在各 provider 里
 * 一定会出现「存档写了 v2、校验还按 v1」这种没法排查的问题。
 */
import { SAVE_SCHEMA_VERSION, type SaveVersionManifest } from "@spellweft/save-core";
// 世界格式版本以 world-core 的真实常量为准（区块载荷结构），不在存档层再抄一份
import { WORLD_FORMAT_VERSION } from "@spellweft/world-core";

/**
 * worldgen 的契约版本。
 *
 * 为什么不从 worldgen 导出：它目前是 `GeneratedWorld.contractVersion` 的**字面量类型**，
 * 没有运行时常量可引用。这里保留一份常量，并在采集时与真实世界的 contractVersion 比对
 * （见 providers/worldGen.ts），两者不一致会当场抛错 —— 常量不可能悄悄落后于生成器。
 */
export const WORLDGEN_CONTRACT_VERSION = 2;

/** 世界格式版本（区块载荷结构），直接引用 world-core 的真实常量，避免手抄漂移 */
export const WORLD_SIMULATION_VERSION = WORLD_FORMAT_VERSION;

/** 法术引擎版本：spell-core 的抽牌/常驻/使用次数语义版本 */
export const SPELL_ENGINE_VERSION = 3;

/** 内容表版本（法术/法杖/敌人/升级表）；内容条目增删必须 +1，否则旧存档里的 id 无法解释 */
export const GAME_CONTENT_VERSION = 1;

/** 生成器签名：把「种子」也纳入恢复校验的凭据（见 docs/WORLD_SAVE_CONTRACT.md §2） */
export function generatorSignature(seedInput: string, contractVersion: number = WORLDGEN_CONTRACT_VERSION): string {
  return "worldgen-core@" + String(contractVersion) + "#" + seedInput;
}

/** 当前构建的版本清单；存档写入与读取都以它为准 */
export const SAVE_VERSIONS: SaveVersionManifest = {
  schemaVersion: SAVE_SCHEMA_VERSION,
  gameContentVersion: "game-data@" + String(GAME_CONTENT_VERSION),
  worldGeneratorVersion: "worldgen-core@" + String(WORLDGEN_CONTRACT_VERSION),
  worldSimulationVersion: "world-core@" + String(WORLD_SIMULATION_VERSION),
  spellEngineVersion: "spell-core@" + String(SPELL_ENGINE_VERSION),
};
