/**
 * 织火者、霜铃客和引雷师的独立技能树。
 *
 * 每个角色永远只有 E（小技能）与 Q（大招）两个主动技能；
 * 技能树只改已有技能的倍率/标签，不提供任何「新增按键」的字段。
 */

import type { CharacterSkillTreeDefinition, SkillNodeDefinition } from "../character";
import type { SkillModifier, SkillSlot } from "../effect";

export const EMBERWRIGHT_TREE: CharacterSkillTreeDefinition = {
  id: "tree.emberwright",
  characterId: "character.emberwright",
  name: "织火者的技艺",
  pointsPerLevel: 1,
  skills: {
    E: {
      slot: "E",
      id: "skill.ember.spark",
      name: "余烬冲击",
      description: "向前扇形抛射余烬，命中时炸开。",
      baseCooldown: 5,
    },
    Q: {
      slot: "Q",
      id: "skill.ember.nova",
      name: "熔核爆发",
      description: "在瞄准处引爆熔核，留下灼烧区。未瞄准时在脚下引爆。",
      baseCooldown: 28,
    },
  },
  nodes: [
    {
      id: "skill.ember.focus",
      name: "聚焦",
      description: "余烬冲击伤害 ×1.10。",
      cost: 1,
      requires: [],
      excludes: [],
      slot: "E",
      effects: [{ channel: "skill", slot: "E", modifier: { kind: "damage", multiplier: 1.1 }, source: "skill.ember.focus" }],
    },
    {
      // 与 pierce 同属 ember-shape 互斥组：扩大范围还是加固伤害，二选一
      id: "skill.ember.wide",
      name: "扩散",
      description: "余烬冲击范围 ×1.20。",
      cost: 1,
      requires: ["skill.ember.focus"],
      excludes: [],
      group: "ember-shape",
      slot: "E",
      effects: [{ channel: "skill", slot: "E", modifier: { kind: "radius", multiplier: 1.2 }, source: "skill.ember.wide" }],
    },
    {
      id: "skill.ember.pierce",
      name: "灼穿",
      description: "余烬冲击伤害 ×1.25。",
      cost: 1,
      requires: ["skill.ember.focus"],
      excludes: [],
      group: "ember-shape",
      slot: "E",
      effects: [
        { channel: "skill", slot: "E", modifier: { kind: "damage", multiplier: 1.25 }, source: "skill.ember.pierce" },
      ],
    },
    {
      id: "skill.ember.swift",
      name: "速燃",
      description: "余烬冲击冷却 ×0.85。",
      cost: 2,
      requires: ["skill.ember.focus"],
      excludes: [],
      slot: "E",
      effects: [{ channel: "skill", slot: "E", modifier: { kind: "cooldown", multiplier: 0.85 }, source: "skill.ember.swift" }],
    },
    {
      // 用显式 excludes 表达互斥：和 swift 是两条平行的冷却/充能路线
      id: "skill.ember.twin",
      name: "双流",
      description: "余烬冲击多射出 1 枚火弹。",
      cost: 2,
      requires: ["skill.ember.focus"],
      excludes: ["skill.ember.swift"],
      slot: "E",
      effects: [{ channel: "skill", slot: "E", modifier: { kind: "charges", add: 1 }, source: "skill.ember.twin" }],
    },
    {
      id: "skill.ember.ignite",
      name: "燎原",
      description: "余烬命中时铺油并引燃。",
      cost: 3,
      requires: ["skill.ember.swift"],
      excludes: [],
      slot: "E",
      effects: [{ channel: "skill", slot: "E", modifier: { kind: "flag", flag: "ignite" }, source: "skill.ember.ignite" }],
    },
    {
      id: "skill.ember.core",
      name: "核压",
      description: "熔核爆发伤害 ×1.15。",
      cost: 2,
      requires: [],
      excludes: [],
      group: "ember-ultimate",
      slot: "Q",
      effects: [{ channel: "skill", slot: "Q", modifier: { kind: "damage", multiplier: 1.15 }, source: "skill.ember.core" }],
    },
    {
      id: "skill.ember.tide",
      name: "熔潮",
      description: "灼烧区持续时间从 2 秒延长至 2.6 秒。",
      cost: 2,
      requires: [],
      excludes: [],
      group: "ember-ultimate",
      slot: "Q",
      effects: [{ channel: "skill", slot: "Q", modifier: { kind: "duration", multiplier: 1.3 }, source: "skill.ember.tide" }],
    },
    {
      id: "skill.ember.surge",
      name: "涌核",
      description: "熔核爆发范围 ×1.25。",
      cost: 3,
      requires: ["skill.ember.core"],
      excludes: [],
      slot: "Q",
      effects: [{ channel: "skill", slot: "Q", modifier: { kind: "radius", multiplier: 1.25 }, source: "skill.ember.surge" }],
    },
  ],
};

