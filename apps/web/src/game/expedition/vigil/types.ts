import type { ExpeditionBiome, ExpeditionPoint } from "../types";

export type Station = 1 | 2 | 3;
export const VIGIL_RADIUS = 4.5;
export const VIGIL_BEATS = 3;
export const MAX_VIGIL_OMENS = 6;
/** 三次脉冲各需在阵内累计 5、6、7 秒（依站次）。 */
export const beatSeconds = (rank: Station) => 4 + rank;

export function requiredVigilSeconds(beats: number): number {
  let seconds = 0;
  for (const rank of [1, 2, 3] as const) {
    seconds += beatSeconds(rank) * Math.max(0, Math.min(VIGIL_BEATS, beats));
    beats -= VIGIL_BEATS;
  }
  return seconds;
}

/** 由规则层给出的实际世界坐标。渲染层不再推算伤害位置。 */
export type Omen =
  | { kind: "disc"; x: number; z: number; radius: number }
  | { kind: "ring"; x: number; z: number; inner: number; outer: number }
  | { kind: "bar"; x: number; z: number; yaw: number; length: number; width: number };

export interface VigilFrame extends ExpeditionPoint {
  biome: ExpeditionBiome;
  rank: Station;
  radius: number;
  inside: boolean;
  /** 已完成的拍数 0 至 3。 */
  beats: number;
  /** 当前拍蓄积的比例 0 至 1，完成后为 1。 */
  progress: number;
  /** 下一次蓄满所需的阵内秒数。 */
  remaining: number;
  /** 攻击预告。没有危险时为空数组。bar 的 yaw 从 +x 朝 +z，length 与 width 是完整边长。 */
  omens: Omen[];
  /** 已开始预警的秒数比例 0 至 1。独立于蓄积，不因玩家离阵中止。 */
  warning: number;
  /** 最近一次脉冲。 */
  result?: "hit" | "evaded" | "blocked";
  /** 反馈的剩余比例 1 到 0。 */
  flash: number;
  /** 本次危机名和玩家行动提示。 */
  name: string;
  hint: string;
}
