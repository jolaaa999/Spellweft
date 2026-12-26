/**
 * @spellweft/save-core —— 独立存档框架。
 *
 * 分层：
 * - envelope / codec / integrity：存档模型、序列化、完整性校验
 * - snapshot：SnapshotProvider 契约与组件注册表（模块只实现自己那块）
 * - migration / version：版本检查与迁移链
 * - storage：存储适配器契约 + IndexedDB 实现 + 内存实现（测试/降级）
 * - saveManager：Tick 边界一致性采集、原子提交、恢复、存档列表
 * - cloud：CloudSaveAdapter 契约、冲突策略、上传确认校验
 * - chunks：大型随机可破坏世界的分片快照（区块级独立片段、压缩、原子发布、上一份回退）
 * - testing：测试 provider、内存云适配器、模拟大型世界
 *
 * 明确不做的事（见 docs/INTEGRATION.md）：
 * 1. 不把大型世界数据写进 localStorage —— localStorage 同步阻塞、容量按 MB 计、无事务；
 * 2. 本轮不保证「完整游戏世界精确恢复」—— 精确恢复需要所有权威运行时状态
 *    （战斗实体、法术运行时、世界区块、成长状态、随机数状态……）都接入 provider，
 *    框架只是把这条路铺好并给出契约。
 */

export * from "./version";
export * from "./integrity";
export * from "./envelope";
export * from "./codec";
export * from "./snapshot";
export * from "./migration";
export * from "./saveManager";
export * from "./storage/types";
export * from "./storage/memory";
export * from "./storage/indexedDb";
export * from "./cloud/types";
export * from "./cloud/conflict";
export * from "./cloud/sync";
export * from "./storage/idbSchema";
export * from "./storage/idbOpen";
export * from "./chunks/types";
export * from "./chunks/ids";
export * from "./chunks/compression";
export * from "./chunks/manifest";
export * from "./chunks/provider";
export * from "./chunks/service";
export * from "./chunks/storageMemory";
export * from "./chunks/storageIndexedDb";
export * from "./chunks/scratchStore";
export * from "./chunks/envelopeBridge";
export * from "./cloud/chunkTransport";
export * from "./testing/testProviders";
export * from "./testing/fakeCloudAdapter";
export * from "./testing/fakeChunkTransport";
export * from "./testing/simulatedWorld";
