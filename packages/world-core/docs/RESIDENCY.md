# 区块驻留：逐出、恢复与外部持久化

> 面向 world-runtime（流式加载 / LRU 调度）与 Save Core（落盘 / 读档）的接口说明。
> 本文描述 **0.3 新增**的能力；坐标、物质、破坏、序列化等既有契约见
> [README](../README.md) 与 [WORLD_FORMAT.md](./WORLD_FORMAT.md)。

## 1. 问题：区块会一直住在内存里

单个区块的逐格数据是精确的 16 KiB（64 × 64 单元 × 两块 Uint16Array × 2 字节）。
玩家沿一个方向走 2 公里（2000 世界单位 / 64）就会经过约 32 个区块列；
大型世界跑上十几分钟，几千个区块全留在内存里就是几十 MB 的 TypedArray，
再叠上表现层的网格，浏览器不是 OOM 就是被 GC 拖到掉帧。

但地形是玩家**唯一的进度载体**：炸出来的洞、垫上去的方块、被打到一半的墙，一格都不能丢。
所以「释放内存」必须同时满足两件事：

1. 内存真的回到系统（不是转到另一个 JS 对象里继续占着）；
2. 数据在需要时**逐格原样**回来（含累积伤害、revision、碰撞与射线结果）。

## 2. 三种驻留状态

| 状态 | getChunkState(...).residency | 数据在哪 | 单元查询返回 |
| --- | --- | --- | --- |
| 未生成 | "ungenerated" | 无 | "unloaded"（未知） |
| 已加载 | "resident" | Chunk.material / Chunk.damage | 真实值 |
| 已逐出 | "evicted" | ChunkStore 载荷，或可重建的确定性种子 | "unloaded"（未知，但**知道它存在**） |

```ts
grid.getChunkResidency(cx, cz);   // "ungenerated" | "resident" | "evicted"
grid.isChunkEvicted(cx, cz);      // 布尔快捷方式
grid.getEvictedChunkInfo(cx, cz); // 元信息（没有逐格数据）
grid.evictedChunks();             // 全部已逐出区块，按 layer → x → z 排序
grid.knownChunkCount;             // 常驻 + 已逐出（也就是「这个世界有过什么」）
```

**铁律：逐出不等于删除，更不等于未生成。**
如果把逐出实现成「忘掉它」，读档后玩家挖出来的通道会变成整片实心岩，
或者反过来变成空气——这正是「未加载 ≠ 空气」这个老陷阱在内存层面的复发。
`removeChunk` 才是删除（连载荷一起抹掉，破坏性操作，**不要**拿它当 LRU 用）。

## 3. 两条恢复路径

逐出时按区块的「可重建性」二选一，结果记在 EvictedChunkInfo.recovery：

| recovery | 什么时候用 | 需要什么 | 恢复代价 |
| --- | --- | --- | --- |
| "regenerate" | 区块**从未被玩法修改**（modified === false）且配置了生成器 | ChunkGenerator | 重新跑一遍区域生成（零存储） |
| "stored" | 区块被挖/被炸过，或没配生成器，或显式 forcePersist: true | ChunkStore 载荷 | 读一次存储 |

两条路径都要过同一道关：**恢复结果必须与逐出时的 checksum 一致**（FNV-1a 32 位，含坐标）。
不一致就抛 ChunkDataMismatchError，绝不接受一块「差不多」的地形。

modified 只在真正的玩法修改时置位（setMaterial / damageCell / damageCircle /
restoreChunk 恢复到世界），世界生成与 ensureChunk 填充都不置位——所以绝大多数
「玩家只是路过」的区块都能走零存储的 "regenerate" 路径。

## 4. 对外 API 速查

### 4.1 逐出

```ts
// 单个区块：能重建就重建，不能重建就必须落存储（否则抛错）
grid.evictChunk(cx, cz, 0);                         // → EvictedChunkInfo
grid.evictChunk(cx, cz, 0, { forcePersist: true }); // 即使没改过也写存储

// 批量：区块中心距参考点超过 radius 的全部释放（远 → 近）
const evicted = grid.evictChunksOutside({ x: player.x, z: player.z }, 8 * 64);
```

- 逐出**不改变地形数据**：revision、worldRevision、校验和都不动。
- 逐出**不丢通知**：takeChangedChunks()（权威汇总）与 drainEvents() 里已排队的事件全部保留，
  因为汇总按**地址**保存，事件是纯数据对象。
- 已修改的区块在**没有** ChunkStore 时拒绝逐出（抛 Error）。宁可让整合层立刻发现
  「存储没接上」，也不要它以为内存在释放、其实一格都没释放。
- 重复逐出同一区块是幂等的（返回同一份 EvictedChunkInfo）。

### 4.2 恢复

