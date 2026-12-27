import { type ResearchCheck, researchCheck } from "../../adapters/progressionAdapter";
import {
  manaLabel, RESEARCH_PROJECTS, RESOURCE_META, SPELL_KIND_NAMES, spellView,
  type HubProfile, type ResearchProject,
} from "../../data/content";

export const stations = [
  { mode: "index", label: "工坊", title: "魔法工坊", path: "/workshop",
    description: "带回遗迹中的材料，解析新织式，扩充下一次出发的选择。" },
  { mode: "research", label: "研究台", title: "研究台", path: "/workshop/research",
    description: "消耗材料与研究点，永久解锁一张织式。" },
  { mode: "spells", label: "永久法术", title: "永久法术库", path: "/workshop/spells",
    description: "查阅全部织式。永久解锁的法术可以带入冒险。" },
  { mode: "relics", label: "遗物", title: "遗物工坊", path: "/workshop/relics",
    description: "收集精英战果，锻造与升阶六域遗物。一次佩戴一件。" },
  { mode: "storage", label: "仓库", title: "仓库与材料", path: "/workshop/storage",
    description: "清点药剂与材料，消耗矿石可扩建仓库。" },
  { mode: "facilities", label: "设施", title: "工坊设施", path: "/workshop/facilities",
    description: "查看研究进度、扩建仓库，或前往编杖台装配法杖。" },
] as const;
export type Station = typeof stations[number]["mode"];

export const researchFilters = {
  all: "全部", available: "可研究", done: "已完成", locked: "未满足前置", short: "资源不足",
} as const;

export function researchState(check: ResearchCheck): Exclude<keyof typeof researchFilters, "all"> {
  if (check.completed) return "done";
  if (!check.prereqMet) return "locked";
  return check.affordable ? "available" : "short";
}

export function researchRows(profile: HubProfile) {
  return RESEARCH_PROJECTS.map(project => {
    const check = researchCheck(profile, project);
    return { project, check, state: researchState(check) };
  });
}

export function shortage(check: ResearchCheck) {
  const missing = check.missingResources;
  if (!missing.includes("research-points")) return "材料不足";
  return missing.length === 1 ? "研究点不足" : "材料与研究点不足";
}

export function researchEffect(project: ResearchProject): string {
  const spell = spellView(project.spellId);
  if (!spell) return project.description;
  const details = [manaLabel(spell.manaCost)];
  if (spell.damage !== null) details.push("伤害 " + spell.damage);
  if (spell.explosion) details.push("爆炸伤害 " + spell.explosion.damage);
  if (spell.speed !== null) details.push("速度 " + spell.speed);
  if (spell.damage === null) details.push(SPELL_KIND_NAMES[spell.kind]);
  return details.join(" · ");
}

export function costEntries(profile: HubProfile, project: ResearchProject) {
  const wallet = profile.meta.resources.wallet;
  const costs = Object.entries(project.cost.resources).map(([id, need]) => {
    const key = id as keyof typeof wallet;
    const have = wallet[key] ?? 0;
    const { icon, name } = RESOURCE_META[key];
    return { id, name, icon, need: need ?? 0, have };
  });
  costs.push({
    id: "research-points", name: "研究点", icon: "research",
    have: profile.meta.library.researchPoints, need: project.cost.researchPoints,
  });
  return costs;
}
