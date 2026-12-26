/**
 * 群系 → 道具集合 → 图集 的唯一映射表（Art 0.3R.1）。
 *
 * 为什么只有这一张表：
 * 1. 美术接道具只改这里，不用碰世界生成、碰撞、区块加载（PropScatter 负责那部分）。
 * 2. 每个群系能出现的道具是**白名单**：矿洞晶簇写不进森林，就不可能被撒到森林里。
 * 3. 图集来源两种：`material` = 群系材质包（forest-v0.3 的 props-atlas-v03.png，
 *    森林/矿洞/遗迹共用同一张、同一个 SpriteManager），`legacy` = 全局 props 图集。
 *
 * 道具 key 必须与 `material-manifest.json` 的 `atlases.props.props[].id` 完全一致；
 * 高度以世界单位计（1 = 一格宽），bulky 表示会不会占住站立/通行判定。
 */

export interface PropSpec {
  /** 目标高度（世界单位） */
  readonly height: number;
  /** 体积型道具：会参与"这里能不能站人"的过滤 */
  readonly bulky: boolean;
}

export type SceneryPage = "observatory" | "solstice" | "botanical";

export interface SceneryPiece {
  readonly id: string;
  readonly cell: number;
  readonly height: number;
  readonly weight: number;
}

export interface Scenery {
  readonly page: SceneryPage;
  /** 高台允许完整的建筑、树木或岩石，通行面只选低矮物件。 */
  readonly crowns: readonly SceneryPiece[];
  readonly verge: readonly SceneryPiece[];
}

function piece(id: string, cell: number, height: number, weight = 1): SceneryPiece {
  return { id, cell, height, weight };
}

const SCENERY: Readonly<Record<string, Scenery>> = {
  forest: {
    page: "botanical",
    // 树冠与立岩使用真正的三维网格，图集只在矮处收边。
    crowns: [],
    verge: [
      piece("grove.poppy", 0, .69, 3.8), piece("grove.primrose", 1, .61, 3),
      piece("grove.bluebell", 2, .68, 2.5), piece("grove.coil", 3, .88, 2.3),
      piece("grove.capital", 4, 1.21, .72), piece("grove.sunrose", 5, .8, 2.1),
      piece("grove.redcap", 6, .72, 1.9), piece("grove.bracket", 7, 1.04, 1.42),
      piece("grove.tread", 8, .86, 1.3), piece("grove.log", 9, 1.13, 1.1),
      piece("grove.dial", 10, 1.19, .53), piece("grove.digitalis", 11, .76, 1.7),
      piece("grove.hazel", 12, .47, 1.3), piece("grove.roots", 13, 1.09, 1.5),
      piece("grove.sunstone", 14, .89, .8), piece("grove.glowcap", 15, .74, 1.04),
    ],
  },
  ruins: {
    page: "observatory",
    crowns: [
      piece("ruins.capital", 0, 1.82, 3), piece("ruins.window", 1, 1.34, 2),
      piece("ruins.armillary", 3, 1.61), piece("ruins.gryphon", 15, 1.35),
      piece("ruins.sundial", 2, 1.05, 1.5), piece("ruins.cornice", 4, 0.84, 2.2),
    ],
    verge: [piece("ruins.cornice", 4, 0.66, 4), piece("ruins.sundial", 2, 0.69)],
  },
  mine: {
    page: "observatory",
    crowns: [
      piece("mine.gold", 5, 1.08, 3), piece("mine.aquamarine", 6, 1.42, 3), piece("mine.cart", 7, 1.24),
      piece("mine.shoring", 8, 1.73, 1.4), piece("mine.amethyst", 9, 1.27, 1.7),
    ],
    verge: [piece("mine.gold", 5, 0.68, 2), piece("mine.amethyst", 9, 0.55), piece("mine.aquamarine", 6, 0.68)],
  },
  fungal: {
    page: "observatory",
    crowns: [
      piece("fungal.bell", 10, 1.76, 3.3), piece("fungal.shelf", 11, 1.04, 2), piece("fungal.pitchers", 12, 1.33),
      piece("fungal.cups", 13, 1.06), piece("fungal.wispwood", 14, 1.82, 2.4),
    ],
    verge: [piece("fungal.pitchers", 12, 0.68), piece("fungal.shelf", 11, 0.72), piece("fungal.cups", 13, 0.54, 2)],
  },
  ice: {
    page: "solstice",
    crowns: [
      piece("ice.fir", 0, 1.85, 4.4), piece("ice.glacier", 1, 1.42, 3.7), piece("ice.berries", 3, 1.58, 1.65),
      piece("ice.fox", 4, 1.12, 0.55), piece("ice.moonstone", 15, 1.67, 0.8),
    ],
    verge: [piece("ice.snowdrops", 2, 0.61, 3.6), piece("ice.glacier", 1, 0.73)],
  },
  abyss: {
    page: "solstice",
    crowns: [
      piece("abyss.fissure", 5, 1.69, 3.6), piece("abyss.pearls", 6, 1.06, 2), piece("abyss.coral", 7, 0.96),
      piece("abyss.sentinel", 8, 1.68), piece("abyss.soultree", 9, 1.83, 2),
    ],
    verge: [piece("abyss.pearls", 6, 0.64, 2), piece("abyss.coral", 7, 0.65)],
  },
  frontier: {
    page: "solstice",
    crowns: [
      piece("frontier.maple", 10, 1.85, 4.1), piece("frontier.agave", 11, 1.15, 2.8),
      piece("frontier.wheel", 12, 1.04), piece("frontier.sign", 13, 1.52, 0.7), piece("frontier.reeds", 14, 1.04, 1.45),
    ],
    verge: [piece("frontier.agave", 11, 0.65), piece("frontier.reeds", 14, 0.78, 2)],
  },
};

