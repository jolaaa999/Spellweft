# @spellweft/world-core

Spellweft 的可破坏地形世界核心。**纯 TypeScript，不依赖 Babylon.js / Vue / DOM**，
可以在 Node、Worker 或服务端直接运行。

| 能力 | 状态 |
| --- | --- |
| Chunk 网格数据结构（TypedArray） | 已实现 |
| 基础物质定义（空气 / 岩石 / 泥土 / 木头） | 已实现 |
| 地形耐久与破坏（damageCell / damageCircle / explode） | 已实现 |
| 地形碰撞查询（点 / 圆 / 接触法线） | 已实现 |
| 地形射线检测（2D DDA） | 已实现 |
| 未加载区块与真实空气的区分 | 已实现（三态查询） |
| 物质 Key ↔ ID 契约 + 版本化存档 | 已实现 |
| 权威修改汇总（不丢）与表现层事件（可丢）分层 | 已实现 |
| 世界修改事件 + 脏区块通知 | 已实现 |
| 区块状态序列化 / 恢复 / 校验 | 已实现 |
| 区块逐出（释放内存）与恢复（存储 / 确定性重建） | 已实现（0.3） |
| 外部持久化接口（`ChunkStore` / `ChunkGenerator`） | 已实现（0.3） |
| 确定性（相同输入 → 相同结果） | 已实现并有测试 |
| 流体 / 火焰 / 化学反应 | **未实现**（只预留数据标记） |
| 分层空间（Y 方向） | **未实现**（预留 layer 维度，v1 恒为 0） |

---

## 0. 四条集成契约（先读这四条，再看 API）

这一节是本轮「集成前契约收口」的结论，适配层必须遵守；细节见对应文档。

### 契约 A：未加载 ≠ 空气

区块是**按需生成**的。未生成的区块里什么都可能是石头，因此：

| 查询 | 未加载时的返回 | 用在哪 |
| --- | --- | --- |
| `getCellStatus(x, z)` | `"unloaded"` | **权威**：需要知道「不知道」时用 |
| `getCell(x, z).status` | `"unloaded"`（`exists: false`） | 同上，带伤害/耐久 |
| `isSolidKnown(x, z)` | `null` | **权威**：AI、流式加载 |
| `isSolid(x, z)` | `false` | 便利默认值，**不能作为权威判据** |
| `readMaterialAt / readMaterialCell` | `null` | 需要区分 null 与 0 时 |
| `getMaterialAt / getMaterialAtCell` | `0`（空气） | 只是想画个默认值 |
| `castTerrainRay(...).crossedUnloaded` | `true` | 射线未命中 ⇒ 只是「已知部分畅通」 |
| `queryTerrainCircle(...).touchesUnloaded` | `true` | `blocked=false` ⇒ 只是「已知部分安全」 |
| `damageCircle(...).cellsUnloaded / .incomplete` | 计数 / `true` | 爆炸打到了未生成区域，加载后需重新结算 |
| `damageCell(...).reason` | `"unloaded-chunk"` | 与 `"empty-cell"`（真的打空了）区分 |
| `getChunkResidency(cx, cz)` | `"ungenerated"` | 区块级三态（见契约 E） |
| `castTerrainRay(...).crossedEvicted` | `true`（`crossedUnloaded` 同时仍为 `true`） | 穿过的是**已逐出**区域 |
| `queryTerrainCircle(...).touchesEvicted` | 同上 | 同上 |
| `damageCircle(...).cellsEvicted` | 计数（`cellsUnloaded` 的子集） | 爆炸打到已逐出区域，需先加载 |
| `damageCell(...).reason` | `"evicted-chunk"` | 该区块在内存外，先 `loadChunk` 再打 |

所有查询都**不产生副作用**：查未加载区域不会顺手生成区块（`chunkCount` 不变）。

### 契约 B：Material Key 是稳定标识，ID 是存档内的局部编号

