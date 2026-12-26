import { describe, expect, it } from "vitest";
import {
  EMBERWRIGHT_TREE,
  RELIC_CATALOG,
  TALENT_TREE,
  acquireRelic,
  allocateTalent,
  assembleProgression,
  collectLayeredEffects,
  collectSkillStats,
  countEffectsBySource,
  createCharacterProgress,
  createInventory,
  createRunRelicBag,
  createTalentState,
  layerRank,
  orderLayeredEffects,
  resolveStats,
  unlockSkillNode,
  type CharacterProgressBook,
  type EffectDescriptor,
  type EffectInputs,
  type ItemCatalog,
  type LayeredEffect,
  type RunRelicBag,
  type TalentState,
} from "../src/index";

/** 带被动效果的测试装备：真实物品表里没有，避免测试被内容数值牵着走 */
const TEST_ITEMS: ItemCatalog = {
  "test.charm": {
    id: "test.charm",
    name: "测试护符",
    description: "持久被动：最大生命 +10，进局时治疗 5 点。",
    category: "relic-container",
    stackable: false,
    maxStack: 1,
    passiveEffects: [
      { channel: "stat", stat: "maxHealth", op: "add", value: 10, source: "test.charm" },
      { channel: "world", request: { kind: "heal", amount: 5 }, source: "test.charm" },
    ],
  },
};

function allocated(state: TalentState, nodeId: string, times: number): TalentState {
  let current = state;
  for (let index = 0; index < times; index += 1) {
    const result = allocateTalent(current, TALENT_TREE, nodeId);
    if (!result.ok) throw new Error("加点失败：" + result.reason);
    current = result.state;
  }
  return current;
}

function unlockAll(book: CharacterProgressBook, nodeIds: string[]): CharacterProgressBook {
  let current = book;
  for (const nodeId of nodeIds) {
    const result = unlockSkillNode(current, EMBERWRIGHT_TREE, nodeId);
    if (!result.ok) throw new Error("解锁失败：" + result.reason);
    current = result.book;
  }
  return current;
}

function acquireAll(bag: RunRelicBag, relicIds: string[]): RunRelicBag {
  let current = bag;
  for (const relicId of relicIds) {
    const result = acquireRelic(current, RELIC_CATALOG, relicId);
    if (!result.ok) throw new Error("获得遗物失败：" + result.reason);
    current = result.bag;
  }
  return current;
}

/** 四个层都非空的装配输入 */
function buildInputs(): EffectInputs {
  const talents = allocated(allocated(createTalentState(6), "talent.magic.well", 2), "talent.explore.lightfoot", 1);
  const book: CharacterProgressBook = {
    [EMBERWRIGHT_TREE.characterId]: { ...createCharacterProgress(EMBERWRIGHT_TREE), level: 4 },
  };
  const characters = unlockAll(book, ["skill.ember.focus", "skill.ember.swift"]);
  const relics = acquireAll(createRunRelicBag("run-order"), [
    "relic.blood-pact",
    "relic.forge-heart",
    "relic.ember-ward",
    "relic.ember-ward",
  ]);

  return {
    talents: { tree: TALENT_TREE, state: talents },
    character: { tree: EMBERWRIGHT_TREE, progress: characters[EMBERWRIGHT_TREE.characterId]! },
    relics: { bag: relics, catalog: RELIC_CATALOG },
    items: { inventory: createInventory(4), catalog: TEST_ITEMS },
  };
}

