import { describe, expect, it } from "vitest";
import { SPELLS } from "@spellweft/game-data";
import { createInitialProfile, type HubProfile } from "../src/hub/data/content";
import { activeFamiliar, familiarProgress, isFamiliarUnlocked, type FamiliarId } from "../src/hub/data/familiars";

function player(id?: string) {
  return { ...createInitialProfile("晚风", null, "local"), selectedFamiliarId: id };
}

describe("星灵伙伴", () => {
  it("新玩家只拥有露团，未选、未知或未解锁不会获得加成", () => {
    const p = player();
    expect(isFamiliarUnlocked(p, "dew")).toBe(true);
    for (const id of [undefined, "ember", "gale", "astral", "constructor", "no-such-spirit"]) {
      p.selectedFamiliarId = id;
      expect(activeFamiliar(p)).toBeNull();
    }
    expect(isFamiliarUnlocked(p, "constructor")).toBe(false);
  });

  const cases: [FamiliarId, number[], (p: HubProfile, n: number) => void, string, number[]][] = [
    ["dew", [0, 3, 8], (p, n) => { p.stats.runs = n; }, "pickupRadiusBonus", [0.4, 0.7, 1]],
    ["ember", [10, 60, 180], (p, n) => { p.stats.totalKills = n; }, "damageMultiplier", [1.03, 1.05, 1.08]],
    ["gale", [4, 7, 12], (p, n) => { p.meta.library.unlocked = Object.keys(SPELLS).slice(0, n); }, "moveSpeedMultiplier", [1.03, 1.05, 1.08]],
    ["astral", [1, 3, 6], (p, n) => { p.stats.victories = n; }, "damageTakenMultiplier", [0.97, 0.95, 0.92]],
  ];
  it.each(cases)("%s 达标即成长，满级封顶，其他属性中性，重载等价", (id, gates, update, key, values) => {
    const p = player(id);
    gates.forEach((n, i) => {
      if (n) {
        update(p, n - 1);
        expect(familiarProgress(p, id).level).toBe(i);
        expect(familiarProgress(p, id).next).toBe(n);
      }
      update(p, n);
      const active = activeFamiliar(p);
      expect(active).toMatchObject({
        id, level: i + 1, pickupRadiusBonus: 0, damageMultiplier: 1, moveSpeedMultiplier: 1,
        damageTakenMultiplier: 1, [key]: values[i],
      });
      expect(activeFamiliar(JSON.parse(JSON.stringify(p)))).toEqual(active);
    });
    const max = activeFamiliar(p);
    update(p, 10000);
    expect(activeFamiliar(p)).toEqual(max);
    expect(familiarProgress(p, id).next).toBeNull();
  });

  it("旧档异常值和重复法术不能虚增进度，读取不改写档案", () => {
    const p = player("gale");
    p.stats.totalKills = Infinity;
    p.meta.library.unlocked.push("spell.spark", "spell.missing");
    const before = structuredClone(p);
    expect(isFamiliarUnlocked(p, "ember")).toBe(false);
    expect(activeFamiliar(p)).toBeNull();
    expect(p).toEqual(before);
  });
});
