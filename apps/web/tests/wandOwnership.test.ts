import { describe, expect, it } from "vitest";
import {
  DEFAULT_OWNED_WAND_IDS,
  INITIAL_LIBRARY,
  normalizeProfile,
  normalizeWandFields,
  STARTING_WAND,
  WAND_CATALOG,
  WAND_UNLOCK_RULES,
  createInitialProfile,
  ownedWandIdsOf,
  wandById,
  wandTraitSummary,
  withWandUnlocks,
  type HubProfile,
} from "../src/hub/data/content";

/**
 * 第 43 轮 · 法杖拥有/解锁契约
 *
 * 这里守的是「新功能不能把老档玩坏」这条线：
 * 缺字段、脏 id、未解锁 id、调试杖都必须收敛成一个能开局的合法列表，
 * 而不是抛错或让玩家选中一把用不了的杖。
 */

function profileWith(patch: Partial<HubProfile>): HubProfile {
  return { ...createInitialProfile("测试", null, "local"), ...patch };
}

describe("法杖拥有列表：任何输入都要收敛成可开局的合法列表", () => {
  it("老档没有该字段时回退到初始杖（按任务书口径：缺字段 = 用 STARTING_WAND）", () => {
    const owned = ownedWandIdsOf({ ownedWandIds: undefined });
    expect(owned).toEqual([STARTING_WAND.id]);
  });

  it("新档则直接带两把杖，保证新号也能立刻看到「选择」这件事", () => {
    const fresh = createInitialProfile("新人", null, "local");
    expect(ownedWandIdsOf(fresh)).toEqual([...DEFAULT_OWNED_WAND_IDS]);
    expect(DEFAULT_OWNED_WAND_IDS.length).toBeGreaterThanOrEqual(2);
    expect(fresh.selectedWandId).toBe(STARTING_WAND.id);
  });

  it("脏 id / 非字符串 / 调试杖全部过滤，但初始杖必须补回来", () => {
    const owned = ownedWandIdsOf({
      ownedWandIds: ["wand.sandbox", "wand.不存在的杖", 42 as unknown as string],
    } as unknown as Pick<HubProfile, "ownedWandIds">);
    expect(owned).toEqual([STARTING_WAND.id]);
    expect(owned).not.toContain("wand.sandbox");
  });

  it("已有字段时取并集：玩家手里的杖绝不能被「重建列表」洗掉", () => {
    // 回归 Tester 的观察：写过 ownedWandIds 的档案经过归一化后，
    // 原本拥有的常驻法杖不能消失（旧实现等于「默认池有什么就是什么」）。
    const owned = ownedWandIdsOf({ ownedWandIds: ["wand.chantry"] });
    expect(owned).toContain("wand.chantry");
    expect(owned).toContain(STARTING_WAND.id);

    const profile = profileWith({ ownedWandIds: ["wand.chantry"], selectedWandId: "wand.chantry" });
    const fixed = normalizeWandFields(profile);
    expect(fixed.ownedWandIds).toContain("wand.chantry");
    expect(fixed.selectedWandId).toBe("wand.chantry");
  });

  it("按战绩应得的解锁也并进并集：字段缺失的老档不会丢掉已打出来的杖", () => {
    const veteran = profileWith({
      ownedWandIds: undefined,
      stats: { runs: 5, victories: 3, totalKills: 0, bestSurvival: 0 },
    });
    const owned = ownedWandIdsOf(veteran);
    for (const rule of WAND_UNLOCK_RULES) {
      if (rule.victories <= 3) expect(owned).toContain(rule.wandId);
    }
  });

  it("顺序稳定：同样的集合，输出与声明顺序一致（UI 不会因读档顺序抖动）", () => {
    const a = ownedWandIdsOf({ ownedWandIds: ["wand.croupier", "wand.apprentice"] });
    const b = ownedWandIdsOf({ ownedWandIds: ["wand.apprentice", "wand.croupier"] });
    expect(a).toEqual(b);
  });
});

describe("归一化：所有写入口共用一份兜底（setProfile 里调用）", () => {
  it("老档（缺字段）被补齐成初始杖，且不抛错", () => {
    const legacy = profileWith({ ownedWandIds: undefined, selectedWandId: undefined });
    const fixed = normalizeWandFields(legacy);
    expect(fixed.ownedWandIds).toEqual([STARTING_WAND.id]);
    expect(fixed.selectedWandId).toBe(STARTING_WAND.id);
    // 其它字段必须原样保留，不能因为补字段把档案洗掉
    expect(fixed.nickname).toBe(legacy.nickname);
    expect(fixed.meta).toBe(legacy.meta);
  });

  it("选中未拥有的杖时回退到第一把已拥有的杖", () => {
    const profile = profileWith({ ownedWandIds: ["wand.apprentice"], selectedWandId: "wand.croupier" });
    expect(normalizeWandFields(profile).selectedWandId).toBe("wand.apprentice");
  });

  it("已经合法的档案原样返回（同一引用，避免每次 setProfile 都触发重存）", () => {
    const ok = profileWith({ ownedWandIds: ["wand.apprentice"], selectedWandId: "wand.apprentice" });
    expect(normalizeWandFields(ok)).toBe(ok);
  });
});