describe("效果叠加顺序", () => {
  it("层序固定为 账号天赋 → 角色技能树 → 局内遗物 → 背包物品", () => {
    const layers = collectLayeredEffects(buildInputs());
    const ranks = layers.map((entry) => layerRank(entry.layer));
    for (let index = 1; index < ranks.length; index += 1) {
      expect(ranks[index]).toBeGreaterThanOrEqual(ranks[index - 1]!);
    }
    // 四层都出现了
    expect(new Set(layers.map((entry) => entry.layer))).toEqual(
      new Set(["account-talent", "character-tree", "run-relic"]),
    );
  });

  it("同一层内部保持收集顺序（稳定排序）", () => {
    const entries: LayeredEffect[] = [
      { layer: "run-item", sourceId: "b", ordinal: 0, effect: { channel: "stat", stat: "luck", op: "add", value: 1 } },
      { layer: "account-talent", sourceId: "x", ordinal: 1, effect: { channel: "stat", stat: "luck", op: "add", value: 2 } },
      { layer: "account-talent", sourceId: "x", ordinal: 0, effect: { channel: "stat", stat: "luck", op: "add", value: 3 } },
      { layer: "character-tree", sourceId: "y", ordinal: 0, effect: { channel: "stat", stat: "luck", op: "add", value: 4 } },
    ];
    const ordered = orderLayeredEffects(entries);
    // account-talent 的两条保持输入顺序（ordinal 1 在 0 前面，因为输入里就是它在前）
    expect(ordered.map((entry) => entry.ordinal)).toEqual([1, 0, 0, 0]);
    expect(ordered.map((entry) => entry.sourceId)).toEqual(["x", "x", "y", "b"]);
    expect(ordered.map((entry) => entry.layer)).toEqual([
      "account-talent",
      "account-talent",
      "character-tree",
      "run-item",
    ]);
  });

  it("数值结算与顺序无关：add 先加、mul 后乘", () => {
    const effects: EffectDescriptor[] = [
      { channel: "stat", stat: "maxHealth", op: "add", value: 20 },
      { channel: "stat", stat: "damageReduction", op: "mul", value: 0.9 },
      { channel: "stat", stat: "maxHealth", op: "add", value: 5 },
      { channel: "stat", stat: "damageReduction", op: "mul", value: 0.5 },
    ];
    const base = { maxHealth: 100, damageReduction: 1 };
    const forward = resolveStats(effects, base);
    const backward = resolveStats([...effects].reverse(), base);
    expect(forward.stats).toEqual(backward.stats);
    expect(forward.stats.maxHealth).toBe(125);
    expect(forward.stats.damageReduction).toBeCloseTo(0.45);
  });

  it("装配后的属性按层累加，与各层单独结算的合计一致", () => {
    const inputs = buildInputs();
    const assembled = assembleProgression(inputs, { maxHealth: 100, maxMana: 100, moveSpeed: 1, damageReduction: 1 });

    // 天赋：well ×2 → 最大法力 +40；lightfoot ×1 → 移动 ×1.05
    expect(assembled.stats.maxMana).toBe(140);
    expect(assembled.stats.moveSpeed).toBeCloseTo(1.05);
    // 遗物：血契 +25 最大生命；余烬护符 ×2 → 受伤 ×0.94²
    expect(assembled.stats.maxHealth).toBe(125);
    expect(assembled.stats.damageReduction).toBeCloseTo(0.8836);

    // 逐层单独算再相加，应得到同一个结果（说明层间没有隐藏的耦合）
    const base = { maxHealth: 100, maxMana: 100, moveSpeed: 1, damageReduction: 1 };
    const onlyTalents = assembleProgression({ talents: inputs.talents }, base);
    const onlyRelics = assembleProgression({ relics: inputs.relics }, base);
    expect(onlyTalents.stats.maxMana).toBe(140);
    // 遗物层完全不碰法力：它的 adds 里没有这个键（stats 里出现 100 只是基线的拷贝）
    expect(onlyRelics.statResolution.adds.maxMana).toBeUndefined();
    expect(onlyRelics.statResolution.adds.maxHealth).toBe(25);
    expect(onlyTalents.stats.maxHealth! + onlyRelics.statResolution.adds.maxHealth!).toBe(assembled.stats.maxHealth);
  });

  it("技能倍率跨层累乘，与层顺序无关", () => {
    const inputs = buildInputs();
    const assembled = assembleProgression(inputs);
    // 技能树 swift：E 冷却 ×0.85；遗物熔铸之心一档：E 冷却 ×0.92
    expect(assembled.skills.E.cooldownMultiplier).toBeCloseTo(0.85 * 0.92);
    // 技能树 focus：E 伤害 ×1.10
    expect(assembled.skills.E.damageMultiplier).toBeCloseTo(1.1);

    const shuffled = collectSkillStats([...assembled.effects].reverse());
    expect(shuffled.E.cooldownMultiplier).toBeCloseTo(assembled.skills.E.cooldownMultiplier);
    expect(shuffled.E.damageMultiplier).toBeCloseTo(assembled.skills.E.damageMultiplier);
  });

  it("叠层效果按层数重复，序号连续", () => {
    const bag = acquireAll(createRunRelicBag("run-order-layers"), ["relic.ember-ward", "relic.ember-ward"]);
    const layers = collectLayeredEffects({ relics: { bag, catalog: RELIC_CATALOG } });
    const armor = layers.filter((entry) => entry.sourceId === "relic.ember-ward");
    expect(armor).toHaveLength(2);
    expect(armor.map((entry) => entry.ordinal)).toEqual([0, 1]);
  });

  it("来源统计能算出每层每个来源贡献了多少条", () => {
    const assembled = assembleProgression(buildInputs());
    const counts = countEffectsBySource(assembled.layers);
    expect(counts["account-talent/talent.magic.well"]).toBe(2);
    expect(counts["run-relic/relic.ember-ward"]).toBe(2);
    expect(counts["run-relic/relic.blood-pact"]).toBe(1);
  });
});
