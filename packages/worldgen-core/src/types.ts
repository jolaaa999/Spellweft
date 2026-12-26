/**
 * worldgen-core 的公开契约。
 *
 * 三层对象刻意分开，避免「逻辑」和「地形」混在一起：
 * - RegionGraph：**逻辑区域**拓扑（节点 + 边），不含任何坐标。
 * - RegionLayout：逻辑区域 → **世界坐标**的映射（矩形区块 + 主通路线）。
 * - GeneratedChunk：**真实地形**（逐 tile 内容），按需生成、可随时丢弃重算。
 *
 * 三者都是纯数据（无 Map / 无类实例），可直接 JSON 序列化，支撑确定性存档恢复。
 */

/** 区域生态类型。frontier 是显式定义的边界带生态，不属于任何区域。 */
import type { WorldgenConfig } from "./config.ts";

export type BiomeId = "forest" | "mine" | "fungal" | "ice" | "ruins" | "abyss" | "frontier";

/** 区域在整张地图里的角色 */
export type RegionRole = "start" | "normal" | "boss" | "hidden";

/** 地形格类型 */
export type TileKind = "solid" | "open" | "liquid" | "hazard";

/** 图边类型：主干 / 分支 / 环路 / 密道 */
export type RegionEdgeKind = "trunk" | "branch" | "loop" | "secret";

export interface Vec2 {
  x: number;
  z: number;
}

/** 闭区间 tile 包围盒（世界坐标，单位：tile） */
export interface TileBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** 闭区间 chunk 包围盒 */
export interface ChunkBounds {
  minChunkX: number;
  minChunkZ: number;
  maxChunkX: number;
  maxChunkZ: number;
}

// ---------------------------------------------------------------------------
// BiomeProfile：区域内容池（要求 3）
// ---------------------------------------------------------------------------

/** 地形条目：决定 tile 的通行性 + 材质表现 */
export interface TerrainEntry {
  /** 全局唯一 id，命名约定 "<biome>.<name>"，便于用前缀做隔离校验 */
  id: string;
  kind: TileKind;
  /** 关联材质 id，必须存在于同一 profile 的 materialPool 中 */
  materialId: string;
  weight: number;
  /** 预览/渲染用颜色（#rrggbb） */
  color: string;
}

export interface MaterialEntry {
  id: string;
  name: string;
  /** 挖掘硬度，供后续 World Core 换算挖掘耗时 */
  hardness: number;
  weight: number;
}

export interface EnemyEntry {
  id: string;
  name: string;
  danger: number;
  weight: number;
}

export interface StructureEntry {
  /** 场景模板 id，必须在 templates/registry 中注册 */
  templateId: string;
  weight: number;
}

export interface ResourceEntry {
  id: string;
  name: string;
  /** 单次产出数量范围 [min, max] */
  amount: [number, number];
  weight: number;
}

export interface EventEntry {
  id: string;
  name: string;
  weight: number;
  danger: number;
}

/** 区域生成规则：地形场的形状参数，不同区域因此有不同的"手感" */
export interface GenerationRules {
  /** 基础地形噪声的格距（tile），越大越平缓 */
  noiseScaleTiles: number;
  /** 洞穴噪声格距，控制洞穴大小 */
  caveScaleTiles: number;
  /**
   * 目标开放比例（基础噪声贡献），0..1。
   * 实现上按噪声分布反解阈值，因此配置里的数字≈实际格子占比，
   * 不用靠反复试参来对齐"这块区域看起来有多少空地"。
   */
  openFraction: number;
  /** 洞穴噪声额外挖空的占比，决定洞穴的存在感 */
  caveFraction: number;
  /** 低频大厅的占比，制造开阔大厅 */
  cavernFraction: number;
  /** 液体目标占比，0 表示没有液体 */
  liquidDensity: number;
  /** 危险地形目标占比，0 表示没有 */
  hazardDensity: number;
  /** 每 chunk 场景数量范围 */
  sceneCount: { min: number; max: number };
  /** 每 chunk 资源点数量范围（不含场景产出） */
  resourceSpawnCount: { min: number; max: number };
  /** 每 chunk 敌人数量范围（不含场景产出） */
  enemySpawnCount: { min: number; max: number };
  /** 每 chunk 触发事件概率 */
  eventChance: number;
  /** 主通路线使用的地形 id（必须是本 profile 内 open 型地形） */
  corridorTerrainId: string;
  /** 该区域的基础危险度 0..1，会与图深度合成的 dangerLevel 相乘 */
  baseDanger: number;
}

