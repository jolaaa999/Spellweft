# @spellweft/worldgen-core

Spellweft 的程序化世界生成核心：Noita 式的多层随机世界结构 + 元气骑士式的倾斜俯视视角。

**纯 TypeScript，不依赖 Babylon.js，不依赖 `world-core` / `combat-core` / `game-data` / `apps/web`。**
本包只产出三份纯数据契约（`GeneratedWorld` / `GeneratedRegion` / `GeneratedChunk`），
如何转成运行时状态见 [INTEGRATION_NOTES.md](./INTEGRATION_NOTES.md)。

---

## 1. 一句话概览

```
worldSeed
   │
   ├─ ① RegionGraphGenerator  → RegionGraph      逻辑区域：节点 + 边，无坐标
   ├─ ② layoutRegionGraph     → RegionLayout     空间布局：区域矩形 + 主通路线
   ├─ ③ planSpecialLocations  → SpecialLocation[] 特殊地点（POI）分布：出生区/Boss/宝库…
   ├─ ④ sampleTile(x, z)      → TileSample       全局地形标量场（连续性来源）
   └─ ⑤ generateChunk(cx,cz)  → GeneratedChunk   按需切出的地形窗口 + 场景 + 地点
```

③ 是 0.2 新增的一层：它**只读世界骨架**，在 chunk 生成之前一次性算完全部地点，
所以 chunk 生成依然不知道"谁是第一个被生成的"，顺序无关性没有被破坏。

`② → ③ → ④` 全部是**确定性纯函数**：只依赖 `worldSeed` 与显式配置，
不读取任何全局 RNG 状态，因此 Chunk 生成顺序无关、存档只需保存种子。

---

## 2. 快速开始

```bash
# 单元测试（80 个用例，覆盖任务要求的 10 项验证 + POI 分布/可达性）
pnpm --filter @spellweft/worldgen-core test

# 类型检查
pnpm --filter @spellweft/worldgen-core typecheck

# 世界俯瞰（区域拓扑 + 布局 + 边界带 + 主通路）
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode world

# 区域清单（角色 / 深度 / 危险度 / 邻接）
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode graph

# 单个 chunk 的精确 ASCII 地形
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode chunk --cx 12 --cz 12

# 地形降采样图（每 4 个 tile 一个字符）
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode tiles --step 4

# 特殊地点清单（抵达方式 / 危险度 / 内容概要，最常用来对接 Integration）
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode locations

# 生成 PNG（不依赖任何图像库，自带极简编码器；特殊地点会打彩色标记）
pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode png --out out/world.png
```

> Windows 下 `pnpm preview` 需要用 `--` 分隔参数（PowerShell）。
> 也可以直接跑 `node --experimental-strip-types scripts/preview.ts ...`，
> 本包所有内部 import 都带 `.ts` 后缀，正是为了这条路能走通。

PNG 采用 `node:zlib` 手写编码，仅存在于 `@spellweft/worldgen-core/preview` 子路径，
主入口 `@spellweft/worldgen-core` 不引入任何 Node 专有模块，可安全用于浏览器/构建产物。

---

## 3. 契约说明

### 3.1 GeneratedWorld

```ts
interface GeneratedWorld {
  contractVersion: 2;       // 2 = 加入 locations（只增字段，不改既有语义）
  seedInput: string;        // 原始种子输入
  seed: number;             // 归一化后的 uint32 种子
  config: WorldgenConfig;   // 解析后的完整配置（存档必须保存）
  graph: RegionGraph;       // 逻辑区域拓扑
  layout: RegionLayout;     // 空间布局（矩形 + 主通路线）
  regions: GeneratedRegion[]; // 区域视图（含邻接、危险度、边界）
  startRegionId: string;
  bossRegionId: string;
  chunkSizeTiles: number;
  worldBounds: TileBounds;  // 世界范围（tile 闭区间）
  locations: SpecialLocation[]; // 特殊地点（POI）分布，见 §5
  stats: { regionCount; edgeCount; hiddenCount; chunkColumns; locationCount };
}
```

**注意：`GeneratedWorld` 里没有任何 chunk 数据。** chunk 是按需生成的，可以随时丢弃重算。

### 3.2 GeneratedRegion

