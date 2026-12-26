import { archetypeForLocation, archetypeLabel, generateWandLoot, rarityLabel } from "@spellweft/game-data";
import { describe, expect, it } from "vitest";

/**
 * 世界掉落法杖生成（Wand & Spell 0.3）的确定性测试。
 * 最核心的一条：**同一 (seed, locationId) 必须永远算出同一把**，
 * 否则「刷新页面不刷出另一把法杖」这条需求根本无法保证。
 */

describe("掉落确定性", () => {
  it("同一 seed + 地点永远得到同一把法杖", () => {
    const a = generateWandLoot({ seed: 12345, locationId: "loc.vault.3.7", kind: "hidden_vault", danger: 2 });
    const b = generateWandLoot({ seed: 12345, locationId: "loc.vault.3.7", kind: "hidden_vault", danger: 2 });
    expect(b).toEqual(a);
    expect(b.id).toBe(a.id);
  });

  it("不同地点即使 seed 相同也会产出不同法杖", () => {
    const a = generateWandLoot({ seed: 999, locationId: "loc.ruin.1.1", kind: "arcane_ruin", danger: 1 });
    const b = generateWandLoot({ seed: 999, locationId: "loc.ruin.1.2", kind: "arcane_ruin", danger: 1 });
    expect(a.id).not.toBe(b.id);
  });

  it("不同 seed 同一地点也会不同（换局不会拿到上一局那把）", () => {
    const a = generateWandLoot({ seed: 1, locationId: "loc.nest.2.2", kind: "elite_nest", danger: 1 });
    const b = generateWandLoot({ seed: 2, locationId: "loc.nest.2.2", kind: "elite_nest", danger: 1 });
    expect(a.id).not.toBe(b.id);
  });
});

describe("属性差异是真实差异", () => {
  it("槽位数与初装法术一致，不会超容", () => {
    for (const kind of ["hidden_vault", "arcane_ruin", "ore_vein", "elite_nest"]) {
      const loot = generateWandLoot({ seed: 7, locationId: "loc." + kind, kind, danger: 2 });
      expect(loot.slots).toHaveLength(loot.wand.capacity);
      for (const slot of loot.slots) {
        if (slot !== null) expect(slot.startsWith("spell.")).toBe(true);
      }
    }
  });

  it("三种原型的关键属性区间互不重叠（速射更快、爆破法力更大、连锁多次施法）", () => {
    const rapid = archetypeForLocation("elite_nest", "forest");
    const chain = archetypeForLocation("hidden_vault", "ruin");
    const demolition = archetypeForLocation("ore_vein", "mine");
    expect(rapid).toBe("rapid");
    expect(chain).toBe("chain");
    expect(demolition).toBe("demolition");

    // 用一组 seed 取样，确认原型带来的属性差异稳定存在
    const sample = (kind: string, biome: string) =>
      Array.from({ length: 12 }, (_, i) =>
        generateWandLoot({ seed: 100 + i, locationId: "loc.sample." + kind + "." + i, kind, biome, danger: 0 }),
      );
    const rapids = sample("elite_nest", "forest").filter((loot) => loot.archetype === "rapid");
    const demos = sample("ore_vein", "mine").filter((loot) => loot.archetype === "demolition");
    const chains = sample("hidden_vault", "ruin").filter((loot) => loot.archetype === "chain");
    expect(rapids.length).toBeGreaterThan(0);
    expect(demos.length).toBeGreaterThan(0);
    expect(chains.length).toBeGreaterThan(0);
    // 速射的施法延迟必须明显低于爆破
    const avg = (items: typeof rapids, pick: (loot: (typeof rapids)[number]) => number) =>
      items.reduce((sum, loot) => sum + pick(loot), 0) / items.length;
    expect(avg(rapids, (loot) => loot.wand.castDelay)).toBeLessThan(avg(demos, (loot) => loot.wand.castDelay));
    // 爆破的法力池上限必须明显高于速射
    expect(avg(demos, (loot) => loot.wand.manaMax)).toBeGreaterThan(avg(rapids, (loot) => loot.wand.manaMax));
    // 连锁天生多次施法
    expect(chains.some((loot) => loot.wand.spellsPerCast >= 2)).toBe(true);
  });

  it("只有稀有法杖带 Always Cast，且只放能独立生效的法术", () => {
    const all = Array.from({ length: 40 }, (_, i) =>
      generateWandLoot({ seed: 500 + i, locationId: "loc.rare." + i, kind: "hidden_vault", danger: 3 }),
    );
    const rares = all.filter((loot) => loot.rarity === "rare");
    expect(rares.length).toBeGreaterThan(0);
    const alwaysBanned = new Set(["spell.trigger", "spell.double", "spell.triple"]);
    for (const loot of all) {
      if (loot.rarity !== "rare") {
        expect(loot.wand.alwaysCast ?? []).toHaveLength(0);
        continue;
      }
      expect((loot.wand.alwaysCast ?? []).length).toBeGreaterThan(0);
      for (const spell of loot.wand.alwaysCast ?? []) {
        expect(alwaysBanned.has(String(spell))).toBe(false);
      }
    }
  });

  it("危险等级提高高品质概率", () => {
    const countRare = (danger: number) =>
      Array.from({ length: 60 }, (_, i) =>
        generateWandLoot({ seed: 9000 + i, locationId: "loc.d." + i, kind: "hidden_vault", danger }),
      ).filter((loot) => loot.rarity === "rare").length;
    expect(countRare(3)).toBeGreaterThanOrEqual(countRare(0));
    expect(rarityLabel("rare")).toBe("稀有");
    expect(archetypeLabel("demolition")).toBe("爆破挖掘");
  });
});
