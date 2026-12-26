# 存档格式说明

面向实现者。字段与语义以 src/envelope.ts、src/codec.ts 为准。

## 1. 设计目标与非目标

目标：

- 随时保存退出、关浏览器、下次接着玩；
- 保存后世界不被重置；
- 允许模块独立演进，不为任一模块的小改动重做整份存档；
- 任何一次写中断都不产生「两个都对不上」的半份存档。

非目标（本轮不做）：

- 跨构建的无损恢复（依赖迁移链，见第 9 节）；
- 精确到「同一帧同一个实体 id」的世界复原——这需要所有权威运行时状态接入，见 INTEGRATION.md。

## 2. 分层模型

    记录 StoredSaveRecord   = 索引字段 + checksum + payload（稳定序列化后的 JSON 文本）
    信封 SaveEnvelope       = 元信息 + components（组件快照集合）
    组件 ComponentSnapshot  = providerId + providerVersion + simulationTick + data

刻意不把完整游戏状态做成一个扁平巨大对象：

- 每个模块一份组件，坏一块能定位到模块；
- 旧档缺组件时按 required 决定「降级恢复」还是「拒绝恢复」，而不是整体格式重来；
- 组件自带 providerVersion，模块内部数据结构变化不必抬升 schemaVersion。

## 3. SaveEnvelope 字段

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| schemaVersion | number | envelope 结构版本，由 save-core 独占 |
| gameContentVersion | string | 内容表（法术/敌人/升级）版本 |
| worldGeneratorVersion | string | 世界生成器版本 |
| worldSimulationVersion | string | 世界推演规则版本 |
| spellEngineVersion | string | 法术引擎语义版本 |
| runId | string | 本次冒险 id，只允许 [A-Za-z0-9._:-]，长度 1~128 |
| simulationTick | number | 快照所属模拟 Tick（一致性窗口的坐标） |
| revision | number | 同一 run 的保存序号，从 1 单调递增 |
| createdAt | string | 本次冒险首次保存的 ISO 8601 时间（重复保存不变） |
| savedAt | string | 本次写入的 ISO 8601 时间 |
| components | object | 组件快照集合，键 = providerId |

五个版本通道拆开而不是合成一个版本号：世界生成、世界推演、法术语义、内容表互不替代，
任何一个改动都不该逼其他模块跳版本。

## 4. 组件快照

    interface ComponentSnapshot<TData> {
      providerId: string;      // 与 components 的键一致
      providerVersion: number; // 该组件数据格式版本，正整数
      simulationTick: number;  // 必须等于 envelope.simulationTick
      data: TData;             // 组件自定义 JSON 数据
    }

强约束：组件的 simulationTick 必须等于信封的 simulationTick。不一致即判定为
「撕裂快照」（不同 Tick 上拼出来的），读取时以 tick-mismatch 拒绝。

## 5. 稳定序列化与校验和

- 序列化用 stableStringify：对象键按字典序排序、数字格式固定、-0 归一为 0、
  对象里的 undefined 跳过、数组洞写成 null；
- 拒绝非 JSON 数据：NaN / Infinity / bigint / 函数 / 类实例 / 循环引用都会抛 SaveSerializationError。
  理由：这些值序列化后读回来会变，等于制造「写进去时对、读出来错」的存档；
- 校验和算法标识为 fnv1a64，对 payload 的 UTF-8 字节求 64 位 FNV-1a，输出 16 位十六进制。
  不用 crypto.subtle：非安全上下文（局域网 http 调试）不可用，且需要同步计算；
  目标是发现损坏/截断/篡改，不是防伪造。算法名写在记录里，未来可平滑换成更强算法。

## 6. 一致性模型：Tick 边界

保存只能发生在明确的模拟 Tick 边界：

1. SaveManager 通过 SimulationGate.pause() 冻结模拟推进；
2. 记录 tickBefore，按拓扑序采集所有组件；
3. 再次读取 Tick，与 tickBefore 比对；
4. Tick 若变化 → 整次保存作废（错误码 tick-advanced），一条记录都不写；
5. 一致 → 进入原子提交。

运行中的推荐姿势：requestSave 只登记意图，主循环在每个 Tick 结尾调用 flushPendingSaves。
同一 Tick 内对同一 run 的多次请求合并成一次，保存优先级更高的理由（quit > manual > tick-boundary > auto）。

## 7. 原子保存

一次提交在一个事务里完成三件事：

