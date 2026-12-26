import { SPELLS, WANDS } from "@spellweft/game-data";
import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import { createSpellWandProvider, type SpellWandSnapshot } from "../src/game/save/providers/spellWand";
import type { SaveTarget } from "../src/game/save/types";
import { adoptRestoredWands } from "../src/game/save/wandStashAdopt";

/**
 * 「继续冒险」的真实接缝测试（ISSUE-20261103-027）。
 *
 * 覆盖的不是「spellWand.restore 单点」，而是完整两段：
 *   capture → spellWand.restore（写进 RestoreScratch）→ adoptWandStash（落到真实 CombatState）
 * 只测前一段会漏掉「读进来了但没接管」的静默丢法杖问题。
 */

const LOOT_ID = "wand.loot.test01";

function lootWand(overrides: Partial<WandDefinition> = {}): WandDefinition {
  return {
    id: LOOT_ID,
    name: "测试连锁法杖",
    capacity: 4,
    shuffle: false,
    spellsPerCast: 2,
    castDelay: 6,
    rechargeTime: 20,
    manaMax: 90,
    manaRegen: 30,
    spread: 3,
    ...overrides,
  } as WandDefinition;
}

function makeWeapon(wand: WandDefinition, slots: (string | null)[]) {
  return {
    catalog: SPELLS,
    wand,
    build: { wandId: wand.id, slots: [...slots] },
    state: createWandState(wand),
  };
}

function makeInstance(wand: WandDefinition, slots: (string | null)[]) {
  return { id: wand.id, wand, build: { wandId: wand.id, slots: [...slots] }, state: createWandState(wand) };
}

function makeTarget(weapon: ReturnType<typeof makeWeapon>, stash: ReturnType<typeof makeInstance>[]): SaveTarget {
  return {
    scratch: {},
    combat: { weapon, wandStash: stash },
  } as unknown as SaveTarget;
}

function freshTarget(): SaveTarget {
  // 恢复目标等价于「刚开一局」：起始法杖 + 空背包
  return makeTarget(makeWeapon(WANDS["wand.apprentice"]!, ["spell.spark_bolt", "spell.spark", null, null, null]), []);
}

async function capture(target: SaveTarget): Promise<SpellWandSnapshot> {
  const provider = createSpellWandProvider(target) as unknown as {
    capture: (context: unknown) => SpellWandSnapshot;
  };
  return (await provider.capture({ simulationTick: 0 } as never)) as SpellWandSnapshot;
}

/** 走完整接缝：先把快照读进 scratch，再真正接管到 CombatState */
async function resumeInto(target: SaveTarget, snapshot: unknown): Promise<void> {
  const provider = createSpellWandProvider(target) as unknown as {
    restore?: (s: unknown, c: unknown) => void;
  };
  await (provider.restore as unknown as (s: unknown, c: unknown) => unknown)?.(
    { version: 1, data: snapshot } as never,
    { simulationTick: 0, warnings: [] } as never,
  );
  adoptRestoredWands(target.combat, target.scratch);
}

