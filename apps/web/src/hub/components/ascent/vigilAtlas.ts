import { hasteSeconds, VIGIL_SIGILS, type VigilGoal } from "../../../game/expedition/ascent";
import { eliteBiomes, eliteInfo } from "../../../game/expedition/elites";
import { areas } from "../../../game/expedition/layout";
import { CHARACTERS } from "../../data/content";
import type { Campaign } from "../../growth/campaign";
import { hasVigilGoal } from "../../growth/vigilRecord";

const requirements: Record<VigilGoal, string> = {
  first: "首次通关星冕远征",
  regions: "在星冕远征中点亮六域",
  heroes: "三位织者各通关一次星冕远征",
};

/** 只读已核验的累计战果。每次胜利点亮本次途经的三域，旧记录不做反推。 */
export function vigilAtlas(campaign: Campaign) {
  const record = campaign.vigil;
  const realms = eliteBiomes.map(id => ({
    id, name: areas[id], color: eliteInfo(id).color, wins: record?.regions[id] ?? 0,
  }));
  const travellers = CHARACTERS.map(hero => ({ hero, wins: record?.heroes[hero.id] ?? 0 }));
  const lit = realms.filter(site => site.wins).length;
  const woven = travellers.filter(item => item.wins).length;
  const totals: Record<VigilGoal, [number, number]> = {
    first: [record?.wins ? 1 : 0, 1],
    regions: [lit, realms.length],
    heroes: [woven, travellers.length],
  };
  const prizes = VIGIL_SIGILS.map(item => {
    const goal = item.vigilGoal;
    const [count, target] = totals[goal];
    return { ...item, condition: requirements[goal], count, target, owned: hasVigilGoal(campaign, goal) };
  });
  return { realms, travellers, lit, woven, prizes };
}

export function vigilTime(): string {
  const duration = hasteSeconds(true);
  return Math.floor(duration / 60) + " 分 " + duration % 60 + " 秒";
}
