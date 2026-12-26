import { describe, expect, it } from "vitest";
import { APPRENTICE_WAND, CHANTRY_WAND, GAMBLER_WAND, SPELLS } from "@spellweft/game-data";
import { createWandState, evaluateCast } from "@spellweft/spell-core";
import { departureIssue, openingWand, placeCard, previewLoadout, usesLabel } from "../src/hub/components/wand/loadout";

describe("第 44 轮 · 永久法杖装配", () => {
  const saved = ["spell.spark", "spell.icicle", null, null, null];

  it("在空槽装入、替换和移除均不直接改动已保存的实例", () => {
    const frozen = Object.freeze([...saved]);
    const added = placeCard(frozen, 4, "spell.haste");
    expect(added).toEqual(["spell.spark", "spell.icicle", null, null, "spell.haste"]);
    expect(placeCard(added, 1, "spell.trigger")).toEqual(["spell.spark", "spell.trigger", null, null, "spell.haste"]);
    expect(placeCard(added, 4, null)).toEqual(saved);
    expect(frozen).toEqual(saved);
  });

  it("已装入的法术在两个占用槽间互换，在空槽间移动，不复制卡牌", () => {
    const swapped = placeCard(saved, 1, "spell.spark");
    expect(swapped).toEqual(["spell.icicle", "spell.spark", null, null, null]);
    expect(placeCard(swapped, 3, "spell.icicle")).toEqual([null, "spell.spark", null, "spell.icicle", null]);
    expect(placeCard(swapped, 3, null)).toEqual(swapped);
  });

  it("边界操作不能给法杖扩容或改变原槽", () => {
    for (const target of [-1, 0.5, saved.length, Infinity]) expect(placeCard(saved, target, "spell.bolt")).toEqual(saved);
  });

  it("按开局属性预览，不污染法杖模板", () => {
    const wand = openingWand(APPRENTICE_WAND, { maxHealth: 0, maxMana: 8.5, manaRegen: 2.5 });
    expect(wand.manaMax).toEqual(APPRENTICE_WAND.manaMax + 8);
    expect(wand.manaRegen).toEqual(APPRENTICE_WAND.manaRegen + 2.5);
  });

  it("空杖、纯修正器和首发法力不足时说明不能出发的原因", () => {
    expect(departureIssue(previewLoadout(CHANTRY_WAND, [null, null, null]))).toContain("投射物");
    expect(departureIssue(previewLoadout(APPRENTICE_WAND, ["spell.haste", null, null, null, null]))).toContain("投射物");
    expect(departureIssue(previewLoadout({ ...APPRENTICE_WAND, manaMax: 1 }, saved))).toContain("法力不足");
  });

  it("0 次与无限次在界面上严格区分", () => {
    expect(usesLabel()).toBe("不限次数");
    expect(usesLabel(0)).toBe("0 次，抽到即弃");
    expect(usesLabel(3)).toBe("3 次");
  });

  it.each([
    { label: "洗牌", wand: GAMBLER_WAND, slots: saved },
    { label: "常驻", wand: CHANTRY_WAND, slots: ["spell.haste", "spell.icicle", "spell.spark"] },
    { label: "修正", wand: APPRENTICE_WAND, slots: ["spell.sharpen", "spell.heavy", null, null, null] },
    { label: "多重施法", wand: APPRENTICE_WAND, slots: ["spell.double", "spell.spark", "spell.icicle", null, null] },
    { label: "触发", wand: APPRENTICE_WAND, slots: ["spell.trigger", "spell.icicle", null, null, null] },
  ])("$label 首发预览与真实求值的投射物、法力、顺序及载荷一致", ({ wand, slots }) => {
    const view = previewLoadout(wand, slots);
    const result = evaluateCast({ build: { wandId: wand.id, slots }, wand, catalog: SPELLS, state: createWandState(wand), time: 0 });
    if (!result.ok) throw new Error(result.reason);
    expect(departureIssue(view)).toBe("");
    const first = view.casts[0];
    expect(first.drawOrder).toEqual(result.plan.drawOrder);
    expect(first.manaCost).toBeCloseTo(result.plan.manaCost, 2);
    expect(first.alwaysCast.map(s => s.spellId)).toEqual(result.plan.alwaysCastSpells);
    expect(first.projectiles.map(p => p.spellId)).toEqual(result.plan.projectiles.map(p => p.spellId));
    for (const [index, projectile] of result.plan.projectiles.entries()) {
      expect(first.projectiles[index].damage).toBeCloseTo(projectile.damage, 2);
      expect(first.projectiles[index].modifiers.map(m => m.spellId)).toEqual(projectile.appliedModifiers);
      expect(first.projectiles[index].trigger?.projectiles.map(p => p.spellId)).toEqual(
        projectile.onHit?.projectiles.map(p => p.spellId),
      );
    }
  });
});