/**
 * 边界过渡声明。
 *
 * 这里是「显式定义边界过渡资源」的唯一入口：
 * 只有写进 border 的 id 才允许出现在本区域与邻接区域的过渡带里，
 * 从而杜绝「森林中心凭空长出完整冰洞生态」。
 */
export interface BorderPool {
  terrainIds: string[];
  materialIds: string[];
  enemyIds: string[];
  structureIds: string[];
}

export interface BiomeProfile {
  id: BiomeId;
  displayName: string;
  /** 世界预览用的单字符 */
  asciiChar: string;
  palette: {
    ground: string;
    wall: string;
    liquid: string;
    hazard: string;
    accent: string;
  };
  terrainPool: TerrainEntry[];
  materialPool: MaterialEntry[];
  enemyPool: EnemyEntry[];
  structurePool: StructureEntry[];
  resourcePool: ResourceEntry[];
  eventPool: EventEntry[];
  generationRules: GenerationRules;
  border: BorderPool;
}

// ---------------------------------------------------------------------------
// 逻辑区域拓扑（要求 1）
// ---------------------------------------------------------------------------

export interface RegionNode {
  id: string;
  biomeId: BiomeId;
  role: RegionRole;
  /** 从起始区域出发的 BFS 步数，用于难度曲线 */
  depth: number;
  /** 0..1，boss 固定为 1 */
  dangerLevel: number;
  label: string;
}

export interface RegionEdge {
  id: string;
  from: string;
  to: string;
  kind: RegionEdgeKind;
}

export interface RegionGraph {
  nodes: RegionNode[];
  edges: RegionEdge[];
  startId: string;
  bossId: string;
}

// ---------------------------------------------------------------------------
// 空间布局（要求 2）
// ---------------------------------------------------------------------------

export interface RegionPlacement {
  regionId: string;
  biomeId: BiomeId;
  role: RegionRole;
  /** 占据的宏观格（cell）坐标，一个 cell 只能有一个区域，天然不重叠 */
  cell: { gx: number; gz: number };
  chunkBounds: ChunkBounds;
  tileBounds: TileBounds;
  /** 区域中心（tile 坐标） */
  center: Vec2;
}

/** 主通路线：区域中心之间的折线，tile 级距离 ≤ radiusTiles 的格子强制可通行 */
export interface CorridorPath {
  edgeId: string;
  from: string;
  to: string;
  kind: RegionEdgeKind;
  radiusTiles: number;
  points: Vec2[];
  bounds: TileBounds;
}

export interface RegionLayout {
  /** 宏观格网尺寸（单位：cell） */
  grid: { width: number; height: number };
  /** 单个 cell 的边长（单位：chunk） */
  cellChunks: number;
  chunkSizeTiles: number;
  placements: RegionPlacement[];
  corridors: CorridorPath[];
  /** 覆盖所有已放置 cell 的世界范围（含 cell 之间的边界带） */
  worldBounds: TileBounds;
}

// ---------------------------------------------------------------------------
// 真实地形（要求 4 / 5）
// ---------------------------------------------------------------------------

/**
 * 地形场查询所需的最小上下文。
 *
 * 之所以不用 GeneratedWorld：特殊地点规划要在 locations 还没算出来之前就跑，
 * 那时候手上只有一个"世界骨架"。结构化子类型让两边都能直接传进来。
 */
export interface TileFieldSource {
  seed: number;
  config: WorldgenConfig;
  layout: RegionLayout;
}

/** Chunk 内的一种 tile 定义，tiles 数组存的是该调色板的索引 */
export interface ChunkTileDef {
  id: string;
  kind: TileKind;
  materialId: string;
  color: string;
}