1. 写入新记录（key = runId + "#r" + revision，永不覆盖旧记录）；
2. 推进指针：current = 新 key，previous = 原 current；
3. 删除原 previous 记录（只保留「当前 + 上一」两代）。

并附带一次乐观并发检查：只有当前指针 revision 等于读到的 expectedRevision 才允许提交，
否则整笔失败（revision-conflict），新记录也不落盘——多标签页同时保存不会互相覆盖。

由此任何一次写中断的结果只有三种，且都可恢复：

| 中断位置 | 结果 | 恢复行为 |
| --- | --- | --- |
| 写记录前 | 什么都没变 | 旧版本可恢复 |
| 记录已写、指针未推进 | 多一条孤儿记录 | 指针仍指旧版本，可恢复并 prune 掉孤儿 |
| 指针已推进、回执丢失 | 新版本已生效 | 客户端报失败，重读即可看到新版本，上一版本仍在 previous |

IndexedDB 适配器把 1~3 放进同一个 readwrite 事务，由引擎保证原子性；
内存适配器用故障注入测试同一组不变式。

## 8. revision 语义

- 本地：同一 run 的保存序号，单调递增，参与乐观并发与记录命名；
- 云端：远端 revision 由服务端权威分配，客户端提交 baseRevision（我认为的旧值）。
  两者不是同一套序列，别混用。

## 9. 恢复流程与失败报告

读取候选顺序：当前记录 → 上一有效记录。每条候选依次经过：

1. 校验和比对（checksum-mismatch）；
2. JSON 解析（invalid-json）；
3. 结构校验（缺字段 / 非法 revision / tick 撕裂 / 记录与信封不自洽 record-mismatch）；
4. schema 迁移（低于当前 schemaVersion 时按迁移链执行）；
5. 版本检查（五路通道，见第 10 节）；
6. 组件恢复（拓扑序，逐组件记录问题）。

结果两态：

- 成功：信封 + 记录 + warnings + fellBackToPrevious + migratedFrom + componentIssues；
- 失败：RecoveryReport { code, message, runId, attemptedKeys, issues[], componentIssues[] }。

报告 code 取值：invalid-request / not-found / no-valid-record / incompatible / migration-failed / restore-incomplete。
每条 attempted key 的具体失败原因都在 issues 里（含 path），可以直接定位到字段。

恢复策略：strict（默认，任何阻断性问题即失败）/ best-effort（带缺口恢复，问题进 componentIssues）。
必需组件缺失、provider 恢复抛错在两种策略下都是阻断性；非必需组件缺失与未注册组件在 best-effort 下只记录。

## 10. 版本兼容

- schemaVersion：必须落在 [MIN_SUPPORTED_SAVE_SCHEMA_VERSION, 当前]。
  比当前新 → 拒绝（save-too-new）；低于下限 → 拒绝（无迁移路径）；
- 其余四个通道：默认严格相等。可注入 createTolerantVersionPolicy 放宽
  （白名单兼容的内容表/法术引擎版本，其余通道不一致仍拒绝）；
- 覆盖保护：当前指针指向的存档若 schemaVersion 比客户端新，saveNow 直接拒绝
  （incompatible-existing），不静默覆盖可能还有救的数据。

## 11. 迁移

    interface SaveMigration {
      id: string;
      fromSchemaVersion: number;
      toSchemaVersion: number;
      migrate(envelope: SaveEnvelope): SaveEnvelope | Promise<SaveEnvelope>;
    }

- 只登记单步迁移（v1→v2、v2→v3），注册表自动串链；
- 同一起点不允许两条迁移（静默选一条会让玩家存档走向不同历史）；
- 每步校验输出 schemaVersion，链尾再整体做一次结构自检；
- 组件内部数据格式由 SnapshotProvider.migrate(data, fromVersion, toVersion) 负责，与 schema 迁移解耦。

## 12. 存储布局（IndexedDB）

数据库默认 spellweft-saves，版本 1，三个 store（主键全部外部键）：

| store | 主键 | 值 |
| --- | --- | --- |
| records | "runId#rRevision" | StoredSaveRecord（含 payload 与 checksum） |
| pointers | runId | SavePointer { currentKey, previousKey, currentRevision, updatedAt } |
| meta | "activeRunId" | 当前冒险的 runId |

**明确禁止把世界快照写进 localStorage**：同步 API 会阻塞主线程、容量按 MB 计远不够世界数据、
没有任何事务语义，写一半失败会留下无法回滚的半份存档，且无法保留上一有效版本。

