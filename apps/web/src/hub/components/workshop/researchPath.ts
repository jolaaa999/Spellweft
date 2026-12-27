import { researchCheck, type ResearchCheck } from "../../adapters/progressionAdapter";
import { RESEARCH_PROJECTS, type HubProfile, type ResearchProject } from "../../data/content";
import { costEntries } from "./workshop";

/** 前置都是必修。只沿未完成的依赖回溯，共用前置只列、只计一次。 */
export function researchPath(
  profile: HubProfile,
  targetId = profile.research.target,
  projects: readonly ResearchProject[] = RESEARCH_PROJECTS,
) {
  if (!targetId) return null;
  const byId = new Map(projects.map(project => [project.id, project]));
  const goal = byId.get(targetId);
  if (!goal) return null;

  const steps: ResearchCheck[] = [];
  const visiting = new Set<string>();
  const included = new Set<string>();
  function visit(id: string): boolean {
    if (included.has(id)) return true;
    const project = byId.get(id);
    if (!project || visiting.has(id)) return false;
    const check = researchCheck(profile, project);
    if (check.completed) return true;
    visiting.add(id);
    if (!check.missingPrereqs.every(visit)) return false;
    visiting.delete(id);
    included.add(id);
    steps.push(check);
    return true;
  }
  if (!visit(goal.id) || !steps.length) return null;

  // 并列分支中优先带玩家去已备齐材料的起点，其余保持前置顺序。
  const ready = steps.findIndex(step => step.prereqMet && step.affordable);
  if (ready > 0) steps.unshift(...steps.splice(ready, 1));
  const totals = new Map<string, ReturnType<typeof costEntries>[number]>();
  for (const { project } of steps) {
    for (const cost of costEntries(profile, project)) {
      const previous = totals.get(cost.id);
      if (previous) previous.need += cost.need;
      else totals.set(cost.id, cost);
    }
  }
  const costs = Array.from(totals.values(), cost => ({
    ...cost, missing: Math.max(0, cost.need - cost.have),
  }));
  return { goal, steps, next: steps[0], costs };
}

/** 以法术库的永久收藏为准，搜索和筛选不缩小总数。 */
export function researchCollection(known: ReadonlySet<string>) {
  const tiers = new Map<number, { tier: number; owned: number; total: number; example?: ResearchProject }>();
  let owned = 0;
  for (const project of RESEARCH_PROJECTS) {
    const { tier } = project;
    const row = tiers.get(tier) ?? { tier, owned: 0, total: 0, example: undefined };
    row.total++;
    if (known.has(project.spellId)) {
      row.owned++;
      owned++;
    } else {
      row.example ??= project;
    }
    tiers.set(tier, row);
  }
  return { owned, total: RESEARCH_PROJECTS.length, tiers: [...tiers.values()].sort((a, b) => a.tier - b.tier) };
}
