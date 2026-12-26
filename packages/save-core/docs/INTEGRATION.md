# 完整游戏接入要求清单

本文是「把 save-core 接进真实游戏、并做到世界精确恢复」的验收清单。
本轮只完成框架与测试 provider，**下列标 ⬜ 的项目都还未完成**，需要各模块 owner 逐步接入。

图例：⬜ 未完成 · 🟡 本轮已提供框架但未接真实模块 · ✅ 本轮完成（框架内）

## 0. 本轮交付范围（先划清边界）

- ✅ 版本化 SaveEnvelope + 可扩展组件快照集合
- ✅ SnapshotProvider 契约、组件 registry、拓扑序采集/恢复
- ✅ Tick 边界一致性采集（暂停闸门 + 采集前后 Tick 比对）
- ✅ 序列化 / 校验和 / 结构校验 / 恢复报告 / 版本检查 / 迁移链
- ✅ IndexedDB 适配器（原子提交、保留上一有效版本、乐观并发）
- ✅ CloudSaveAdapter 契约 + 冲突策略 + 上传确认校验 + 内存参照实现
- 🟡 测试 provider（combat / spell / world / progression 的**占位**实现，非真实状态）
- ⬜ 真实模块的全部权威运行时状态接入
- ⬜ 存档 UI、自动存、云端真实后端

**不要对外宣称本轮已完成「完整游戏世界的精确恢复」。** 第 5 节列出了缺什么。

## 1. 模拟时钟与暂停闸门（必接，阻塞一切）

- ⬜ 提供唯一权威的模拟 Tick 来源（整数、单调递增、每逻辑步 +1）。
      不要用 performance.now() 或帧数替代：Tick 是存档一致性的坐标。
- ⬜ 实现 SimulationGate.pause(reason)：真正阻止模拟推进（置标志 / 停止 scheduler），
      返回的恢复函数必须可重入安全、重复调用无副作用。
- ⬜ 确认「暂停期间不会有异步入队的状态变更」：Web Worker 回传、网络回调、动画驱动的状态写入
      在保存窗口内必须被缓存或延后，否则采集到的仍是撕裂快照。
- 验收：test/consistency 中的探针用例（gate.paused > 0、advance() 返回 false）在真实实现上复写一遍。

## 2. runId 与 run 生命周期（必接）

- ⬜ 新冒险开始时生成 runId（建议 crypto.randomUUID()，注意只允许 [A-Za-z0-9._:-]）。
- ⬜ 冒险结束（死亡/通关）时调用 manager.deleteSave(runId) 或标记为历史，避免存档目录堆积。
- ⬜ 进入游戏时用 manager.loadActive() 判断「继续冒险」，并 setActiveRun(runId) 保持一致。
- ⬜ 一个浏览器内允许同时存在多个 run（多个存档槽），互不干扰（框架已保证，UI 需体现）。

## 3. 版本常量（必接）

把四路内容版本的定义落到唯一位置，并由各自模块 owner 提供：

- ⬜ gameContentVersion：法术 / 敌人 / 升级内容表版本（内容表增删改必须变）
- ⬜ worldGeneratorVersion：世界生成算法与参数版本（改参数也要变，否则旧档地图会变样）
- ⬜ worldSimulationVersion：世界推演规则版本（区块模拟、时间推进）
- ⬜ spellEngineVersion：法术引擎语义版本（施法序列、修正器叠加规则）
- ⬜ 发布流程：任何改动上述之一 → 要么升版本（旧档拒绝加载并提示），要么注册迁移/兼容白名单。

## 4. 组件快照提供者（必接，逐模块）

每个模块实现 SnapshotProvider：id 全局唯一、version 为该组件数据格式版本、required 表示缺了能否继续。

必须遵守的四条：

1. capture 返回**深拷贝**，不能返回活引用（活引用会在写盘窗口内被推进）；
2. capture/restore 必须纯同步语义（如需异步，保证期间世界仍处于暂停）；
3. validate 至少做形状与范围校验，采集后立刻自检，坏数据绝不写盘；
4. 组件数据必须是 JSON 兼容（禁止 Map/Set/Date/类实例/NaN/bigint），必要时显式转换。

### 4.1 combat（战斗）— ⬜

- ⬜ 玩家与所有实体的完整状态：id、位置、朝向、速度、hp/maxHp、状态机阶段与计时器
- ⬜ 投射物：id、类型、位置、速度、生命周期、伤害快照、归属
- ⬜ 已死亡的实体不再需要，但**实体 id 分配器**的当前值必须保存（否则恢复后 id 冲突）
- ⬜ 战斗内随机数状态（rng 种子 + 已消耗步数）
- ⬜ 待处理的持续伤害 / 光环 / 计时器列表

