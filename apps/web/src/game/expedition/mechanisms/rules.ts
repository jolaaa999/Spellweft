import type { ExpeditionBiome, ExpeditionPoint, ExpeditionSite } from "../types";

export const MECHANISM_REACH = 2.3;
export const PAD_RADIUS = 1;
export const STEPS_PER_SECOND = 60;

type Offset = readonly [number, number];
interface Rule {
  /** 格心偏移，按首访次序编号。W 对应 +z。 */
  pads: readonly [Offset, Offset, Offset];
  route: readonly (1 | 2 | 3)[];
  /** 第几步需要站稳，离盘只重计这一次驻足。 */
  hold?: { step: number; ticks: number };
  blast: { ticks: number; radius: number };
}

// 任意两盘间直走都不穿过第三盘。G 的范围至多碰到首盘，唤醒时不会误罚。
export const RULES: Record<ExpeditionBiome, Rule> = {
  forest: {
    pads: [[0, 3], [3, -2], [-3, -2]],
    route: [1, 2, 3],
    blast: { ticks: 132, radius: 3.5 },
  },
  mine: {
    pads: [[3, 0], [-2, 3], [-2, -3]],
    route: [1, 2, 3], hold: { step: 2, ticks: 36 },
    blast: { ticks: 120, radius: 4 },
  },
  fungal: {
    pads: [[0, -3], [-3, 2], [3, 2]],
    route: [1, 2, 3, 2],
    blast: { ticks: 114, radius: 3.8 },
  },
  ice: {
    pads: [[-3, 0], [2, -3], [2, 3]],
    route: [1, 2, 3, 2, 1],
    blast: { ticks: 108, radius: 4.2 },
  },
  ruins: {
    pads: [[-3, -2], [3, -2], [2, 3]],
    route: [1, 2, 3, 1], hold: { step: 4, ticks: 48 },
    blast: { ticks: 102, radius: 4 },
  },
  abyss: {
    pads: [[3, 2], [-3, 2], [-2, -3]],
    route: [1, 2, 3, 1, 3, 2], hold: { step: 3, ticks: 30 },
    blast: { ticks: 90, radius: 4.5 },
  },
};

export function trialPlan(site: ExpeditionSite): ExpeditionPoint[] {
  return RULES[site.biome].pads.map(([x, z]) => ({ x: site.x + x, z: site.z + z }));
}

export function holdTicks(biome: ExpeditionBiome, completed: number): number {
  const hold = RULES[biome].hold;
  return hold?.step === completed + 1 ? hold.ticks : 0;
}
