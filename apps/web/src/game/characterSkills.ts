import { SHOT_PACE } from "./draft/pacedSpells";
import type { SkillCastSpec } from "@spellweft/combat-core";
import type { CharacterSkillTreeDefinition, SkillRuntimeStats } from "@spellweft/progression-core";

/**
 * 把「角色技能树 + 已解锁节点」翻译成战斗层真正能施放的技能数值。
 *
 * 为什么需要这一层：
 * - progression-core 只描述成长（倍率、冷却、半径、标记），不含战斗基数；
 * - combat-core 只认识 SkillCastSpec，不认识技能树；
 * - 两边的契约都由既有测试钉住，所以翻译放在整合层，谁都不用改自己的语义。
 *
 * 基数从哪来：技能树数据里每个技能只定义了 baseCooldown（见
 * progression-core/src/data/characters.ts），伤害/半径/弹数没有权威数值。
 * 因此这里的基数是整合层的初始平衡值，不覆盖、也不冲突任何既有数据；
 * 技能树节点通过 multiplier 在这份基数上生效。
 */

/** 单个技能的施放基数（未叠加任何技能树修正） */
interface SkillBase {
  kind: "projectile" | "nova";
  damage: number;
  radius: number;
  speed: number;
  count: number;
  spreadDeg: number;
  lifetime: number;
  manaCost: number;
  element: "fire" | "ice" | "lightning" | "poison" | "arcane";
  falloff: number;
  field?: SkillCastSpec["field"];
  weave?: SkillCastSpec["weave"];
}

const BASES: Record<string, SkillBase> = {
  // 余烬冲击：向前喷出一小簇飞行体，单体伤害为主
  "skill.ember.spark": {
    kind: "projectile",
    damage: 16,
    radius: 1.6,
    speed: 26,
    count: 3,
    spreadDeg: 26,
    lifetime: 1.4,
    manaCost: 0,
    element: "fire",
    falloff: 0.4,
  },
  // 熔核爆发：以自身为圆心的大范围爆发，冷却长、威胁高
  "skill.ember.nova": {
    kind: "nova",
    damage: 46,
    radius: 6.5,
    speed: 0,
    count: 1,
    spreadDeg: 0,
    lifetime: 2,
    field: "burn",
    manaCost: 0,
    element: "fire",
    falloff: 0.55,
  },
  "skill.frost.shard": {
    kind: "projectile", element: "ice", damage: 12, radius: 1.2,
    speed: 22, count: 4, spreadDeg: 43, lifetime: 1.45, manaCost: 0, falloff: .36,
    weave: { medium: "water" },
  },
  "skill.frost.ring": {
    kind: "nova", element: "ice", damage: 33, radius: 6.15,
    speed: 0, count: 1, spreadDeg: 0, lifetime: 2.5, manaCost: 0, falloff: .38,
    field: "frost",
  },
  "skill.storm.fork": {
    kind: "projectile", element: "lightning", damage: 15, radius: 1.05,
    speed: 38, count: 2, spreadDeg: 13, lifetime: .85, manaCost: 0, falloff: .48,
    weave: { chain: 2 },
  },
  "skill.storm.eye": {
    kind: "nova", element: "lightning", damage: 37, radius: 5.7,
    speed: 0, count: 1, spreadDeg: 0, lifetime: 2.1, manaCost: 0, falloff: .49,
    field: "storm",
  },
};

/** 没有基数配置时返回 null：宁可技能不可用，也不要静默用一个错误数值 */
export function buildSkillSpec(
  tree: CharacterSkillTreeDefinition,
  runtime: Record<"E" | "Q", SkillRuntimeStats>,
  slot: "E" | "Q",
): SkillCastSpec | null {
  const definition = tree.skills[slot];
  if (definition === undefined) return null;
  const base = BASES[definition.id];
  if (base === undefined) return null;
  const stats = runtime[slot];
  const count = base.kind === "nova" ? 1 : Math.max(1, Math.round(base.count + stats.charges));
  const weave = definition.id === "skill.ember.spark" && stats.flags.includes("ignite")
    ? { medium: "oil" as const } : base.weave;
  return {
    id: definition.id,
    ...(weave && { weave: { ...weave } }),
    ...(base.field && { field: base.field }),
    slot,
    kind: base.kind,
    damage: base.damage * stats.damageMultiplier,
    radius: base.radius * stats.radiusMultiplier,
    speed: base.kind === "projectile" ? base.speed * SHOT_PACE : base.speed,
    count,
    spread: (base.spreadDeg * Math.PI) / 180,
    lifetime: base.lifetime * stats.durationMultiplier / (base.kind === "projectile" ? SHOT_PACE : 1),
    cooldown: definition.baseCooldown * stats.cooldownMultiplier,
    element: base.element,
    falloff: base.falloff,
    manaCost: base.manaCost,
  };
}

/** 供 HUD 直接显示的技能信息（不含战斗数值细节） */
export interface SkillHudEntry {
  slot: "E" | "Q";
  id: string;
  name: string;
  unlocked: boolean;
  readyIn: number;
  ready: boolean;
  cooldown: number;
}

export function skillNameOf(tree: CharacterSkillTreeDefinition, slot: "E" | "Q"): string {
  return tree.skills[slot]?.name ?? (slot === "E" ? "小技能" : "大招");
}
