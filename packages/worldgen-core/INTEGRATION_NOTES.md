# World Core 适配需求（INTEGRATION_NOTES）

本文说明：把 `worldgen-core` 的产出接进 **World Core**（运行时世界状态）需要做什么。
本包**不**依赖 `world-core`，也不修改它；以下是接口层面的适配清单，供后续对接使用。

---

## 1. 数据流总览

```
worldgen-core（纯数据、确定性）            World Core（运行时状态）
─────────────────────────────────         ──────────────────────────────
GeneratedWorld（种子 + 拓扑 + 布局）  ──▶  世界元数据 / 存档头
GeneratedChunk（按需、可丢弃）        ──▶  地形网格 + 碰撞 + 实体 + 交互物
TileSample（单点查询）                ──▶  挖掘 / 寻路 / 光照 / 声效查询
ChunkSpawn（敌人/资源/事件）          ──▶  实体管理器 + 掉落表 + 事件系统
PlacedSceneInstance                   ──▶  交互点 / 传送门 / 宝箱容器
SpecialLocation（POI，世界级）        ──▶  地标实体 / 标记 / 任务目标 / 出生点 / 撤离点
```

> `contractVersion` 从 1 升到 **2**：只新增 `GeneratedWorld.locations`、
> `GeneratedWorld.stats.locationCount`、`GeneratedChunk.locationIds`、
> `ChunkSpawn.source = "location"`，既有字段语义未变。

---

## 2. 坐标与单位

| 事项 | 约定 | 适配动作 |
| --- | --- | --- |
| 坐标空间 | worldgen 使用 **整数 tile 坐标** `(x, z)`，Y 轴（高度）不属于本包 | World Core 需定义 `tileSize`（建议 1.0 世界单位 = 1 tile），并按倾斜俯视做 Z 轴压缩 |
| 倾斜俯视投影 | 生成器只给平面拓扑，不给倾斜矩阵 | 摄像机/投影在渲染层决定，worldgen 不参与 |
| Chunk 索引 | `chunkX = floor(x / chunkSizeTiles)`，闭区间 | 流式加载按 chunk 索引进行 |
| 世界边界 | `world.worldBounds` 是闭区间 tile 范围 | 边界外的查询必须由 World Core 拒绝，而不是"生成一片荒野" |

---

## 3. 地形 → 碰撞

- `GeneratedChunk.tiles` 是 `Uint8Array`（palette 索引），`palette[i].kind` 给出
  `solid | open | liquid | hazard`。
- 适配建议：
  - `solid` → 静态碰撞体 / 不可通行。
  - `open` → 可通行。
  - `liquid` → 可通行但有移动/物理修正（worldgen 不定义具体效果）。
  - `hazard` → 可通行但持续伤害（伤害数值属于 combat-core）。
- **挖掘**：`palette[i].materialId` 指向 `BiomeProfile.materialPool` 的材质，
  其中 `hardness` 已给出，World Core 用它换算挖掘耗时；挖掘后的地形差异**必须由
  World Core 自己保存为增量 diff**（本包不做，重算会还原成原始地形）。

## 4. 材质 / 内容 id 映射

本包内所有 id 都是自描述的字符串，形如 `<biome>.<name>`：

| 内容 | 示例 | 谁负责解释 |
| --- | --- | --- |
| 地形 | `forest.oak_stand` | worldgen（kind + 颜色）；World Core 决定渲染与碰撞 |
| 材质 | `mine.shale` | `game-data` 需要建一张 `materialId → 挖掘/掉落/音效` 映射表 |
| 敌人 | `abyss.gaze_stalker` | `combat-core` / `game-data` 需要 `enemyId → 实体定义` 映射 |
| 资源 | `ruins.rune_shard` | `game-data` 需要 `resourceId → 物品` 映射 |
| 事件 | `mine.gas_burst` | 事件系统（尚未存在）需要 `eventId → 处理器` 注册表 |
| 场景 | `scene.vault` | World Core 决定交互逻辑（宝箱/传送/触发） |

