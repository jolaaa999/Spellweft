import type { ExpeditionBiome } from "../expedition/types";

export interface FinalePoint { x: number; z: number }

/** 一次终幕的只读投影，与正常战斗时钟和发奖无关。 */
export interface FinaleFrame {
  kind: "victory" | "gameover";
  /** 胜利时为守卫，阵亡时为玩家的最终位置。 */
  origin: FinalePoint;
  hero: FinalePoint;
  route: readonly ExpeditionBiome[];
  progress: number;
  /** 进入本次演出以来的秒数，范围 0 到 duration。 */
  time: number;
  duration: number;
  reduced: boolean;
  seed: number;
}
