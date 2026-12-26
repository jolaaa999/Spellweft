/**
 * @spellweft/worldgen-core 公共入口。
 *
 * 设计上刻意与 world-core / combat-core 解耦：
 * 这里只产出 GeneratedWorld / GeneratedRegion / GeneratedChunk 三份**纯数据**契约，
 * 由上层（World Core）负责转换成运行时状态。适配清单见 INTEGRATION_NOTES.md。
 *
 * 注意：preview 子模块（尤其是 PNG 编码）依赖 node:zlib，
 * 因此不从这里导出，浏览器侧请只使用本文件。
 */

export * from "./types.ts";
export * from "./config.ts";
export * from "./rng.ts";
export * from "./biome/profiles.ts";
export * from "./biome/transition.ts";
export * from "./topology/regionGraph.ts";
export * from "./layout/geometry.ts";
export * from "./layout/corridor.ts";
export * from "./layout/regionLayout.ts";
export * from "./world.ts";
export * from "./chunk/chunkBuffer.ts";
export * from "./chunk/tileField.ts";
export * from "./chunk/chunkGenerator.ts";
export * from "./templates/sceneTemplate.ts";
export * from "./templates/registry.ts";
export * from "./templates/placement.ts";
export * from "./locations/definitions.ts";
export * from "./locations/planner.ts";
export * from "./chunk/locationScenes.ts";
export * from "./verify.ts";
