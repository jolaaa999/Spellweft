/**
 * 适配层与校验层共用的常量。
 *
 * 单独成文件是为了避免 `adapter.ts` 与 `reachability.ts` 互相 import 造成循环：
 * 两者都要用「玩家在地形上的足迹」这一个数。
 */
import { PLAYER_DEFAULTS, terrainFootprint } from "@spellweft/combat-core";

/**
 * 玩家在地形上的实际足迹（世界单位）= min(战斗半径 0.55, 0.48)。
 *
 * 为什么不是直接用战斗半径：地形是格子碰撞，1 格宽的通路只有 0.48 的半径能过。
 * 出生点校验、可达性校验、combat-core 的移动解算必须用同一个数，
 * 否则会出现「校验说能站，实际走不动」。
 */
export const PLAYER_TERRAIN_FOOTPRINT: number = terrainFootprint(PLAYER_DEFAULTS.radius);
