/**
 * 物品初版配置。
 *
 * 三类物品的分工很硬：
 * - material：只能结算成局外资源（走 resolveMaterials），不能被「使用」；
 * - consumable：只能被使用（走 consumeItem），产出 EffectDescriptor；
 * - relic-container：占一格，换来额外遗物槽。
 * 这样玩家就不可能靠点材料白嫖效果，也不会把消耗品当资源存着。
 */

import type { ItemCatalog } from "../inventory";

export const ITEM_CATALOG: ItemCatalog = {
  "item.ore": {
    id: "item.ore",
    name: "普通矿石",
    description: "最常见的矿脉产物，撤离后 1:1 折算成普通矿石资源。",
    category: "material",
    stackable: true,
    maxStack: 50,
    settlesTo: { resource: "ore", amountPerUnit: 1 },
  },
  "item.mana-crystal": {
    id: "item.mana-crystal",
    name: "魔晶",
    description: "凝结的法力残渣，撤离后 1:1 折算成魔晶资源。",
    category: "material",
    stackable: true,
    maxStack: 50,
    settlesTo: { resource: "mana-crystal", amountPerUnit: 1 },
  },
  "item.special-crystal": {
    id: "item.special-crystal",
    name: "特殊结晶",
    description: "深层与 Boss 区才有，死亡时无法带回。",
    category: "material",
    stackable: true,
    maxStack: 20,
    settlesTo: { resource: "special-crystal", amountPerUnit: 1 },
  },
  "item.heal-potion": {
    id: "item.heal-potion",
    name: "治疗药剂",
    description: "立刻恢复 35 点生命。",
    category: "consumable",
    stackable: true,
    maxStack: 5,
    effects: [{ channel: "world", request: { kind: "heal", amount: 35 }, source: "item.heal-potion" }],
  },
  "item.relic-case": {
    id: "item.relic-case",
    name: "遗物匣",
    description: "占一格背包，换取 1 个额外遗物槽。",
    category: "relic-container",
    stackable: false,
    maxStack: 1,
    relicSlots: 1,
  },
};
