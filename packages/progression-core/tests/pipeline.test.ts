import { describe, expect, it } from "vitest";
import {
  ACTION_BAR_SLOTS,
  EMBERWRIGHT_TREE,
  RELIC_CATALOG,
  TALENT_TREE,
  acquireRelic,
  actionBarFor,
  allocateTalent,
  assembleMetaProgression,
  assembleProgression,
  createCharacterProgress,
  createInventory,
  createRunRelicBag,
  createTalentState,
  effectPhase,
  unlockSkillNode,
  validateCharacterSkillTree,
  type CharacterProgressBook,
  type CharacterProgressState,
  type ItemCatalog,
} from "../src/index";

const TEST_ITEMS: ItemCatalog = {
  "test.charm": {
    id: "test.charm",
    name: "测试护符",
    description: "被动：最大生命 +10、进局治疗 5、附赠一瓶药剂。",
    category: "relic-container",
    stackable: false,
    maxStack: 1,
    relicSlots: 1,
    passiveEffects: [
      { channel: "stat", stat: "maxHealth", op: "add", value: 10, source: "test.charm" },
      { channel: "world", request: { kind: "heal", amount: 5 }, source: "test.charm" },
      { channel: "item", kind: "grant", itemId: "item.heal-potion", count: 1, source: "test.charm" },
    ],
  },
};

function talentsWithWell(): ReturnType<typeof createTalentState> {
  const result = allocateTalent(createTalentState(4), TALENT_TREE, "talent.magic.well");
  if (!result.ok) throw new Error("加点失败：" + result.reason);
  return result.state;
}

function progressWithFocus(): CharacterProgressState {
  const book: CharacterProgressBook = {
    [EMBERWRIGHT_TREE.characterId]: { ...createCharacterProgress(EMBERWRIGHT_TREE), level: 3 },
  };
  const result = unlockSkillNode(book, EMBERWRIGHT_TREE, "skill.ember.focus");
  if (!result.ok) throw new Error("解锁失败：" + result.reason);
  return result.progress;
}

describe("装配管线", () => {
  it("空输入也能装配，且操作栏恒为 E / Q", () => {
    const assembled = assembleProgression({});
    expect(assembled.layers).toEqual([]);
    expect(assembled.stats).toEqual({});
    expect(assembled.skills.E.damageMultiplier).toBe(1);
    expect(assembled.skills.Q.cooldownMultiplier).toBe(1);
    expect(assembled.actionBarSlots).toEqual(["E", "Q"]);
    expect([...ACTION_BAR_SLOTS]).toEqual(["E", "Q"]);
  });

  it("四层效果合成一份属性表", () => {
    const relicResult = acquireRelic(createRunRelicBag("run-pipeline"), RELIC_CATALOG, "relic.blood-pact");
    if (!relicResult.ok) throw new Error("遗物获取失败");
    const assembled = assembleProgression(
      {
        talents: { tree: TALENT_TREE, state: talentsWithWell() },
        character: { tree: EMBERWRIGHT_TREE, progress: progressWithFocus() },
        relics: { bag: relicResult.bag, catalog: RELIC_CATALOG },
        items: { inventory: createInventory(4), catalog: TEST_ITEMS },
      },
      { maxMana: 100, maxHealth: 100 },
    );

    expect(assembled.stats.maxMana).toBe(120); // 天赋 +20
    expect(assembled.stats.maxHealth).toBe(125); // 遗物 +25
    expect(assembled.skills.E.damageMultiplier).toBeCloseTo(1.1);
  });

  it("背包里的被动效果参与装配，但用掉就消失", () => {
    const withCharm = createInventory(4);
    const inventory = {
      capacity: withCharm.capacity,
      slots: [{ itemId: "test.charm", count: 1 }],
    };
    const assembled = assembleProgression({ items: { inventory, catalog: TEST_ITEMS } }, { maxHealth: 100 });
    expect(assembled.stats.maxHealth).toBe(110);
    expect(assembled.runStartRequests).toEqual([{ kind: "heal", amount: 5 }]);
    expect(assembled.itemGrants).toEqual([
      { channel: "item", kind: "grant", itemId: "item.heal-potion", count: 1, source: "test.charm" },
    ]);

    // 背包清空后就不再提供任何收益
    const empty = assembleProgression({ items: { inventory: createInventory(4), catalog: TEST_ITEMS } }, { maxHealth: 100 });
    expect(empty.stats.maxHealth).toBe(100);
    expect(empty.runStartRequests).toEqual([]);
  });

  it("触发描述符全部保留，按阶段过滤交给事件层", () => {
    const relicResult = acquireRelic(createRunRelicBag("run-triggers"), RELIC_CATALOG, "relic.hunter-eye");
    if (!relicResult.ok) throw new Error("遗物获取失败");
    const assembled = assembleProgression({
      relics: { bag: relicResult.bag, catalog: RELIC_CATALOG },
    });
    expect(assembled.triggers).toHaveLength(1);
    expect(assembled.triggers[0]?.on).toBe("on-kill");
    // 触发不是 run-start 效果，不该进装配期的请求列表
    expect(assembled.runStartRequests).toEqual([]);
    expect(effectPhase(assembled.triggers[0]!)).toBe("live");
  });

  it("effectPhase 把 run-start / run-end 的触发归到对应阶段", () => {
    expect(
      effectPhase({ channel: "relic-trigger", on: "run-start", actions: [] }),
    ).toBe("run-start");
    expect(effectPhase({ channel: "relic-trigger", on: "run-end", actions: [] })).toBe("run-end");
    expect(effectPhase({ channel: "relic-trigger", on: "on-kill", actions: [] })).toBe("live");
    expect(effectPhase({ channel: "stat", stat: "luck", op: "add", value: 1 })).toBe("run-start");
  });

  it("局外装配只吃天赋与角色层，不受局内状态影响", () => {
    const meta = assembleMetaProgression({
      talents: { tree: TALENT_TREE, state: talentsWithWell() },
      character: { tree: EMBERWRIGHT_TREE, progress: progressWithFocus() },
    });
    expect(meta.stats.maxMana).toBe(20);
    expect(meta.layers.every((entry) => entry.layer !== "run-relic")).toBe(true);
    expect(meta.triggers).toEqual([]);
  });

  it("操作栏只有两格，且技能树校验阻止出现第三个主动技能", () => {
    const bar = actionBarFor(EMBERWRIGHT_TREE, progressWithFocus());
    expect(bar.map((entry) => entry.slot)).toEqual(["E", "Q"]);
    expect(bar[0]?.skillId).toBe(EMBERWRIGHT_TREE.skills.E.id);
    expect(bar[0]?.runtime.damageMultiplier).toBeCloseTo(1.1);

    const broken = {
      ...EMBERWRIGHT_TREE,
      skills: {
        ...EMBERWRIGHT_TREE.skills,
        // 故意多塞一个 R 技能：必须被判非法
        R: { slot: "R" as never, id: "skill.ember.extra", name: "非法技能", description: "", baseCooldown: 1 },
      },
    };
    expect(validateCharacterSkillTree(broken)).toContain("unexpected-slot-R");
    expect(validateCharacterSkillTree(EMBERWRIGHT_TREE)).toEqual([]);
  });
});
