import { availableTalentPoints } from "@spellweft/progression-core";
import { characterAvailablePoints, totalTalentRanks, TOTAL_TALENT_RANKS } from "../adapters/progressionAdapter";
import { characterById, SPELL_VIEWS, type HubProfile } from "../data/content";
import type { RestorableSave, SaveStatus, SessionView } from "../state/hubStore";
import { characterSkillsPath } from "../state/navigation";

/** 大厅进度使用天赋、技能页面相同的点数和目录。升一级消耗的点数不总是 1。 */
export function growthRows(profile: HubProfile) {
  const character = characterById(profile.selectedCharacterId);
  const { talents, characters, library } = profile.meta;
  const skills = characters[character.id];
  return [
    {
      label: "全局天赋", icon: "talents", path: "/talents", level: "Lv." + talents.level,
      points: availableTalentPoints(talents) + " 点",
      current: totalTalentRanks(profile), total: TOTAL_TALENT_RANKS,
    },
    {
      label: character.name, icon: "skills", path: characterSkillsPath(character.id),
      level: "Lv." + (skills?.level ?? 1), points: characterAvailablePoints(profile) + " 点",
      current: skills?.unlocked.length ?? 0, total: character.tree.nodes.length,
    },
    {
      label: "永久法术库", icon: "spells", path: "/workshop/spells",
      level: library.unlocked.length + "/" + SPELL_VIEWS.length, points: library.researchPoints + " 研究点",
      current: library.unlocked.length, total: SPELL_VIEWS.length,
    },
  ];
}

/** 新索引的结构化字段优先，旧版存档摘要仍可显示续玩时间。 */
export function savedTick(save: Pick<RestorableSave, "info" | "tick">): number | undefined {
  const tick = save.tick ?? Number(/\bTick\s+(\d+)(?=\s|·|$)/.exec(save.info)?.[1]);
  return Number.isSafeInteger(tick) && tick >= 0 ? tick : undefined;
}

export const saveStateLabel = {
  idle: "尚未保存",
  saving: "保存中",
  saved: "已自动保存",
  error: "保存失败",
} satisfies Record<SaveStatus["state"], string>;

/** at 也记录写入请求和失败时刻，只有 saved 可以当作保存时间。 */
export function saveTimeLabel(status: SaveStatus) {
  if (status.state !== "saved") return saveStateLabel[status.state];
  return status.at ? new Date(status.at).toLocaleTimeString("zh-CN") : "已保存";
}

/** 进行中的会话优先。已结算的会话尚未退出时，旧索引不能让它再次可用。 */
export function hallContinuation(
  session: Pick<SessionView, "active" | "finalized">,
  save: Pick<RestorableSave, "available" | "state">,
): "suspended" | "saved" | "none" {
  if (session.active) return session.finalized ? "none" : "suspended";
  return save.available && save.state === "valid" ? "saved" : "none";
}

// 手札用小幅藏品插画，沿用项目内已打包的独立素材，不为大厅加载战场图集。
const regionSamples = new Map([
  ["forest", "ancient-tree"],
  ["mine", "crystal-cart"],
  ["fungal", "magic-flower"],
  ["ice", "crystal-blue"],
  ["ruins", "ruins-pillar"],
  ["abyss", "crystal-violet"],
]);

export function regionSample(biome: string) {
  return "/assets/art/library/props/forest/" + (regionSamples.get(biome) ?? "mossy-rock") + ".png";
}