describe("继续冒险：法杖恢复接缝", async () => {
  it("A. 初始法杖在手、掉落法杖在包：恢复后各归各位", async () => {
    const loot = makeInstance(lootWand(), ["spell.trigger", null, null, null]);
    loot.state.mana = 42;
    const target = makeTarget(makeWeapon(WANDS["wand.apprentice"]!, ["spell.spark_bolt", "spell.spark", null, null, null]), [loot]);
    const fresh = freshTarget();
    await resumeInto(fresh, await capture(target));
    expect(fresh.combat.weapon.wand.id).toBe("wand.apprentice");
    expect(fresh.combat.wandStash?.map((w) => w.id)).toEqual([LOOT_ID]);
    expect(Math.round(fresh.combat.wandStash![0].state.mana)).toBe(42);
  });

  it("B. 掉落法杖在手、初始法杖在包：不会被内容表校验拦下（ISSUE-027 主路径）", async () => {
    const loot = lootWand();
    const main = makeWeapon(loot, ["spell.trigger", "spell.double", null, null]);
    main.state.mana = 71;
    const apprentice = makeInstance(WANDS["wand.apprentice"]!, ["spell.spark_bolt", "spell.spark", null, null, null]);
    const target = makeTarget(main, [apprentice]);
    const fresh = freshTarget();
    await resumeInto(fresh, await capture(target));
    // 关键：手牌仍是掉落法杖，而不是被换成学徒法杖
    expect(fresh.combat.weapon.wand.id).toBe(LOOT_ID);
    expect(fresh.combat.weapon.wand.capacity).toBe(4);
    expect(Math.round(fresh.combat.weapon.state.mana)).toBe(71);
    expect(fresh.combat.wandStash?.map((w) => w.id)).toEqual(["wand.apprentice"]);
  });

  it("C. 掉落法杖改过槽位（首格空、次格有法术）后保存恢复，槽位与游标一致", async () => {
    const main = makeWeapon(lootWand(), [null, "spell.double", "spell.spark", null]);
    main.state.deckCursor = 1;
    main.state.nextCastAt = 12.5;
    const target = makeTarget(main, []);
    const fresh = freshTarget();
    await resumeInto(fresh, await capture(target));
    expect(fresh.combat.weapon.build.slots).toEqual([null, "spell.double", "spell.spark", null]);
    expect(fresh.combat.weapon.state.deckCursor).toBe(1);
    expect(Math.round(fresh.combat.weapon.state.nextCastAt * 100) / 100).toBe(12.5);
  });

  it("D. 掉落法杖带 Always Cast：恢复后常驻槽位不丢", async () => {
    const withAlways = lootWand({ alwaysCast: ["spell.spark", "spell.icicle"] });
    const main = makeWeapon(withAlways, ["spell.trigger", null, null, null]);
    const stashWand = makeInstance(lootWand({ alwaysCast: ["spell.thorn"] }), ["spell.bolt", null, null, null]);
    const target = makeTarget(main, [stashWand]);
    const fresh = freshTarget();
    await resumeInto(fresh, await capture(target));
    expect(fresh.combat.weapon.wand.alwaysCast).toEqual(["spell.spark", "spell.icicle"]);
    expect(fresh.combat.wandStash![0].wand.alwaysCast).toEqual(["spell.thorn"]);
  });

  it("E. 旧档只有一把静态法杖：恢复后背包为空，不混入新局临时法杖", async () => {
    const target = makeTarget(makeWeapon(WANDS["wand.apprentice"]!, ["spell.fireball", null, null, null, null]), []);
    const snapshot = await capture(target);
    const legacy = { ...snapshot } as Record<string, unknown>;
    delete legacy.stash;
    const fresh = freshTarget();
    await resumeInto(fresh, legacy);
    expect(fresh.combat.weapon.build.slots).toEqual(["spell.fireball", null, null, null, null]);
    expect(fresh.combat.wandStash).toEqual([]);
  });

  it("F. 无效存档（槽位里有不存在的法术）：恢复直接失败且不污染目标状态", async () => {
    const target = makeTarget(makeWeapon(WANDS["wand.apprentice"]!, ["spell.spark", null, null, null, null]), []);
    const snapshot = (await capture(target)) as unknown as Record<string, unknown>;
    const broken = { ...snapshot, slots: ["spell.not_a_real_spell", null, null, null, null] };
    const fresh = freshTarget();
    await expect(resumeInto(fresh, broken)).rejects.toThrow();
    // 失败后不能留下半截状态：起始法杖槽位保持原样，背包仍为空
    expect(fresh.combat.weapon.build.slots).toEqual(["spell.spark_bolt", "spell.spark", null, null, null]);
    expect(fresh.combat.wandStash ?? []).toEqual([]);
  });
});