另外两点运维事实：

- 浏览器可能在磁盘紧张时清理 IndexedDB，正式上线前应调用 navigator.storage.persist() 申请持久化；
- 多个标签页共享同一数据库时，靠指针 revision 乐观并发 + onversionchange 让出连接保证一致。

## 12.1 分片快照（v2 新增，详见 CHUNKS.md）

信封里的 `world` 组件可以只保存 `ChunkSetRef`（`chunkSetId` 等元信息），
真实区块数据落在三张新表里：

| store | 主键 | 内容 |
| --- | --- | --- |
| `chunks` | `setId#chunkId` | 单个区块片段（压缩后字节 + 校验和） |
| `chunksets` | `setId` | `ChunkSetManifest`（发布凭据） |
| `chunkpointers` | `runId` | `{ currentSetId, previousSetId, currentRevision }` |

发布规则：片段先写，manifest 与指针在同一个 readwrite 事务里提交；
没有 manifest 的片段永远不可见（`pruneChunks()` 回收）。

## 13. 云端契约

CloudSaveAdapter（src/cloud/types.ts）只定义语义，不依赖 apps/account-api：

- pull(runId) → { found: false } | { found: true, record }；
- push(request) → { ok: true, acceptance } | { ok: false, reason, remote? }，
  request 含 baseRevision 与幂等键 requestId；
- remove(request) → 删除，带 baseRevision 并发检查；
- list() → 摘要列表。

三条必须由后端保证的性质：

1. revision 由服务端权威分配，baseRevision 不匹配必须返回 conflict 而不是覆盖；
2. 写入成功后必须回显 revision 与 checksum，客户端逐字节比对（verifyPushAcceptance）；
   回显不一致一律当作「上传状态未知」，绝不报告成功；
3. payload 原样存储，不做任何重编码（重编码会让 checksum 失效）。

冲突处理：resolveCloudConflict 为纯函数，策略 client-wins / server-wins / newer-wins / manual
（默认 manual：多设备下宁可让玩家选，也不悄悄覆盖别人的冒险）。

## 14. 真实浏览器验证（Chromium 原生 IndexedDB）

单测里的 `tests/support/fakeIndexedDb.ts` 只是内存替身，**不能**代表浏览器行为。
因此包内另有一套真机验证工具（不污染 CI：独立脚本，不进默认 `test`）：

```powershell
cd packages/save-core
pnpm run test:browser            # 需要本机 Chrome/Chromium，或指定 CHROME_PATH
```

机制：esbuild 把 `tests/browser/entry.ts` 打成单文件 → 本地静态服务器提供真实 origin →
CDP 驱动 headless Chrome 执行各阶段 → 关闭浏览器再重启同一 `--user-data-dir` 验证持久化。

覆盖的场景（均为真实引擎行为）：

| 场景 | 断言要点 |
| --- | --- |
| 新建存档 → 刷新页面 | 关闭页签重开后仍能 `loadActive()` 且 `complete === true` |
| 连续保存 | revision 单调递增，`currentKey`/`previousKey` 正确轮转，更早记录被淘汰 |
| 事务中断（`tx.abort()`） | 记录与指针都不落盘，旧版本仍可读 |
| 引擎级事务失败（ConstraintError） | 整笔回滚，指针未变，存档仍可读 |
| 记录落盘但指针未推进 | 旧版本仍被读出，孤儿记录可 `pruneOrphanRecords()` 回收 |
| 最新记录被截断损坏 | 列表标 degraded、`load` 回退上一有效版本，**且再保存不会踩掉最后一份有效数据** |
| 两个页面用同一旧 revision 写入 | 先提交者成功，后提交者 `revision-conflict`（`actualRevision` 正确），不覆盖 |
| 关闭浏览器进程后重启 | 存档仍在、可完整恢复（数据来自原生 IDB 持久化） |
| 同版本但缺 store 的空库 | 适配器自愈补齐 store，不再整体不可用 |

## 15. 已知限制

- 校验和是完整性检测，不是防篡改/防破解；
- 恢复「语义」正确依赖各 provider 的忠实实现，框架只保证数据一致与可解释；
- 大世界快照目前是一次性整份写盘，尚未做增量/分块（未来可按组件分 store，格式已预留组件边界）；
- 未做跨设备时钟同步，newer-wins 依赖 savedAt/updatedAt，时钟漂移会误判。