export type SceneKind =
  | "vault"
  | "ruin"
  | "vein"
  | "hazard"
  | "pocket"
  | "sanctuary"
  | "lair"
  | "nest"
  | "beacon";

export interface PlacedSceneInstance {
  instanceId: string;
  templateId: string;
  kind: SceneKind;
  bounds: TileBounds;
  /** 场景锚点（世界 tile 坐标），方便后续 World Core 定位交互点 */
  anchor: Vec2;
  seed: number;
}

export interface ChunkSpawn {
  kind: "enemy" | "resource" | "event";
  id: string;
  /** 世界 tile 坐标 */
  x: number;
  z: number;
  amount?: number;
  danger?: number;
  source: "biome" | "scene" | "location";
  sceneId?: string;
  /** source = "location" 时归属的特殊地点 id */
  locationId?: string;
}

export interface ChunkStats {
  openTiles: number;
  solidTiles: number;
  liquidTiles: number;
  hazardTiles: number;
  pathTiles: number;
  openRatio: number;
}

export interface GeneratedChunk {
  chunkX: number;
  chunkZ: number;
  size: number;
  /** 世界 tile 原点（左上角） */
  origin: Vec2;
  /** 归属区域；边界带的 chunk 为 null */
  regionId: string | null;
  biomeId: BiomeId;
  /** 若处于过渡带，这里列出参与混合的生态（按权重降序） */
  blendBiomeIds: BiomeId[];
  /** 到所属区域边界的距离（tile）；边界带 chunk 为 null */
  edgeDistanceTiles: number | null;
  tiles: Uint8Array;
  palette: ChunkTileDef[];
  /** 1 = 主通路格，特殊场景不得覆盖 */
  pathMask: Uint8Array;
  scenes: PlacedSceneInstance[];
  /** 本 chunk 内嵌入的特殊地点（POI）id，按 world.locations 顺序 */
  locationIds: string[];
  spawns: ChunkSpawn[];
  stats: ChunkStats;
}

/** 单点地形采样结果（Chunk 只是它的一个窗口） */
export interface TileSample {
  kind: TileKind;
  terrainId: string;
  materialId: string;
  color: string;
  regionId: string | null;
  biomeId: BiomeId;
  secondaryBiomeId: BiomeId | null;
  /** 次生态混合权重 0..1，0 表示纯主生态 */
  blendWeight: number;
  path: boolean;
  hazard: number;
}

// ---------------------------------------------------------------------------
// 特殊地点 / POI（WorldGen-0.2）
// ---------------------------------------------------------------------------

/**
 * 特殊地点种类。
 *
 * 每一类都由数据定义（见 src/locations/definitions.ts）：生成器只负责
 * "放哪、够不够得到、内容取自哪个池"，不负责美术与玩法。
 * 新增一种地点 = 加一条数据，不需要改生成算法。
 */
export type SpecialLocationKind =
  | "spawn" // 玩家安全出生区
  | "boss_lair" // 最终 Boss 所在地点
  | "arcane_ruin" // 随机魔法遗迹
  | "hidden_vault" // 隐藏宝库
  | "ore_vein" // 区域专属矿脉
  | "elite_nest" // 精英怪巢穴
  | "extraction"; // 撤离地点候选

/**
 * 抵达方式。两种路线都必须在生成期算清楚，否则 Integration 无法决定
 * "要不要提示玩家带镐子"。
 * - open_route：沿普通可通行地形就能走到（由走廊 + 入口连通性保证）
 * - dig_route：入口被可破坏地形封住，需要挖 digTiles 格
 */
export type LocationAccessMode = "open_route" | "dig_route";

export interface LocationAccess {
  mode: LocationAccessMode;
  /** 入口格（世界 tile）：Chunk 生成时这一格会被强制打通，保证"门是开的" */
  entry: Vec2;
  /** 最近的主通路格（世界 tile）：从 routeAnchor 沿 4 连通走到 entry */
  routeAnchor: Vec2;
  /** entry 到 routeAnchor 的 4 连通步数（tile） */
  distanceToRoute: number;
  /** 玩家需要破坏的实体格数：open_route 恒为 0（生成器已经保证能走） */
  digTiles: number;
  /**
   * 生成器为打通连接线主动挖掉的实体格数（open_route 可能 > 0）。
   * 单独暴露出来，是为了让 Integration 知道"这条通路是人造的"，可以做提示或美术差异。
   */
  carvedTiles: number;
}