/** 将节点、前置、互斥组和效果来源放在同一角色的命名空间内。 */
function branch(prefix: string) {
  return (
    key: string, slot: SkillSlot, name: string, description: string,
    cost: number, modifier: SkillModifier, parent?: string, fork?: string,
  ): SkillNodeDefinition => {
    const id = prefix + key;
    return {
      id, name, description, cost, slot,
      requires: parent ? [prefix + parent] : [],
      excludes: [],
      ...(fork ? { group: prefix + fork } : {}),
      effects: [{ channel: "skill", slot, modifier, source: id }],
    };
  };
}

const frost = branch("skill.frost.");

export const FROSTBELL_TREE: CharacterSkillTreeDefinition = {
  id: "tree.frostbell",
  characterId: "character.frostbell",
  name: "霜铃客的回音",
  pointsPerLevel: 1,
  skills: {
    E: {
      slot: "E", id: "skill.frost.shard", name: "霜铃飞刃",
      description: "沿瞄准方向掷出冰刃，落点凝成减速冰面，遇火化作蒸汽。", baseCooldown: 4.5,
    },
    Q: {
      slot: "Q", id: "skill.frost.ring", name: "寒潮回响",
      description: "在瞄准处展开寒潮，冰霜覆盖的敌人会减速。", baseCooldown: 22,
    },
  },
  nodes: [
    frost("tune", "E", "清响", "冰刃伤害提高 12%。", 1, { kind: "damage", multiplier: 1.12 }),
    frost("chime", "E", "复音", "每次施放多掷出 1 枚冰刃。", 2, { kind: "charges", add: 1 }, "tune", "blade"),
    frost("crystal", "E", "冰棱", "冰刃命中时的爆裂半径扩大 30%。", 1, { kind: "radius", multiplier: 1.3 }, "tune", "blade"),
    frost("thaw", "E", "融雪", "冰刃冷却时间缩短 16%。", 2, { kind: "cooldown", multiplier: .84 }, "tune"),
    frost("rime", "E", "雾凇", "冰刃伤害再提高 20%。", 3, { kind: "damage", multiplier: 1.2 }, "thaw"),
    frost("echo", "Q", "长鸣", "冰霜场持续时间延长 20%。", 1, { kind: "duration", multiplier: 1.2 }),
    frost("glacier", "Q", "冰川", "寒潮爆发半径扩大 22%。", 2, { kind: "radius", multiplier: 1.22 }, "echo", "winter"),
    frost("hail", "Q", "落雹", "寒潮伤害提高 25%。", 2, { kind: "damage", multiplier: 1.25 }, "echo", "winter"),
    frost("wintertide", "Q", "潮汐", "寒潮冷却时间缩短 18%。", 3, { kind: "cooldown", multiplier: .82 }, "echo"),
  ],
};

const storm = branch("skill.storm.");

export const STORMCALLER_TREE: CharacterSkillTreeDefinition = {
  id: "tree.stormcaller",
  characterId: "character.stormcaller",
  name: "引雷师的导律",
  pointsPerLevel: 1,
  skills: {
    E: {
      slot: "E", id: "skill.storm.fork", name: "分岔电弧",
      description: "放出电弧，触敌后向附近的其他目标传导。", baseCooldown: 6,
    },
    Q: {
      slot: "Q", id: "skill.storm.eye", name: "风暴之眼",
      description: "在瞄准处引来雷暴，间歇打击范围内的敌人。", baseCooldown: 25,
    },
  },
  nodes: [
    storm("coil", "E", "绕线", "电弧冷却时间缩短 10%。", 1, { kind: "cooldown", multiplier: .9 }),
    storm("forked", "E", "并联", "每次施放多发出 1 道电弧。", 2, { kind: "charges", add: 1 }, "coil", "conduit"),
    storm("charge", "E", "蓄势", "电弧伤害提高 30%。", 2, { kind: "damage", multiplier: 1.3 }, "coil", "conduit"),
    storm("arc", "E", "电晕", "电弧命中时的爆裂半径扩大 20%。", 1, { kind: "radius", multiplier: 1.2 }, "coil"),
    storm("surge", "E", "脉冲", "电弧伤害提高 18%。", 3, { kind: "damage", multiplier: 1.18 }, "arc"),
    storm("thunder", "Q", "惊雷", "雷暴伤害提高 15%。", 1, { kind: "damage", multiplier: 1.15 }),
    storm("resonance", "Q", "余震", "引雷区持续时间延长 20%。", 2, { kind: "duration", multiplier: 1.2 }, "thunder", "sky"),
    storm("flash", "Q", "疾闪", "雷暴冷却时间缩短 18%。", 2, { kind: "cooldown", multiplier: .82 }, "thunder", "sky"),
    storm("horizon", "Q", "天幕", "雷暴爆发半径扩大 25%。", 3, { kind: "radius", multiplier: 1.25 }, "thunder"),
  ],
};
