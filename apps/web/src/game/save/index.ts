/**
 * 存档集成层的唯一出口。
 * 外部（GameApp / 单元测试 / 浏览器验收）只从这里拿东西，不直接摸 providers。
 */
export { AdventureSaveService } from "./service.ts";
export type {
  AdventureSaveServiceOptions,
  LoadReport,
  RestoredRuntime,
  SaveFaultKind,
  SaveInfo,
  SaveReport,
} from "./service.ts";
export { SimulationGate } from "./gate.ts";
export { COMPONENT, emptyScratch, runIdFor } from "./types.ts";
export type { RestoreScratch, SaveTarget } from "./types.ts";
export { SAVE_VERSIONS, generatorSignature, WORLDGEN_CONTRACT_VERSION } from "./version.ts";
export { collectSimulationDigest, dumpSimulationState } from "./digest.ts";
export type { SimulationDigestResult, SimulationDigestSection } from "./digest.ts";
export { terrainDigest } from "./worldDigest.ts";
export { decodeUint16, digestOf, encodeUint16, fnv1a, stableStringify } from "./codec.ts";
export { createCombatProvider } from "./providers/combatEntities.ts";
export { createRunStateProvider } from "./providers/runState.ts";
export { createSpellWandProvider } from "./providers/spellWand.ts";
export { createWorldGenProvider } from "./providers/worldGen.ts";
export { createLocationProgressProvider } from "./providers/locationProgress.ts";
export { WorldChunksProvider } from "./providers/worldChunks.ts";
export { SessionChunkStore } from "./chunkStore.ts";
export type { ChunkStoreMetrics, SessionChunkStoreOptions } from "./chunkStore.ts";