```ts
// 常驻 → 直接返回；已逐出 → 按 recovery 读回；未生成 → undefined
grid.loadChunk(cx, cz, 0);
```

- 恢复后的区块是 dirty 的，并通过 drainDirtyChunks() 通知表现层重建网格。
- 恢复会发 chunk-loaded 事件（带 recovery），与 chunk-created 区分。
- 恢复不改变 revision：反复「逐出 → 读回」不会产生状态漂移。
- **ensureChunk 遇到已逐出区块时只会把它读回来，绝不按 fill 重填。**
  重填等于把玩家挖出来的地形抹平。

### 4.3 只读地取数据（存档导出用）

```ts
grid.readEvictedChunkData(cx, cz, 0); // StoredChunkEntry | undefined（不改驻留状态、不发事件）
```

### 4.4 内存账目

```ts
const usage = grid.memoryUsage();
// { residentChunkCount, evictedChunkCount, residentCellBytes,
//   residentOverheadBytes, evictedIndexBytes, pendingEventCount }
```

residentCellBytes 是精确值（区块数 × 单元数 × 4），另外几项是**估算**，
用于报告和测试断言，不是 V8 的堆快照。真实游戏里请同时看 Chrome DevTools 的
Memory 面板——memoryUsage() 证明的是「core 不再持有逐格数据」，不是「进程 RSS 降了多少」。

## 5. ChunkStore 契约（Save Core 实现它）

```ts
interface ChunkStore {
  save(entry: StoredChunkEntry): void;
  load(layer: number, chunkX: number, chunkZ: number): StoredChunkEntry | undefined;
  has(layer: number, chunkX: number, chunkZ: number): boolean;
  delete(layer: number, chunkX: number, chunkZ: number): boolean;
  keys(): ChunkKey[];
}
```

必须遵守：

1. **同步**。core 的所有查询都是同步的，接口里出现 Promise 会把整条调用链污染成异步。
   异步后端请走第 6 节的两步协议。
2. **拷贝数组**。save 收到的 material / damage 在逐出后会被 GC，load 返回的数组
   会被 core 直接逐格写入。两边都拷贝，或者像 RleChunkStore 那样编码成新字节。
3. **load 返回的 size 必须与世界的 chunkSize 一致**，否则 core 抛 ChunkRecoveryError
   （不会去猜「压缩过的旧格式」）。
4. **checksum 原样保存**。恢复时 core 会重算并比对，它是检测存储损坏 / 迁移事故的唯一手段。
5. **delete 要真的删**。removeChunk 依赖它把区块从世界里彻底抹掉。

参考实现：MemoryChunkStore（直白、不省内存）、RleChunkStore（游程编码，同质地形通常压到 1% 以下）。
## 6. 异步存储的两步协议

IndexedDB、文件系统、网络存档都不能在 load 里同步返回。流程拆成三步：

```ts
// ① 立刻释放内存，拿走载荷
const { info, payload } = grid.detachChunk(cx, cz, 0);
// info.persisted === false —— 载荷还在调用方手里，此时 loadChunk 会拒绝恢复

// ② 异步写（可以在渲染帧之外、在 Worker 里、由 Save Core 排队）
await saveCore.write(payload);

// ③ 确认落盘
grid.markChunkPersisted(cx, cz, 0);
```

读回时把数据喂回来，不用等存储端口：

```ts
const entry = await saveCore.read(cx, cz, 0);  // 异步
if (!entry) {
  // 载荷没了：这是真正的数据丢失，需要玩家可见的错误处理
}
grid.restoreEvictedChunk(cx, cz, 0, entry);    // 同步恢复（同样会校验 checksum）
```

persisted === false 时 loadChunk 抛 ChunkRecoveryError：
「数据还在路上」绝不能被当成「数据在存储里」，否则一次写失败就会静默丢地形。

## 7. ChunkGenerator 契约（world-runtime 实现它）

```ts
interface ChunkGenerator {
  readonly id: string;                                // 进入逐出索引
  generate(address: ChunkKey, sink: ChunkSink): void; // 只负责写地形
}
```

- **必须是确定性的**：同一 address + 同一 id ⇒ 逐格完全一致。校验和会验证这一点。
- **id 带版本号**（例如 "terrain-v3"）。世界生成规则变了要换 id：
  core 发现 generatorId 与当前生成器不一致时会抛 ChunkRecoveryError，而不是生成出另一块地形。
- sink 只有 fill(material) 与 setCell(cellX, cellZ, material)（单元坐标，可为负）。
  越界写入抛 RangeError。
- 生成器**不需要**碰 revision / dirty / modified / 事件，那些是 WorldGrid 的职责。

## 8. world-runtime 的接入建议

