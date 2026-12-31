import { describe, expect, it } from "vitest";
import { applyUpgrade, createCombatState, grantXp, vec3, type CombatState } from "@spellweft/combat-core";
import { attachAdventure, captureGifts } from "../src/game/draft/adventure";
import { ADVENTURE_REWARDS, gifts, REWARD_BY_ID } from "../src/game/draft/gifts";
import { forecastLinks, resonanceView } from "../src/game/draft/resonance/score";
import { equipmentDisplay } from "../src/game/presentation/loadout";
import { describeReward, upgradeForecast } from "../src/game/rewards";
import { previewRows, rewardPath, wandTargets } from "../src/ui/draft/choice";
import { makeWeapon } from "./support";

function adventure() {
  const state = createCombatState({
    weapon: makeWeapon(["spell.icicle", "spell.spark"]),
    playerPosition: vec3(), arenaHalfSize: 36, spawn: null,
    run: { seed: 73, progressionEnabled: true }, upgradePool: ADVENTURE_REWARDS,
  });
  attachAdventure(state, [], "character.emberwright");
  grantXp(state, state.run.xpToNext - state.run.xp);
  return state;
}

function inspect(state: CombatState, id: string) {
  const reward = REWARD_BY_ID.get(id)!;
  const gift = gifts.get(id);
  return describeReward({
    id, name: reward.name, description: reward.description,
    forecast: gift?.forecast ?? upgradeForecast(state.weapon, reward),
    trait: gift?.face,
    ...forecastLinks(state, reward),
  });
}

describe("R73 · 升级决策", () => {
  it("真实选项同时预告即时共鸣与未满足的搭配，选择后的配方与缺口一致", () => {
    const state = adventure();
    const id = "gift.hero.dash";
    state.run.offer = [REWARD_BY_ID.get(id)!];
    const before = JSON.stringify([state.run, state.weapon.state, captureGifts(state)]);
    const path = rewardPath(inspect(state, id));
    expect(path.active.map(link => link.id)).toEqual(["stair"]);
    expect(path.pending).toMatchObject({ id: "phoenix", missing: "缺法术进化" });
    expect(path.rows.map(row => row.pending)).toEqual([false, true]);
    expect(JSON.stringify([state.run, state.weapon.state, captureGifts(state)])).toBe(before);
    expect(applyUpgrade(state, id)).toEqual({ ok: true });
    const live = resonanceView(state)!;
    expect(live.links).toEqual(path.active);
    expect(live.next).toContainEqual(path.pending);
  });

  it("其他候选有共鸣时仍保留进化缺口，不将未来当作已生效，不重复旧提示", () => {
    const state = adventure();
    const [direct, plan] = ["gift.hero.dash", "gift.evolution.split.icicle"]
      .map(id => rewardPath(inspect(state, id)));
    expect(direct.active.length).toBeGreaterThan(0);
    expect(plan.active).toEqual([]);
    expect(plan.pending).toMatchObject({ id: "phoenix", missing: "缺角色祝福" });
    expect(plan.rows).toEqual([{ link: plan.pending, pending: true }]);
    expect(plan.hint).toBeUndefined();
    const old = rewardPath({ id: "old", name: "旧候选", description: "", hint: "焰羽掠阵 · 缺角色祝福" });
    expect(old.hint).toBe("焰羽掠阵 · 缺角色祝福");
    expect(old.rows).toHaveLength(0);
  });

  it("矮窗逐条、宽窗逐对展示真实多重共鸣，先显示已点亮项，切换短列表不会留空页", () => {
    const state = adventure();
    state.weapon.build.slots[2] = "spell.fireball";
    const path = rewardPath(inspect(state, "gift.wand.prism"));
    expect(path.active.map(link => link.id)).toEqual(["mirror", "sparks"]);
    expect(path.pending?.missing).toBeTruthy();
    const wide = previewRows(path, 0, 2);
    expect(wide.count).toBe(2);
    expect(wide.rows.map(row => row.link)).toEqual(path.active);
    expect(previewRows(path, 1, 2).rows).toEqual([{link: path.pending, pending:true}]);
    const compact = previewRows(path, 0, 1);
    expect(compact.count).toBe(3);
    expect(previewRows(path, 1, 1).rows[0].link.id).toBe("sparks");
    expect(previewRows(path, 9, 1).current).toBe(2);
    expect(previewRows(rewardPath({ id:"old", name:"旧候选", description:"" }), 2, 1)).toEqual({
      count:0, current:0, rows:[],
    });
  });

  it("只认战斗侧给出的空槽，识别第零槽，满杖或旧档不凭 UI 空白推断装入位置", () => {
    const state = adventure();
    state.weapon.build.slots[0] = null;
    const { slots } = equipmentDisplay(state);
    const card = inspect(state, "upgrade.spell.fireball");
    const target = (spellSlot?: number) => wandTargets({ ...card, spellSlot }, slots, []);
    expect(target(0)).toMatchObject({target:0, caption:"装入第 1 槽", modified:true});
    expect(target(-1)).toMatchObject({target:undefined, caption:"收入背包", modified:true});
    expect(target()).toMatchObject({target:undefined, modified:false});
    expect(target(1).target).toBeUndefined();
    expect(target(900).target).toBeUndefined();
    expect(slots[0].spellId).toBeNull();
  });

  it("普通槽与常驻位按法术 ID 共同标出进化，不误指同名或同元素的其他牌", () => {
    const state = adventure();
    const { slots } = equipmentDisplay(state);
    const card = inspect(state, "gift.evolution.split.icicle");
    const fixed = [{ ...slots[0], index: 2 }];
    const both = wandTargets(card, slots, fixed);
    expect(both.equipped(slots[0])).toBe(true);
    expect(both.equipped({ ...slots[0], spellId: "spell.spark" })).toBe(false);
    expect(both.equipped(fixed[0])).toBe(true);
    expect(both.caption).toBe("进化 · 2 处");
    expect(wandTargets(card, [], fixed).caption).toBe("进化 · 常驻 3");
    expect(wandTargets(inspect(state, "gift.hero.counter"), slots, fixed).equipped(slots[0])).toBe(false);
  });
});