```ts
interface GeneratedRegion {
  id: string;              // "region-3"
  biomeId: BiomeId;        // forest | mine | fungal | ice | ruins | abyss
  role: "start" | "normal" | "boss" | "hidden";
  label: string;
  depth: number;           // 距离起始区域的 BFS 步数
  dangerLevel: number;     // 0..1，Boss 恒为 1
  hidden: boolean;         // 隐藏区域（只有一条密道）
  profileId: BiomeId;      // 内容池索引（不把整份配置塞进存档）
  tileBounds: TileBounds;  // 明确的世界 tile 边界
  chunkBounds: ChunkBounds;
  center: Vec2;
  neighbors: { regionId; edgeId; kind }[];
  chunkCount: number;
}
```

### 3.3 GeneratedChunk

```ts
interface GeneratedChunk {
  chunkX: number; chunkZ: number; size: number;
  origin: Vec2;                    // 世界 tile 原点
  regionId: string | null;         // 归属区域；边界带为 null
  biomeId: BiomeId;                // chunk 级生态（由中心点决定）
  blendBiomeIds: BiomeId[];        // 处于过渡带时参与的次生态
  edgeDistanceTiles: number | null;
  tiles: Uint8Array;               // size*size，索引 palette
  palette: ChunkTileDef[];         // { id, kind, materialId, color }
  pathMask: Uint8Array;            // 1 = 主通路格，场景不得覆盖
  scenes: PlacedSceneInstance[];   // 已嵌入的场景（含地点自己的场景）
  spawns: ChunkSpawn[];            // 生成点；source = "biome" | "scene" | "location"
  locationIds: string[];           // 本 chunk 内落地的特殊地点 id
  stats: ChunkStats;
}
```

### 3.4 BiomeProfile（区域内容池）

每个区域独立持有 6 个内容池 + 生成规则 + 边界声明：

```ts
interface BiomeProfile {
  terrainPool: TerrainEntry[];     // 地形（open/solid/liquid/hazard + 材质 + 权重 + 颜色）
  materialPool: MaterialEntry[];   // 材质（挖掘硬度）
  enemyPool: EnemyEntry[];         // 敌人（危险度）
  structurePool: StructureEntry[]; // 场景模板（权重）
  resourcePool: ResourceEntry[];   // 资源（产出数量区间）
  eventPool: EventEntry[];         // 事件
  generationRules: GenerationRules;// 地形场形状参数（见下）
  border: BorderPool;              // 显式声明：允许出现在边界过渡带的内容
}
```

`GenerationRules` 里最重要的是四个"目标占比"参数：

| 参数 | 含义 |
| --- | --- |
| `openFraction` | 基础噪声贡献的可通行比例 |
| `caveFraction` | 洞穴噪声额外挖空的比例（决定洞穴存在感） |
| `cavernFraction` | 低频大厅比例 |
| `liquidDensity` / `hazardDensity` | 液体 / 危险地面在可通行格中的占比 |

实现上会用噪声分布（实测均值/标准差）反解阈值，所以配置里的数字≈实际占比，
不用靠反复试参去对齐"这块区域看起来有多少空地"。

---

## 4. 逻辑区域 vs 真实地形（回答"哪些是逻辑、哪些是地形"）

| 层 | 是什么 | 数据结构 | 是否占空间 |
| --- | --- | --- | --- |
| **逻辑区域拓扑** | 区域之间的通行关系（主干/分支/环路/密道） | `RegionGraph` | 否 |
| **区域空间布局** | 每个区域占据的矩形边界 + 区域中心 + 主通路线折线 | `RegionLayout` / `RegionPlacement` / `CorridorPath` | 是（宏观矩形） |
| **真实地形** | 逐 tile 的可通行性、材质、场景、生成点 | `GeneratedChunk`（由 `sampleTile` 派生） | 是（逐 tile） |

- **区域矩形边界是硬边界**：一个宏观格（cell）只放一个区域，区域矩形再相对 cell 内缩，
  所以"不同区域互相覆盖"在构造上不可能发生（有测试逐对断言）。
- **区域内部仍然是随机地形**：同一个区域每次布局都不同（噪声由 `worldSeed` + 生态 id 派生）。
- **区域之间不是硬墙**：cell 之间留出边界带，带内以 `frontier`（荒野）生态为主，
  按显式规则"渗入"邻接生态的少量内容，形成自然过渡。
- **Boss 区域**：`abyss` 生态，恒为图深度最深节点之一，`dangerLevel = 1`。

---

## 5. 特殊地点（Special Location / POI）

0.2 的目标是"让大随机世界值得逛"：在保证确定性与不破坏主通路的前提下，
往世界里撒 7 类**数据驱动**的地点。本层只产出数据契约，怪物 AI / Boss 战 / UI 都不在这里。