### 4.2 spell（法术）— ⬜

- ⬜ 每根法杖的槽位内容、消耗品/充能、当前充能进度、castDelay/recharge 计时器
- ⬜ 法术引擎上下文：当前施法栈、修正器叠加结果、待发射队列
- ⬜ 法术侧随机数状态（洗牌法杖 shuffle、随机偏移）

### 4.3 world（世界）— ⬜

- ⬜ 世界种子与生成器版本（版本不同必须拒绝，不能静默重生成）
- ⬜ 已生成区块的坐标集合 + 已被修改的区块差异（避免依赖「重新生成即可」的假设）
- ⬜ 世界推演状态：时间推进、已推进到的 Tick、事件队列
- ⬜ 世界层随机数状态
- 说明：区块数据可能很大，未来建议按组件拆 store 分块写；当前格式已按组件分界，可平滑演进。

### 4.4 progression（成长）— ⬜

- ⬜ 等级、经验、已选升级、待选三选一状态（offer 内容与剩余次数）
- ⬜ 依赖 combat（击杀数决定经验），须声明 requires: ["combat"]

### 4.5 其他未来模块

- ⬜ 音频/镜头/输入不需要存档（表现层），但若存在「影响玩法的相机相关逻辑」必须单列组件
- ⬜ 任何新增模块接入前先回答：这份状态丢失后，恢复出来的世界是否与保存时不同？
      若是，就必须进存档。

## 5. 距离「精确世界恢复」还缺什么（本轮不宣称完成）

- ⬜ 上述 4.1~4.4 的真实状态全部接入（当前只有形状类似的测试 provider）
- ⬜ 全部随机数生成器状态（否则恢复后世界走向会漂移）
- ⬜ 全部实体 id 分配器与计数器（否则恢复后 id 冲突/重复）
- ⬜ 所有定时器与「已排队的下一帧动作」的序列化
- ⬜ 恢复后的一致性自检：加载一份存档、跑 N 个 Tick、与「不中断跑 N 个 Tick」对比哈希
      —— 这是精确恢复的唯一可靠验收方式，建议作为回归测试纳入 CI

## 5.1 大型世界分片（Save-0.2，必接）

- ⬜ World Core 实现 `ChunkedSnapshotProvider`（见 `src/chunks/provider.ts` 与 docs/CHUNKS.md 第 10 节）
- ⬜ 区块 id 用 `worldChunkId(x, y)`；`enumerateChunks` 的 kind 只读状态、与调用顺序无关
- ⬜ `digest` 只依赖区块内容（含未修改区块的重建结果），不含 Tick/时间/顺序
- ⬜ 保存按「先分片、再信封」两阶段顺序接：`chunkService.save` → `bridge.attach` → `saveManager.saveNow`
- ⬜ 生成器版本变化必须同步 `worldGeneratorVersion`，否则 pristine 区块会重建错、恢复会被拒
- ⬜ `requireComplete: true` 的正式恢复约束不变：区块缺口 = 整体失败

## 6. 保存触发点（必接）

- ⬜ 暂停菜单「保存并退出」：saveNow({ reason: "quit" }) → 成功后退出到主菜单
- ⬜ 手动「保存」：saveNow({ reason: "manual" })
- ⬜ 自动存：requestSave(runId, "auto")，由主循环在 Tick 结尾 flushPendingSaves；
      建议按「每 N 个 Tick 或每 M 秒」节流，且不要在 Boss 战/升级选择瞬间存
- ⬜ 关卡/阶段切换：切换前在 Tick 边界保存（切换点是最容易产生不一致的时刻）
- ⬜ 页面前往关闭/刷新：只能保证 requestSave 在最近一次 Tick 边界落盘，
      beforeunload 里不要做异步保存（浏览器不保证完成）；产品上应提示「最近一次自动存点」

## 7. 恢复时序（必接）

- ⬜ 主循环停止（不要一边恢复一边 step）
- ⬜ **正式进入游戏必须调用 `load(runId, { requireComplete: true })`**：
      缺组件/未注册/版本不匹配都会以 `report.code === "restore-incomplete"` 失败，
      绝不允许把 best-effort 的半份世界当成完整存档继续玩
- ⬜ 只有 `ok === true && complete === true` 才进入游戏；`complete === false` 时至少要提示
      `unrestoredComponents` 里缺失的内容（读档预览、导入外部存档等场景）