describe("初始法术迁移：老档也要拿得到冰锥（只增不减 + 幂等）", () => {
  it("老档只有两张电系弹时补上冰锥，且原有顺序一个都不动", () => {
    const legacy = profileWith({});
    const oldLibrary = { ...legacy.meta.library, unlocked: ["spell.spark", "spell.spark_bolt"] };
    const fixed = normalizeProfile({ ...legacy, meta: { ...legacy.meta, library: oldLibrary } });

    expect(fixed.meta.library.unlocked).toContain("spell.icicle");
    // 原有两项仍在原位：迁移只允许在末尾追加
    expect(fixed.meta.library.unlocked.slice(0, 2)).toEqual(["spell.spark", "spell.spark_bolt"]);
    // 研究点与版本号不许被这次迁移动到
    expect(fixed.meta.library.researchPoints).toBe(oldLibrary.researchPoints);
    expect(fixed.version).toBe(legacy.version);
  });

  it("已经含冰锥的档案归一化后是同一个对象（幂等，不会每次读档都重存）", () => {
    const fresh = profileWith({});
    expect(fresh.meta.library.unlocked).toEqual(expect.arrayContaining([...INITIAL_LIBRARY]));
    expect(normalizeProfile(fresh)).toBe(fresh);
  });

  it("只增不减：玩家自己解锁的其它法术一个都不能丢", () => {
    const legacy = profileWith({});
    const unlocked = ["spell.fireball", "spell.spark"];
    const fixed = normalizeProfile({
      ...legacy,
      meta: { ...legacy.meta, library: { ...legacy.meta.library, unlocked } },
    });
    for (const spellId of unlocked) {
      expect(fixed.meta.library.unlocked).toContain(spellId);
    }
    expect(fixed.meta.library.unlocked.length).toBe(unlocked.length + INITIAL_LIBRARY.filter((id) => !unlocked.includes(id)).length);
  });
});

describe("法杖解锁：只读已有的 victories，没有新解锁时原样返回", () => {
  it("0 胜：不改档（同一个对象引用，避免无意义重存）", () => {
    const profile = profileWith({ stats: { runs: 3, victories: 0, totalKills: 0, bestSurvival: 0 } });
    expect(withWandUnlocks(profile)).toBe(profile);
  });

  it("首次胜利后拿到 Always Cast 杖，且不重复发", () => {
    const first = WAND_UNLOCK_RULES.find((rule) => rule.victories === 1);
    expect(first, "解锁表必须至少有一条首次胜利可得的杖").toBeTruthy();
    const won = profileWith({ stats: { runs: 1, victories: 1, totalKills: 0, bestSurvival: 0 } });
    const after = withWandUnlocks(won);
    expect(ownedWandIdsOf(after)).toContain(first!.wandId);
    // 再结算一次不应重复追加
    expect(ownedWandIdsOf(withWandUnlocks(after))).toEqual(ownedWandIdsOf(after));
  });

  it("解锁表里的 id 必须都能在 WAND_CATALOG 里找到（不新造 id）", () => {
    for (const rule of WAND_UNLOCK_RULES) {
      expect(WAND_CATALOG[rule.wandId], rule.wandId + " 必须真实存在").toBeTruthy();
    }
  });
});

describe("法杖差异必须能被玩家看见（准备界面直接读这里）", () => {
  it("摘要至少覆盖 容量/法力/冷却/洗牌/Always Cast 五项", () => {
    const traits = wandTraitSummary(STARTING_WAND);
    expect(traits.length).toBeGreaterThanOrEqual(5);
    expect(traits.join(" ")).toContain("容量");
    // 洗牌与否必须显式写出（顺序固定 / 洗牌），不能只在真洗牌时才出现
    expect(traits.join(" ")).toMatch(/洗牌|顺序固定/);
    expect(traits.join(" ")).toContain("Always Cast");
  });

  it("默认两把杖的差异必须是结构性的（不只差一个洗牌标记）", () => {
    const [first, second] = DEFAULT_OWNED_WAND_IDS.map((id) => wandById(id));
    expect(first).toBeTruthy();
    expect(second, "新档必须有第二把杖可选").toBeTruthy();
    // 差异至少落在两项上：容量 / 法力 / 冷却 / Always Cast 数量
    const diffs = [
      first.capacity !== second.capacity,
      first.manaMax !== second.manaMax,
      first.castDelay !== second.castDelay,
      (first.alwaysCast ?? []).length !== (second.alwaysCast ?? []).length,
    ].filter(Boolean).length;
    expect(diffs, "默认两把杖只在洗牌上不同，不构成构筑决策").toBeGreaterThanOrEqual(2);
  });

  it("非法 id 回退初始杖，而不是崩", () => {
    expect(wandById("wand.nope").id).toBe(STARTING_WAND.id);
    expect(wandById(undefined).id).toBe(STARTING_WAND.id);
  });
});
