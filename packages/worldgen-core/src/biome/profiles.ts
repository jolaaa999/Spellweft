/**
 * 区域内容池（BiomeProfile）配置。
 *
 * 这些区域类型是 Spellweft 原创设定，只借用「Noita 式多层随机世界」的结构思路，
 * 不含任何 Noita 的具体地图内容。
 *
 * 隔离原则（要求 3）：
 * - 所有内容的 id 都带 "<biome>." 前缀，隔离测试直接用前缀断言。
 * - 跨区域混用只能通过 border / BIOME_PAIR_RULES 显式声明，没有全局混合池。
 */

import type {
  BiomeId,
  BiomeProfile,
  EnemyEntry,
  EventEntry,
  GenerationRules,
  MaterialEntry,
  ResourceEntry,
  StructureEntry,
  TerrainEntry,
} from "../types.ts";

const openTerrain = (id: string, materialId: string, weight: number, color: string): TerrainEntry => ({ id, kind: "open", materialId, weight, color });
const solidTerrain = (id: string, materialId: string, weight: number, color: string): TerrainEntry => ({ id, kind: "solid", materialId, weight, color });
const liquidTerrain = (id: string, materialId: string, weight: number, color: string): TerrainEntry => ({ id, kind: "liquid", materialId, weight, color });
const hazardTerrain = (id: string, materialId: string, weight: number, color: string): TerrainEntry => ({ id, kind: "hazard", materialId, weight, color });
const mat = (id: string, name: string, hardness: number, weight = 1): MaterialEntry => ({ id, name, hardness, weight });
const foe = (id: string, name: string, danger: number, weight = 1): EnemyEntry => ({ id, name, danger, weight });
const scene = (templateId: string, weight: number): StructureEntry => ({ templateId, weight });
const res = (id: string, name: string, amount: [number, number], weight = 1): ResourceEntry => ({ id, name, amount, weight });
const evt = (id: string, name: string, weight: number, danger: number): EventEntry => ({ id, name, weight, danger });

const forestRules: GenerationRules = {
  noiseScaleTiles: 26,
  caveScaleTiles: 18,
  openFraction: 0.34,
  caveFraction: 0.22,
  cavernFraction: 0.04,
  liquidDensity: 0,
  hazardDensity: 0,
  sceneCount: { min: 0, max: 2 },
  resourceSpawnCount: { min: 2, max: 5 },
  enemySpawnCount: { min: 1, max: 4 },
  eventChance: 0.12,
  corridorTerrainId: "forest.trail",
  baseDanger: 0.15,
};

const mineRules: GenerationRules = {
  noiseScaleTiles: 20,
  caveScaleTiles: 12,
  openFraction: 0.3,
  caveFraction: 0.26,
  cavernFraction: 0.03,
  liquidDensity: 0.04,
  hazardDensity: 0.03,
  sceneCount: { min: 1, max: 2 },
  resourceSpawnCount: { min: 4, max: 8 },
  enemySpawnCount: { min: 2, max: 5 },
  eventChance: 0.18,
  corridorTerrainId: "mine.haul_road",
  baseDanger: 0.35,
};

const fungalRules: GenerationRules = {
  noiseScaleTiles: 22,
  caveScaleTiles: 14,
  openFraction: 0.32,
  caveFraction: 0.22,
  cavernFraction: 0.04,
  liquidDensity: 0.05,
  hazardDensity: 0.05,
  sceneCount: { min: 0, max: 2 },
  resourceSpawnCount: { min: 3, max: 6 },
  enemySpawnCount: { min: 2, max: 5 },
  eventChance: 0.2,
  corridorTerrainId: "fungal.spore_trail",
  baseDanger: 0.45,
};

const iceRules: GenerationRules = {
  noiseScaleTiles: 24,
  caveScaleTiles: 16,
  openFraction: 0.36,
  caveFraction: 0.18,
  cavernFraction: 0.04,
  liquidDensity: 0.02,
  hazardDensity: 0.06,
  sceneCount: { min: 0, max: 2 },
  resourceSpawnCount: { min: 2, max: 6 },
  enemySpawnCount: { min: 2, max: 5 },
  eventChance: 0.16,
  corridorTerrainId: "ice.frozen_path",
  baseDanger: 0.55,
};

