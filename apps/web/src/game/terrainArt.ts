/**
 * 地形美术映射：**物质 key / 生物群系 → 图块 ID**。
 *
 * 这一层是纯表现映射，不产生任何地形数据：
 * 输入来自 WorldRuntime（物质 key 由 world-runtime 注册表给出，生物群系来自 worldgen 的区域布局），
 * 输出是 manifest 里的稳定图块 ID。World Core 仍然是地形唯一权威。
 *
 * Art-0.2 的改动要点（为什么）：
 * - **顶面与侧面分开取图**。原来顶面和侧面共用一张图，于是墙体看起来像
 *   「一块块木板／地砖立起来」。terrain-atlas 里本来就有画成岩壁的图块
 *   （block.soil / block.soil.dark），把侧面换成它们，墙才像土坡岩石而不是板子。
 * - 地面新增**斑块层**（见 worldScene）：森林用深苔藓色斑块压在草地上，
 *   把「一整片亮绿色地毯」打散成有明暗的林地。
 */

/** 结构化的区域信息：只取渲染需要的两个字段，不引入 worldgen 的类型依赖 */
export interface RegionLike {
  biomeId: string;
  chunkBounds: { minChunkX: number; minChunkZ: number; maxChunkX: number; maxChunkZ: number };
}

/** 一个物质的两种朝向用图：顶面（俯视看到的面）与侧面（竖直的墙皮） */
interface TileChoice {
  top: string;
  side: string;
  /** 墙顶垂挂的植被/苔藓图块；没有则为 null（岩石墙面不需要草） */
  fringe?: string;
}

/**
 * 物质 → 图块。
 *
 * 约定：
 * - 森林区域的墙是「盖着苔藓的土坡」，所以顶面用 block.foliage（深绿苔石），
 *   侧面用 block.soil（橙褐色岩壁，图块本身就带立体阴影），墙顶垂一圈草。
 * - 石头/遗迹用紫色石砖，侧面用更暗的石面。
 * - 未知物质一律降级成石头：宁可看起来「是块石头」，也不要出现纯白贴图。
 */
const MATERIAL_TILES: Record<string, TileChoice> = {
  // world-core 默认物质
  rock: { top: "block.stone", side: "block.soil" },
  dirt: { top: "block.soil", side: "block.soil.dark" },
  wood: { top: "block.wood", side: "block.wood.dark" },
  // 森林
  "forest.oak": { top: "block.foliage", side: "block.soil", fringe: "block.foliage.moss" },
  "forest.thorn": { top: "block.foliage.moss", side: "block.soil.dark", fringe: "block.foliage.moss" },
  "forest.ground": { top: "block.soil", side: "block.soil.dark" },
  "forest.moss": { top: "block.foliage", side: "block.soil", fringe: "block.foliage.moss" },
  "forest.packed": { top: "block.soil.dark", side: "block.soil.dark" },
  // 矿区
  "mine.shale": { top: "block.stone", side: "block.stone" },
  "mine.iron_vein": { top: "block.stone", side: "block.stone" },
  "mine.timber": { top: "block.wood", side: "block.wood.dark" },
  "mine.gravel": { top: "block.soil", side: "block.soil.dark" },
  // 边境
  "frontier.rubble": { top: "block.stone", side: "block.soil" },
  "frontier.deadwood": { top: "block.wood.dark", side: "block.wood.dark" },
  "frontier.grit": { top: "block.soil", side: "block.soil.dark" },
  "frontier.dust": { top: "block.soil.dark", side: "block.soil.dark" },
  "frontier.path": { top: "block.soil", side: "block.soil.dark" },
  // 遗迹
  "ruins.paving": { top: "block.stone.rune", side: "block.stone" },
  "ruins.rubble": { top: "block.stone.rune", side: "block.stone" },
  "ruins.pillar": { top: "block.stone.rune", side: "block.stone" },
  "ruins.rune_stone": { top: "block.stone.rune", side: "block.stone" },
  // 菌类
  "fungal.giant_cap": { top: "block.foliage", side: "block.soil", fringe: "block.foliage.moss" },
  "fungal.mycelium": { top: "block.foliage.moss", side: "block.soil", fringe: "block.foliage.moss" },
  "fungal.spore_sac": { top: "block.foliage", side: "block.soil" },
  // 冰原 / 深渊：用石头族替身，先把「有地形」这件事表达清楚
  "ice.glacier": { top: "block.stone", side: "block.stone.rune" },
  "ice.icicle": { top: "block.stone", side: "block.stone.rune" },
  "ice.frost_soil": { top: "block.stone", side: "block.stone" },
  "ice.glaze": { top: "block.stone", side: "block.stone.rune" },
  "abyss.obsidian": { top: "block.stone.rune", side: "block.stone" },
  "abyss.crystal": { top: "block.stone.rune", side: "block.stone" },
  "abyss.void_dust": { top: "block.stone", side: "block.stone" },
};

const DEFAULT_TILES: TileChoice = { top: "block.stone", side: "block.soil" };

function tilesForMaterial(materialKey: string | undefined): TileChoice {
  if (!materialKey) return DEFAULT_TILES;
  return MATERIAL_TILES[materialKey] ?? DEFAULT_TILES;
}

/** 物质 key → 顶面图块 ID（未登记的降级为石头） */
export function tileIdForMaterial(materialKey: string | undefined): string {
  return tilesForMaterial(materialKey).top;
}