- **世界生成 / 关卡配置 / 存档迁移 / 网络协议一律用 `key`**，通过 `registry.idOf(key)` 解析。
- `id` 只用于 TypedArray 存储，允许在未来重新编号。
- 存档（v2 起）自带 `materialTable`（id → key），恢复时可用 `materialMapping: "by-key"`
  把旧编号重映射到新注册表；默认 `"verify"` 会严格拒绝编号不一致的存档。
- 判断两个世界的物质是否等价，比 `key`，不要比 `id`（校验和是按 id 算的，跨版本不可比）。

### 契约 C：权威状态与可丢弃事件

| 通道 | 粒度 | 会丢吗 | 用途 |
| --- | --- | --- | --- |
| `takeChangedChunks()` | 区块 + 计数汇总 | **不会**（累加，无上限） | 游戏逻辑、存档脏区、音效强度 |
| `drainDirtyChunks()` | 区块地址（去重） | **不会**（Set 去重） | 表现层重建网格 |
| `drainEvents()` | 逐格明细 | **会**（有界队列，溢出丢最新） | 粒子/特效等纯表现 |

**铁律**：任何影响玩法的判断都不能依赖 `drainEvents()`。
事件队列溢出时（`droppedEventCount > 0`）世界数据与 `takeChangedChunks()` 完全不受影响。

### 契约 D：坐标与破坏力的单位

- 所有对外 API 的**坐标、半径、距离、射线长度都是世界单位**（float）。
- **破坏力（`power` / `amount`）的单位是耐久点**，与 `MaterialDefinition.durability` 同量纲。
- 唯一换算比例是 `GridLayout.cellSize`，且只能通过 `worldToCell` / `worldUnitsToCells` /
  `cellsToWorldUnits` / `cellRangeForCircle` 换算。**适配层不要写死 `* 64` / `/ 1`**。
- 需要「不修改世界地估算伤害」时用 `explosionDamage(distance, radius, power, resistance)`，
  不要自己重写衰减公式。
- 位置参数容易写反（`radius`/`power`），推荐用 `grid.explode({ x, z, radius, power })`。

### 契约 E：逐出 ≠ 删除，逐出 ≠ 未生成

区块有三种驻留状态，**只有第三种是「什么都不知道」**：

| 状态 | `getChunkState(...).residency` | 数据在哪 | 单元查询 |
| --- | --- | --- | --- |
| 未生成 | `"ungenerated"` | 无 | `"unloaded"`（未知，**别当空气**） |
| 已加载 | `"resident"` | 内存里两块 `Uint16Array` | 真实值 |
| 已逐出 | `"evicted"` | 外部 `ChunkStore` 或可重建的种子 | 仍是 `"unloaded"`（未知，但**知道它存在**） |

- 逐出只释放内存，**世界仍然记得这个区块**；`evictedChunks()` 能枚举出全部已逐出区块。
- `crossedUnloaded` / `touchesUnloaded` 对已逐出区块**仍为 `true`**（保守），
  额外的 `crossedEvicted` / `touchesEvicted` / `cellsEvicted` 才是「可以靠加载补上」的细信息。
  **不要把已逐出当成空气**：会不会加载是整合层的策略，core 只负责如实报告。
- 逐出不改数据、不增加 `worldRevision`、不丢未消费的 `takeChangedChunks()` 和事件。
- 逐出失败（已修改但没配 `ChunkStore`）会**抛错**，不会静默丢地形。
- 详见 [docs/RESIDENCY.md](./docs/RESIDENCY.md)。

---

## 1. 坐标系统

- 游戏使用 **XZ 水平面 + Y 高度**（俯视角）。**不是** Noita 的横版 XY 平面。
- v1 的地形是 **二维水平网格**：一个单元由 `(x, z)` 唯一确定，`Y` 只参与渲染。
- 世界坐标是 float，网格索引是**可以为负的整数**，转换一律 `floor(世界坐标 / cellSize)`：
  - `x = 0.999` → 单元 0，`x = 1.0` → 单元 1
  - `x = -0.001` → 单元 -1，`x = -1.0` → 单元 -1
- 区块索引 = `floor(单元 / chunkSize)`；局部索引 = `((单元 % chunkSize) + chunkSize) % chunkSize`。
- 默认 `chunkSize = 64`、`cellSize = 1`（1 世界单位 = 1 单元）。
- 事件里的 `worldX / worldZ` 是**单元中心**。

