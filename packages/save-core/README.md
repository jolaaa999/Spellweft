# @spellweft/save-core

Spellweft 的独立存档框架：版本化快照、Tick 边界一致性采集、原子保存、恢复报告、IndexedDB 与云端契约。

本包**不依赖**战斗 / 法术 / 世界 / 成长任何模块，也不被它们反向依赖；接入方式是各模块实现 `SnapshotProvider`。

## 目录结构

    src/
      envelope.ts        版本化 SaveEnvelope 与组件快照类型
      codec.ts           序列化、结构校验、记录编解码
      integrity.ts       稳定序列化 + FNV-1a 64 校验和
      version.ts         五路版本通道与兼容策略
      migration.ts       schema 迁移链（单步可组合）
      snapshot.ts        SnapshotProvider 契约与组件 registry
      saveManager.ts     Tick 边界采集 / 原子提交 / 恢复 / 列表
      storage/           存储契约 + IndexedDB 适配器 + 内存适配器
      cloud/             CloudSaveAdapter 契约 + 冲突策略 + 同步门面
      testing/           测试 provider 与内存云适配器
      chunks/            大型世界分片快照（区块独立片段、压缩、原子发布、上一份回退）
                           types / ids / compression / manifest / provider / service
                           storageMemory / storageIndexedDb / envelopeBridge
    docs/
      SAVE_FORMAT.md     存档格式说明
      CHUNKS.md          分片快照：体积实测、原子性、云端分块契约
      INTEGRATION.md     完整游戏接入要求清单
    tests/
      *.test.ts          vitest 单测（内存 fake IndexedDB）
      browser/           真实 Chromium 原生 IndexedDB 验证工具（CDP 驱动）

## 最小用法

    import { SaveManager, IndexedDbSaveAdapter, SAVE_SCHEMA_VERSION } from "@spellweft/save-core";

    // 1. 存储：IndexedDB（禁止 localStorage，见 docs/SAVE_FORMAT.md）
    const storage = new IndexedDbSaveAdapter();

    // 2. 闸门：给框架一个「暂停世界」的能力
    const gate = {
      getTick: () => simulation.tick,
      pause: () => simulation.pauseForSave(), // 返回恢复函数
    };

    // 3. 版本清单：由各模块提供版本常量
    const manager = new SaveManager({
      storage,
      gate,
      versions: {
        schemaVersion: SAVE_SCHEMA_VERSION,
        gameContentVersion: GAME_CONTENT_VERSION,
        worldGeneratorVersion: WORLD_GENERATOR_VERSION,
        worldSimulationVersion: WORLD_SIMULATION_VERSION,
        spellEngineVersion: SPELL_ENGINE_VERSION,
      },
    });

    // 4. 各模块注册自己的快照 provider
    manager.registerProvider(combatSnapshotProvider);
    manager.registerProvider(spellSnapshotProvider);
    manager.registerProvider(worldSnapshotProvider);
    manager.registerProvider(progressionSnapshotProvider);

    // 5. 保存：运行中请求，Tick 边界落盘
    manager.requestSave(runId, "manual");
    // 主循环每个 Tick 结尾：
    await manager.flushPendingSaves();

    // 或者直接保存（暂停菜单「保存并退出」）
    const outcome = await manager.saveNow({ runId, reason: "quit" });

    // 6. 读取：校验 → 版本检查 →（迁移）→ 恢复
    const loaded = await manager.load(runId);
    if (!loaded.ok) console.warn(loaded.report);

## 大型世界：分片快照（Save-0.2）

整块序列化几十 MB 的世界不可接受，因此世界被切成**区块独立片段**：

```ts
import {
  ChunkedSaveService, IndexedDbChunkStorage, ChunkedWorldBridge,
  createDeflateRawCodec,
} from "@spellweft/save-core";

const storage = new IndexedDbChunkStorage();          // 与信封存档同库（v2）
const chunkService = new ChunkedSaveService({ storage, codec: createDeflateRawCodec() });
const bridge = new ChunkedWorldBridge({ service: chunkService, provider: worldChunkProvider, worldGeneratorVersion });

// 1) 先写分片（只存已修改区块，未修改的靠种子重建）
const chunkSave = await chunkService.save({ runId, simulationTick, provider: worldChunkProvider, worldGeneratorVersion });
// 2) 登记引用
bridge.attach(runId, chunkSave.manifest);
// 3) 再写信封（world 组件只存 ChunkSetRef，不存区块数据）
await saveManager.saveNow({ runId });
```