**适配要求**：World Core 启动时需要一张"未知 id 兜底表"，
遇到未映射的内容 id 只降级（用占位材质/无掉落）而不是崩溃。

## 5. 实体与生成点

`GeneratedChunk.spawns` 已经给出世界坐标与 `source`（`biome` / `scene` / `location`）以及
`sceneId` / `locationId`（场景/地点内的生成点）。World Core 需要在 chunk 加载时：

1. 按 `kind` 分流到 敌人管理器 / 资源管理器 / 事件系统。
2. 用 `(chunkX, chunkZ, index)` 或 `sceneId` 生成**稳定实体 id**，
   避免 chunk 卸载重载时重复刷怪或丢失状态（刷怪点已"用过"的状态要进存档）。
3. 敌人 `danger` 只是提示值，实际数值请在 combat-core 侧换算。

## 6. 特殊地点（POI）→ 实体 / 标记

`GeneratedWorld.locations` 是**世界级**数据（不是 chunk 级），建议在进入世界时一次性读完，
按下面这张表转换成运行时对象。本包只给数据，交互逻辑与表现由 World Core 决定。

| kind | 建议的运行时形态 | 关键字段 |
| --- | --- | --- |
| `spawn` | 玩家出生点 + 安全区 | `anchor`（出生格）、`safeRadius` |
| `boss_lair` | Boss 战场地 + 进度目标 | `anchor`、`bounds`（场地范围）、`dangerLevel` |
| `extraction` | 撤离点触发器（多候选，玩家选一个） | `anchor`、`safeRadius`、`tags` |
| `hidden_vault` | 宝箱/奖励容器 + 小地图"未发现"标记 | `hidden`、`access`、`content` |
| `arcane_ruin` | 事件触发器 + 可交互物 | `content.events`、`content.structures` |
| `ore_vein` | 可挖掘矿体（材质来自本区域） | `content.materials`、`bounds` |
| `elite_nest` | 精英怪刷新点 | `content.enemies`（含 `elite: true`） |

### 6.1 出生点：请替换现有实现

`world-runtime` 里目前的 `findSpawnPoint()` 用的是"起始区域中心"，
0.2 之后**应改为**：

```ts
const spawnLocation = world.locations.find((location) => location.kind === "spawn");
const spawnPoint = spawnLocation?.anchor ?? startRegion.center; // 旧逻辑作为兜底
```

理由：`anchor` 是生成器保证过的"落地后可站立、且与主通路连通"的格，
而区域中心可能正好落在岩层里。

### 6.2 安全区：不刷怪必须在运行时也守住

生成阶段已经在 `safeRects` 内禁掉了生态刷怪，但动态刷怪/事件刷怪属于 World Core：
请把 `safe=true` 的地点按 `safeRadius` 建成"禁止刷怪区"，否则出生点会被怪围。

### 6.3 隐藏与发现状态

`hidden=true` 的地点在世界数据里是明文的，但**是否在小地图/UI 上显示**属于玩家进度：
建议存档里为每个地点 id 记录 `discovered` 布尔值，`hidden_vault` 默认未发现。

### 6.4 抵达方式：普通可达 vs 需要挖掘

- `access.mode === "open_route"`：现在就能走过去（连接线已被生成器打通）。
  可以直接拿 `access.entry` 当寻路目标点。
- `access.mode === "dig_route"`：连接线保持原始地形，需要玩家挖 `access.digTiles` 格。
  - 想画"挖掘提示"或做自动寻路，用 `locationConnectorTiles(location.access)`
    拿到那条线（起点是主通路格 `routeAnchor`，终点是入口 `entry`）。
  - `access.carvedTiles > 0` 表示这条路有人造成分，可做美术差异（铺路石 vs 原始岩壁）。
- 挖掘本身仍走 §3 的材质硬度体系，本包不模拟。

### 6.5 内容读取只有一个来源