## 2. 快速上手

```ts
import { WorldGrid, DEFAULT_MATERIAL_KEYS } from "@spellweft/world-core";

const grid = new WorldGrid();                       // 64×64 区块、1 单位单元
const rock = grid.materials.idOf(DEFAULT_MATERIAL_KEYS.rock)!;
grid.ensureChunk(0, 0, 0, rock);                    // 世界生成：整块填充

grid.getCellStatus(10.5, 10.5);                     // "solid"
grid.isSolidKnown(5000.5, 0.5);                     // null ← 未加载，别当成空气

const ray = grid.castTerrainRay({ x: 0.5, z: 0.5 }, { x: 1, z: 0 }, 100);
if (!ray.hit && ray.crossedUnloaded) {
  // 没打中，但路径上有未加载区块 —— 不能据此断定「畅通」
}

const boom = grid.explode({ x: 10.5, z: 10.5, radius: 3, power: 1200 });
grid.isSolid(10.5, 10.5);                           // false —— 立刻生效，无缓存

for (const info of grid.takeChangedChunks()) {
  // 权威：这个区块掉了多少格、什么物质（永不丢失）
}
for (const address of grid.drainDirtyChunks()) {
  // 表现层：重建这些区块的网格（永不丢失）
}
for (const event of grid.drainEvents()) {
  // 特效：逐格明细（有界，可能丢）
}
```

---

## 3. 模块与 API

### `units.ts` —— 单位常量

| 导出 | 说明 |
| --- | --- |
| `MIN_EFFECTIVE_DAMAGE` | 一击最低伤害（= 1），保证高抗性物质不会变成「打不动的墙」 |

### `coords.ts` —— 坐标与布局

| 导出 | 说明 |
| --- | --- |
| `DEFAULT_CHUNK_SIZE` / `DEFAULT_CELL_SIZE` / `DEFAULT_LAYER_COUNT` / `MAX_CHUNK_SIZE` | 64 / 1 / 1 / 256 |
| `GridLayout` / `createGridLayout(overrides?)` | 不可变布局，构造时校验并冻结 |
| `worldToCell(world, cellSize?)` | 世界坐标 → 单元（floor，非有限数抛 `RangeError`） |
| `worldUnitsToCells(units, cellSize?)` / `cellsToWorldUnits(cells, cellSize?)` | 长度 ↔ 单元数 |
| `cellRangeForCircle(x, z, radius, cellSize?)` | 圆形覆盖的单元包围盒（爆炸与碰撞共用） |
| `cellToWorldOrigin` / `cellToWorldCenter` / `cellToChunk` / `cellToLocal` / `chunkOriginCell` | 基础换算 |
| `worldToCellCoord` / `cellToChunkCoord` | 成对版本 |
| `layerForHeight(height)` | **预留**：高度 → 层号，v1 恒返回 0 |

### `materials.ts` —— 物质定义与 Key 契约

| 导出 | 说明 |
| --- | --- |
| `MaterialDefinition` | `id / key / name / solid / durability / resistance / physics / tags` |
| `MaterialPhysics` | `density / friction / restitution`（本阶段只作为数据存在） |
| `defineMaterial(partial)` | 带安全默认值的构造器；非固体强制 `durability = 0` |
| `MaterialRegistry` | `get / require / has / idOf / keyOf / requireKey / keys / isSolid / durabilityOf / resistanceOf / ids / definitions` |
| `createDefaultMaterialRegistry()` | 空气(0) / 岩石(1, 耐久 300, 抗性 0.5) / 泥土(2, 耐久 80, 抗性 0) / 木头(3, 耐久 160, 抗性 0.25) |
| `DEFAULT_MATERIAL_IDS` / `DEFAULT_MATERIAL_KEYS` | `{empty:0, rock:1, dirt:2, wood:3}` / `{empty:"empty", rock:"rock", ...}` |
| `MaterialTable` / `MATERIAL_TABLE_VERSION` / `createMaterialTable(registry)` | 存档里的 id → key 映射表 |
| `checkMaterialTable(table, registry)` | 产出 `{ compatible, identity, remap, missingKeys, conflicts }` |
| `MAX_DURABILITY` / `MAX_RESISTANCE` | 65535 / 0.95 |

