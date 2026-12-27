import type { EnemyDefinition, SpawnStage } from "@spellweft/combat-core";

type Mode = "find" | "call" | "hunt" | "field" | "final";

/** 让密度来自持续补位。精英、守印和终战期间给读招留出空间。 */
export function crowdStage(stage: SpawnStage, mode: Mode, since: number, depth: number): SpawnStage {
  // 波次表按整秒编排，跨站起点允许有小数。只还原表项，不改变战斗时间。
  const local = stage.from ? Math.round(stage.from - since) : 0;
  const rest = local === 36 || local === 84;
  const introductory = local < 36;
  const cap = depth ? 44 : 38;
  if (mode !== "find") {
    const target = mode === "final" ? 11 : mode === "field" ? 7 :
      mode === "hunt" ? stage.target + 3 : stage.target + 6;
    return { ...stage, target, interval: stage.interval * .89,
      batch: mode === "call" ? 3 : 2 };
  }
  const extra = rest ? 3 : introductory ? (local ? 7 : 5) :
    Math.max(7, Math.round(stage.target * .51));
  return {
    ...stage,
    target: Math.min(cap, stage.target + extra),
    batch: Math.min(9, stage.batch + (rest ? 0 : stage.batch >= 4 || local >= 140 ? 2 : 1)),
    interval: Math.max(.43, stage.interval * (rest ? .96 : introductory ? .85 : .89)),
  };
}

/**
 * 只影响源源不断的普通补员。新生成的经验晶体依旧逐颗进入正式拾取与统计，
 * 不回写已有怪物、场上掉落、已获得等级或档案内的研究进度。
 */
export function crowdEnemy(def: EnemyDefinition): EnemyDefinition {
  if (def.isBoss) return def;
  return { ...def, maxHp: Math.max(1, Math.round(def.maxHp * 1.11)),
    xp: Math.max(1, Math.round((def.xp ?? 6) * .21)) };
}
