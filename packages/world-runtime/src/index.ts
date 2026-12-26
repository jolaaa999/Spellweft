/**
 * @spellweft/world-runtime 公共入口。
 *
 * 依赖方向（单向，不许反向依赖）：
 *   worldgen-core（纯数据）→ world-runtime（适配 + 烘焙）→ world-core（权威地形）
 *   world-runtime → combat-core：只提供 terrain 服务，不参与战斗规则。
 */
export * from "./materials.ts";
export * from "./adapter.ts";
export * from "./chunkGenerator.ts";
export * from "./residency.ts";
export * from "./terrainService.ts";
export * from "./locations.ts";
/**
 * 重新导出 worldgen-core 的公共类型。
 *
 * 原因：apps/web 只声明了对 world-runtime 的依赖（单向依赖），
 * 但探索逻辑需要 GeneratedWorld / BiomeId 这类纯数据类型。
 * 从 world-runtime 转出去，比让 web 反向依赖 worldgen-core 更符合现有方向。
 */
export type {
  BiomeId,
  GeneratedWorld,
  RegionGraph,
  RegionNode,
  SpecialLocationKind,
  TileBounds,
} from "@spellweft/worldgen-core";
export * from "./exploration.ts";
export * from "./objectives.ts";
export * from "./locationProgress.ts";
export * from "./reachability.ts";
export * from "./constants.ts";

export * from "./feedback.ts";