### `chunk.ts` —— 区块

`Chunk` 持有两块 `Uint16Array`（`material`、`damage`），行主序索引 `localZ * size + localX`。

- **绝不为单元创建 JS 对象**：64×64 区块 = 4096 单元，上千区块就是几百万个对象，GC 会毁掉帧率。
- `revision`（修改计数）与 `dirty`（待重建）由 `WorldGrid` 维护。

### `damage.ts` —— 破坏数学（纯函数）

| 导出 | 说明 |
| --- | --- |
| `effectiveDamage(raw, resistance)` | `floor(raw × (1 - 抗性))`，最低 1 |
| `explosionFalloff(distance, radius)` | 线性 `1 - d/r`，边缘返回 0 |
| `explosionDamage(distance, radius, power, resistance?)` | 一次爆炸对某距离/物质的最终伤害（供估算，与实现同源） |
| `CellDamageReason` | `destroyed / damaged / empty-cell / unloaded-chunk / evicted-chunk / not-solid / no-effective-damage` |
| `ExplosionResult.cellsEvicted` | 爆炸打到已逐出区块的单元数（`cellsUnloaded` 的子集） |
| `ExplosionSpec` / `CellDamageResult` / `ExplosionResult` | 结果与参数类型 |

### `collision.ts` —— 碰撞与射线（无状态）

`TerrainSampler` 最小接口：
`{ layout, materials, getMaterialAt, getMaterialAtCell, readMaterialCell, isLoadedAt, isLoadedAtCell }`。
任何满足它的对象（含测试里手写的小 sampler）都能驱动全部碰撞查询。

| 导出 | 说明 |
| --- | --- |
| `solidStateAt(sampler, x, z)` | 三态：`"unloaded" / "empty" / "solid"` |
| `isSolidAt(sampler, x, z)` | 布尔；未加载按 `false` |
| `queryTerrainCircle(...)` | `{ blocked, contacts, touchesUnloaded, touchesEvicted }`，contact 带法线与渗透深度 |
| `castTerrainRay(...)` | `{ hit, cellsTested, crossedUnloaded, crossedEvicted }`；2D DDA，不漏薄墙 |
| `isTerrainLineBlocked(sampler, from, to, maxDistance?)` | 线段阻挡判定 |
| `cellCenter` / `cellOfWorld` | 单元中心 / 世界坐标 → 单元 |

### `events.ts` —— 可丢弃的逐格事件

`chunk-created` / `chunk-loaded` / `chunk-evicted` / `cell-damaged` / `cell-removed` / `cell-placed`，带 `cause`
（`"damage" | "explosion" | "edit"`）、物质 ID、单元中心世界坐标。
`WorldEventQueue` 有界（默认 65536），溢出丢最新并累加 `dropped`。

### `grid.ts` —— WorldGrid

构造：`new WorldGrid({ chunkSize?, cellSize?, layerCount?, materials?, maxQueuedEvents?, worldRevision? })`

**状态查询（无副作用）**

| 方法 | 说明 |
| --- | --- |
| `getChunkState(cx, cz, layer?)` | `{ loaded, layer, chunkX, chunkZ, revision, dirty, residency, modified, recovery? }` |
| `isChunkLoaded(cx, cz, layer?)` / `isLoadedAt(x, z)` / `isLoadedAtCell(cx, cz)` | 加载判定 |
| `getCellStatus(x, z)` | 三态 `"unloaded" / "empty" / "solid"` |
| `isSolidKnown(x, z)` | `true / false / null` |
| `getCell(x, z)` / `getCellAtCell(cx, cz, layer?)` | `CellSample`（含 `status` / `exists`） |
| `readMaterialAt(x, z)` / `readMaterialCell(cx, cz)` | 物质 ID 或 `null`（未加载） |
| `getMaterialAt(x, z)` / `getMaterialAtCell(cx, cz)` | 物质 ID（未加载 → 空气 0） |
| `isSolid(x, z)` | 是否阻挡（未加载 → false） |
| `queryTerrainCircle(x, z, radius)` | 圆形接触（含 `touchesUnloaded`） |
| `castTerrainRay(origin, dir, maxDistance)` | 地形射线（含 `crossedUnloaded`） |
| `getChunk(cx, cz, layer?)` | `Chunk \| undefined`（不创建） |
| `forEachChunk(cb)` | 按 layer / x / z 升序确定性遍历 |
| `chunkCount` / `worldRevision` / `dirtyChunkCount` / `pendingEventCount` / `droppedEventCount` | 统计 |