/** 物质 key → 侧面图块 ID（Art-0.2 起顶/侧分开，避免墙看起来像木板） */
export function sideTileIdForMaterial(materialKey: string | undefined): string {
  return tilesForMaterial(materialKey).side;
}

/** 物质 key → 墙顶垂挂植被图块 ID；没有则返回 null（岩石不需要草） */
export function fringeTileIdForMaterial(materialKey: string | undefined): string | null {
  return tilesForMaterial(materialKey).fringe ?? null;
}

/**
 * 生物群系 → 地面贴图 ID。
 *
 * 为什么按群系而不是按格物质：World Gen 里可通行的格是空的（material = empty），
 * 地面没有逐格物质可读。地面的美术归属只能来自「这块地属于哪个区域」，
 * 而区域属于哪个群系是 worldgen 的权威数据。
 */
const BIOME_GROUND: Record<string, string> = {
  forest: "ground.grass",
  mine: "ground.dirt",
  fungal: "ground.dirt",
  ice: "ground.stone",
  ruins: "ground.stone",
  abyss: "ground.dark",
  frontier: "ground.gravel",
};

const DEFAULT_GROUND = "ground.grass";

export function groundIdForBiome(biomeId: string | undefined): string {
  if (!biomeId) return DEFAULT_GROUND;
  return BIOME_GROUND[biomeId] ?? DEFAULT_GROUND;
}

/**
 * 生物群系 → 地面斑块层贴图 ID（压在底色上的第二层，用顶点 alpha 淡出边缘）。
 *
 * 森林用 ground.dirt：那张图是深青绿色苔藓带叶簇，正好和亮绿草地形成
 * 「林地—苔痕」的层次，也是主线要求的青蓝/深绿环境色。
 */
const BIOME_GROUND_PATCH: Record<string, string> = {
  forest: "ground.dirt",
  mine: "ground.gravel",
  fungal: "ground.moss",
  ice: "ground.dark",
  ruins: "ground.gravel",
  abyss: "ground.stone",
  frontier: "ground.grass.b",
};

const DEFAULT_GROUND_PATCH = "ground.dirt";

export function patchGroundIdForBiome(biomeId: string | undefined): string {
  if (!biomeId) return DEFAULT_GROUND_PATCH;
  return BIOME_GROUND_PATCH[biomeId] ?? DEFAULT_GROUND_PATCH;
}

/**
 * 生物群系 → 地面顶点色的两个端点（乘在贴图上）。
 *
 * 一张 256px 的草地贴图铺在几百单位的地面上，必然出现规律重复；
 * 用世界坐标的低频噪声在这两个颜色之间插值，就等于给地面刷了一层
 * 「远近深浅不一」的第二层明暗，重复感立刻被打散。
 * 颜色值直接写 RGB 三元组，避免这一层依赖 Babylon 类型。
 */
export interface GroundTint {
  dark: [number, number, number];
  warm: [number, number, number];
  /** 靠墙处的土色（做成"踩出来的土痕"），null 表示不加 */
  soil: [number, number, number] | null;
}

const BIOME_TINT: Record<string, GroundTint> = {
  // 林下阴影偏蓝，日照区保留苔藓黄绿。颜色乘在本身绿色偏强的草地底图上。
  forest: { dark: [0.31, 0.55, 1.26], warm: [0.96, 0.94, 1.04], soil: [0.68, 0.61, 0.9] },
  mine: { dark: [0.72, 0.66, 0.6], warm: [1.1, 1, 0.86], soil: [0.86, 0.78, 0.7] },
  fungal: { dark: [0.39, 0.65, 1.24], warm: [0.76, 1.14, 1.5], soil: [0.64, 0.87, 1.1] },
  ice: { dark: [0.72, 0.8, 0.96], warm: [1.06, 1.1, 1.2], soil: null },
  ruins: { dark: [0.74, 0.72, 0.86], warm: [1.12, 1.06, 1.02], soil: [1, 0.94, 0.86] },
  abyss: { dark: [0.5, 0.48, 0.7], warm: [0.92, 0.84, 1.06], soil: null },
  frontier: { dark: [0.82, 0.72, 0.66], warm: [1.16, 1.06, 0.9], soil: [1.1, 0.98, 0.84] },
};

const DEFAULT_TINT: GroundTint = BIOME_TINT.forest;

export function groundTintForBiome(biomeId: string | undefined): GroundTint {
  if (!biomeId) return DEFAULT_TINT;
  return BIOME_TINT[biomeId] ?? DEFAULT_TINT;
}

interface ChunkVisibility {
  isInsideWorld(x: number, z: number): boolean;
  isResident(x: number, z: number): boolean;
}

/** 命名区域之间的过渡地带由生成器烘焙为 frontier，没有单独的区域记录。 */
export function biomeOfChunk(
  regions: readonly RegionLike[], chunkX: number, chunkZ: number, world?: ChunkVisibility,
): string | undefined {
  for (const region of regions) {
    const bounds = region.chunkBounds;
    if (
      chunkX >= bounds.minChunkX &&
      chunkX <= bounds.maxChunkX &&
      chunkZ >= bounds.minChunkZ &&
      chunkZ <= bounds.maxChunkZ
    ) {
      return region.biomeId;
    }
  }
  // 只有确知世界范围和区块已加载时才能显示过渡带，不能把未知区画成可通行地面。
  if (regions.length && world?.isInsideWorld?.(chunkX, chunkZ) && world.isResident?.(chunkX, chunkZ)) {
    return "frontier";
  }
  return undefined;
}