export interface PropBiomeTheme {
  readonly scenery?: Scenery;
  readonly biomeId: string;
  readonly label: string;
  /** 图集来源；material 需要群系材质包存在，缺失时 PropScatter 自动退回 legacy */
  readonly atlas: "material" | "legacy";
  /** 合批小景的上限。完整脊顶使用全高，通行面保持低矮。 */
  readonly ornamentHeight?: number;
  /** atlas=material 时可出现的材质道具（白名单） */
  readonly props: Readonly<Record<string, PropSpec>>;
  /** 贴墙用的小物件（material 用，缺省沿用森林那套） */
  readonly wallProps?: readonly string[];
  /** 岩石带强制使用的道具（material 用，缺省沿用森林那套） */
  readonly rockProps?: readonly string[];
  /** atlas=legacy 时的旧图集分类 */
  readonly legacyCategories: readonly string[];
  /** 已规划、图集到位后才会启用的道具（不在 props 里就永远不会出现） */
  readonly pendingProps: Readonly<Record<string, PropSpec>>;
  readonly note: string;
}

/** 森林材质包里全部可用图元（14 个旧 forest.* + 4 个新 env.*） */
const FOREST_PROPS: Readonly<Record<string, PropSpec>> = {
  "forest.bush_plain_01": { height: 0.92, bulky: true },
  "forest.bush_flower_01": { height: 0.9, bulky: true },
  "forest.shrub_broad_01": { height: 1.0, bulky: true },
  "forest.wide_leaves_01": { height: 0.94, bulky: true },
  "forest.flower_white_01": { height: 0.52, bulky: false },
  "forest.flower_pink_01": { height: 0.5, bulky: false },
  "forest.flower_blue_01": { height: 0.48, bulky: false },
  "forest.mushroom_red_01": { height: 0.5, bulky: false },
  "forest.mushroom_orange_01": { height: 0.44, bulky: false },
  "forest.pebbles_01": { height: 0.26, bulky: false },
  "forest.rocks_group_01": { height: 0.6, bulky: true },
  "forest.rocks_group_02": { height: 0.55, bulky: true },
  "forest.tree_stump_01": { height: 0.78, bulky: true },
  "forest.fallen_roots_01": { height: 0.66, bulky: true },
  // Art 0.3R：四棵/丛大型环境图元（树冠、奥术树、苔石、魔植）
  "env.tree_canopy_01": { height: 2.4, bulky: true },
  "env.tree_arcane_01": { height: 2.0, bulky: true },
  "env.rock_mossy_01": { height: 0.55, bulky: false },
  "env.magic_plant_01": { height: 0.5, bulky: false },
};

