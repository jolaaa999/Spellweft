/**
 * 遗物初版配置：6 件测试遗物，覆盖三种叠加规则与全部重复获得分支。
 *
 * 每件遗物都只写数据：
 * - 属性类效果用 stat 通道（run-start 时生效）；
 * - 事件类效果包在 relic-trigger 里，声明它响应的阶段；
 * - 需要改动世界的行为一律用 world 请求，由整合层执行。
 */

import type { RelicCatalog } from "../relic";

export const RELIC_CATALOG: RelicCatalog = {
  "relic.blood-pact": {
    id: "relic.blood-pact",
    name: "血契符文",
    description: "最大生命 +25。只能拥有一件，重复获得会折算成魔晶。",
    stacking: "unique",
    maxStacks: 1,
    phases: ["run-start"],
    onDuplicate: "convert",
    duplicateReward: { resource: "mana-crystal", amount: 15 },
    tags: ["defense"],
    tiers: [
      {
        description: "最大生命 +25。",
        effects: [{ channel: "stat", stat: "maxHealth", op: "add", value: 25, source: "relic.blood-pact" }],
      },
    ],
  },
  "relic.ember-ward": {
    id: "relic.ember-ward",
    name: "余烬护符",
    description: "受到的伤害 ×0.94，最多叠 3 层。",
    stacking: "stackable",
    maxStacks: 3,
    phases: ["run-start"],
    onDuplicate: "stack",
    tags: ["defense"],
    tiers: [
      {
        description: "受到的伤害 ×0.94。",
        effects: [{ channel: "stat", stat: "damageReduction", op: "mul", value: 0.94, source: "relic.ember-ward" }],
      },
    ],
  },
  "relic.hunter-eye": {
    id: "relic.hunter-eye",
    name: "猎者之眼",
    description: "每次击杀额外掉落 3 枚经验结晶。",
    stacking: "unique",
    maxStacks: 1,
    phases: ["on-kill"],
    onDuplicate: "convert",
    duplicateReward: { resource: "mana-crystal", amount: 10 },
    tags: ["offense", "economy"],
    tiers: [
      {
        description: "击杀时额外掉落 3 枚经验结晶。",
        effects: [
          {
            channel: "relic-trigger",
            on: "on-kill",
            source: "relic.hunter-eye",
            actions: [{ channel: "world", request: { kind: "spawn-pickup", pickup: "xp-orb", amount: 3 } }],
          },
        ],
      },
    ],
  },
  "relic.thorn-echo": {
    id: "relic.thorn-echo",
    name: "荆棘回响",
    description: "受伤时向周围 3 米回敬 6 点奥术伤害，最多叠 2 层。",
    stacking: "stackable",
    maxStacks: 2,
    phases: ["on-damage-taken"],
    onDuplicate: "stack",
    tags: ["defense", "offense"],
    tiers: [
      {
        description: "受伤时向周围 3 米回敬 6 点奥术伤害。",
        effects: [
          {
            channel: "relic-trigger",
            on: "on-damage-taken",
            source: "relic.thorn-echo",
            actions: [
              { channel: "world", request: { kind: "damage-area", radius: 3, damage: 6, element: "arcane" } },
            ],
          },
        ],
      },
    ],
  },
  "relic.forge-heart": {
    id: "relic.forge-heart",
    name: "熔铸之心",
    description: "余烬冲击（E）冷却逐级缩短，重复获得升阶。",
    stacking: "tiered",
    maxStacks: 3,
    phases: ["run-start"],
    onDuplicate: "upgrade",
    tags: ["skill"],
    tiers: [
      {
        description: "余烬冲击冷却 ×0.92。",
        effects: [{ channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.92 }, source: "relic.forge-heart" }],
      },
      {
        description: "余烬冲击冷却 ×0.85。",
        effects: [{ channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.85 }, source: "relic.forge-heart" }],
      },
      {
        description: "余烬冲击冷却 ×0.75。",
        effects: [{ channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.75 }, source: "relic.forge-heart" }],
      },
    ],
  },
  "relic.void-prism": {
    id: "relic.void-prism",
    name: "虚空棱镜",
    description: "熔核爆发（Q）伤害逐级提高，重复获得升阶。",
    stacking: "tiered",
    maxStacks: 2,
    phases: ["run-start"],
    onDuplicate: "upgrade",
    tags: ["skill"],
    tiers: [
      {
        description: "熔核爆发伤害 ×1.15。",
        effects: [{ channel: "skill", slot: "Q", modifier: { kind: "damage", multiplier: 1.15 }, source: "relic.void-prism" }],
      },
      {
        description: "熔核爆发伤害 ×1.30。",
        effects: [{ channel: "skill", slot: "Q", modifier: { kind: "damage", multiplier: 1.3 }, source: "relic.void-prism" }],
      },
    ],
  },
  "relic.moon-tithe": {
    id: "relic.moon-tithe",
    name: "月赋符",
    description: "冒险结束时额外获得 2 个特殊结晶。",
    stacking: "unique",
    maxStacks: 1,
    phases: ["run-end"],
    onDuplicate: "convert",
    duplicateReward: { resource: "mana-crystal", amount: 20 },
    tags: ["economy"],
    tiers: [
      {
        description: "冒险结束时额外获得 2 个特殊结晶。",
        effects: [
          {
            channel: "relic-trigger",
            on: "run-end",
            source: "relic.moon-tithe",
            actions: [{ channel: "world", request: { kind: "grant-resource", resource: "special-crystal", amount: 2 } }],
          },
        ],
      },
    ],
  },
};
