import { ALL_SIGILS, MAX_TIER, OATHS, TIERS, type AscentChoice, type OathId } from "../../../game/expedition/ascent";
import { CHARACTERS, formatSeconds, type HubProfile, type QuestView } from "../../data/content";
import { campaignOf, unlockedTier, type Campaign } from "../../growth/campaign";
import { vigilAtlas } from "./vigilAtlas";

export const lastTier = MAX_TIER;
export const oathArt = { runes: "rune-slab", risk: "rune-chest", haste: "hourglass" } as const;

export function oathName(id: OathId | null): string {
  return OATHS.find(item => item.id === id)?.name ?? "不立誓";
}

export function choiceLabel(choice: AscentChoice): string {
  const sigil = ALL_SIGILS.find(item => item.id === choice.sigil);
  return [TIERS[choice.tier].name, choice.vigil && "星冕远征", choice.dual && "双猎", choice.oath && oathName(choice.oath), sigil?.name].filter(Boolean).join(" · ");
}

export function tierRecord(campaign: Campaign, tier: number): string {
  const wins = campaign.clears[tier];
  const best = campaign.bestSeconds[tier];
  if (!wins) return "尚未通关";
  return wins + " 胜" + (best > 0 ? " · 最快 " + formatSeconds(best) : "");
}

// 纹章是档案统计的视图。旧记录不会补造角色胜场、誓约或用时。
export function honours(campaign: Campaign) {
  return [
    {
      id: "tiers", title: "碎蚀之星", description: "逐阶通关星蚀",
      progress: TIERS.filter(item => item.tier && campaign.clears[item.tier] > 0).length, target: lastTier,
    },
    {
      id: "oaths", title: "守誓之印", description: "完成每一种誓约",
      progress: OATHS.filter(oath => campaign.oaths[oath.id] > 0).length, target: OATHS.length,
    },
    {
      id: "heroes", title: "三星同辉", description: "用每位织者通关 " + TIERS[lastTier].name,
      progress: CHARACTERS.filter(hero => campaign.heroes[hero.id]?.[lastTier] > 0).length, target: CHARACTERS.length,
    },
  ] as const;
}

/** 大厅只推一步，玩家仍可照常从普通远征出发。 */
export function challengeGoal(profile: HubProfile): QuestView | undefined {
  const open = unlockedTier(profile);
  if (!open) return;
  const campaign = campaignOf(profile);
  const link = "/adventure/prepare";
  if (campaign.highest < lastTier) return {
    id: "ascent.tier", title: "挑战 " + TIERS[open].name,
    description: "在出发准备中打开「星蚀与誓约」，选择新阶位。",
    progress: campaign.highest, target: lastTier, unit: " 阶", link,
  };
  const [, oaths, heroes] = honours(campaign);
  const oath = OATHS.find(item => !campaign.oaths[item.id]);
  if (oath) return {
    id: "ascent.oath", title: "立誓 · " + oath.name, description: oath.detail,
    progress: oaths.progress, target: oaths.target, unit: " 誓", link,
  };
  const hero = CHARACTERS.find(item => !campaign.heroes[item.id]?.[lastTier]);
  if (hero) return {
    id: "ascent.hero", title: "三星同辉", description: "让" + hero.name + "也通关 " + TIERS[lastTier].name + "。",
    progress: heroes.progress, target: heroes.target, unit: " 人", link: "/characters",
  };
  const next = vigilAtlas(campaign).prizes.find(item => !item.owned);
  if (next) return {
    id: "ascent.vigil." + next.vigilGoal, title: "星冕远征 · " + next.name,
    description: next.condition + "，解锁出发星印「" + next.name + "」。",
    progress: next.count, target: next.target, unit: next.vigilGoal === "heroes" ? " 人" : next.vigilGoal === "regions" ? " 域" : " 胜",
    link: "/journal/achievements",
  };
  return {
    id: "ascent.record", title: "星蚀荣誉", description: TIERS[lastTier].name + " · " + tierRecord(campaign, lastTier) + "，查看各阶战绩。",
    progress: lastTier, target: lastTier, unit: " 阶", link: "/journal/achievements",
  };
}