const ruinsRules: GenerationRules = {
  noiseScaleTiles: 18,
  caveScaleTiles: 15,
  openFraction: 0.38,
  caveFraction: 0.18,
  cavernFraction: 0.04,
  liquidDensity: 0,
  hazardDensity: 0.08,
  sceneCount: { min: 1, max: 2 },
  resourceSpawnCount: { min: 2, max: 5 },
  enemySpawnCount: { min: 3, max: 6 },
  eventChance: 0.22,
  corridorTerrainId: "ruins.paved_road",
  baseDanger: 0.6,
};

const abyssRules: GenerationRules = {
  noiseScaleTiles: 16,
  caveScaleTiles: 10,
  openFraction: 0.28,
  caveFraction: 0.26,
  cavernFraction: 0.04,
  liquidDensity: 0.08,
  hazardDensity: 0.16,
  sceneCount: { min: 1, max: 2 },
  resourceSpawnCount: { min: 3, max: 7 },
  enemySpawnCount: { min: 4, max: 8 },
  eventChance: 0.3,
  corridorTerrainId: "abyss.void_step",
  baseDanger: 0.9,
};

const frontierRules: GenerationRules = {
  noiseScaleTiles: 24,
  caveScaleTiles: 16,
  openFraction: 0.34,
  caveFraction: 0.2,
  cavernFraction: 0.04,
  liquidDensity: 0,
  hazardDensity: 0.01,
  // 边界带只放少量装饰场景，避免"走廊里塞满内容"
  sceneCount: { min: 0, max: 1 },
  resourceSpawnCount: { min: 0, max: 2 },
  enemySpawnCount: { min: 0, max: 2 },
  eventChance: 0.05,
  corridorTerrainId: "frontier.trail",
  baseDanger: 0.25,
};