export interface LocationEnemyRef {
  id: string;
  danger: number;
  /** 精英/Boss 级单位：Integration 可据此加显血条、换 AI */
  elite: boolean;
}

export interface LocationResourceRef {
  id: string;
  amount: number;
}

/** 地点内容引用：全部来自所属区域的 BiomeProfile，不跨池 */
export interface LocationContent {
  /** 结构/装饰模板 id（来自 Profile.structurePool） */
  structures: string[];
  /** 材质 id（来自 Profile.materialPool）：矿脉用它表达"区域专属资源" */
  materials: string[];
  enemies: LocationEnemyRef[];
  resources: LocationResourceRef[];
  events: string[];
}

export interface SpecialLocation {
  /** 稳定 id："loc.vault.region-3.0" 形式，重算必然一致 */
  id: string;
  kind: SpecialLocationKind;
  regionId: string;
  biomeId: BiomeId;
  profileId: BiomeId;
  displayName: string;
  /** 稳定种子：Integration 复算战利品/编排细节时用，避免自己再发明一套随机 */
  seed: number;
  /** 交互锚点（世界 tile），恒在 bounds 内 */
  anchor: Vec2;
  /** 占用范围（世界 tile 闭区间）。任意两个地点的 bounds 互不重叠 */
  bounds: TileBounds;
  /** 归属 chunk。v0.2 的地点都完整落在单个 chunk 内（跨 chunk 地点是后续扩展） */
  chunk: { chunkX: number; chunkZ: number };
  /** 所属区域深度快照，方便 UI 排序 */
  regionDepth: number;
  /** 地点危险度：区域危险度 × 种类系数，Boss 地点恒为 1 */
  dangerLevel: number;
  /** 隐藏地点：玩家发现前不该出现在地图上 */
  hidden: boolean;
  /** 安全区：此处不会由生物群系刷怪（出生区/撤离点） */
  safe: boolean;
  /** 安全半径（tile），仅 safe = true 有意义 */
  safeRadius: number;
  sceneTemplateId: string;
  sceneInstanceId: string;
  access: LocationAccess;
  content: LocationContent;
  tags: string[];
}

// ---------------------------------------------------------------------------
// 世界（要求 6）
// ---------------------------------------------------------------------------

export interface GeneratedRegion {
  id: string;
  biomeId: BiomeId;
  role: RegionRole;
  label: string;
  depth: number;
  dangerLevel: number;
  hidden: boolean;
  /** 内容池：通过 id 查 BIOME_PROFILES，避免把整份配置塞进存档 */
  profileId: BiomeId;
  tileBounds: TileBounds;
  chunkBounds: ChunkBounds;
  center: Vec2;
  neighbors: { regionId: string; edgeId: string; kind: RegionEdgeKind }[];
  chunkCount: number;
}

/**
 * 世界骨架：除了特殊地点与统计之外的一切。
 * 特殊地点规划要以它为输入（此时 locations 尚未算出），因此单独命名。
 */
export type WorldSkeleton = Omit<GeneratedWorld, "locations" | "stats">;

export interface GeneratedWorld {
  /** 契约版本：2 = 加入 locations（POI）；只增字段，不改既有语义 */
  contractVersion: 2;
  seedInput: string;
  seed: number;
  config: WorldgenConfig;
  graph: RegionGraph;
  layout: RegionLayout;
  regions: GeneratedRegion[];
  startRegionId: string;
  bossRegionId: string;
  chunkSizeTiles: number;
  worldBounds: TileBounds;
  /** 特殊地点（POI）分布：按种类顺序 + 区域顺序稳定排列 */
  locations: SpecialLocation[];
  stats: {
    regionCount: number;
    edgeCount: number;
    hiddenCount: number;
    chunkColumns: number;
    locationCount: number;
  };
}
