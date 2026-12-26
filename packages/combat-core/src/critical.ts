import type { CombatState } from "./types";

/** 一次攻击的暴击与战斗抽样互不干扰。伤害仍只在原有命中处结算。 */
export const CRITICAL_DEFAULTS = {
  chance: .15, multiplier: 2, enemyChance: .08, enemyMultiplier: 1.5,
} as const;
export interface CriticalStats {
  /** 实际暴击伤害段。飞弹直击和爆心各自造成伤害，共用一个目标判定。 */
  outgoing: number;
  incoming: number;
  peak: number;
}
export interface CriticalBonus {
  chance: number;
  multiplier: number;
  areas: boolean;
}
type CriticalSource = { read: () => CriticalBonus; dash?: () => void };
const modifiers = new WeakMap<CombatState, CriticalSource>();
export function registerCriticalBonus(s: CombatState, read: () => CriticalBonus, dash?: () => void) {
  if (s.critical) modifiers.set(s, {read,dash});
}
/** 只在移动段确认冲刺成功时调用，本步稍后的命中也能读取这次加持。 */
export function beginCriticalDash(s: CombatState) {
  modifiers.get(s)?.dash?.();
}
const empty: CriticalBonus = { chance:0, multiplier:0, areas:false };
export function criticalProfile(s: CombatState) {
  const b=modifiers.get(s)?.read() ?? empty;
  return {
    chance:Math.min(1,Math.max(0,CRITICAL_DEFAULTS.chance+(Number.isFinite(b.chance)?b.chance:0))),
    multiplier:Math.min(3,Math.max(1,CRITICAL_DEFAULTS.multiplier+(Number.isFinite(b.multiplier)?b.multiplier:0))),
    areas:b.areas,
    enemyChance:CRITICAL_DEFAULTS.enemyChance,
    enemyMultiplier:CRITICAL_DEFAULTS.enemyMultiplier,
  };
}

/** 固定种子与实体编号直接采样，不读取或推进选牌、掉落、刷怪与法杖的随机游标。 */
function fraction(seed:number, a:number, b:number, channel:number) {
  let h=(seed ^ Math.imul(a,0x9e3779b1) ^ Math.imul(b,0x85ebca77) ^ channel) >>> 0;
  h=Math.imul(h ^ (h>>>16),0x7feb352d);
  h=Math.imul(h ^ (h>>>15),0x846ca68b);
  return ((h ^ (h>>>16))>>>0)/4294967296;
}

/** 敌方在一次前摇开始时确定。该招的全部弹道、冲刺与近战共享同一标记。 */
export function enemyCriticalAt(seed:number, id:number, sequence:number) {
  return fraction(seed,id,sequence,0x12881ab3)<CRITICAL_DEFAULTS.enemyChance;
}

/** 持续场和地表按真实生效的模拟步判定，母弹的伤害及后续基础数值不变。 */
export function playerCriticalFactor(s: CombatState, sourceId:number, enemyId:number, base:number, area=false) {
  const stats=s.critical;
  if (!stats || !(base>0)) return 1;
  const profile=criticalProfile(s);
  if (area && !profile.areas) return 1;
  const channel=area ? Math.imul(s.run.tick,0x27d4eb2d)^0x88a3222f : 0x541f3ae7;
  if (fraction(s.run.seed,sourceId,enemyId,channel)>=profile.chance || profile.multiplier<=1) return 1;
  stats.outgoing++;
  stats.peak=Math.max(stats.peak,base*profile.multiplier);
  return profile.multiplier;
}
