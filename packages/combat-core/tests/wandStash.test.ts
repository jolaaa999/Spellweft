import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  MAX_STASHED_WANDS,
  createCombatState,
  equipWandFromStash,
  stashedWands,
  storeWand,
  type CombatState,
  type WandInstance,
} from "../src/index";

/**
 * 局内多法杖（Wand & Spell 0.3）的核心不变式测试。
 *
 * 这里刻意不接真实法术表：被测的是**所有权与状态归属**，
 * 用空 catalog 就能覆盖，避免测试被法术平衡调参带崩。
 */

const catalog = {} as SpellCatalog;

function makeWand(id: string, patch: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id,
    name: id,
    capacity: 3,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.2,
    rechargeTime: 0.4,
    manaMax: 100,
    manaRegen: 10,
    spread: 0,
    ...patch,
  };
}

function makeInstance(id: string, slots: (string | null)[] = ["spell.spark", null, null]): WandInstance {
  const wand = makeWand(id);
  return {
    id,
    wand,
    build: { wandId: wand.id, slots: [...slots] },
    state: createWandState(wand),
  };
}

function makeState(): CombatState {
  const wand = makeWand("wand.start");
  return createCombatState({
    weapon: { catalog, wand, build: { wandId: wand.id, slots: [null, null, null] }, state: createWandState(wand) },
    arenaHalfSize: 40,
    spawn: null,
  } as never);
}

describe("局内法杖背包", () => {
  it("拾取的法杖进入背包，且不自动装备", () => {
    const state = makeState();
    const golem = makeInstance("wand.loot.golem");
    expect(storeWand(state, golem).ok).toBe(true);
    expect(stashedWands(state).map((held) => held.id)).toEqual(["wand.loot.golem"]);
    // 手上仍然是起始法杖：拾取 ≠ 装备
    expect(state.weapon.wand.id).toBe("wand.start");
  });

  it("同一把法杖不能被拾取两次（防止交互连按复制）", () => {
    const state = makeState();
    const golem = makeInstance("wand.loot.golem");
    expect(storeWand(state, golem).ok).toBe(true);
    const again = storeWand(state, { ...golem });
    expect(again.ok).toBe(false);
    expect(stashedWands(state)).toHaveLength(1);
  });

  it("手上已有的法杖不会被当成新战利品再进背包", () => {
    const state = makeState();
    const duplicate = { ...makeInstance("wand.start") };
    expect(storeWand(state, duplicate).ok).toBe(false);
  });

  it("背包有上限，超出后拒绝并给出原因", () => {
    const state = makeState();
    for (let i = 0; i < MAX_STASHED_WANDS; i += 1) {
      expect(storeWand(state, makeInstance("wand.loot." + i)).ok).toBe(true);
    }
    const overflow = storeWand(state, makeInstance("wand.loot.extra"));
    expect(overflow.ok).toBe(false);
    expect(stashedWands(state)).toHaveLength(MAX_STASHED_WANDS);
  });

  it("结算后不再接受拾取", () => {
    const state = makeState();
    state.run.stats = { finalWand: [] } as never;
    expect(storeWand(state, makeInstance("wand.loot.late")).ok).toBe(false);
  });
});

describe("切换法杖", () => {
  it("暂停时可以从背包换装，旧法杖回到背包且 id 对得上", () => {
    const state = makeState();
    const golem = makeInstance("wand.loot.golem");
    storeWand(state, golem);
    state.run.phase = "paused";
    expect(equipWandFromStash(state, "wand.loot.golem").ok).toBe(true);
    expect(state.weapon.wand.id).toBe("wand.loot.golem");
    expect(stashedWands(state).map((held) => held.id)).toEqual(["wand.start"]);
  });

  it("战斗中不能切换（避免瞬切规避冷却）", () => {
    const state = makeState();
    storeWand(state, makeInstance("wand.loot.golem"));
    state.run.phase = "playing";
    expect(equipWandFromStash(state, "wand.loot.golem").ok).toBe(false);
    expect(state.weapon.wand.id).toBe("wand.start");
  });

  it("切换不重置法力/冷却，也不复制法术", () => {
    const state = makeState();
    const golem = makeInstance("wand.loot.golem");
    // 让两把法杖都处于「被消耗过」的状态
    golem.state.mana = 17;
    golem.state.nextCastAt = 42;
    golem.state.deckCursor = 2;
    storeWand(state, golem);
    state.weapon.state.mana = 63;
    state.run.phase = "paused";

    expect(equipWandFromStash(state, "wand.loot.golem").ok).toBe(true);
    // 换上来的那把保留自己的法力与冷却
    expect(state.weapon.state.mana).toBe(17);
    expect(state.weapon.state.nextCastAt).toBe(42);
    expect(state.weapon.state.deckCursor).toBe(2);
    // 槽位没有被改写（不复制、不清空）
    expect(state.weapon.build.slots.filter((slot) => slot !== null)).toHaveLength(1);
    // 换下去的那把保留自己的法力
    const parked = stashedWands(state)[0];
    expect(parked.id).toBe("wand.start");
    expect(parked.state.mana).toBe(63);
  });

  it("换回来是同一把同一份状态，不会凭空回满", () => {
    const state = makeState();
    const golem = makeInstance("wand.loot.golem");
    golem.state.mana = 5;
    storeWand(state, golem);
    state.run.phase = "paused";
    equipWandFromStash(state, "wand.loot.golem");
    equipWandFromStash(state, "wand.start");
    expect(state.weapon.wand.id).toBe("wand.start");
    equipWandFromStash(state, "wand.loot.golem");
    expect(state.weapon.state.mana).toBe(5);
    expect(stashedWands(state)).toHaveLength(1);
  });

  it("背包里没有的 id 不能装备，也不会改动当前法杖", () => {
    const state = makeState();
    state.run.phase = "paused";
    const result = equipWandFromStash(state, "wand.loot.missing");
    expect(result.ok).toBe(false);
    expect(state.weapon.wand.id).toBe("wand.start");
  });
});
