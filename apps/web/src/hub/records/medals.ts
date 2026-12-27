import { spellView, type HubProfile } from "../data/content";
import { creaturePages } from "../data/codex";
import type { Career } from "./types";

export type RecordChapter = "overview" | "wands" | "spells" | "creatures";

export interface RecordMedal {
  id: string;
  title: string;
  icon: string;
  goal: string;
  unit: string;
  page: RecordChapter;
  subject?: string;
  steps: readonly number[];
  value: number;
  earned: number;
  target: number;
}

function highest<T>(items: T[], value: (item: T) => number): T | undefined {
  let leader: T | undefined;
  for (const item of items) {
    if (value(item) > (leader ? value(leader) : 0)) leader = item;
  }
  return leader;
}

/** 各阶是累计值的门槛。只从已落档的战绩推导，翻页和重读不会发奖或写入新的成就。 */
export function recordMedals(profile: HubProfile, career: Career): RecordMedal[] {
  // 旧档有些伤害只确认到同款法杖，不能当作某一把的战绩。
  const wand = highest(Object.values(career.wands).filter(item => item.id !== item.templateId), item => item.damage);
  const spell = highest(Object.values(career.spells).filter(item => spellView(item.id)), item => item.casts);
  const creature = highest(creaturePages(profile), item => item.kills);

  function medal(id: string, title: string, icon: string, goal: string, unit: string, value: number,
                 steps: readonly number[], page: RecordChapter = "overview", subject?: string): RecordMedal {
    const earned = steps.filter(min => value >= min).length;
    return { id, title, icon, goal, unit, value, steps, page, subject, earned, target: steps[earned] ?? steps[steps.length - 1] };
  }
  return [
    medal("time", "星夜兼程", "clock", "累计实战", "秒", career.seconds, [300, 3600, 36000, 180000]),
    medal("wand", "一杖破阵", "sword", "同一把法杖累计伤害", "点", wand?.damage ?? 0,
      [1000, 50000, 250000, 1000000], "wands", wand?.id),
    medal("obtain", "集卷成书", "spells", "冒险中获得法术", "次", career.obtained, [1, 10, 50, 250], "spells"),
    medal("evolve", "百炼成章", "skills", "选择法术进阶", "次", career.evolutions, [1, 10, 50, 200], "spells"),
    medal("spell", "千回咏唱", "arcane", "使用同一张法术", "次", spell?.casts ?? 0,
      [25, 500, 2500, 10000], "spells", spell?.id),
    medal("species", "熟识劲敌", "codex", "击败同一种生灵", "次", creature?.kills ?? 0,
      [10, 100, 1000, 5000], "creatures", creature?.id),
    medal("kills", "群敌尽退", "skull", "累计击杀", "名", profile.stats.totalKills, [100, 1000, 10000, 100000], "creatures"),
    medal("critical", "锋芒乍现", "bolt", "累计暴击", "次", career.criticals, [10, 100, 1000, 10000]),
    medal("xp", "拾光成河", "gem", "累计获得经验", "点", career.xp, [100, 1000, 10000, 100000]),
  ];
}

export function medalTally(medals: readonly RecordMedal[]) {
  return medals.reduce((sum, item) => ({
    earned: sum.earned + item.earned, total: sum.total + item.steps.length,
  }), { earned: 0, total: 0 });
}

/** 距离下一阶最近的成就优先，已满阶的项目不会冒充下一个目标。 */
export function nextMedal(medals: RecordMedal[]) {
  return medals.filter(item => item.earned < item.steps.length)
    .sort((a, b) => b.value / b.target - a.value / a.target).at(0);
}