**修改命令**

| 方法 | 说明 |
| --- | --- |
| `ensureChunk(cx, cz, layer?, fill?)` | 创建区块（可整块填充），发 `chunk-created`、标 dirty；**若区块已逐出则只读回来，不按 `fill` 重填** |
| `removeChunk(cx, cz, layer?)` | 彻底移除区块**连持久化载荷一起删**（破坏性，不要当 LRU 用） |
| `setMaterial(x, z, materialId)` | 放置/清除；**会按需创建区块**；未知 ID 抛错 |
| `damageCell(x, z, amount)` | 单格伤害，返回带 `reason` 的 `CellDamageResult` |
| `damageCircle(x, z, radius, power)` | 圆形爆炸（位置参数版） |
| `explode({ x, z, radius, power })` | 圆形爆炸（对象参数版，推荐） |

**区块驻留（逐出 / 恢复，0.3 新增）**

| 方法 | 说明 |
| --- | --- |
| `getChunkResidency(cx, cz, layer?)` | `"ungenerated" \| "resident" \| "evicted"` |
| `isChunkEvicted(cx, cz, layer?)` / `getEvictedChunkInfo(cx, cz, layer?)` | 逐出判定 / 元信息（不含逐格数据） |
| `evictedChunks()` / `evictedChunkCount` / `knownChunkCount` | 已逐出列表（排序） / 计数 / 常驻+逐出 |
| `evictChunk(cx, cz, layer?, { forcePersist? })` | **释放区块内存**；未修改且有生成器则零存储重建，否则必须落存储（无存储抛错） |
| `loadChunk(cx, cz, layer?)` | 读回已逐出区块（未生成 → `undefined`，幂等） |
| `detachChunk(cx, cz, layer?)` | **异步存储第一步**：拿到 `{ info, payload }` 并立刻释放内存 |
| `markChunkPersisted(cx, cz, layer?)` | 异步存储第二步：载荷确认落盘 |
| `restoreEvictedChunk(cx, cz, layer, payload)` | 把载荷直接喂回来（不走存储端口） |
| `readEvictedChunkData(cx, cz, layer?)` | 只读地取完整数据（快照导出用，不改驻留状态） |
| `evictChunksOutside(center, radius, { forcePersist? })` | 逐出远离参考点的区块，按距离**从远到近** |
| `isEvictedAtCell(cx, cz)` | 该单元所在区块是否已逐出（撞击层用） |
| `drainEvictedChunks()` | 逐出通知（**不丢**、去重、排序），表现层据此释放网格 |
| `memoryUsage()` | `{ residentChunkCount, evictedChunkCount, residentCellBytes, ... }`（估算，`residentCellBytes` 精确） |
| `setChunkStore(store?)` / `setChunkGenerator(generator?)` | 运行时接入/更换持久化与生成器 |

**通知**

| 方法 | 说明 |
| --- | --- |
| `takeChangedChunks()` | **权威**逐区块修改汇总（`cellsPlaced/cellsDamaged/cellsRemoved/removedByMaterial`），取走并清空 |
| `isDirty` / `drainDirtyChunks()` | 脏区块（排序后返回并清标记） |
| `drainEvents()` / `peekEvents()` | 逐格事件（**可丢**） |

