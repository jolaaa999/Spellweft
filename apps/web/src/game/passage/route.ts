import type { ExpeditionBiome } from "../expedition/types";

export interface Crossing {
  area: ExpeditionBiome;
  rank: number;
  from?: ExpeditionBiome;
  dual?: boolean;
  unveiling?: boolean;
}

// 过门和首次建立地图使用渲染时钟，不占用战斗时间、誓约或技能冷却。
export const FOLD_MS = 215;
const FIRST_LOOK_MS = 920;
const OPEN_MS = 275;
const MAX_WAIT = 6500;

/** 存档接管前的世界只供初始化，不能把即将销毁的网格提交给异步编译队列。
 * 艺术资源可以降级，超时后仍允许显示基础场景。读档不能按超时降级为另一局。
 */
export function waitingForWorld(loadingRun: boolean, loadingArt: boolean, elapsed: number): boolean {
  return loadingRun || (loadingArt && elapsed < MAX_WAIT);
}

export interface CurtainFrame {
  transit: boolean;
  pending: boolean;
  magicReady: boolean;
  readyFrames: number;
  waiting: number;
  openingFor?: number;
  reduced: boolean;
}

export function curtainStep(c: CurtainFrame): "hold" | "reveal" | "done" {
  if (c.pending || !c.magicReady || (c.readyFrames < 2 && c.waiting <= MAX_WAIT)) return "hold";
  if (!c.transit) return "done";
  if (c.waiting < (c.reduced ? 540 : FIRST_LOOK_MS)) return "hold";
  if (c.reduced || (c.openingFor !== undefined && c.openingFor >= OPEN_MS)) return "done";
  return c.openingFor === undefined ? "reveal" : "hold";
}

export function canCross(frames: number, elapsed: number, reduced: boolean) {
  return frames >= 3 && (reduced || elapsed >= FOLD_MS);
}
