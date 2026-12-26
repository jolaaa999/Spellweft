/**
 * 全局天赋初版配置：生存 / 魔法 / 探索三条分支。
 *
 * 数值取向：
 * - 每条分支 3~4 个节点，深度靠 requires 卡住，避免「一点满一条线」；
 * - 生存走有效生命，魔法走法力与法术强度，探索走移动、拾取与遗物槽；
 * - 前置节点都要求「至少点过」，账号等级门槛负责把后期内容往后推。
 */

import type { TalentTreeDefinition } from "../talent";

export const TALENT_TREE: TalentTreeDefinition = {
  id: "talent.global",
  name: "织者天赋",
  branches: [
    { id: "survival", name: "生存", description: "更强的身体，让贪心的探索有第二次机会。" },
    { id: "magic", name: "魔法", description: "更厚的法力池与更锋利的法术输出。" },
    { id: "exploration", name: "探索", description: "走得更快、捡得更远、带得更多。" },
  ],
  nodes: [
    // ---- 生存 ----
    {
      id: "talent.survival.vigor",
      branch: "survival",
      name: "强健之躯",
      description: "最大生命 +8 / 级。",
      maxRank: 5,
      costPerRank: 1,
      requiresLevel: 1,
      requires: [],
      order: 1,
      effects: [{ channel: "stat", stat: "maxHealth", op: "add", value: 8, source: "talent.survival.vigor" }],
    },
    {
      id: "talent.survival.hide",
      branch: "survival",
      name: "韧皮",
      description: "受到的伤害 ×0.96 / 级。",
      maxRank: 3,
      costPerRank: 1,
      requiresLevel: 2,
      requires: [{ nodeId: "talent.survival.vigor", rank: 2 }],
      order: 2,
      effects: [{ channel: "stat", stat: "damageReduction", op: "mul", value: 0.96, source: "talent.survival.hide" }],
    },
    {
      id: "talent.survival.regen",
      branch: "survival",
      name: "灵息复原",
      description: "最大生命 +15 / 级。",
      maxRank: 2,
      costPerRank: 2,
      requiresLevel: 4,
      requires: [{ nodeId: "talent.survival.hide", rank: 1 }],
      order: 3,
      effects: [{ channel: "stat", stat: "maxHealth", op: "add", value: 15, source: "talent.survival.regen" }],
    },
    // ---- 魔法 ----
    {
      id: "talent.magic.well",
      branch: "magic",
      name: "法力之泉",
      description: "最大法力 +20 / 级。",
      maxRank: 5,
      costPerRank: 1,
      requiresLevel: 1,
      requires: [],
      order: 1,
      effects: [{ channel: "stat", stat: "maxMana", op: "add", value: 20, source: "talent.magic.well" }],
    },
    {
      id: "talent.magic.flow",
      branch: "magic",
      name: "涌流",
      description: "法力回复 +1.5 / 级。",
      maxRank: 3,
      costPerRank: 1,
      requiresLevel: 2,
      requires: [{ nodeId: "talent.magic.well", rank: 2 }],
      order: 2,
      effects: [{ channel: "stat", stat: "manaRegen", op: "add", value: 1.5, source: "talent.magic.flow" }],
    },
    {
      id: "talent.magic.edge",
      branch: "magic",
      name: "术式锋锐",
      description: "法术伤害 ×1.06 / 级。",
      maxRank: 3,
      costPerRank: 2,
      requiresLevel: 3,
      requires: [{ nodeId: "talent.magic.well", rank: 1 }],
      order: 3,
      effects: [
        { channel: "stat", stat: "damageMultiplier", op: "mul", value: 1.06, source: "talent.magic.edge" },
      ],
    },
    // ---- 探索 ----
    {
      id: "talent.explore.lightfoot",
      branch: "exploration",
      name: "轻足",
      description: "移动速度 ×1.05 / 级。",
      maxRank: 3,
      costPerRank: 1,
      requiresLevel: 1,
      requires: [],
      order: 1,
      effects: [{ channel: "stat", stat: "moveSpeed", op: "mul", value: 1.05, source: "talent.explore.lightfoot" }],
    },
    {
      id: "talent.explore.magnet",
      branch: "exploration",
      name: "磁引",
      description: "拾取半径 +1.5 / 级。",
      maxRank: 3,
      costPerRank: 1,
      requiresLevel: 1,
      requires: [],
      order: 2,
      effects: [{ channel: "stat", stat: "pickupRadius", op: "add", value: 1.5, source: "talent.explore.magnet" }],
    },
    {
      id: "talent.explore.fortune",
      branch: "exploration",
      name: "福运",
      description: "幸运 +1 / 级（影响随机奖励权重）。",
      maxRank: 5,
      costPerRank: 1,
      requiresLevel: 3,
      requires: [{ nodeId: "talent.explore.magnet", rank: 1 }],
      order: 3,
      effects: [{ channel: "stat", stat: "luck", op: "add", value: 1, source: "talent.explore.fortune" }],
    },
    {
      id: "talent.explore.pack",
      branch: "exploration",
      name: "行囊扩充",
      description: "遗物槽 +1。",
      maxRank: 1,
      costPerRank: 2,
      requiresLevel: 5,
      requires: [{ nodeId: "talent.explore.fortune", rank: 1 }],
      order: 4,
      effects: [{ channel: "stat", stat: "relicSlots", op: "add", value: 1, source: "talent.explore.pack" }],
    },
  ],
};
