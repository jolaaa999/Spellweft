import type { CombatState } from "@spellweft/combat-core";
import type { EclipseTier } from "../ascent";
import type { ExpeditionBiome, ExpeditionPoint } from "../types";
import { PATTERNS, project } from "./patterns";

export interface Pulse extends ExpeditionPoint {
  tier: Exclude<EclipseTier, 0>;
  biome: ExpeditionBiome;
  rank: 1 | 2 | 3;
  beat: 1 | 2;
  /** 第二拍开始时截向直行路线。只决定提示，判伤依然使用锁定的 x、z、turn。 */
  intercept?: true;
  turn: number;
  phase: "warning" | "hit" | "evaded" | "blocked" | "broken";
  remaining: number;
}

export interface EclipseState {
  version: 1;
  /** 仅保留交替用的八拍序号，经过再多轮也不增长。 */
  cycle: number;
  delay: number;
  pulse: Pulse | null;
}

export const AFTER = .5;
export const REST = [0, 18, 15, 13, 11, 10, 8.5] as const;

export function newEclipse(): EclipseState {
  return { version: 1, cycle: 0, delay: 8.5, pulse: null };
}

export function chained(cycle: number, tier: EclipseTier) {
  return tier === 6 || (tier === 5 && cycle % 2 === 0);
}

export function pattern(cycle: number, p: Pulse) {
  const other = p.tier >= 3 && (cycle + p.beat) % 2 === 0;
  return PATTERNS[p.biome][other ? 1 : 0];
}

export function windup(cycle: number, p: Pulse) {
  return pattern(cycle, p).windup + (3 - p.tier) * .055 - (p.beat === 2 ? .16 : 0);
}

const invalid = (): never => { throw Error("星蚀地貌预警与当前远征不符"); };
const index = (value: number, limit: number) => Number.isInteger(value) && value >= 0 && value < limit;
const phases = new Set<Pulse["phase"]>(["warning", "hit", "evaded", "blocked", "broken"]);

/** 快照只记录落点、方位和阶段，不能从存档注入范围、伤害或追加段数。 */
export function readEclipse(raw: unknown, s: CombatState, tier: EclipseTier): EclipseState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !index(tier, 7) || !tier) return invalid();
  const { version, cycle, delay, pulse: p } = raw as EclipseState;
  if (version !== 1 || !index(cycle, 8) || !Number.isFinite(delay) || delay < 0 || delay > REST[tier] + 2)
    return invalid();
  if (p === null) return { version, cycle, delay, pulse: null };
  if (delay !== 0 || !p || typeof p !== "object" || Array.isArray(p) || p.tier !== tier ||
      typeof p.biome !== "string" || !Object.hasOwn(PATTERNS, p.biome) ||
      !index(p.rank, 4) || !p.rank || !index(p.turn, 16) ||
      (p.beat !== 1 && p.beat !== 2) || !phases.has(p.phase) ||
      (p.intercept !== undefined && (p.intercept !== true || p.beat !== 2)) ||
      (p.beat === 2 && !chained(cycle, tier)) ||
      (p.phase === "broken" && (p.beat !== 1 || !chained(cycle, tier))) ||
      !Number.isFinite(p.remaining) || p.remaining <= 0 ||
      p.remaining > (p.phase === "warning" ? windup(cycle, p) : AFTER)) return invalid();
  const inside = (v: number) => Number.isFinite(v) && Math.abs(v) <= s.arenaHalfSize;
  const { x, z, rank, biome, turn, beat, phase, remaining } = p;
  if (!inside(x) || !inside(z)) return invalid();
  const { seal } = project(p, turn, pattern(cycle, p));
  if (!inside(seal.x) || !inside(seal.z)) return invalid();
  return { version, cycle, delay, pulse: { x, z, tier, rank, biome, turn, beat, phase, remaining,
    ...(p.intercept && { intercept: true }) } };
}

/** 仅在玩家真正接管读档画面时提供反应时间。校验快照、普通暂停都不改变倒计时。 */
export function resumeEclipse(record: EclipseState | undefined): void {
  const p = record?.pulse;
  if (p?.phase === "warning") p.remaining = Math.max(p.remaining, 1);
}
