/**
 * 装配管线：把「天赋 / 技能树 / 遗物 / 背包物品」四层效果合成一份运行时快照。
 *
 * 这是本轮新增的核心契约层，解决三个问题：
 * 1. 生效顺序：层序写死在 EFFECT_LAYER_ORDER 里（账号天赋 → 角色技能树 → 遗物 → 物品），
 *    add/mul 分段结算保证数值与顺序无关，而标签/请求顺序按层序稳定输出；
 * 2. 唯一入口：整合层不再自己到处遍历各系统，只调 assembleProgression 一次；
 * 3. 操作栏约束：装配结果里的 actionBarSlots 恒为 ["E", "Q"]，
 *    任何配置都无法让它长出第三个主动技能。
 */

import type {
  EffectDescriptor,
  ItemEffect,
  LayeredEffect,
  RelicTriggerEffect,
  SkillRuntimeStats,
  SkillSlot,
  StatKey,
  StatResolution,
  WorldRequest,
} from "./effect";
import { collectSkillStats, itemEffects, orderLayeredEffects, resolveStats, worldEffects } from "./effect";
import { effectsForPhase } from "./effect";
import { ACTION_BAR_SLOTS, collectCharacterLayeredEffects } from "./character";
import type { CharacterProgressState, CharacterSkillTreeDefinition } from "./character";
import { collectItemLayeredEffects } from "./inventory";
import type { InventoryState, ItemCatalog } from "./inventory";
import { activeRelicLayeredEffects } from "./relic";
import type { RelicCatalog, RunRelicBag } from "./relic";
import { collectTalentLayeredEffects } from "./talent";
import type { TalentState, TalentTreeDefinition } from "./talent";

/** 装配输入：四个层各自可选，缺省表示这一层为空 */
export interface EffectInputs {
  /** 账号层：全局天赋（所有角色共享） */
  talents?: { tree: TalentTreeDefinition; state: TalentState };
  /** 角色层：角色专属技能树进度 */
  character?: { tree: CharacterSkillTreeDefinition; progress: CharacterProgressState };
  /** 局内层：本局遗物 */
  relics?: { bag: RunRelicBag; catalog: RelicCatalog };
  /** 局内层：背包里持续生效的被动效果 */
  items?: { inventory: InventoryState; catalog: ItemCatalog };
}

/**
 * 按层收集效果。
 * 每层内部的顺序来自该模块自己的稳定收集器（天赋按节点顺序、遗物按获得顺序……），
 * 层与层之间用 EFFECT_LAYER_ORDER 定序。
 */
export function collectLayeredEffects(inputs: EffectInputs): LayeredEffect[] {
  const collected: LayeredEffect[] = [];

  if (inputs.talents !== undefined) {
    for (const entry of collectTalentLayeredEffects(inputs.talents.tree, inputs.talents.state)) {
      collected.push({ layer: "account-talent", ...entry });
    }
  }
  if (inputs.character !== undefined) {
    for (const entry of collectCharacterLayeredEffects(inputs.character.tree, inputs.character.progress)) {
      collected.push({ layer: "character-tree", ...entry });
    }
  }
  if (inputs.relics !== undefined) {
    for (const entry of activeRelicLayeredEffects(inputs.relics.bag, inputs.relics.catalog)) {
      collected.push({ layer: "run-relic", ...entry });
    }
  }
  if (inputs.items !== undefined) {
    for (const entry of collectItemLayeredEffects(inputs.items.inventory, inputs.items.catalog)) {
      collected.push({ layer: "run-item", ...entry });
    }
  }

  return orderLayeredEffects(collected);
}

/** 装配结果：整合层只需要吃这一份 */
export interface AssembledProgression {
  /** 带层与来源的完整列表，用于调试面板与「这条加成从哪来」的追问 */
  layers: LayeredEffect[];
  /** 按层序展开的扁平效果列表，事件派发直接用它 */
  effects: EffectDescriptor[];
  statResolution: StatResolution;
  /** 装配期的最终属性（只含被触及的键） */
  stats: Partial<Record<StatKey, number>>;
  /** E / Q 两槽的运行时修正 */
  skills: Record<SkillSlot, SkillRuntimeStats>;
  /** run-start 阶段一次性下发的世界请求 */
  runStartRequests: WorldRequest[];
  /** run-start 阶段的物品发放/消耗 */
  itemGrants: ItemEffect[];
  /** 全部触发描述符（事件派发时再按阶段过滤） */
  triggers: RelicTriggerEffect[];
  /** 操作栏槽位：恒为 ["E", "Q"] */
  actionBarSlots: readonly SkillSlot[];
}

/**
 * 装配。base 是战斗侧的当前真实属性（生命、倍率基线等）。
 * 只结算 run-start 阶段的静态效果；live 阶段交给 dispatchCombatEvent，避免重复计算。
 */
export function assembleProgression(
  inputs: EffectInputs,
  base: Readonly<Partial<Record<StatKey, number>>> = {},
): AssembledProgression {
  const layers = collectLayeredEffects(inputs);
  const effects = layers.map((entry) => entry.effect);
  const runStartEffects = effectsForPhase(effects, "run-start");
  // 只算一次：statResolution 已经包含 adds/muls 明细，stats 直接复用
  const statResolution = resolveStats(runStartEffects, base);

  return {
    layers,
    effects,
    statResolution,
    stats: statResolution.stats,
    skills: collectSkillStats(runStartEffects),
    runStartRequests: worldEffects(runStartEffects).map((effect) => effect.request),
    itemGrants: itemEffects(runStartEffects),
    triggers: effects.filter((effect): effect is RelicTriggerEffect => effect.channel === "relic-trigger"),
    actionBarSlots: ACTION_BAR_SLOTS,
  };
}

/** 只看局外（账号 + 角色）的装配结果：局外面板展示永久收益用，不涉及任何局内状态 */
export function assembleMetaProgression(
  inputs: Pick<EffectInputs, "talents" | "character">,
  base: Readonly<Partial<Record<StatKey, number>>> = {},
): AssembledProgression {
  return assembleProgression(inputs, base);
}

/** 某个来源贡献了多少条效果（调试面板非常需要这个） */
export function countEffectsBySource(layers: readonly LayeredEffect[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of layers) {
    const key = entry.layer + "/" + entry.sourceId;
    result[key] = (result[key] ?? 0) + 1;
  }
  return result;
}
