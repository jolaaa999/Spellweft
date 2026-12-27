import type { EclipseTier } from "./ascent";

/** 四阶起只为高频的击杀续航设置冷却，不削减原有单次效果。 */
export function killInterval(tier: EclipseTier, gift: string): number {
  if (tier < 4) return 0;
  if (gift === "gift.hero.ward") return 2 + (tier - 4) * .5;
  if (gift === "gift.talent.harvest") return 1 + (tier - 4) * .5;
  return 0;
}

export function enduranceNote(tier: EclipseTier): string {
  if (tier < 4) return "";
  return "星幕无敌间隔 " + killInterval(tier, "gift.hero.ward") +
    " 秒，拾光治疗间隔 " + killInterval(tier, "gift.talent.harvest") + " 秒。";
}

export function enduranceDescription(tier: EclipseTier, gift: string, standard: string) {
  const interval = killInterval(tier, gift);
  if (!interval) return standard;
  return gift === "gift.hero.ward" ?
    "每 8 次击败重置冲刺，护体就绪时无敌 1.2 秒。无敌间隔 " + interval + " 秒。" :
    "每 6 次击败吸回全场经验，治疗就绪时恢复 6 生命。治疗间隔 " + interval + " 秒。";
}
