# 分片快照（大型随机可破坏世界）

> 本文只描述 **packages/save-core** 的分片存档能力。
> 它**不**代表 World Core / Combat Core / Spell Core 已经完成真实快照接入：
> 真实接入需要各 Core 实现 `ChunkedSnapshotProvider`（或 `SnapshotProvider`），
> 本轮只交付契约、存储、压缩、原子发布与一致性校验，并用**模拟大型世界**验证。

## 1. 为什么需要分片

一个大型随机可破坏世界（几万个区块）如果整体序列化：

- 体积几十 MB，每次保存全量重写，写入中途失败概率显著上升；
- 绝大多数区块从没被玩家碰过，用「世界种子 + 生成器版本」就能确定性重建，存下来纯属浪费；
- 云端同步只能整体重传，无法增量。

因此把世界切成**区块独立片段**，并区分两类：

| 类别 | 判定 | 处理 |
| --- | --- | --- |
| `modified` | 玩家改动过（挖/建/掉落/事件） | 必须落盘，丢了就永久丢失 |
| `pristine` | 从未改动 | 只登记元信息（0 字节），恢复时用种子重建 |

## 2. 数据模型

```ts
ChunkSetManifest {           // 一代快照的「发布凭据」
  chunkSetId; runId; revision; simulationTick;
  providerId; providerVersion;
  worldGeneratorVersion;     // pristine 重建依赖它
  createdAt;
  chunks: ChunkDescriptor[]; // 按 chunkId 升序，稳定
  chunkCount; modifiedCount; pristineCount;
  rawBytes; storedBytes;
  stateDigest;               // 恢复后运行时状态摘要
  checksum;                  // manifest 自身校验和
}

ChunkDescriptor {            // 每个区块的描述（不含数据）
  chunkId;                   // 稳定 id：chunk:<x>:<y>
  kind;                      // "modified" | "pristine"
  chunkVersion;              // 单区块格式版本
  providerId;
  encoding;                  // "json" | "json+deflate-raw" | "json+gzip"
  rawByteLength; storedByteLength;
  checksum;                  // 落盘字节的 FNV-1a 64
  rawChecksum;               // 未压缩 JSON 文本的 FNV-1a 64
}
```

三层校验，缺一不可：

1. **manifest.checksum**：区块描述被篡改（把 pristine 改成 modified、顺序被换）立刻暴露；
2. **descriptor.checksum**：对落盘字节（压缩后）求校验和，截断/位翻转当场发现；
3. **descriptor.rawChecksum**：解压后再对文本求校验和，压缩器/解码器不一致也能发现。

最后再加一道 **stateDigest**：所有区块都通过校验，也可能被拼错顺序、写错字段。
恢复完成后重算运行时摘要与 manifest 比对，才能声称「恢复后模拟状态一致」。

## 3. 存储布局（IndexedDB v2）

数据库仍是 `spellweft-saves`，v2 新增三张表（与信封存档同库，将来可做跨实体单事务）：

| store | 主键 | 内容 |
| --- | --- | --- |
| `records` | `runId#r<revision>` | 信封存档（信封里的 world 组件只存 `ChunkSetRef`） |
| `pointers` | `runId` | 信封当前/上一记录 |
| `meta` | `activeRunId` | 当前冒险 |
| `chunks` | `setId#chunkId` | 单个片段（压缩后字节） |
| `chunksets` | `setId` | `ChunkSetManifest` |
| `chunkpointers` | `runId` | `{ currentSetId, previousSetId, currentRevision }` |

v1 → v2 升级只补建缺失的表，老存档原样保留。

## 4. 原子发布：中断后的残局永远不可见

写入顺序（**片段在前，manifest 与指针最后**，同一次 readwrite 事务）：

```
采集全部区块 → 压缩 + 校验和 → [事务] 写片段 → 写 manifest → 推进 chunkPointer
```

- 事务未提交：IndexedDB 自己回滚，什么都没有；
- 进程在提交后崩：manifest 与指针都在，这一代完整可用；
- 半途写入的片段没有任何 manifest 引用，**读取路径永远看不到它们**，由 `pruneChunks()` 回收。

测试覆盖三种残局：`partial-fragments`（写一半）、`after-fragments`（写完片段但未发布）、
引擎级写故障（fake IDB 注入）——三者都验证「指针未变 + 旧快照可完整恢复 + 孤儿可回收」。

## 5. 保留上一份完整快照

`chunkPointer` 同时记 current / previous，提交成功后淘汰更早的 set：

- 当前 set 的 manifest 损坏、任一区块校验失败 → 自动回退 previous（`allowFallback` 默认开启）；
- 回退结果里 `fellBackToPrevious === true`，UI 必须提示「用的是上一份，可能丢了若干进度」。

## 6. 空间不足：明确失败

两条防线：

1. **写入前预检**：`estimateUsage()`（浏览器走 `navigator.storage.estimate()`）算出剩余空间，
   需要 `storedBytes` 且预计占用超过 `quota * 0.9`（可配置）→ 直接返回 `quota-exceeded`，一个字节都不写；
2. **写入中兜底**：事务里出现 `QuotaExceededError` → 事务回滚 + 映射成 `quota-exceeded`，
   不会被当成普通写失败吞掉。信封存档侧同步新增了 `SaveFailureCode = "quota-exceeded"`。

## 7. 压缩方案与实测收益

候选（浏览器/Node 都内置 `CompressionStream`，无额外依赖）：