实测（441 区块模拟世界、修改 40 个区块）：原始 821 KB → deflate-raw 后 **183 KB（22.3%）**，
相比「全量保存」约 **49 倍**收益；中断写入不会暴露半完成快照；空间不足直接 `quota-exceeded`。
详见 [docs/CHUNKS.md](docs/CHUNKS.md)。

## 恢复完整性语义（重要）

`load()` / `loadActive()` 成功不等于「这是一份完整存档」：

```ts
const result = await saves.loadActive({ requireComplete: true });
if (!result.ok) {
  // report.code === "restore-incomplete"：缺组件、未注册、版本不匹配、校验失败……
  showRestoreFailure(result.report);
}
// result.complete === true 才是「全部已存组件都写回运行时」
// result.unrestoredComponents 列出缺口组件 id
```

- **正式进入游戏必须传 `requireComplete: true`**：缺了世界/战斗/法杖状态就不是可继续玩的存档，
  宁可明确失败也不要让玩家在一个半份世界里继续玩。
- `restorePolicy: "best-effort"` 只用于「读出来看看/导入/迁移」这类场景，
  它返回 `ok: true` 时 `complete` 仍可能是 `false`，调用方必须检查。
- `apply: false`（只校验不写运行时）时 `applied === false`、`complete === false`。

## 测试

    pnpm --filter @spellweft/save-core test          # vitest，97 项，用内存 fake IndexedDB
    pnpm --filter @spellweft/save-core typecheck     # tsc --noEmit
    pnpm --filter @spellweft/save-core test:browser  # 真实 Chromium 原生 IndexedDB（需本机 Chrome）

单测覆盖：快照写入读取一致、重复保存、写入中断恢复、旧版本回退、版本不兼容、损坏数据检测、
runId 隔离、revision 冲突、IndexedDB 读写、恢复完整性、保存结果语义、云端上传确认与冲突，
以及分片快照：只存已修改区块、稳定 id/顺序无关的 checksum、跨存储往返、损坏回退、
空间不足明确失败、中断不暴露半成品、恢复后 stateDigest 一致、云端增量上传与回执校验。

`test:browser` 跑的是**真机行为**（74 项检查，见 docs/SAVE_FORMAT.md 第 14 节）：
关闭页签重开、连续保存的指针轮转、`tx.abort()` 中断、引擎级事务失败回滚、
只写记录不推指针的残局、损坏最新记录后的回退与「不踩掉最后有效数据」、
两个页面用旧 revision 并发写入的冲突、**关闭浏览器进程后重启同一 profile 仍能恢复**。
它不依赖 fake IndexedDB，也不会在默认 `test` 里跑（没有 Chrome 的 CI 不受影响）。

## 本轮边界（明确声明）

1. 本轮交付的是**框架 + 测试 provider**，不是「完整游戏世界精确恢复」。
   精确恢复需要所有权威运行时状态（战斗实体、法术运行时、世界区块、成长面板、
   随机数状态、实体 id 分配器与计时器……）都实现并提供 SnapshotProvider。
   缺任何一项，恢复出来的世界都会与保存时不同。
2. 不修改 combat-core / spell-core / world-core / progression-core / apps 下任何代码。
3. 真实浏览器验证只覆盖 IndexedDB 持久化与并发语义，覆盖不到「游戏内真实世界状态是否精确恢复」
   （后者取决于各 Core 是否实现 SnapshotProvider，见 docs/INTEGRATION.md 第 4、5 节）。
3. 云端只有契约与内存参照实现，没有依赖 apps/account-api 的任何代码。
4. 存档只保证「同一构建 + 同一组版本号」下的语义可恢复；跨版本依赖迁移链。