**语义约定（全部有测试对齐）：**
- 只读查询不创建区块、不产生事件；未加载 = 未知（见契约 A）。
- 破坏不会凭空创建区块（空气与未加载区域都打不坏）。
- 破坏后碰撞与射线立刻使用新地形（不做任何缓存）。
- 换物质会清空该格已有的累积伤害（裂纹不继承）。
- 重复写入相同物质不产生事件、不增加 revision。
- `damageCell` 的 `amount` 为负数视为 0；NaN/Infinity 抛 `RangeError`。
- 逐出/恢复不改变地形：`revision`、`worldRevision`、校验和、事件、权威汇总全部保持。
- `damageCell` / `damageCircle` **不会**为了攻击而读回已逐出区块（战斗热路径不做 I/O）；
  需要打到远处时先 `loadChunk`（这是整合层的调度职责）。

### `residency.ts` —— 区块驻留与外部持久化（0.3 新增）

| 导出 | 说明 |
| --- | --- |
| `ChunkResidency` / `ChunkRecovery` | `"ungenerated" \| "resident" \| "evicted"` / `"regenerate" \| "stored"` |
| `EvictedChunkInfo` | 逐出后保留的元信息：`revision / checksum / modified / recovery / generatorId? / persisted / cellBytes` |
| `StoredChunkEntry` | 存储载荷：坐标 + `size / revision / modified / checksum` + `material` + `damage` |
| `ChunkStore` | 外部持久化端口（**同步**）：`save / load / has / delete / keys` |
| `ChunkGenerator` / `ChunkSink` | 确定性区域生成器：`{ id, generate(address, sink) }`，`sink` 只有 `fill` / `setCell` |
| `MemoryChunkStore` | 参考实现（不省内存，只为跑通流程 / 测试） |
| `RleChunkStore` | 游程编码实现（同质地形压到 1% 以下，用于演示真实内存下降与小型存档） |
| `encodeRle` / `decodeRle` | 游程编解码（每个 run 4 字节；损坏载荷报 `RangeError`） |
| `ChunkRecoveryError` / `ChunkDataMismatchError` | 恢复失败 / 恢复结果与逐出时不一致（**绝不静默接受**） |
| `chunkAddressKey` / `hasKnownContent` | 地址键 / `residency !== "ungenerated"` |

完整协议（三种驻留状态、两条恢复路径、异步两步协议、内存语义）见 [docs/RESIDENCY.md](./docs/RESIDENCY.md)。

### `snapshot.ts` —— 序列化 / 恢复 / 校验

| 导出 | 说明 |
| --- | --- |
| `WORLD_FORMAT_VERSION` | 数据格式版本（**当前 2**：快照自带物质表） |
| `serializeChunk(grid, cx, cz, layer?)` | 单区块导出（深拷贝；已逐出区块按存储/生成器现取） |
| `restoreChunk(grid, data, { materialRemap? })` | 单区块恢复，校验版本 / 尺寸 / 长度 |
| `createWorldSnapshot(grid, { resolveEvictedChunk? })` | 全世界快照（布局 + 物质表 + worldRevision + 校验和）；**已逐出区块也会写入**（取不到数据就抛错） |
| `restoreWorldSnapshot(snapshot, { materials?, materialMapping?, maxQueuedEvents? })` | 重建世界；`materialMapping: "verify" \| "by-key"` |
| `chunkChecksum` / `worldChecksum(grid)` | FNV-1a 32 位（按 id 计算，跨版本不可比） |
| `validateWorld(grid, materials?)` | 全量不变量校验 |

数据格式见 [docs/WORLD_FORMAT.md](./docs/WORLD_FORMAT.md)，性能见 [docs/PERFORMANCE.md](./docs/PERFORMANCE.md)。

---

## 4. 测试

```pwsh
pnpm --filter @spellweft/world-core test       # vitest run
pnpm --filter @spellweft/world-core typecheck  # tsc --noEmit
```

当前：**14 个测试文件 / 170 个用例全部通过**。

