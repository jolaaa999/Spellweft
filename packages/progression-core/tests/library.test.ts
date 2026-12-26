import { describe, expect, it } from "vitest";
import {
  DEFAULT_STARTING_SPELL_COUNT,
  SAMPLE_SPELLS,
  createSpellLibrary,
  grantResearch,
  isSpellUnlocked,
  rollStartingSpells,
  unlockSpell,
  validateStartingSpells,
  type SpellLibraryState,
  type SpellLike,
  type StartingSpellRoll,
  type StartingSpellRollOptions,
} from "../src/index";

const ALL_SPELL_IDS = Object.keys(SAMPLE_SPELLS);

function rollOrThrow(options: Parameters<typeof rollStartingSpells>[0]): StartingSpellRoll {
  const result = rollStartingSpells(options);
  if (!result.ok) throw new Error("预期抽样成功，实际失败：" + result.reason);
  return result.roll;
}

describe("永久法术库", () => {
  it("默认从已解锁法术里抽 3 个", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS);
    const roll = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed: 1 });
    expect(DEFAULT_STARTING_SPELL_COUNT).toBe(3);
    expect(roll.count).toBe(3);
    expect(roll.spellIds).toHaveLength(3);
    // 抽出来的必须是已永久解锁的法术，且互不重复
    expect(new Set(roll.spellIds).size).toBe(3);
    for (const id of roll.spellIds) expect(isSpellUnlocked(library, id)).toBe(true);
  });

  it("同一种子的抽样结果完全可复现", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS);
    const first = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed: "run-2026" });
    const second = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed: "run-2026" });
    expect(second).toEqual(first);

    // 换种子应该能抽出不同组合（抽 12 个种子，至少有一个不同）
    const variants = new Set<string>();
    for (let seed = 0; seed < 12; seed += 1) {
      variants.add(rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed }).spellIds.join(","));
    }
    expect(variants.size).toBeGreaterThan(1);
  });

  it("保底保证至少有一个能直接施放的基础法术", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS);
    // 池子里大量是修正器/多播/触发，随机 200 个种子都不能出现「全是辅助法术」的开局
    for (let seed = 0; seed < 200; seed += 1) {
      const roll = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed });
      const castables = roll.spellIds.filter((id) => SAMPLE_SPELLS[id]?.kind === "projectile");
      expect(castables.length).toBeGreaterThanOrEqual(1);
      // 保底的那个一定在结果里，且确实是投射物
      expect(roll.spellIds).toContain(roll.guaranteedCastableId);
      expect(SAMPLE_SPELLS[roll.guaranteedCastableId]?.kind).toBe("projectile");
    }
  });

  it("已解锁法术不足 3 个时按实际数量抽样", () => {
    const library = createSpellLibrary(["spell.spark", "spell.homing"]);
    const roll = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed: 7 });
    expect(roll.spellIds).toHaveLength(2);
    expect(roll.spellIds).toContain("spell.spark");
  });

  it("一个能直接施放的法术都没有时明确失败", () => {
    const library = createSpellLibrary(["spell.homing", "spell.double"]);
    const result = rollStartingSpells({ library, catalog: SAMPLE_SPELLS, seed: 3 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("no-castable-spell");
  });

  it("永久库为空时明确失败", () => {
    const result = rollStartingSpells({ library: createSpellLibrary(), catalog: SAMPLE_SPELLS, seed: 3 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty-library");
  });

  it("永久解锁是幂等的，不会重复扣研究点", () => {
    let library: SpellLibraryState = grantResearch(createSpellLibrary(), 10);
    const first = unlockSpell(library, "spell.fireball", 4);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    library = first.library;
    expect(library.researchPoints).toBe(6);
    expect(isSpellUnlocked(library, "spell.fireball")).toBe(true);

    const again = unlockSpell(library, "spell.fireball", 4);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe("already-unlocked");
    // 重复解锁不扣研究点、不改库存
    expect(again.library.researchPoints).toBe(6);
    expect(again.library.unlocked).toEqual(library.unlocked);
  });

  it("本局抽样不会改动永久库（两者是不同概念）", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS, 12);
    const snapshot = JSON.stringify(library);
    rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed: 42 });
    expect(JSON.stringify(library)).toBe(snapshot);
  });
});

/** 带法力消耗的法术目录：用来验证"抽到了但打不出去"能被拦住 */
const MANA_SPELLS: Readonly<Record<string, SpellLike>> = {
  "spell.cheap": { id: "spell.cheap", kind: "projectile", manaCost: 5 },
  "spell.expensive": { id: "spell.expensive", kind: "projectile", manaCost: 80 },
  "spell.mid": { id: "spell.mid", kind: "projectile", manaCost: 30 },
  "spell.sharpen": { id: "spell.sharpen", kind: "modifier", manaCost: 10 },
};

