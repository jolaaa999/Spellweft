import { describe, expect, it } from "vitest";
import {
  EMBERWRIGHT_TREE,
  collectCharacterSkillEffects,
  computeSkillRuntime,
  createCharacterProgress,
  ensureCharacterProgress,
  missingPrerequisites,
  skillCooldown,
  unlockSkillNode,
  type CharacterProgressBook,
  type CharacterSkillTreeDefinition,
  type SkillUnlockResult,
} from "../src/index";

/** 断言解锁成功并取出新的多角色进度表 */
function unlocked(result: SkillUnlockResult): CharacterProgressBook {
  if (!result.ok) throw new Error("预期解锁成功，实际失败：" + result.reason);
  return result.book;
}

/** 依次解锁一串节点 */
function unlockAll(book: CharacterProgressBook, tree: CharacterSkillTreeDefinition, nodeIds: string[]): CharacterProgressBook {
  let current = book;
  for (const nodeId of nodeIds) {
    current = unlocked(unlockSkillNode(current, tree, nodeId));
  }
  return current;
}

/** 4 级角色 = 4 点技能点，够跑完大部分用例 */
const bookAtLevel4 = (): CharacterProgressBook => ({
  [EMBERWRIGHT_TREE.characterId]: { ...createCharacterProgress(EMBERWRIGHT_TREE), level: 4 },
});

describe("角色技能树", () => {
  it("前置节点未解锁时拒绝解锁并给出缺口", () => {
    const book = bookAtLevel4();
    const progress = ensureCharacterProgress(book, EMBERWRIGHT_TREE);
    expect(missingPrerequisites(EMBERWRIGHT_TREE, progress, "skill.ember.pierce")).toEqual(["skill.ember.focus"]);

    const result = unlockSkillNode(book, EMBERWRIGHT_TREE, "skill.ember.pierce");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("prerequisite");
  });

  it("互斥组内的节点不能同时激活", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, ["skill.ember.focus", "skill.ember.wide"]);
    const conflict = unlockSkillNode(book, EMBERWRIGHT_TREE, "skill.ember.pierce");
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.reason).toBe("exclusive");
  });

  it("显式 excludes 同样阻止同时激活", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, ["skill.ember.focus", "skill.ember.swift"]);
    const conflict = unlockSkillNode(book, EMBERWRIGHT_TREE, "skill.ember.twin");
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.reason).toBe("exclusive");
  });

  it("技能点不足时拒绝解锁", () => {
    // 1 级 = 1 点，点掉聚焦之后就点不起扩散了
    const book: CharacterProgressBook = {
      [EMBERWRIGHT_TREE.characterId]: createCharacterProgress(EMBERWRIGHT_TREE),
    };
    const afterFocus = unlockAll(book, EMBERWRIGHT_TREE, ["skill.ember.focus"]);
    const result = unlockSkillNode(afterFocus, EMBERWRIGHT_TREE, "skill.ember.wide");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not-enough-points");
  });

  it("同一个节点不能重复解锁", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, ["skill.ember.focus"]);
    const again = unlockSkillNode(book, EMBERWRIGHT_TREE, "skill.ember.focus");
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe("already-unlocked");
  });

  it("角色之间的技能树进度互不影响", () => {
    // 用同一棵树的结构造一个「第二角色」，验证进度表按 characterId 隔离
    const otherTree: CharacterSkillTreeDefinition = {
      ...EMBERWRIGHT_TREE,
      id: "tree.test-second",
      characterId: "character.test-second",
    };

    // 两个角色都预先给到 4 级技能点，否则测到的会是「点数不足」而不是「进度隔离」
    const shared: CharacterProgressBook = {
      ...bookAtLevel4(),
      "character.test-second": { ...createCharacterProgress(otherTree), level: 4 },
    };

    const book = unlockAll(shared, EMBERWRIGHT_TREE, ["skill.ember.focus", "skill.ember.swift"]);

    const emberProgress = ensureCharacterProgress(book, EMBERWRIGHT_TREE);
    expect(emberProgress.unlocked).toEqual(["skill.ember.focus", "skill.ember.swift"]);

    const otherProgress = ensureCharacterProgress(book, otherTree);
    expect(otherProgress.unlocked).toEqual([]);
    expect(otherProgress.spentPoints).toBe(0);

    // 第二角色没有任何加点 → E 技能的倍率应当还是 1
    expect(computeSkillRuntime(otherTree, otherProgress).E.cooldownMultiplier).toBe(1);
    expect(computeSkillRuntime(EMBERWRIGHT_TREE, emberProgress).E.cooldownMultiplier).toBeCloseTo(0.85);

    // 在第二角色上加点，也不会回写第一角色的进度
    const bookAfterSecond = unlockAll(book, otherTree, ["skill.ember.core"]);
    expect(ensureCharacterProgress(bookAfterSecond, EMBERWRIGHT_TREE).unlocked).toEqual([
      "skill.ember.focus",
      "skill.ember.swift",
    ]);
    expect(ensureCharacterProgress(bookAfterSecond, otherTree).unlocked).toEqual(["skill.ember.core"]);
  });

  it("技能树只改 E / Q 两个技能，不会冒出第三个按键槽", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, [
      "skill.ember.focus",
      "skill.ember.wide",
      "skill.ember.core",
    ]);
    const progress = ensureCharacterProgress(book, EMBERWRIGHT_TREE);
    const runtime = computeSkillRuntime(EMBERWRIGHT_TREE, progress);

    expect(Object.keys(runtime).sort()).toEqual(["E", "Q"]);
    // 扩散只改 E 的范围，Q 一点没动
    expect(runtime.E.radiusMultiplier).toBeCloseTo(1.2);
    expect(runtime.Q.radiusMultiplier).toBe(1);
    expect(runtime.E.damageMultiplier).toBeCloseTo(1.1);
    expect(runtime.Q.damageMultiplier).toBeCloseTo(1.15);
  });

  it("节点声明的 slot 会覆盖效果里的槽位，避免配错技能", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, ["skill.ember.core"]);
    const progress = ensureCharacterProgress(book, EMBERWRIGHT_TREE);
    const effects = collectCharacterSkillEffects(EMBERWRIGHT_TREE, progress);
    expect(effects).toHaveLength(1);
    const [effect] = effects;
    expect(effect.channel).toBe("skill");
    if (effect.channel === "skill") expect(effect.slot).toBe("Q");
  });

  it("技能冷却按倍率折算，基础值仍来自技能配置", () => {
    const book = unlockAll(bookAtLevel4(), EMBERWRIGHT_TREE, ["skill.ember.focus", "skill.ember.swift"]);
    const progress = ensureCharacterProgress(book, EMBERWRIGHT_TREE);
    expect(skillCooldown(EMBERWRIGHT_TREE, progress, "E")).toBeCloseTo(5 * 0.85);
    expect(skillCooldown(EMBERWRIGHT_TREE, progress, "Q")).toBeCloseTo(28);
  });
});
