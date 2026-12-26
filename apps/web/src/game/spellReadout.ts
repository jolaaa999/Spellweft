import type { ProjectileWeave, SpellMedium, TriggerCondition } from "@spellweft/spell-core";

export const MEDIUM_NAMES: Record<SpellMedium, string> = {
  water: "清水", oil: "灯油", venom: "毒液", resin: "树脂",
};

const MOTION_NAMES = {
  wave: "波动", helix: "螺旋", return: "折返", orbit: "环绕",
  accelerate: "加速", mine: "留置", beam: "瞬发光束",
} as const;
const FIELD_NAMES = {
  burn: "燃烧", frost: "减速霜场", venom: "毒雾", storm: "雷场", gravity: "引力聚怪", mend: "治疗",
} as const;

export function manaLabel(amount: number): string {
  return amount < 0 ? "回蓝 " + -amount : amount + " 法力";
}

/** 编杖台和暂停页共享。以展开后的实际时间为准，包含修正后的寿命上限。 */
export function triggerLabel(conditions: readonly TriggerCondition[]): string {
  const instant = conditions.some(c => c.kind === "hit");
  const parts = conditions.flatMap(c => {
    if (c.kind === "timer") return [c.atSeconds === undefined ? "计时结束" : Number(c.atSeconds.toFixed(3)) + " 秒后"];
    if (c.kind === "expire") return ["载体消散时"];
    return [];
  });
  if (instant || !parts.length) parts.push("命中敌人或地形时");
  return parts.join("或");
}

export function weaveNotes(weave?: ProjectileWeave): string[] {
  const notes: string[] = [];
  if (weave) {
    if (weave.motion) notes.push(MOTION_NAMES[weave.motion]);
    if (weave.pierce) notes.push("额外穿透 " + weave.pierce + " 个目标");
    if (weave.bounces) notes.push("反弹 " + weave.bounces + " 次");
    if (weave.split) notes.push("分裂 " + weave.split + " 枚");
    if (weave.chain) notes.push("连锁 " + weave.chain + " 跳");
    if (weave.field) notes.push("落点留下" + FIELD_NAMES[weave.field] + "区域");
    if (weave.medium) notes.push("落点铺开" + MEDIUM_NAMES[weave.medium]);
    if (weave.dig) notes.push("挖掘半径 " + weave.dig);
    if (weave.leech) notes.push("吸血 " + Math.round(100 * weave.leech) + "%");
    if (weave.push) notes.push("推力 +" + weave.push);
  }
  return notes;
}
