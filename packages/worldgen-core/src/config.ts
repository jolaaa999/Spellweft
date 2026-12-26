/**
 * 世界生成参数。
 *
 * 所有尺寸都在这里集中定义，测试与预览工具可以用「缩小版配置」跑小世界，
 * 保证生成规则本身与规模无关（同一条代码路径）。
 */

export interface WorldgenConfig {
  /** 单个 chunk 的边长（tile） */
  chunkSizeTiles: number;
  /** 一个宏观 cell 的边长（chunk）：cell 是布局的最小分配单元 */
  regionCellChunks: number;
  /**
   * 区域矩形相对 cell 的内缩量（chunk）。
   * 相邻 cell 之间因此形成 2 * regionPaddingChunks 宽的自然边界带。
   */
  regionPaddingChunks: number;
  /** 边界过渡带宽度（tile）：该范围内才允许混入邻接生态 */
  transitionBandTiles: number;
  /** 额外区域数量（同一生态可出现多次，制造"同类区域每次布局不同"） */
  extraRegionCount: { min: number; max: number };
  /** 主干路径节点数（含起始与 Boss） */
  mainPathLength: { min: number; max: number };
  /** 环路数量 */
  loopCount: { min: number; max: number };
  /** 隐藏区域数量 */
  hiddenRegionCount: number;
  /** 主通路线半径（tile） */
  corridorRadiusTiles: number;
  /** 密道半径（tile），比主干窄，保持"发现感" */
  secretCorridorRadiusTiles: number;
  /** 宏观格网上限，超过则抛错（避免生成无限大世界） */
  maxGridSize: number;
  /** 特殊地点（POI）相关参数 */
  locations: LocationConfig;
}

/**
 * 特殊地点参数。
 *
 * 这些值控制的是"敢不敢放"而不是"放多少个"：数量规则由
 * src/locations/definitions.ts 的数据表按区域深度/角色决定，
 * 这里只管安全边界（间距、净空、可挖掘上限）。
 */
export interface LocationConfig {
  /** 关掉后 world.locations 为空数组（纯地形压测用） */
  enabled: boolean;
  /** 地点之间的最小间距（tile）：0 = 只要不重叠即可 */
  minSpacingTiles: number;
  /** 与主通路的最小净空（tile）：地点既不能压住通路，也不能把通道挤窄 */
  routeClearanceTiles: number;
  /** 允许的最远挖掘距离（tile）：超过这个厚度直接判为"不可达"并放弃候选 */
  maxDigDepthTiles: number;
  /** 全世界撤离点候选上限（撤离点是稀缺资源，不能到处都是） */
  maxExtractionSites: number;
  /** 每个地点的候选尝试次数：用完就少一个地点，绝不硬塞 */
  placementAttempts: number;
  /**
   * 关键地点（出生区/Boss/撤离点）的连接线长度上限（tile）。
   * 太长就会变成一条"人造走廊"，破坏自然感，所以宁可换位置。
   */
  maxSpurTiles: number;
  /**
   * 为了打通连接线，生成器最多允许主动挖掉几格实体地形。
   * 0 = 只能用现成的天然通路（最保守）；默认 3 = 允许开一个小口子。
   */
  maxCarveTiles: number;
}

export const DEFAULT_WORLDGEN_CONFIG: WorldgenConfig = {
  chunkSizeTiles: 32,
  regionCellChunks: 8,
  regionPaddingChunks: 1,
  transitionBandTiles: 40,
  extraRegionCount: { min: 1, max: 2 },
  mainPathLength: { min: 3, max: 5 },
  loopCount: { min: 1, max: 3 },
  hiddenRegionCount: 1,
  corridorRadiusTiles: 3,
  secretCorridorRadiusTiles: 2,
  maxGridSize: 8,
  locations: {
    enabled: true,
    minSpacingTiles: 2,
    routeClearanceTiles: 2,
    maxDigDepthTiles: 10,
    maxExtractionSites: 3,
    placementAttempts: 14,
    maxSpurTiles: 9,
    maxCarveTiles: 3,
  },
};

/** 测试/预览用的缩小配置：同样的规则，更小的世界，跑得快 */
export const COMPACT_WORLDGEN_CONFIG: WorldgenConfig = {
  ...DEFAULT_WORLDGEN_CONFIG,
  chunkSizeTiles: 16,
  regionCellChunks: 6,
  transitionBandTiles: 16,
  corridorRadiusTiles: 2,
  secretCorridorRadiusTiles: 2,
  locations: {
    ...DEFAULT_WORLDGEN_CONFIG.locations,
    placementAttempts: 12,
    maxSpurTiles: 8,
  },
};

/** 合并 + 校验。非法配置尽早抛错，不要让错误在生成中途变成难查的地形 bug。 */
export function resolveConfig(partial?: Partial<WorldgenConfig>): WorldgenConfig {
  // locations 是嵌套对象：整体覆盖会把默认值抹掉，所以单独做一层合并
  const config: WorldgenConfig = {
    ...DEFAULT_WORLDGEN_CONFIG,
    ...partial,
    locations: { ...DEFAULT_WORLDGEN_CONFIG.locations, ...(partial?.locations ?? {}) },
  };
  const assertInt = (name: string, value: number, min: number) => {
    if (!Number.isInteger(value) || value < min) {
      throw new RangeError("配置项 " + name + " 必须是 >= " + min + " 的整数，当前为 " + value);
    }
  };
  assertInt("chunkSizeTiles", config.chunkSizeTiles, 4);
  assertInt("regionCellChunks", config.regionCellChunks, 2);
  assertInt("regionPaddingChunks", config.regionPaddingChunks, 0);
  assertInt("corridorRadiusTiles", config.corridorRadiusTiles, 1);
  assertInt("secretCorridorRadiusTiles", config.secretCorridorRadiusTiles, 1);
  assertInt("hiddenRegionCount", config.hiddenRegionCount, 0);
  assertInt("maxGridSize", config.maxGridSize, 2);
  if (config.regionCellChunks <= config.regionPaddingChunks * 2) {
    throw new RangeError("regionPaddingChunks 过大：区域矩形会被压成负数");
  }
  if (config.transitionBandTiles < 0) {
    throw new RangeError("transitionBandTiles 不能为负");
  }
  if (config.mainPathLength.min < 2 || config.mainPathLength.max < config.mainPathLength.min) {
    throw new RangeError("mainPathLength 区间非法");
  }
  assertInt("locations.minSpacingTiles", config.locations.minSpacingTiles, 0);
  assertInt("locations.routeClearanceTiles", config.locations.routeClearanceTiles, 0);
  assertInt("locations.maxDigDepthTiles", config.locations.maxDigDepthTiles, 0);
  assertInt("locations.maxExtractionSites", config.locations.maxExtractionSites, 0);
  assertInt("locations.placementAttempts", config.locations.placementAttempts, 1);
  assertInt("locations.maxSpurTiles", config.locations.maxSpurTiles, 1);
  assertInt("locations.maxCarveTiles", config.locations.maxCarveTiles, 0);
  return config;
}
