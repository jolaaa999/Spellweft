import { describe, expect, it } from "vitest";
import { createCombatState } from "@spellweft/combat-core";
import { makeWeapon } from "./support";
import { createRunStateProvider } from "../src/game/save/providers/runState";
import type { SaveTarget } from "../src/game/save/types";
import { biomeLabel } from "../src/hub/adapters/progressionAdapter";

const runId = "run.real.45";
function fixture() {
  const kit = { potions: 1, familiar: { id: "dew", level: 2 }, mods: {
    damageMultiplier: 1.08, damageTakenMultiplier: 0.93, pickupRadiusBonus: 1, moveSpeedMultiplier: 1.1,
  } };
  // 正式加载先恢复战斗实体，之后才挂接远征和补给。使用两个独立世界，
  // 避免用不含敌人集合的假对象，也避免将仍然共用的数据误判为恢复成功。
  const arena = (seed: number) => createCombatState({
    weapon: makeWeapon(["spell.icicle"]), arenaHalfSize: 32, spawn: null, run: { seed, progressionEnabled: true },
  });
  const combat = arena(44);
  combat.run.elapsed = 61;
  const target = { combat, readKit: () => kit, scratch: { combat: arena(901) } } as unknown as SaveTarget;
  const provider = createRunStateProvider(target);
  const data = provider.capture({ runId } as never);
  const restore = (payload: unknown) => provider.restore!({ data: payload } as never, { runId, warnings: [] } as never);
  return { kit, target, data, restore };
}

describe("冒险补给与伙伴", () => {
  it("采集时冻结数量与当局加成，读取不重复叠加", () => {
    const { kit, target, data, restore } = fixture();
    kit.potions = 0;
    kit.familiar.level = 3;
    restore(data);
    restore(data);
    expect(target.scratch.kit?.potions).toBe(1);
    expect(target.scratch.kit?.familiar).toEqual({ id: "dew", level: 2 });
    expect(target.scratch.combat?.playerMods).toEqual(kit.mods);
  });
  it("老档缺少补给记录时仍可恢复", () => {
    const { data, restore, target } = fixture();
    restore({ ...data, kit: undefined });
    expect(target.scratch.combat?.run.seed).toBe(44);
    expect(target.scratch.kit).toBeUndefined();
  });
  it("损坏的补给不能注入非正常瓶数、倍率和星灵", () => {
    const { data, kit, restore } = fixture();
    for (const bad of [null, { potions: 9 }, { potions: 2.5 }, { familiar: { id: "unknown", level: 1 } },
      { familiar: { id: "dew", level: 4 } }, { mods: { damageMultiplier: Infinity } }]) {
      expect(() => restore({ ...data, kit: bad && { ...kit, ...bad } })).toThrow();
    }
  });
  it("使用七个区域的正式名称", () => {
    expect(["forest", "mine", "ruins", "ice", "fungal", "abyss", "frontier"].map(biomeLabel))
      .toEqual(["低语森林", "深凿矿脉", "残响遗迹", "霜寂冰域", "菌潮秘境", "深渊裂隙", "荒野边界"]);
  });
});
