import type { ExpeditionBiome, ExpeditionSite } from "../types";
import { holdTicks, RULES } from "./rules";

interface SiteState {
  id: string;
  biome: ExpeditionBiome;
  done: boolean;
}

export interface TrialState extends SiteState {
  kind: "trial";
  choosing: false;
  started: boolean;
  /** 已完成步数。 */
  step: number;
  /** 0 在盘外，1～3 为脚下占用盘。判错重置进度时仍保留占用，避免连续受罚。 */
  pad: number;
  /** 本步已连续驻足的模拟步数。 */
  held: number;
}

export interface CacheState extends SiteState {
  kind: "cache";
  choosing: boolean;
  choice: "safe" | "risk" | null;
  /** 冒险预警剩余的模拟步数。 */
  remaining: number;
}

export type MechanismState = TrialState | CacheState;

export function newMechanism({ id, biome, kind }: ExpeditionSite): MechanismState {
  if (kind === "trial") return { id, biome, kind, done: false, choosing: false, started: false, step: 0, pad: 0, held: 0 };
  if (kind === "cache") return { id, biome, kind, done: false, choosing: false, choice: null, remaining: 0 };
  throw new Error("此站点没有踏盘或宝箱");
}

function counter(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
}

/** 只接受可达状态。不能把坏档当成新机关，否则已发出的奖励可以再领。 */
export function restoreMechanism(site: ExpeditionSite, raw: unknown): MechanismState {
  const invalid = new Error("远征机关进度异常：" + site.id);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid;
  const row = raw as Partial<MechanismState>;
  if (row.id !== site.id || row.biome !== site.biome || row.kind !== site.kind ||
      typeof row.done !== "boolean" || typeof row.choosing !== "boolean") throw invalid;
  const { id, biome } = site;
  const { done, choosing } = row;
  const { route, blast } = RULES[biome];
  if (row.kind === "cache") {
    const { choice, remaining } = row;
    if (!counter(remaining, blast.ticks)) throw invalid;
    if (choice === null) {
      if (done || remaining) throw invalid;
    } else if (choice === "safe" || choice === "risk") {
      if (choosing || done !== (remaining === 0) || (choice === "safe" && !done)) throw invalid;
    } else throw invalid;
    return { id, biome, kind: "cache", done, choosing, choice, remaining };
  }
  if (row.kind !== "trial" || choosing) throw invalid;
  const { started, step, pad, held } = row;
  if (typeof started !== "boolean" || !counter(step, route.length) || !counter(pad, 3) ||
      !counter(held, holdTicks(biome, step)) || done !== (step === route.length)) throw invalid;
  if (!started || done) {
    if ((!started && step !== 0) || pad || held) throw invalid;
  } else if (held > 0) {
    if (pad !== route[step] || held >= holdTicks(biome, step)) throw invalid;
  } else if (pad && step && pad !== route[step - 1]) throw invalid;
  return { id, biome, kind: "trial", done, choosing: false, started, step, pad, held };
}
