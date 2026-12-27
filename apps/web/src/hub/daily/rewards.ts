import { addWallet, grantResearch } from "@spellweft/progression-core";
import { researchPath } from "../components/workshop/researchPath";
import { RESEARCH_PROJECTS, STARTER_SPELL_IDS, researchProject, type HubProfile, type ResearchProject } from "../data/content";
import { unlockStudy } from "../growth/grants";
import { ordinal, type Slot } from "./tasks";

const SUPPLIES = { ore: 3, "mana-crystal": 1 };
const POINTS = 1;
const SUBSTITUTE = { "special-crystal": 1 };

export interface DailyReward {
  kind: "materials" | "research" | "spell" | "crystal";
  name: string;
  detail: string;
  spellId?: string;
}

function spell(project: ResearchProject, targeted = false): DailyReward {
  return {
    kind: "spell", name: project.name, spellId: project.spellId,
    detail: targeted ? "永久法术 · 目标路线" : "永久法术",
  };
}

function crystal(): DailyReward {
  return { kind: "crystal", name: "特殊结晶 × " + SUBSTITUTE["special-crystal"], detail: "法术已集齐 · 替代奖励" };
}

/** 同一盘面只走一次依赖图。领取时以当下的书签和永久法术库重算，避免预览后玩家又买下同一法术。 */
export function rewardPicker(profile: HubProfile) {
  const completed = new Set(profile.research.completed);
  const known = new Set<string>([...STARTER_SPELL_IDS, ...profile.meta.library.unlocked]);
  const eligible = RESEARCH_PROJECTS.filter(p => !known.has(p.spellId) && !completed.has(p.id)
    && p.requires.every(id => completed.has(id)));
  const next = researchPath(profile)?.next.project;
  const goal = next && eligible.find(p => p.id === next.id);

  return (slot: Slot, day: string, claimed = false, issued?: string): DailyReward => {
    if (slot === 0) return {
      kind: "materials", name: "矿石 × " + SUPPLIES.ore + " · 魔晶 × " + SUPPLIES["mana-crystal"], detail: "工坊材料",
    };
    if (slot === 1) return { kind: "research", name: "研究点 × " + POINTS, detail: "研习手札" };
    if (claimed) {
      if (issued === "crystal") return crystal();
      const project = issued && known.has(issued) && researchProject(issued);
      return project ? spell(project) : { kind: "spell", name: "永久法术", detail: "已收入法术库" };
    }
    if (goal) return spell(goal, true);
    if (!eligible.length) return crystal();
    return spell(eligible[ordinal(day) % eligible.length]);
  };
}

export function grantReward(profile: HubProfile, reward: DailyReward): HubProfile | undefined {
  const meta = profile.meta;
  if (reward.kind === "research") {
    return { ...profile, meta: { ...meta, library: grantResearch(meta.library, POINTS) } };
  }
  if (reward.kind === "spell") {
    const project = reward.spellId && researchProject(reward.spellId);
    if (!project) return;
    const next = unlockStudy(profile, project.id);
    if (next.meta.library.unlocked.includes(project.spellId) && next.research.completed.includes(project.id)) return next;
    return;
  }
  const wallet = addWallet(meta.resources.wallet, reward.kind === "crystal" ? SUBSTITUTE : SUPPLIES);
  return { ...profile, meta: { ...meta, resources: { ...meta.resources, wallet } } };
}