/** 贴墙小物件（森林材质包，其余群系缺省沿用） */
export const FOREST_WALL_PROPS: readonly string[] = [
  "forest.pebbles_01",
  "forest.flower_white_01",
  "forest.flower_pink_01",
  "forest.flower_blue_01",
  "forest.mushroom_red_01",
  "env.magic_plant_01",
];

/** 岩石带道具（森林材质包，其余群系缺省沿用） */
export const FOREST_ROCK_PROPS: readonly string[] = [
  "forest.rocks_group_01",
  "forest.rocks_group_02",
  "env.rock_mossy_01",
  "forest.tree_stump_01",
];

/**
 * v0.3 原图部分格子切到了邻图或缺少树冠。在美术补回完整图元前，优先选同群系的
 * 完整素材；保留原清单与尺寸表，图集修好后只需撤去对应替代。
 */
const INTACT_PROP: Readonly<Record<string, string>> = {
  "forest.bush_plain_01": "forest.bush_flower_01",
  "forest.shrub_broad_01": "forest.wide_leaves_01",
  "forest.flower_pink_01": "forest.bush_flower_01",
  "forest.flower_blue_01": "forest.flower_white_01",
  "forest.mushroom_red_01": "forest.mushroom_orange_01",
  "forest.rocks_group_02": "forest.pebbles_01",
  "forest.rocks_group_01": "forest.pebbles_01",
  "forest.fallen_roots_01": "forest.tree_stump_01",
  "env.tree_arcane_01": "env.tree_canopy_01",
  "mine.ore_rock_01": "forest.pebbles_01",
  "mine.crystal_violet_01": "mine.crystal_blue_01",
  "ruin.runestone_01": "forest.pebbles_01",
  "env.rock_mossy_01": "forest.pebbles_01",
};

export function intactProp(id: string, theme: PropBiomeTheme): string {
  const alt = INTACT_PROP[id];
  if (alt && theme.props[alt]) return alt;
  if (id === "forest.fallen_roots_01" && theme.props["forest.pebbles_01"]) return "forest.pebbles_01";
  return id;
}

// 复用完整图元。旧图集中灌木、树根与菌伞横跨 132px 格界，无法按格单独显示。
function sharedProps(...ids: string[]): Readonly<Record<string, PropSpec>> {
  return Object.fromEntries(ids.map(id => [id, FOREST_PROPS[id]]));
}
const PEBBLES = ["forest.pebbles_01"] as const;