地点模板只画地形，**不产生敌人/资源/事件**。所有内容都从 `location.content` 来
（`enemies` / `resources` / `events` / `materials` / `structures`），
所以 `chunk.spawns` 里 `source="location"` 的那些与 `content` 是一一对应的，
不要两边都实例化，否则数量会翻倍。

## 7. 区域与进度

- `GeneratedRegion.depth` / `dangerLevel` / `role` 是难度与进度的原始依据。
- `role: "hidden"` 的区域只通过 `secret` 边连接：World Core 应把它当作"未发现状态"，
  玩家进入后再标记已发现（该状态属于存档）。
- 推荐事件钩子（需 World Core 实现）：
  - `onRegionEnter(regionId)`：切换环境音/光照/危险度参数。
  - `onChunkLoad(chunk)` / `onChunkUnload(chunk)`：实体与场景实例的挂载/回收。
  - `onBossRegionEnter()`：触发最终 Boss 流程。

## 8. 流式加载与性能预算

实测（默认配置：chunk 32×32 tile，世界 768×768 tile，8 区域）：

| 操作 | 耗时 |
| --- | --- |
| 世界生成（拓扑 + 布局 + 场参数） | ≈0.5–4 ms |
| 特殊地点规划（8 区域 / 约 40 个地点） | ≈50–80 ms（**每个世界一次**，与 chunk 数无关） |
| 单 chunk 生成（含地点落地与场景） | ≈3–5 ms |
| `verifyGeneratedWorld`（8 chunk 抽样） | ≈90 ms（仅调试/启动自检用，不要每帧跑） |

地点规划是"一次性付清"的开销：它在 `generateWorld()` 里跑完就把结果交给 chunk 生成，
之后每个 chunk 只是读数据。如果某天觉得这 50–80 ms 太长，优先调小
`WorldgenConfig.locations.placementAttempts`（候选抽样次数），而不是动 chunk 生成。

适配建议：

- chunk 生成是同步纯函数，可以在主线程直接调；若需要预生成，放到 Worker 里也安全
  （无共享状态，只要传 `seed + config`，Worker 内重建 world 即可）。
- **不要**在渲染循环里调用 `sampleTile`，它是 O(区域数 + 走廊数) 的查询，适合低频用途
  （挖掘判定、小地图、寻路预处理）。
- 建议 World Core 层对 `sampleTile` 做 chunk 级缓存，或在 chunk 加载时一次性烘进网格。

## 9. 存档

最小存档内容：

```json
{ "seedInput": "spellweft", "config": { "...": "WorldgenConfig 全量" } }
```

因为生成是确定性的，`restoreWorld(seedInput, config)` 即可完整复原世界。
**配置属于存档数据**：改变 `WorldgenConfig` 会让老存档的世界变样，因此：

- 存档里必须存 `config` 全量（`GeneratedWorld.config` 已给出）。
- `contractVersion` 用于后续不兼容变更时的迁移。
- 玩家改动（挖掘、已开启的宝箱、已击杀的 Boss）由 World Core 以增量 diff 保存。

## 10. 待补齐的对接项（按优先级）

1. **材质/敌人/资源 id 映射表**（`game-data`）—— 否则内容无法实例化。
2. **chunk → 网格 + 碰撞 的烘焙**（World Core 渲染与物理）。
3. **挖掘增量存储**（World Core 存档）。
4. **实体稳定 id 与刷怪状态**（World Core + 存档）。
5. **区域进入事件与环境表现**（World Core + 渲染层）。
6. **场景交互逻辑**（宝库开箱、危险区触发等）。
7. **Boss 战流程**（combat-core + 进度系统）。
8. **地点发现状态与地标实体**（World Core 存档 + UI，见 §6.3）。
9. **`findSpawnPoint()` 切换到 `locations[kind="spawn"].anchor`**（见 §6.1）。

## 11. 明确不在本包范围内

- 3D 网格、材质渲染、光照、粒子。
- 战斗数值、掉落概率、经济。
- 液体/坍塌等物理模拟。
- 玩家移动、寻路执行、AI。
- 任何对 `world-core` 代码的修改或依赖。