function rollOrThrowMana(options: StartingSpellRollOptions<SpellLike>): StartingSpellRoll {
  const result = rollStartingSpells(options);
  if (!result.ok) throw new Error("预期抽样成功，实际失败：" + result.reason);
  return result.roll;
}

describe("起始法术合法性与可施放性保障", () => {
  it("抽样结果自带 castableIds，且保底法术一定在其中", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS);
    for (let seed = 0; seed < 50; seed += 1) {
      const roll = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed });
      expect(roll.castableIds.length).toBeGreaterThanOrEqual(1);
      expect(roll.castableIds).toContain(roll.guaranteedCastableId);
      for (const id of roll.castableIds) expect(roll.spellIds).toContain(id);
      expect(validateStartingSpells(roll, { library, catalog: SAMPLE_SPELLS, seed })).toEqual([]);
    }
  });

  it("requireCastableCount 会按名额保底（这里要求 2 个）", () => {
    const library = createSpellLibrary(ALL_SPELL_IDS);
    for (let seed = 0; seed < 50; seed += 1) {
      const roll = rollOrThrow({ library, catalog: SAMPLE_SPELLS, seed, requireCastableCount: 2 });
      const castable = roll.spellIds.filter((id) => SAMPLE_SPELLS[id]?.kind === "projectile");
      expect(castable.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("manaCost 超过上限的法术不会被当成可施放保底", () => {
    const library = createSpellLibrary(Object.keys(MANA_SPELLS));
    // 上限 40：只有 cheap(5) 与 mid(30) 算能打出去，expensive(80) 不算
    for (let seed = 0; seed < 30; seed += 1) {
      const roll = rollOrThrowMana({ library, catalog: MANA_SPELLS, seed, maxManaCost: 40 });
      expect(roll.castableIds.length).toBeGreaterThanOrEqual(1);
      for (const id of roll.castableIds) {
        expect(MANA_SPELLS[id]!.manaCost!).toBeLessThanOrEqual(40);
      }
    }
  });

  it("可施放法术全都超预算时明确失败", () => {
    const library = createSpellLibrary(["spell.expensive", "spell.sharpen"]);
    const result = rollStartingSpells({ library, catalog: MANA_SPELLS, seed: 1, maxManaCost: 40 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("no-castable-spell");
  });

  it("castableKinds 可以按调用方需要改写", () => {
    const library = createSpellLibrary(["spell.cheap", "spell.sharpen"]);
    // 把 modifier 也算可施放后，就不会再报 no-castable-spell
    const roll = rollOrThrowMana({ library, catalog: MANA_SPELLS, seed: 4, castableKinds: ["projectile", "modifier"] });
    expect(roll.spellIds).toContain("spell.sharpen");
  });

  it("校验能识别被篡改的抽样结果", () => {
    const library = createSpellLibrary(["spell.cheap", "spell.mid"]);
    const roll = rollOrThrowMana({ library, catalog: MANA_SPELLS, seed: 9 });
    const options: StartingSpellRollOptions<SpellLike> = { library, catalog: MANA_SPELLS, seed: 9 };
    expect(validateStartingSpells(roll, options)).toEqual([]);

    // 1) 数量与实际列表不一致
    expect(validateStartingSpells({ ...roll, count: 5 }, options)).toContain("count-mismatch");
    // 2) 出现重复 id
    expect(validateStartingSpells({ ...roll, count: 2, spellIds: ["spell.cheap", "spell.cheap"], castableIds: ["spell.cheap"], guaranteedCastableId: "spell.cheap" }, options)).toContain("duplicate");
    // 3) 抽到了没有永久解锁的法术
    expect(validateStartingSpells({ ...roll, count: 1, spellIds: ["spell.expensive"], castableIds: [], guaranteedCastableId: "" }, options)).toContain("unknown-spell");
    // 4) 一个能打的都没有
    expect(
      validateStartingSpells(
        { ...roll, count: 1, spellIds: ["spell.sharpen"], castableIds: [], guaranteedCastableId: "" },
        { library: createSpellLibrary(["spell.sharpen"]), catalog: MANA_SPELLS, seed: 9 },
      ),
    ).toContain("missing-castable");
    // 5) 可施放法术超出法力预算
    expect(
      validateStartingSpells(
        { ...roll, count: 1, spellIds: ["spell.expensive"], castableIds: ["spell.expensive"], guaranteedCastableId: "spell.expensive" },
        { library: createSpellLibrary(["spell.expensive"]), catalog: MANA_SPELLS, seed: 9, maxManaCost: 40 },
      ),
    ).toContain("cost-too-high");
  });
});