### 5.1 七类地点

| kind | 数量规则 | 抵达方式 | 特征 |
| --- | --- | --- | --- |
| `spawn` 玩家安全出生区 | 每个世界 1 个，固定在 `startRegionId` | 普通可达（生成器直接打通到锚点） | `safe=true`、`safeRadius=6`，区域内不刷敌对生物 |
| `boss_lair` 最终 Boss 场地 | 每个世界 1 个，固定在 `bossRegionId` | 普通可达 | `dangerLevel` 拉满，11×11 场地 |
| `extraction` 撤离点候选 | 每个世界 ≤ `maxExtractionSites`（默认 3） | 普通可达 | `safe=true`、`safeRadius=4` |
| `hidden_vault` 隐藏宝库 | 每区域 0–2（深区/隐藏区 +1） | 多数需要挖掘 | `hidden=true`，奖励最厚 |
| `arcane_ruin` 魔法遗迹 | 每区域 1–2 | 视地形 | 事件 + 资源为主 |
| `ore_vein` 区域专属矿脉 | 每区域 1–2（深区 +1） | 视地形 | `content.materials` 取自本区域材质池 |
| `elite_nest` 精英怪巢穴 | 每区域 0–1（深度 ≥ 2 才出现） | 视地形 | 精英敌人从本生态危险度前 1/3 中挑 |

数量规则、内容区间、危险度系数、是否安全区全部写在 `src/locations/definitions.ts`
的 `LOCATION_DEFINITIONS` 里；生态差异（更深的区域多刷宝库/矿脉）在
`LOCATION_BIOME_TUNING`。**新增一种地点不需要改算法**，只加一条数据 + 一个模板。

### 5.2 契约

```ts
interface SpecialLocation {
  id: string;                    // "loc.hidden_vault.region-3.0"，重算必然一致
  kind: SpecialLocationKind;     // 7 类之一
  regionId: string; biomeId: BiomeId; profileId: BiomeId;
  displayName: string;
  seed: number;                  // 稳定子种子：Integration 复算战利品/编排时用
  anchor: Vec2;                  // 交互锚点（世界 tile），恒在 bounds 内
  bounds: TileBounds;            // 占用范围，单 chunk 内，任意两个地点互不重叠
  chunk: { chunkX: number; chunkZ: number };
  regionDepth: number; dangerLevel: number;
  hidden: boolean; safe: boolean; safeRadius: number;
  sceneTemplateId: string; sceneInstanceId: string;
  access: LocationAccess;        // 怎么走进去（见 5.3）
  content: LocationContent;      // 敌人 / 资源 / 事件 / 材质 / 结构，全部取自本区域池
  tags: string[];
}

interface LocationAccess {
  mode: "open_route" | "dig_route"; // 现在就能走 / 得先挖
  entry: Vec2;                      // 入口格（矩形边上，落地后一定是通的）
  routeAnchor: Vec2;                // 最近的主通路格（连接线起点）
  distanceToRoute: number;          // 连接线长度（格）
  digTiles: number;                 // 玩家若要进去，需要破坏几格
  carvedTiles: number;              // 生成器替他挖开了几格（open_route 可能 > 0）
}
```

### 5.3 抵达模型（为什么"可达"不是口号）

1. 每个地点先找**最近的走廊中心线格** `routeAnchor`（走廊是连通区域中心的骨架）；
2. 再在矩形周边取离它最近的**入口格** `entry`；
3. 两点之间用 4 连通台阶线连起来，沿这条线逐格采样地形，数出实体格数量。

据此分两类：

- **`open_route`**：`digTiles = 0`。生成器把门（入口 + 门槛）和这条连接线一起挖开，
  玩家现在就能走进去。关键地点（出生区/Boss/撤离点）**只允许**这类。
- **`dig_route`**：连接线保持原样，玩家得自己挖 `digTiles` 格。宝库/遗迹/矿脉可以是这类，
  这正是"藏起来"的实现方式。

三条配套约束（都在 `LocationConfig` 里可调）：

| 配置 | 作用 |
| --- | --- |
| `maxSpurTiles` | 关键地点的连接线长度上限，太长就换位置（避免出现"人造长走廊"） |
| `maxCarveTiles` | 为打通连接线，生成器最多主动挖掉几格实体地形 |
| `routeClearanceTiles` | 地点矩形与主通路之间要保持的净空，保证"不破坏重要路径" |

