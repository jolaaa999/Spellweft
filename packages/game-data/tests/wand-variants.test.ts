import { describe, expect, it } from "vitest";
import { MAX_ALWAYS_CAST_SLOTS } from "@spellweft/spell-core";
import {
  APPRENTICE_WAND,
  CHANTRY_WAND,
  CROUPIER_WAND,
  GAMBLER_WAND,
  SPELLS,
  WANDS,
  WAND_VARIANTS,
} from "../src/index";

/**
 * 法杖变体数据契约（Integration-0.3）。
 *
 * 这层测试守的是「洗牌 / Always Cast 在游戏里真的有东西可跑」：
 * 数据一旦指向不存在的法杖或法术，Spell Core 里再完整的语义也是空转。
 */

describe("法杖变体", () => {
  it("每个变体都指向注册表里真实存在的法杖，且标签非空", () => {
    expect(WAND_VARIANTS.length).toBeGreaterThanOrEqual(2);
    for (const variant of WAND_VARIANTS) {
      expect(WANDS[variant.wandId], variant.id + " 指向了不存在的法杖").toBeDefined();
      expect(variant.label.length).toBeGreaterThan(0);
    }
    // 变体 id 不重复，否则 V 键循环会跳着走
    expect(new Set(WAND_VARIANTS.map((v) => v.id)).size).toBe(WAND_VARIANTS.length);
  });

  it("洗牌法杖打开了 shuffle，且与起始法杖只差这一项", () => {
    expect(GAMBLER_WAND.shuffle).toBe(true);
    expect(APPRENTICE_WAND.shuffle).toBe(false);
    // 数值保持一致：验收时能把「洗牌」当成唯一变量
    expect(GAMBLER_WAND.capacity).toBe(APPRENTICE_WAND.capacity);
    expect(GAMBLER_WAND.spellsPerCast).toBe(APPRENTICE_WAND.spellsPerCast);
    expect(GAMBLER_WAND.castDelay).toBe(APPRENTICE_WAND.castDelay);
    expect(GAMBLER_WAND.rechargeTime).toBe(APPRENTICE_WAND.rechargeTime);
    expect(GAMBLER_WAND.manaMax).toBe(APPRENTICE_WAND.manaMax);
    expect(CROUPIER_WAND.shuffle).toBe(true);
  });

  it("常驻法杖的 alwaysCast 卡都在法术目录里，且不超过槽位上限", () => {
    for (const wand of [CHANTRY_WAND, CROUPIER_WAND]) {
      const alwaysCast = wand.alwaysCast ?? [];
      expect(alwaysCast.length).toBeGreaterThan(0);
      expect(alwaysCast.length).toBeLessThanOrEqual(MAX_ALWAYS_CAST_SLOTS);
      for (const spellId of alwaysCast) {
        if (spellId === null) continue;
        expect(SPELLS[spellId], wand.id + " 的常驻卡不在法术目录里：" + spellId).toBeDefined();
      }
    }
    // 起始法杖必须保持「没有 Always Cast」：原版起始杖没有这个能力
    expect(APPRENTICE_WAND.alwaysCast ?? []).toEqual([]);
  });

  it("洗牌法杖与常驻法杖的 id 都在 WANDS 注册表里（构建 WeaponContext 能找到）", () => {
    for (const wand of [APPRENTICE_WAND, GAMBLER_WAND, CHANTRY_WAND, CROUPIER_WAND]) {
      expect(WANDS[wand.id]).toBe(wand);
    }
  });
});