| 文件 | 覆盖内容 |
| --- | --- |
| `coords.test.ts` | 单元/区块边界、负坐标、自定义 cellSize/chunkSize、非法布局、预留接口 |
| `materials.test.ts` | 四种物质、注册表校验、抗性/耐久关系、破坏数学 |
| `grid.test.ts` | 按需生成、只读查询无副作用、脏标记、事件顺序、事件队列溢出 |
| `damage.test.ts` | damageCell 累积/摧毁、抗性削减、击数差异、爆炸半径与衰减、跨区块破坏 |
| `collision.test.ts` | 点/圆碰撞、法线与渗透、并列排序、radius=0 退化、脱离 WorldGrid 的 sampler |
| `ray.test.ts` | 命中距离/命中点/法线、射程边界、未归一化方向、起点在实体内、斜射、负坐标、打洞穿透 |
| `snapshot.test.ts` | 区块与世界快照往返、拷贝语义、版本/尺寸异常、校验和一致、损坏存档检出 |
| `determinism.test.ts` | 相同输入 → 相同签名/事件/爆炸结果、插入顺序无关、500 次连续爆炸后数据有效 |
| `unloaded.test.ts` | 未加载 vs 空气的三态查询、射线/圆形/爆炸的未加载标记、查询与破坏都不产生区块 |
| `contract.test.ts` | Key/ID 契约、by-key 重映射、权威汇总 vs 事件溢出、单位换算与爆炸半径一致性 |
| `boundary.test.ts` | 零/负/NaN 伤害、Uint16 耐久上限、单元与区块精确边界、极大坐标、存档恢复后的查询 |
| `residency.test.ts` | 修改区块逐出→恢复逐格一致、多次往返无漂移、跨区块破坏、已逐出≠空气、确定性重建与失败报错、逐出不丢事件/权威汇总、按距离释放 |
| `residency-store.test.ts` | 存储端口拷贝语义、RLE 往返与损坏检出、64 区块逐出后的内存账目、异步两步协议、含已逐出区块的存档完整性 |
| `perf.test.ts` | 爆炸/射线/固体查询/快照/校验耗时基准（打印数值） |

## 5. 已知限制

1. **没有流体、火焰、化学反应**。`tags`（`gas` / `flammable` …）只是数据标记。
2. **没有 Y 方向分层**。`layer` 已在数据结构与快照里预留，但高层 API 固定在 layer 0。
3. **未加载区域需要调用方自己决定策略**：world-core 只负责如实报告「未加载」，
   是「挡着不让走」还是「先加载再判定」属于整合层/流式加载策略。
4. **碰撞是静态查询，不含连续碰撞检测（CCD）**。快速弹丸需按步长做 `castTerrainRay` 扫掠。
5. **没有结构支撑系统**：破坏不会引发塌落。
6. **区块逐出策略不在 core 里**：`evictChunk` / `evictChunksOutside` 提供了安全的逐出原语与内存账目，
   但「什么时候逐出、留几个、按什么形状（半径 / 矩形）保留」是 world-runtime 的 LRU 职责。
   core 不内置 LRU，也不会在后台自动逐出（避免与整合层的调度打架）。
7. **没有多线程**。`WorldGrid` 是单线程可变对象。
8. **事件队列有界**：溢出丢最新（`droppedEventCount` 可见），只影响特效。
   逻辑请用 `takeChangedChunks` / 脏区块 / 直接读数据。
9. **脏标记与 revision 不进快照**（瞬时状态）；恢复后区块是 dirty 的。
10. **快照不含「物质定义本身」**，只含 id → key 表；恢复时必须提供包含这些 key 的注册表。
11. **`worldChecksum` 按物质 ID 计算**，跨版本/跨注册表不可比；要跨版本比较请比 key 或逐格比较。

## 6. 与 Combat Core 的接入接口

详见 [docs/COMBAT_INTEGRATION.md](./docs/COMBAT_INTEGRATION.md)。要点：

- 战斗层只需要 `isSolidKnown` / `queryTerrainCircle` / `castTerrainRay` / `explode` / `takeChangedChunks`。
- 建议在 `combat-core` 自己声明 `TerrainService` 结构接口（而不是 import 实现）。
- 未加载区域一律按「不可确定」处理：不要因为 `isSolid` 返回 false 就让弹丸穿过未生成地形。