| 编码 | 说明 |
| --- | --- |
| `json` | 不压缩。兜底/对照，任何环境可用 |
| `json+deflate-raw` | **默认**。无 zlib/gzip 头尾开销，几百 KB 的 JSON 区块最划算 |
| `json+gzip` | 兼容性最好，体积略大 |

实测（`tests/chunks.bench.test.ts`，模拟世界 441 个区块 × 64×64 tile，修改 40 个）：

| 编码 | 原始 | 落盘 | 比例 | 保存耗时 | 恢复耗时 | 恢复一致性 |
| --- | --- | --- | --- | --- | --- | --- |
| json | 821.2 KB | 821.2 KB | 100.0% | 873 ms | 749 ms | 一致 |
| json+deflate-raw | 821.2 KB | **183.3 KB** | **22.3%** | 864 ms | 752 ms | 一致 |
| json+gzip | 821.2 KB | 184.0 KB | 22.4% | 862 ms | 764 ms | 一致 |

- manifest 体积 **77.8 KB**（441 个区块描述，约 175 B/区块，不含数据）；
- 「全量保存 441 个区块」按均值外推约 **8.84 MB**，与 183 KB 相比约 **49 倍**收益；
- 模拟地形比真实世界规整（相邻区块平滑、材料以 0 为主），**压缩率偏乐观**；
  真实 World Core 接入后应用同一脚本复测；
- 耗时里大头是 `stateDigest`（要对全部区块算摘要），纯 I/O 与压缩占比很小。

已知可优化项（本轮不做，避免过度设计）：

1. manifest 每区块一条描述，441 区块约 78 KB；真实世界区块数上万时
   可把 pristine 区块压成「坐标范围集合」，或对 manifest 本身再压缩；
2. 已修改区块目前整块落盘，可改成「与种子生成结果的差分」，进一步缩小体积；
3. 单区块过大（> 服务端分片上限）时需要二次切分。

## 8. 云端分块同步（契约已就绪，未接真实后端）

`src/cloud/chunkTransport.ts` 定义 `CloudChunkTransport`，对后端的要求：

1. **按 checksum 去重**：`listChunkChecksums(setId)` 告知客户端已有分片，
   客户端只上传缺的（`ChunkedCloudSync.push` 已实现增量）；
2. **原子发布 set**：`commitSet(setId, manifest, expectedRevision)` 之前分片对他人不可见；
3. **回执必须可验证**：回执要回显 `manifestChecksum`、`revision` 必须前进、`storedChunkIds` 要覆盖已传分片。
   任一项不符 → `ack-invalid`，客户端报「上传状态未知」而不是「已同步」；
4. **乐观并发**：`expectedRevision` 与线上不一致时返回冲突，由上层按策略处理；
5. 建议提供分片上限（`maxChunkBytes`）与断点续传能力。

## 9. 与信封存档的接缝：两阶段保存

`ChunkedWorldBridge`（`src/chunks/envelopeBridge.ts`）负责把两者接起来。**保存顺序不能反**：

```ts
// 1) 先写分片（发布 chunk set）
const chunkSave = await chunkService.save({ runId, simulationTick, provider, worldGeneratorVersion });
// 2) 登记引用
bridge.attach(runId, chunkSave.manifest);
// 3) 再写信封（world 组件 = { chunkSetId, chunkCount, modifiedCount, ... }）
const envelopeSave = await manager.saveNow({ runId });
```

- 第 3 步失败：分片 set 已成为 current，旧 set 仍在 previous，旧信封引用的 set 依然可读 → 不会出现悬空引用；
- 第 1 步失败：信封根本不会被写（bridge 拒绝在无引用时 capture），保存整体失败；
- 恢复时按 `chunkSetId` **精确读取**那一代 set，而不是「读当前」，避免并发保存串档。

`requireComplete` 约束在接入分片后原样成立：
`manager.load(runId, { requireComplete: true })` 时，任何区块缺失/损坏/状态不一致
都会让 world 组件恢复抛错 → 记录为 blocking 问题 → 整体 `restore-incomplete` 失败。
**不存在「悄悄用半份世界继续玩」的路径。**

## 10. 接入清单（给 Integration Agent）

- ⬜ World Core 实现 `ChunkedSnapshotProvider`：`enumerateChunks` / `captureChunk` /
      `restoreChunk` / `regenerateChunk` / `digest`
- ⬜ `enumerateChunks` 的 kind 判定必须只读状态、与调用顺序无关；区块 id 用世界坐标（`worldChunkId`）
- ⬜ `digest` 必须只依赖区块内容（含未修改区块的重建结果），不能包含 Tick、时间、遍历顺序
- ⬜ 保存流程按第 9 节的两阶段顺序接；`ChunkedSaveService` 与 `IndexedDbChunkStorage` 各保持单例
- ⬜ 换世界生成器版本时必须让 `worldGeneratorVersion` 变化（否则 pristine 会重建成错误地形，恢复被拒）
- ⬜ 存档 UI 需要展示：`stats.rawBytes/storedBytes`、回退提示、`quota-exceeded` 的明确指引
- ⬜ 云端接入时实现 `CloudChunkTransport`，用 `ChunkedCloudSync` 做增量推送与回执校验

## 11. 本轮边界（明确声明）

1. 分片能力已实现并测试，但**没有接入任何真实 Core**：Combat/Spell/World/Progression 的快照
   仍由测试 provider 提供，分片世界的 provider 是 `src/testing/simulatedWorld.ts`（模拟实现）；
2. 体积与耗时数据来自模拟世界，不代表真实世界；
3. 云端只有契约与内存实现，未接真实后端；
4. 未做区块级差分（已修改区块整块落盘）、未做 manifest 压缩/范围编码。