**为什么关键地点要"严格 + 放宽"两轮**：出生区/Boss/撤离点不存在就等于世界不可通关，
所以先按严格规则随机抽样，失败后转为"由近到远的系统扫描 + 放宽开放比例"兜底；
兜底轮只放宽"地形好不好看"，绝不放宽"不压主通路"这条硬线。

### 5.4 分布规则

- **同种子同分布**：每个 `(seed, kind, region)` 一条独立随机流，规划器不读任何全局状态。
- **互相不重叠**：地点都是单 chunk 小矩形，落点还要求 `minSpacingTiles` 间距（默认 2 格）。
- **不压主通路**：矩形内出现任何通路格就换位置（有测试逐格断言）。
- **只在内层**：候选 chunk 限定在区域内层（离区域边界 ≥ `transitionBandTiles`），
  因此"区域生态隔离"对地点是结构性成立的，不需要事后过滤。
- **区域专属**：地点的敌人/资源/材质/结构全部从 `BiomeProfile` 取，
  地形 id 也必然是本生态命名空间（`<biome>.*`）。

### 5.5 与 Chunk 生成的关系（plan-then-embed）

规划阶段一次算完，chunk 生成只"读"结果，分四步落地：

1. **保留**：本 chunk 及邻接 chunk 的地点矩形 + 连接线标记为 reserved，随机场景不得占用；
2. **画结构**：用地点自己的模板画地形（模板只画地形，不产生敌人/资源，
   所有内容统一来自 `content`，避免数量翻倍、口径分裂）；
3. **开凿**：门 + 门槛 + （仅 open_route）连接线，放在所有模板画完之后，
   保证别的模板/邻居地点不会把通路堵上；
4. **放内容**：按 `content` 在矩形内的可通行格上确定性撒点，
   `spawns[].source = "location"` 且带 `locationId`。

安全区（`safe=true`）会在 `safeRects` 内**禁止生态刷怪**；
挖掘类地点的挖掘提示可以用 `locationConnectorTiles(access)` 直接拿到那条"要挖的线"。

### 5.6 验证

- `tests/locations.test.ts`：契约自洽、同种子同分布、七类地点存在性与数量、
  不重叠、不压通路、内容不越池、隐藏/安全标记、地形命名空间隔离、跨生态分布、区域内外层约束。
- `tests/location-reachability.test.ts`：真实 flood fill 验证"出生区 → Boss"、
  "出生区 → 每个普通通行地点"、连接线落地后逐格可通行、挖掘格数与契约一致；
  并用生产配置（chunk 32 / 边界带 40）再做一遍。
- `verifyGeneratedWorld()` 新增 4 项运行时自检：地点互不重叠且不压主通路、
  出生区/Boss/撤离点普通可达、地点内容属于所属区域、地点入口与连接线落地后可通行。

---

## 6. 已实现的生成规则 vs 后续扩展接口

### 已实现（有测试覆盖）

1. **区域拓扑**：六种生态 + 额外重复区域；主干路径、分支、环路、密道/隐藏区域；
   保证起始区域与 Boss 区域连通；环路会校验 Boss 深度不被缩短。
2. **空间布局**：宏观格网分配（天然不重叠）；BFS 顺序向外铺开；区域矩形明确；
   cell 之间形成边界带；主通路线为带弯曲的确定性折线。
3. **BiomeProfile 隔离**：所有内容 id 带 `<biome>.` 前缀；跨池混用只能通过
   `border` 声明或 `BIOME_PAIR_RULES` 显式配对规则；没有任何全局混合池。
4. **Chunk 生成**：地形来自全局标量场（顺序无关 + 边缘连续）；洞穴/大厅/液体/危险地形；
   区域归属 + 过渡带权重；生成点（敌人/资源/事件）。
5. **特殊场景**：12 个模板（隐藏宝库 / 残破遗迹 / 资源矿脉 / 危险畸变区 / 隐蔽资源袋，
   以及 0.2 新增的圣所 / Boss 王座 / 撤离信标 / 遗迹大厅 / 宝库内室 / 矿体 / 精英巢穴）；
   放置时避开主通路、避免互相重叠、要求足够开放空间、保证有入口，失败则放弃。
6. **特殊地点（POI）**：7 类数据驱动地点（出生区 / Boss / 撤离点 / 隐藏宝库 / 魔法遗迹 /
   区域专属矿脉 / 精英巢穴），带抵达契约（普通可达 vs 需挖掘）、安全区、内容引用；
   分布确定、互不重叠、不压主通路，并保证出生区 → Boss 真实可走通。
