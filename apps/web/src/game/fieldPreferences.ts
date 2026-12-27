/** 纯展示偏好。旧档不改版本，未知值按新档默认处理。 */
export type BattleRate = .8 | .9 | 1;

/** 老档默认九成速。固定步与回执时钟仍然只计算已执行的模拟时间。 */
export function battleRate(value: unknown): BattleRate {
  return value === .8 || value === 1 ? value : .9;
}

export type GuideMode = "none" | "tracked" | "auto";
export type SpellFlair = "soft" | "full" | "vivid";

export function guideMode(value: unknown): GuideMode {
  return value === "none" || value === "tracked" ? value : "auto";
}

export function spellFlair(value: unknown): SpellFlair {
  return value === "soft" || value === "full" ? value : "vivid";
}

/** 只调法术在人物和场景上的反光，敌人出招预警保持原强度。 */
export function spellLight(value: unknown): number {
  const mode = spellFlair(value);
  return mode === "soft" ? .55 : mode === "full" ? .8 : 1;
}