/** 森林：安全的起始生态，密闭感弱、资源温和 */
const forestProfile: BiomeProfile = {
  id: "forest",
  displayName: "低语森林",
  asciiChar: "F",
  palette: { ground: "#4f7a3a", wall: "#5c4326", liquid: "#2f6f6a", hazard: "#7a5b2a", accent: "#9fd46b" },
  terrainPool: [
    openTerrain("forest.lawn", "forest.ground", 10, "#4f7a3a"),
    openTerrain("forest.moss_patch", "forest.moss", 5, "#3f6b3c"),
    openTerrain("forest.trail", "forest.packed", 1, "#8a7a55"),
    solidTerrain("forest.oak_stand", "forest.oak", 8, "#6b4a2b"),
    solidTerrain("forest.bramble", "forest.thorn", 4, "#2f4f2a"),
  ],
  materialPool: [
    mat("forest.ground", "壤土", 1),
    mat("forest.moss", "苔藓层", 1),
    mat("forest.oak", "橡木", 2),
    mat("forest.thorn", "荆棘丛", 1),
    mat("forest.packed", "夯实土路", 1),
  ],
  enemyPool: [
    foe("forest.vine_crawler", "藤蔓爬行者", 0.2, 3),
    foe("forest.grove_wasp", "林地蜂群", 0.25, 2),
    foe("forest.wood_spirit", "守木之灵", 0.4, 1),
  ],
  structurePool: [
    scene("scene.ruin", 3),
    scene("scene.pocket", 3),
    scene("scene.vein", 2),
    scene("scene.vault", 0.6),
  ],
  resourcePool: [
    res("forest.amber_resin", "琥珀树脂", [1, 3], 3),
    res("forest.glimmer_fruit", "微光果", [1, 2], 2),
    res("forest.root_fiber", "韧根纤维", [2, 4], 3),
  ],
  eventPool: [
    evt("forest.whisper", "林间低语", 3, 0.05),
    evt("forest.leaf_storm", "落叶风暴", 2, 0.15),
  ],
  generationRules: forestRules,
  border: {
    // 森林只在边界带上"容忍"荒野的砂砾与断壁
    terrainIds: ["forest.moss_patch", "forest.lawn", "frontier.grit_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["forest.moss", "frontier.grit", "frontier.rubble"],
    enemyIds: ["forest.grove_wasp", "frontier.stray_hound"],
    structureIds: ["scene.pocket", "scene.ruin"],
  },
};

/** 矿井：高密度资源、狭窄巷道、少量液体与瓦斯危险 */
const mineProfile: BiomeProfile = {
  id: "mine",
  displayName: "深凿矿脉",
  asciiChar: "M",
  palette: { ground: "#6a5b4a", wall: "#4a3f36", liquid: "#3a5f6a", hazard: "#8a6a2a", accent: "#c9a227" },
  terrainPool: [
    openTerrain("mine.haul_road", "mine.gravel", 4, "#6a5b4a"),
    openTerrain("mine.tunnel_floor", "mine.gravel", 8, "#5d5041"),
    solidTerrain("mine.shale_wall", "mine.shale", 10, "#4a3f36"),
    solidTerrain("mine.ore_seam", "mine.iron_vein", 5, "#3f3a34"),
    solidTerrain("mine.timber_support", "mine.timber", 3, "#7a5b33"),
    liquidTerrain("mine.sump_water", "mine.sump", 1, "#3a5f6a"),
    hazardTerrain("mine.gas_pocket", "mine.gas", 1, "#8a6a2a"),
  ],
  materialPool: [
    mat("mine.gravel", "碎石", 1),
    mat("mine.shale", "页岩", 3),
    mat("mine.iron_vein", "铁矿脉", 4),
    mat("mine.timber", "支撑木", 2),
    mat("mine.sump", "积水", 1),
    mat("mine.gas", "瓦斯", 1),
  ],
  enemyPool: [
    foe("mine.burrow_worm", "掘地虫", 0.3, 3),
    foe("mine.tunnel_shade", "巷道阴影", 0.45, 2),
    foe("mine.pit_overseer", "深坑监工", 0.6, 1),
  ],
  structurePool: [
    scene("scene.vein", 4),
    scene("scene.ruin", 2),
    scene("scene.hazard", 1.5),
    scene("scene.vault", 0.8),
  ],
  resourcePool: [
    res("mine.iron_ore", "铁矿石", [2, 5], 4),
    res("mine.niter", "硝石", [1, 3], 2),
    res("mine.emerald_shard", "微光晶簇", [1, 2], 1),
  ],
  eventPool: [
    evt("mine.gas_burst", "瓦斯喷发", 3, 0.4),
    evt("mine.collapse", "局部坍塌", 2, 0.3),
  ],
  generationRules: mineRules,
  border: {
    terrainIds: ["mine.tunnel_floor", "mine.haul_road", "frontier.grit_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["mine.gravel", "frontier.grit", "frontier.rubble"],
    enemyIds: ["mine.burrow_worm", "frontier.stray_rail"],
    structureIds: ["scene.vein", "scene.hazard"],
  },
};

/** 菌境：孢子雾、菌毯、缓慢腐蚀 */
const fungalProfile: BiomeProfile = {
  id: "fungal",
  displayName: "菌潮秘境",
  asciiChar: "G",
  palette: { ground: "#5b4a6b", wall: "#3f3350", liquid: "#5f8a6a", hazard: "#7a3f6a", accent: "#c48ae0" },
  terrainPool: [
    openTerrain("fungal.spore_trail", "fungal.spore_soil", 2, "#5b4a6b"),
    openTerrain("fungal.mycelium_bed", "fungal.mycelium", 9, "#4a3f5d"),
    solidTerrain("fungal.cap_wall", "fungal.giant_cap", 9, "#3f3350"),
    solidTerrain("fungal.spore_sac", "fungal.spore_sac", 4, "#6b4a6b"),
    liquidTerrain("fungal.slime_pool", "fungal.slime", 1, "#5f8a6a"),
    hazardTerrain("fungal.rot_patch", "fungal.rot", 1, "#7a3f6a"),
  ],
  materialPool: [
    mat("fungal.spore_soil", "孢子土", 1),
    mat("fungal.mycelium", "菌丝毯", 1),
    mat("fungal.giant_cap", "巨型菌盖", 2),
    mat("fungal.spore_sac", "孢囊", 1),
    mat("fungal.slime", "菌液", 1),
    mat("fungal.rot", "腐化层", 2),
  ],
  enemyPool: [
    foe("fungal.spore_wisp", "孢雾游絮", 0.3, 3),
    foe("fungal.mycoid_brute", "菌躯重击者", 0.55, 2),
    foe("fungal.hyphae_tangle", "菌丝缠结体", 0.4, 2),
  ],
  structurePool: [
    scene("scene.pocket", 3),
    scene("scene.vein", 2),
    scene("scene.ruin", 2),
    scene("scene.hazard", 1),
  ],
  resourcePool: [
    res("fungal.lumen_spore", "荧光孢子", [2, 4], 4),
    res("fungal.sclerotium", "菌核", [1, 3], 3),
    res("fungal.enzyme", "溶菌酶", [1, 2], 1),
  ],
  eventPool: [
    evt("fungal.spore_bloom", "孢子爆散", 3, 0.3),
    evt("fungal.mycelium_creep", "菌丝蔓延", 2, 0.2),
  ],
  generationRules: fungalRules,
  border: {
    terrainIds: ["fungal.mycelium_bed", "fungal.spore_trail", "frontier.dust_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["fungal.mycelium", "frontier.dust", "frontier.rubble"],
    enemyIds: ["fungal.spore_wisp", "frontier.stray_hound"],
    structureIds: ["scene.pocket"],
  },
};

/** 冰域：滑面、冰柱、冻结裂缝 */
const iceProfile: BiomeProfile = {
  id: "ice",
  displayName: "霜寂冰域",
  asciiChar: "I",
  palette: { ground: "#8ab4c8", wall: "#5f7f96", liquid: "#3f6f9a", hazard: "#7fa8c8", accent: "#d6f2ff" },
  terrainPool: [
    openTerrain("ice.frozen_path", "ice.frost_soil", 3, "#8ab4c8"),
    openTerrain("ice.slick_floor", "ice.glaze", 8, "#9fc4d6"),
    solidTerrain("ice.glacier_wall", "ice.glacier", 10, "#5f7f96"),
    solidTerrain("ice.icicle_cluster", "ice.icicle", 4, "#7fa8c8"),
    liquidTerrain("ice.melt_pool", "ice.meltwater", 1, "#3f6f9a"),
    hazardTerrain("ice.frostbite_patch", "ice.frostbite", 1, "#7fa8c8"),
  ],
  materialPool: [
    mat("ice.frost_soil", "冻土", 1),
    mat("ice.glaze", "薄冰面", 1),
    mat("ice.glacier", "冰川岩", 3),
    mat("ice.icicle", "冰柱", 2),
    mat("ice.meltwater", "融水", 1),
    mat("ice.frostbite", "霜蚀地", 1),
  ],
  enemyPool: [
    foe("ice.frost_gnawer", "霜噬兽", 0.4, 3),
    foe("ice.glacier_sentinel", "冰晶哨卫", 0.6, 2),
    foe("ice.rime_ghost", "白霜幽影", 0.5, 2),
  ],
  structurePool: [
    scene("scene.hazard", 2),
    scene("scene.ruin", 2),
    scene("scene.vein", 2),
    scene("scene.vault", 0.8),
  ],
  resourcePool: [
    res("ice.cold_crystal", "寒晶", [1, 3], 4),
    res("ice.frozen_marrow", "冻髓", [1, 2], 2),
    res("ice.clear_ice", "净冰", [2, 4], 3),
  ],
  eventPool: [
    evt("ice.whiteout", "白盲风雪", 3, 0.3),
    evt("ice.freeze_over", "骤冻结", 2, 0.2),
  ],
  generationRules: iceRules,
  border: {
    terrainIds: ["ice.frozen_path", "ice.slick_floor", "frontier.grit_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["ice.frost_soil", "frontier.grit", "frontier.rubble"],
    enemyIds: ["ice.frost_gnawer", "frontier.stray_hound"],
    structureIds: ["scene.hazard"],
  },
};

/** 遗迹：石板路、断柱、符文机关 */
const ruinsProfile: BiomeProfile = {
  id: "ruins",
  displayName: "残响遗迹",
  asciiChar: "R",
  palette: { ground: "#7d7364", wall: "#5a5245", liquid: "#4a6a6a", hazard: "#8a7a4a", accent: "#d8c98a" },
  terrainPool: [
    openTerrain("ruins.paved_road", "ruins.paving", 3, "#7d7364"),
    openTerrain("ruins.courtyard", "ruins.paving", 8, "#8b8172"),
    solidTerrain("ruins.rubble_wall", "ruins.rubble", 10, "#5a5245"),
    solidTerrain("ruins.broken_pillar", "ruins.pillar", 4, "#6b6252"),
    solidTerrain("ruins.rune_block", "ruins.rune_stone", 3, "#4a4438"),
    hazardTerrain("ruins.ward_floor", "ruins.ward", 1, "#8a7a4a"),
  ],
  materialPool: [
    mat("ruins.paving", "铺石", 2),
    mat("ruins.rubble", "碎砖", 2),
    mat("ruins.pillar", "断柱", 3),
    mat("ruins.rune_stone", "符文砖", 4),
    mat("ruins.ward", "符文禁区", 1),
  ],
  enemyPool: [
    foe("ruins.rune_guard", "符文守卫", 0.5, 3),
    foe("ruins.echo_wisp", "残响游魂", 0.35, 2),
    foe("ruins.warden_husk", "守碑空壳", 0.7, 1),
  ],
  structurePool: [
    scene("scene.ruin", 4),
    scene("scene.vault", 1.5),
    scene("scene.hazard", 1),
    scene("scene.vein", 1),
  ],
  resourcePool: [
    res("ruins.rune_shard", "符文碎片", [1, 3], 4),
    res("ruins.ancient_alloy", "古代合金", [1, 2], 2),
    res("ruins.inscription", "残碑拓本", [1, 1], 1),
  ],
  eventPool: [
    evt("ruins.ward_trigger", "符阵激活", 3, 0.35),
    evt("ruins.echo_surge", "残响共鸣", 2, 0.25),
  ],
  generationRules: ruinsRules,
  border: {
    terrainIds: ["ruins.courtyard", "ruins.paved_road", "frontier.grit_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["ruins.paving", "frontier.grit", "frontier.rubble"],
    enemyIds: ["ruins.echo_wisp", "frontier.stray_hound"],
    structureIds: ["scene.ruin"],
  },
};

/** 深渊：Boss 所在生态，虚空结晶与高危地面 */
const abyssProfile: BiomeProfile = {
  id: "abyss",
  displayName: "深渊裂隙",
  asciiChar: "A",
  palette: { ground: "#2b2233", wall: "#1c1622", liquid: "#3a2a4a", hazard: "#6a2a4a", accent: "#a06ae0" },
  terrainPool: [
    openTerrain("abyss.void_step", "abyss.void_dust", 3, "#2b2233"),
    openTerrain("abyss.hollow_floor", "abyss.void_dust", 7, "#241c2c"),
    solidTerrain("abyss.obsidian_wall", "abyss.obsidian", 10, "#1c1622"),
    solidTerrain("abyss.void_crystal", "abyss.crystal", 5, "#2f2340"),
    liquidTerrain("abyss.void_seep", "abyss.seep", 1, "#3a2a4a"),
    hazardTerrain("abyss.rift_ground", "abyss.rift", 2, "#6a2a4a"),
  ],
  materialPool: [
    mat("abyss.void_dust", "虚空尘", 1),
    mat("abyss.obsidian", "黑曜岩", 4),
    mat("abyss.crystal", "虚空结晶", 5),
    mat("abyss.seep", "渗流", 1),
    mat("abyss.rift", "裂隙地", 2),
  ],
  enemyPool: [
    foe("abyss.gaze_stalker", "深渊凝视者", 0.8, 3),
    foe("abyss.void_crawler", "虚空爬虫", 0.65, 3),
    foe("abyss.rift_herald", "裂隙先驱", 0.95, 1),
  ],
  structurePool: [
    scene("scene.hazard", 3),
    scene("scene.vault", 1.5),
    scene("scene.ruin", 1),
  ],
  resourcePool: [
    res("abyss.void_residue", "虚空残渣", [2, 4], 3),
    res("abyss.core_shard", "深渊核心碎片", [1, 2], 2),
  ],
  eventPool: [
    evt("abyss.rift_pulse", "裂隙脉动", 3, 0.5),
    evt("abyss.void_gaze", "虚空注视", 2, 0.4),
  ],
  generationRules: abyssRules,
  border: {
    terrainIds: ["abyss.hollow_floor", "abyss.void_step", "frontier.grit_floor", "frontier.broken_wall", "frontier.deadwood"],
    materialIds: ["abyss.void_dust", "frontier.grit", "frontier.rubble"],
    enemyIds: ["abyss.void_crawler"],
    structureIds: ["scene.hazard"],
  },
};

/** 边界带（荒野）：不属于任何区域，用于把两个生态"熬"在一起 */
const frontierProfile: BiomeProfile = {
  id: "frontier",
  displayName: "荒野边界",
  asciiChar: ".",
  palette: { ground: "#6b6257", wall: "#4f4a42", liquid: "#4a5f6a", hazard: "#7a6a4a", accent: "#b5a98a" },
  terrainPool: [
    openTerrain("frontier.trail", "frontier.path", 2, "#7a6f60"),
    openTerrain("frontier.grit_floor", "frontier.grit", 9, "#6b6257"),
    openTerrain("frontier.dust_floor", "frontier.dust", 6, "#736a5c"),
    solidTerrain("frontier.broken_wall", "frontier.rubble", 9, "#4f4a42"),
    solidTerrain("frontier.deadwood", "frontier.deadwood", 4, "#5a4a35"),
  ],
  materialPool: [
    mat("frontier.path", "压平小径", 1),
    mat("frontier.grit", "砂砾", 1),
    mat("frontier.dust", "浮尘", 1),
    mat("frontier.rubble", "残砖", 2),
    mat("frontier.deadwood", "枯木", 1),
  ],
  enemyPool: [
    foe("frontier.stray_hound", "游荡猎犬", 0.3, 3),
    foe("frontier.stray_rail", "游荡矿灵", 0.3, 2),
    foe("frontier.ash_wisp", "灰烬游丝", 0.25, 2),
  ],
  structurePool: [
    scene("scene.pocket", 3),
    scene("scene.ruin", 2),
    scene("scene.hazard", 0.6),
  ],
  resourcePool: [
    res("frontier.scrap", "残料", [1, 3], 3),
    res("frontier.ore_chunk", "杂矿石", [1, 3], 2),
  ],
  eventPool: [
    evt("frontier.wind", "旷野风啸", 3, 0.05),
    evt("frontier.distant_howl", "远处长嚎", 2, 0.15),
  ],
  generationRules: frontierRules,
  border: {
    // 边界带自己就是过渡带，所以它显式声明"可以接待"的各生态温和内容
    terrainIds: [
      "frontier.grit_floor",
      "frontier.dust_floor",
      "frontier.broken_wall",
      "frontier.deadwood",
      "frontier.trail",
      "forest.moss_patch",
      "mine.tunnel_floor",
      "fungal.spore_trail",
      "ice.frozen_path",
      "ruins.paved_road",
      "abyss.void_step",
    ],
    materialIds: ["frontier.grit", "frontier.dust", "frontier.rubble", "frontier.deadwood", "frontier.path"],
    enemyIds: ["frontier.stray_hound", "frontier.stray_rail", "frontier.ash_wisp"],
    structureIds: ["scene.pocket"],
  },
};

/** 全部区域内容池。键顺序即"首版支持的 6 种区域 + 边界带"。 */
export const BIOME_PROFILES: Record<BiomeId, BiomeProfile> = {
  forest: forestProfile,
  mine: mineProfile,
  fungal: fungalProfile,
  ice: iceProfile,
  ruins: ruinsProfile,
  abyss: abyssProfile,
  frontier: frontierProfile,
};

/** 可作为「区域」出现的生态（frontier 只是边界带，不进图） */
export const REGION_BIOME_IDS: BiomeId[] = ["forest", "mine", "fungal", "ice", "ruins", "abyss"];

export function getProfile(id: BiomeId): BiomeProfile {
  const profile = BIOME_PROFILES[id];
  if (!profile) throw new RangeError("未知生态类型：" + id);
  return profile;
}