7. **确定性**：同种子同世界、Chunk 顺序无关、JSON 往返可复原、seed+config 可复原。
8. **预览工具**：ASCII 三种视图 + PNG 输出 + 区域清单 + 特殊地点清单与地图标记。
9. **自检**：`verifyGeneratedWorld()` 在运行时复查图连通、布局不重叠、走廊可通行、
   隔离、场景不压通路、Chunk 与场一致、地点互不重叠且不压通路、关键地点可达。

### 只有接口、尚未实现（后续扩展）

- **跨 chunk 的大型场景**（多段遗迹、巨型结构）：`SceneTemplate` 目前限制在单 chunk 内。
- **多层世界（Z 轴高度/垂直分层）**：当前是单个倾斜俯视平面，`TileSample` 无高度字段。
- **液体流动 / 挖掘后地形坍塌**：只输出静态材质与硬度，无模拟。
- **连通性保证的寻路（A*）**：目前只保证走廊级连通，未对场景内部做入口寻路。
- **区域事件剧情/任务链**：`eventPool` 只产出事件 id 与生成点，无内容与状态机。
- **难度曲线与掉落表的数值平衡**：`dangerLevel` 只作为数据，未接入战斗结算。
- **区域间资源经济（跨区域材料换算）**：未实现。
- **存档增量（已挖掘地形 diff）**：契约预留了稳定 id，但 diff 存储由上层负责。

---

## 7. 确定性保证

| 要求 | 实现方式 | 对应测试 |
| --- | --- | --- |
| 同种子同地图 | 全部随机由 `mix32(seed, 标签...)` 派生 | `determinism.test.ts` |
| Chunk 顺序无关 | 每个 chunk 的随机流由 `(seed, cx, cz, salt)` 派生；地形来自纯函数场 | `chunk.test.ts` |
| 相邻 Chunk 无断裂 | 地形不是"按 chunk 生成"，而是从 `sampleTile(x, z)` 取窗口 | `chunk.test.ts`（缝隙列逐格对拍） |
| 存档恢复 | `GeneratedWorld` 纯数据、可 JSON 往返；`restoreWorld(seed, config)` 可完整复原 | `determinism.test.ts` |
| 地点分布稳定 | 规划器只读世界骨架 + `(seed, kind, region)` 独立随机流，不读 chunk | `locations.test.ts` |
| 地点可达性 | 连接线由 4 连通台阶线确定，落地后在 chunk 里逐格可通行 | `location-reachability.test.ts` |

---

## 8. 如何扩展

**新增一种区域生态**：在 `src/biome/profiles.ts` 里加一个 `BiomeProfile`，
把 id 加进 `BIOME_PROFILES` 与 `REGION_BIOME_IDS`，并在需要时往
`src/biome/transition.ts` 的 `BIOME_PAIR_RULES` 里登记它与邻接生态的过渡内容。
（`profiles.test.ts` 会校验材质引用、模板注册、占比区间、border id 是否存在。）

**新增一个场景模板**：实现 `SceneTemplate`（尺寸、最小开放比例、`paint()`），
注册进 `src/templates/registry.ts`，再把 `templateId` 加到目标区域（或荒野）的
`structurePool`。模板只能使用 `ctx.profile` 的内容，隔离性自动成立。

**新增一种特殊地点**：在 `src/locations/definitions.ts` 的 `LOCATION_DEFINITIONS` 里加一条
（数量规则、内容区间、是否安全区、抵达方式、挖掘上限），
在 `src/templates/registry.ts` 注册一个只画地形的模板，把 kind 加进 `SpecialLocationKind`，
再按需要在 `LOCATION_KIND_ORDER` 里排个优先级即可。规划器、Chunk 落地、自检、
预览标记都会自动覆盖新种类。

**调整世界规模**：`WorldgenConfig` 里 `chunkSizeTiles` / `regionCellChunks` /
`regionPaddingChunks` / `transitionBandTiles` / `extraRegionCount` 等；
地点的密度与"关键地点必须存在"的宽松度在 `WorldgenConfig.locations` 里调
（`minSpacingTiles` / `routeClearanceTiles` / `maxDigDepthTiles` / `maxExtractionSites` /
`placementAttempts` / `maxSpurTiles` / `maxCarveTiles`）。
`COMPACT_WORLDGEN_CONFIG` 是测试用的缩小版，走的是同一条代码路径。