1. **保留集合建议用「玩家所在区块 + 周围一圈」**，其余用 evictChunksOutside(center, radius) 释放。
2. 每帧顺序建议：loadChunk（玩家附近，先加载）→ 玩法 / 战斗 → drainDirtyChunks（重建网格）→
   drainEvictedChunks（销毁这些区块的网格）→ evictChunksOutside（最后再释放）。
3. drainEvictedChunks() 是**不丢**的逐出通知，必须处理；chunk-evicted 事件只用于特效 / 音效。
4. 逐出会抛错（已修改 + 没配存储）——开发期就让它炸出来，不要 try/catch 吞掉。
5. 表现层释放网格、LRU 参数（半径 / 上限 / 冷却）都是 runtime 的事，core 不内置策略。

## 9. Save Core 的接入建议

1. **快照永远包含已逐出区块**：createWorldSnapshot(grid) 会自动补齐（走 ChunkStore /
   ChunkGenerator），取不到数据就抛错——不会产出「看起来正常、其实少了一半地形」的存档。
2. 存档层有自己的数据源时，用 createWorldSnapshot(grid, { resolveEvictedChunk }) 直接提供，
   不必先把区块读回内存（避免存档时内存翻倍）。
3. 读档建议「按需装载」：先把所有区块写进 ChunkStore，只把玩家附近的 restoreChunk /
   ensureChunk 进内存，其余留给逐出索引——这也是 evicted 状态存在的意义。
4. validateWorld(grid) 只校验内存里的区块；全量校验请在读档时对快照做一遍。

## 10. 失败模式一览

| 情况 | 行为 |
| --- | --- |
| 逐出已修改区块但没配 ChunkStore | Error（拒绝逐出，数据仍在内存里） |
| 逐出无生成器且未修改的区块（没存储） | Error（同样的原因：没有安全的恢复路径） |
| loadChunk 时生成器输出与逐出时不一致 | ChunkDataMismatchError（索引保留，可换回正确生成器重试） |
| loadChunk 时 generatorId 变了 | ChunkRecoveryError |
| 存储里找不到载荷 | ChunkRecoveryError |
| 载荷长度 / 边长不符 | ChunkRecoveryError（不写半截地形） |
| persisted === false 时 loadChunk | ChunkRecoveryError（先 markChunkPersisted 或 restoreEvictedChunk） |
| restoreEvictedChunk 喂了被篡改的载荷 | ChunkDataMismatchError |
| 对未生成区块 evictChunk / markChunkPersisted | RangeError |
| 快照导出时拿不到已逐出区块的数据 | Error，消息里带底层原因 |

## 11. 验收对照（本轮 9 条需求）

| 需求 | 实现 | 测试 |
| --- | --- | --- |
| 区分未生成 / 已加载 / 已卸载但有状态 | getChunkResidency / ChunkState.residency | residency.test.ts 状态查询、unloaded.test.ts |
| 释放远处区块的内存 | evictChunk / evictChunksOutside | 按距离释放远区块 |
| 被破坏的地形能完整恢复 | "stored" 路径 + checksum 校验 | 挖洞后逐出→恢复逐格一致、跨区块破坏 |
| 未修改区块可按种子重建 | "regenerate" 路径 + ChunkGenerator | 未修改区块靠确定性种子重建 |
| 已修改区块保留完整状态 | modified 标记 + 载荷 | 部分伤害 / 材质保留、存档完整性 |
| 不丢未消费的地形变化事件 | 汇总按地址存、事件是纯对象 | 逐出前产生的事件与汇总依然完整 |
| 恢复后碰撞 / 材质 / 耐久 / 射线一致 | 恢复走同一 Chunk 结构 | 射线与圆形查询逐字节比对 |
| 不把未加载区块当空气 | 单元查询仍报 "unloaded"，另给 *Evicted 标记 | 已逐出的区块绝不被当成空气 |
| 清晰的外部持久化接口 | ChunkStore / ChunkGenerator / 两步协议 | 存储端口拷贝语义、异步协议 |
| （附加）大量区块卸载后的内存变化 | memoryUsage() + RleChunkStore.byteSize | 64 区块逐出后常驻内存归零 |

## 12. 明确不做的事

- **不内置 LRU**，不自动逐出：调度是 world-runtime 的职责（保留集合的形状、上限、冷却、
  与传送 / 读档的交互都由它决定）。
- **不做预取 / 后台线程**：WorldGrid 仍是单线程可变对象。
- **不做压缩存档格式**：RleChunkStore 只是参考实现，正式存档格式由 Save Core 定。
- **不做跨层逐出策略**：layer 维度仍是预留（恒为 0），逐出 API 已接受 layer 参数。

---

实测数据见 [PERFORMANCE.md](./PERFORMANCE.md)，与战斗侧的查询语义见
[COMBAT_INTEGRATION.md](./COMBAT_INTEGRATION.md)，整合待办见 [INTEGRATION_NOTES.md](../INTEGRATION_NOTES.md)。
