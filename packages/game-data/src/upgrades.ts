import type { UpgradeDefinition } from "@spellweft/combat-core";
import { SPELLS, WEAVE_SPELLS } from "./spells";

const categoryWeight = { projectile: 6, trigger: 1.65, multicast: 1.2, modifier: 4.4 };
const sizes = new Map<string, number>();
for (const spell of WEAVE_SPELLS) sizes.set(spell.kind, (sizes.get(spell.kind) ?? 0) + 1);

function weaveWeight(kind: keyof typeof categoryWeight | "material" | "utility"): number {
  if (kind === "material" || kind === "utility") throw new Error("不能发放未实现的法术");
  return categoryWeight[kind] / (sizes.get(kind) ?? 1);
}

/** 把法术 id 包成「获得法术」奖励 */
function spellUpgrade(spellId: string, weight: number): UpgradeDefinition {
  const spell = SPELLS[spellId];
  const name = spell ? spell.name : spellId;
  const manaText = !spell ? "" : spell.manaCost < 0
    ? "（回蓝 " + -spell.manaCost + "）" : "（法力 " + spell.manaCost + "）";
  return {
    id: "upgrade." + spellId,
    name: "获得法术：" + name,
    description: (spell?.description ?? "把「" + name + "」加入法杖或背包") + manaText,
    effect: { kind: "grant-spell", spellId },
    weight,
    // 具体法术只出现一次，避免奖励池被同一张卡占满
    repeatable: false,
  };
}

/**
 * 升级奖励池。
 * 只有两类：获得法术、强化法杖属性——本轮的构筑深度就建立在这两类之上。
 */
export const UPGRADE_POOL: UpgradeDefinition[] = [
  spellUpgrade("spell.bolt", 1.1),
  spellUpgrade("spell.spark", 1.2),
  spellUpgrade("spell.fireball", 0.9),
  // 挖掘工具：权重最高的一档，保证学徒在前几次升级里就能拿到破地形能力
  spellUpgrade("spell.quarry", 2.2),
  spellUpgrade("spell.icicle", 0.9),
  spellUpgrade("spell.haste", 0.8),
  spellUpgrade("spell.sharpen", 0.8),
  // P0 新增：追踪、双重施法、触发弹——构筑深度的来源
  spellUpgrade("spell.homing", 0.7),
  spellUpgrade("spell.double", 0.7),
  spellUpgrade("spell.trigger", 0.6),
  // 对齐 Noita 后新增的原版法术：便宜弹补射速、能量弹当重击、三重施法抬高多播上限
  spellUpgrade("spell.spitter", 0.8),
  spellUpgrade("spell.rubber", 0.7),
  spellUpgrade("spell.heavy", 0.9),
  spellUpgrade("spell.triple", 0.7),
  // 毒/自然（Art-Vfx 新增元素）：便宜弹 + 铺场弹各一张，保证局内能自然遇到
  spellUpgrade("spell.thorn", 0.8),
  spellUpgrade("spell.spore", 0.6),
  // 各类按总权重分配，扩充目录也不会稀释开路工具和法杖强化。
  // 新法术约占首抽 38%，其中投射物 6、触发 1.65、编队 1.2、修正 4.4。
  ...WEAVE_SPELLS.map(spell => spellUpgrade(spell.id, weaveWeight(spell.kind))),
  {
    id: "upgrade.wand.capacity",
    name: "法杖扩容",
    description: "法杖槽位 +1（上限 8），能装下更复杂的构筑",
    effect: { kind: "wand-capacity", amount: 1 },
    // 保留组合扩容的可达性。
    weight: 2.3,
    repeatable: true,
  },
  {
    id: "upgrade.wand.mana",
    name: "法力池扩张",
    description: "法杖法力上限 +40，并立即回复 40 点法力",
    effect: { kind: "wand-mana", amount: 40 },
    weight: 1.8,
    repeatable: true,
  },
  {
    id: "upgrade.wand.regen",
    name: "法力回流",
    description: "法力恢复速度 +12 / 秒",
    effect: { kind: "wand-mana-regen", amount: 12 },
    weight: 1.8,
    repeatable: true,
  },
  {
    id: "upgrade.wand.castDelay",
    name: "施法加速",
    description: "施法间隔 -0.03 秒（下限 0.12）",
    effect: { kind: "wand-cast-delay", amount: 0.03 },
    weight: 1.6,
    repeatable: true,
  },
];

export const RUN_SETTINGS = {
  /** 单局 5 分钟 */
  durationSeconds: 300,
  /** 基准随机种子，重开时按次数偏移，保证可复现 */
  baseSeed: 20261027,
} as const;