- ⬜ manager.load(runId)，按返回的 report 处理失败（提示 + 是否尝试上一版本）
- ⬜ 成功时：先应用世界/种子类组件，再应用战斗/法术类组件，最后恢复成长与 UI 状态
      （框架按 requires 拓扑序调用 restore，跨组件顺序由 provider 依赖声明表达）
- ⬜ 恢复完成后重新计算派生状态（碰撞索引、可见性、UI 缓存），不要指望存档里存这些
- ⬜ 从当前 envelope.simulationTick + 1 继续推进，Tick 计数器不要重置
- ⬜ 恢复失败且存在回退版本时，必须让玩家知道「用的是上一版本，可能丢失了若干进度」

## 8. 存档 UI（必接）

- ⬜ 存档列表：manager.listSaves()（含 revision、savedAt、simulationTick、degraded、active）
- ⬜ degraded 条目要明确提示「当前存档损坏，可回退到上一版本」
- ⬜ 覆盖前确认（尤其是「开始新冒险会覆盖当前冒险」）
- ⬜ 保存中/保存失败提示：区分 tick-advanced / write-failed / revision-conflict / incompatible-existing
- ⬜ 不兼容存档（版本过旧或过新）要给出「需要更新游戏 / 该存档来自更新版本」的明确文案

## 9. 云端接入（后续，契约已就绪）

- ⬜ 用 HTTP 实现 CloudSaveAdapter（pull / push / remove / list），对接 Account API
- ⬜ 服务端必须实现：权威 revision 分配、baseRevision 冲突返回 conflict、回执回显 checksum、
      幂等键去重、payload 原样存储
- ⬜ 客户端用 CloudSync.push / pull，禁止绕过 verifyPushAcceptance / verifyCloudRecord
- ⬜ 冲突策略与 UI：默认 manual（让玩家选），提供「保留本地 / 保留云端 / 两个都留」的文案
- ⬜ 登录态失效（unauthenticated）不阻塞本地存档；本地始终是权威，云端是镜像
- ⬜ 上传失败要能重试，且重试使用同一 requestId（幂等）

## 10. 存储运维（必接）

- ⬜ 启动时调用 navigator.storage.persist()，降低被浏览器清理的概率
- ⬜ 评估配额：navigator.storage.estimate()，超大世界需要按组件分块写
- ⬜ 隐私模式 / IndexedDB 不可用：捕获 IndexedDbUnavailableError，
      降级到 MemorySaveStorage（本标签页内保存）并明确告知玩家「本次不支持跨会话存档」
- ⬜ 多标签页：监听 versionchange 让出连接（适配器已处理），并依赖 revision 冲突提示用户
- ⬜ 明确禁止 localStorage：容量与事务语义都不满足要求

## 11. 保存结果语义（必接）

- ⬜ `saveNow()` 返回 `ok: false` 时**不得**提示「已保存」。失败码：`capture-failed` /
      `serialization-failed` / `tick-advanced` / `write-failed` / `revision-conflict` /
      `incompatible-existing`
- ⬜ `revision-conflict` 表示别的标签页/进程先写了一版：提示玩家而不是无脑重试覆盖
- ⬜ 云端同步：`CloudSync.push()` 只有在 `verifyPushAcceptance` 通过（revision 前进且校验和回显一致）
      才返回 `ok`；上传状态未知（超时、ack 缺失、校验和不符）一律按失败处理，UI 显示「待确认」
- ⬜ 分片快照同理：`ChunkedCloudSync.push()` 的 `ack-invalid` 表示上传状态未知，不得显示「已同步」
- ⬜ `quota-exceeded`（信封与分片都可能返回）要给玩家可操作指引（删旧档/清理空间），不要只说「保存失败」
- ⬜ `requestSave` 只是排队，`flushPendingSaves()` 的返回值必须逐条检查，不要丢弃

## 12. 测试要求（每个新接入模块都要补）

- ⬜ 组件往返一致：capture → 写档 → 恢复 → 深比较，字段级相等
- ⬜ 采集窗口测试：采集期间推进世界 → 必须失败（tick-advanced）
- ⬜ 组件自检：故意构造非法数据 → validate 必须拦住且不写盘
- ⬜ 组件版本迁移：旧 providerVersion 数据能被 migrate 正确转换
- ⬜ 精确恢复回归：存档 → 恢复 → 跑 N Tick，与不中断对照比较状态哈希
- ⬜ 崩溃恢复：写记录后中断 / 指针推进后中断，两种残局都要能恢复
