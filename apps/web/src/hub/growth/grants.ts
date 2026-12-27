import { unlockSpell } from "@spellweft/progression-core";
import { RESEARCH_PROJECTS, type HubProfile } from "../data/content";

/** 工坊和任务共用同一条永久准入路径。扣费与核销领取凭据留给调用方。 */
export function unlockStudy(profile: HubProfile, projectId: string): HubProfile {
  const project = RESEARCH_PROJECTS.find(p => p.id === projectId);
  if (!project || profile.research.completed.includes(projectId) ||
      !project.requires.every(id => profile.research.completed.includes(id))) return profile;
  const result = unlockSpell(profile.meta.library, project.spellId, 0);
  if (!result.ok) return profile;
  const research = { ...profile.research, completed: [...profile.research.completed, projectId] };
  if (research.target === projectId) delete research.target;
  return { ...profile, research, meta: { ...profile.meta, library: result.library } };
}