const THEMES: readonly PropBiomeTheme[] = [
  {
    biomeId: "forest",
    scenery: SCENERY.forest,
    label: "低语森林",
    atlas: "material",
    props: FOREST_PROPS,
    wallProps: FOREST_WALL_PROPS,
    rockProps: FOREST_ROCK_PROPS,
    legacyCategories: ["plant"],
    pendingProps: {},
    note: "森林：林下植物和古物，加载失败时保留原始草木材质包",
  },
  {
    biomeId: "mine",
    scenery: SCENERY.mine,
    ornamentHeight: 1.15,
    label: "矿洞",
    atlas: "material",
    props: {
      "mine.ore_rock_01": { height: 0.6, bulky: true },
      "mine.crystal_blue_01": { height: 0.85, bulky: true },
      "mine.crystal_violet_01": { height: 0.8, bulky: true },
      // 矿洞里也可以有零散碎石（复用森林苔石图元，避免第二套素材）
      "env.rock_mossy_01": { height: 0.55, bulky: false },
      "forest.pebbles_01": { height: 0.26, bulky: false },
    },
    wallProps: ["forest.pebbles_01", "mine.ore_rock_01"],
    rockProps: ["mine.ore_rock_01", "mine.crystal_blue_01", "mine.crystal_violet_01", "env.rock_mossy_01"],
    legacyCategories: ["rock", "rockSmall", "stump"],
    pendingProps: {},
    note: "矿洞：蓝晶与合批金矿簇，破损的紫晶与碎岩不直接显示",
  },
  {
    biomeId: "ruins",
    scenery: SCENERY.ruins,
    ornamentHeight: 1.00,
    label: "遗迹",
    atlas: "material",
    props: {
      "ruin.pillar_01": { height: 2.2, bulky: true },
      "ruin.runestone_01": { height: 0.85, bulky: true },
      "env.rock_mossy_01": { height: 0.55, bulky: false },
      "forest.pebbles_01": { height: 0.26, bulky: false },
      "forest.fallen_roots_01": { height: 0.66, bulky: false },
    },
    wallProps: ["forest.pebbles_01", "ruin.runestone_01"],
    rockProps: ["ruin.pillar_01", "env.rock_mossy_01"],
    legacyCategories: ["rock", "rockSmall", "plant"],
    pendingProps: {},
    note: "遗迹：石柱 + 符文石；柱础按 bulky 参与通行过滤，不会堵住必经路",
  },
  {
    biomeId: "fungal", label: "菌沼", atlas: "material", ornamentHeight: 1.08,
    scenery: SCENERY.fungal,
    props: sharedProps("forest.mushroom_orange_01", "forest.wide_leaves_01", ...PEBBLES),
    wallProps: ["forest.mushroom_orange_01", ...PEBBLES], rockProps: PEBBLES,
    legacyCategories: ["rock"], pendingProps: {}, note: "菌伞、阔叶和低矮菌丛",
  },
  {
    biomeId: "ice", label: "霜原", atlas: "material", ornamentHeight: 1.18,
    scenery: SCENERY.ice,
    props: sharedProps(...PEBBLES), wallProps: PEBBLES, rockProps: PEBBLES,
    legacyCategories: ["rock"], pendingProps: {}, note: "霜花与冰砾",
  },
  {
    biomeId: "abyss", label: "深渊", atlas: "material", ornamentHeight: 1.21,
    scenery: SCENERY.abyss,
    props: sharedProps(...PEBBLES), wallProps: PEBBLES, rockProps: PEBBLES,
    legacyCategories: ["rock"], pendingProps: {}, note: "星灯螅与暗色碎岩",
  },
  {
    biomeId: "frontier", label: "边陲", atlas: "material",
    scenery: SCENERY.frontier,
    props: sharedProps("forest.flower_white_01", "forest.tree_stump_01", "forest.wide_leaves_01", ...PEBBLES),
    wallProps: ["forest.flower_white_01", ...PEBBLES], rockProps: PEBBLES,
    legacyCategories: ["rock"], pendingProps: {}, note: "荒野蕨丛、白花与枯桩",
  },
];

/** 未知群系的安全兜底：只出最常见植物，绝不出现专属道具 */
const FALLBACK: PropBiomeTheme = {
  biomeId: "unknown",
  label: "未知群系",
  atlas: "legacy",
  props: {},
  legacyCategories: ["plant"],
  pendingProps: {},
  note: "兜底主题",
};

const BY_ID = new Map<string, PropBiomeTheme>(THEMES.map((theme) => [theme.biomeId, theme]));

export function propThemeFor(biomeId: string | null | undefined): PropBiomeTheme {
  if (!biomeId) return FALLBACK;
  return BY_ID.get(biomeId) ?? FALLBACK;
}

/**
 * 所有 material 道具的并集（含高度）。
 * PropScatter 用它在启动时为**全部**材质图元建立 slot，避免"某个群系的图元没建 slot → 永远不出现"。
 */
export function allMaterialProps(): Record<string, PropSpec> {
  const merged: Record<string, PropSpec> = {};
  for (const theme of THEMES) {
    if (theme.atlas !== "material") continue;
    for (const [id, spec] of Object.entries(theme.props)) merged[id] = merged[id] ?? spec;
  }
  return merged;
}

/** 自检/调试用：各群系走哪套图集、能刷哪些、还等哪些素材 */
export function biomePropAudit(): {
  biomeId: string;
  atlas: string;
  props: string[];
  pending: string[];
}[] {
  return THEMES.map((theme) => ({
    biomeId: theme.biomeId,
    atlas: theme.atlas,
    props: [...new Set([
      ...Object.keys(theme.props), ...(theme.scenery?.crowns ?? []).map(s => s.id), ...(theme.scenery?.verge ?? []).map(s => s.id),
    ])],
    pending: Object.keys(theme.pendingProps),
  }));
}
