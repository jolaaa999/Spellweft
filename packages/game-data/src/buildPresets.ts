/**
 * 三套示例构筑（Wand & Spell 0.2 · P1）。
 *
 * 目的：给玩家三条「成型方向」的靶子，验证同一套法杖规则能长出明显不同的战斗体验。
 * 约束：
 * - 只用真实存在的法术与法杖（id 全部落在 SPELLS / WANDS 里，测试会逐条校验）；
 * - 不伪造任何战斗数值：效果完全来自 spell-core 现有解释器；
 * - 只是示例，不限制玩家自行组合，也不作为新的构筑系统写入存档。
 */
import type { WandDefinition } from "@spellweft/spell-core";
import { SPELLS } from "./spells";
import { WANDS } from "./wands";

export interface BuildPreset {
  id: string;
  name: string;
  /** 一句话说明这套构筑的玩法定位 */
  summary: string;
  wandId: string;
  slots: (string | null)[];
  /** 获取路线：写清楚在正常流程里怎么凑齐，不依赖 DEV 指令 */
  obtainPath: string;
  /**
   * 这套构筑期望在真实战斗里打出的元素协同。
   *
   * 第 43 轮加这个字段的原因：此前「构筑不同」只能靠法力/施法次数这些间接指标说明，
   * 玩家和审核都看不出「组合到底换来了什么规则收益」。把预期写进数据后，
   * buildSynergy.test.ts 会拿真实战斗事件流逐条核对——写了却没打出来就是失败。
   */
  synergy: BuildSynergy;
}

/**
 * 构筑的元素协同声明。
 *
 * 这里只声明「预期」，不重复实现任何反应规则：反应种类来自
 * combat-core/reactions.ts 的 ReactionKind，伤害与半径也全部由那边计算。
 */
export interface BuildSynergy {
  /** 期望在战斗里打出的反应；null = 这套构筑不以元素反应为核心收益 */
  reaction: "steam-burst" | "conductive-chain" | "thermal-shock" | null;
  /** 参与配合的元素，按出手顺序写：先留状态的在前，触发反应的在后 */
  elements: string[];
  /** 一句话说明收益从哪来、代价是什么（不写数值，避免和 combat-core 的双份真源） */
  note: string;
}

export const BUILD_PRESETS: BuildPreset[] = [
  {
    id: "build.rapid",
    name: "高频速射型",
    summary: "低耗连发，靠出手频率压血线，几乎不消耗法力峰值",
    wandId: "wand.apprentice",
    slots: ["spell.spark_bolt", "spell.bolt", "spell.spark_bolt", "spell.spark", null],
    obtainPath: "学徒初始法杖 + 电系/奥术弹（开局即可拥有，升级池补齐第 4 张）",
    // 三张弹全部「打上去就结算」，没有任何留状态→触发反应的结构
    synergy: {
      reaction: null,
      elements: ["lightning", "arcane"],
      note: "不靠元素反应；收益来自 0.2s 出手间隔叠起来的命中次数，代价是每发都很轻",
    },
  },
  {
    id: "build.chain",
    name: "触发连锁型",
    summary: "命中触发弹把载荷塞进敌人堆里，单次施法打出多段结果",
    wandId: "wand.croupier",
    slots: ["spell.trigger", "spell.spark", "spell.trigger", "spell.icicle"],
    // 第 43 轮核实：局外没有法杖锻造/交易入口，庄家法杖不是可获取物。
    // 这里保留它只为复现「连锁原型」的数值；玩家实战里拿的是同原型掉落法杖（见下）。
    obtainPath:
      "命中触发（研究表 tier2）+ 电系 + 冰锥（研究表 tier1）；法杖走局内掉落：arcane_ruin / elite_nest 的连锁原型（capacity 8、spellsPerCast 2、初装含触发与双重施法）",
    // 冰锥把目标打湿 → 后续电系命中触发导电连锁；载荷把「先湿后电」塞进同一次施法
    synergy: {
      reaction: "conductive-chain",
      elements: ["ice", "lightning"],
      note: "冰锥先留潮湿、电系随后触发连锁；收益要敌人扎堆才明显，单体只剩元素本身",
    },
  },
  {
    id: "build.demolition",
    name: "大范围爆破型",
    summary: "碎石爆破开路 + 火球清场，法力消耗高但能真的炸穿岩壁",
    wandId: "wand.croupier",
    slots: ["spell.quarry", "spell.fireball", "spell.icicle", "spell.quarry"],
    obtainPath:
      "碎石爆破 + 火球 + 冰锥（均在研究表内）；法杖走局内掉落：ore_vein / hidden_vault 的爆破原型（法力池 210、回蓝 22、初装含火球与碎石）",
    // 火球点燃 + 冰锥打湿，任一方向都能触发：火打湿身=蒸汽范围，冰打燃烧=温差单体
    synergy: {
      reaction: "steam-burst",
      elements: ["fire", "ice"],
      note: "火与冰互为触发器；收益是范围伤害，代价是单发 70 法力、装填慢",
    },
  },
];

/** 取构筑对应的法杖定义；写错 id 时直接抛错，避免静默产出不可用构筑 */
export function presetWand(preset: BuildPreset): WandDefinition {
  const wand = WANDS[preset.wandId];
  if (!wand) throw new Error(`示例构筑 ${preset.id} 引用了不存在的法杖：${preset.wandId}`);
  return wand;
}

/** 校验构筑引用的法术全部存在且槽位数不超容量（供测试与调试使用） */
export function validatePreset(preset: BuildPreset): void {
  const wand = presetWand(preset);
  if (preset.slots.length > wand.capacity) {
    throw new Error(`示例构筑 ${preset.id} 槽位 ${preset.slots.length} 超过容量 ${wand.capacity}`);
  }
  for (const slot of preset.slots) {
    if (slot && !SPELLS[slot]) throw new Error(`示例构筑 ${preset.id} 引用了不存在的法术：${slot}`);
  }
}
