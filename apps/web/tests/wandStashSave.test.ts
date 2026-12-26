import { SPELLS, WANDS } from "@spellweft/game-data";
import { createWandState } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import { createSpellWandProvider, type SpellWandSnapshot } from "../src/game/save/providers/spellWand";
import type { SaveTarget } from "../src/game/save/types";

/**
 * 法杖存档（Wand & Spell 0.3 扩展）：背包里的其它法杖必须跟着主法杖一起存读，
 * 并且**旧存档（没有 stash 字段）仍然能恢复**。
 */

function makeWeapon(id: string, slots: (string | null)[]) {
  const wand = WANDS[id];
  return {
    catalog: SPELLS,
    wand,
    build: { wandId: wand.id, slots: [...slots] },
    state: createWandState(wand),
  };
}

function makeTarget(withStash: boolean): SaveTarget {
  const weapon = makeWeapon("wand.apprentice", ["spell.spark", null, null, null, null]);
  weapon.state.mana = 61;
  const target = {
    scratch: {} as Record<string, unknown>,
    combat: { weapon, wandStash: undefined as unknown[] | undefined },
  };
  if (withStash) {
    const held = makeWeapon("wand.gambler", ["spell.bolt", "spell.fireball"]);
    held.state.mana = 12;
    held.state.nextCastAt = 7.5;
    target.combat.wandStash = [{ id: "wand.gambler", wand: held.wand, build: held.build, state: held.state }];
  }
  return target as unknown as SaveTarget;
}

const context = { simulationTick: 0 } as never;

/** capture/restore 在 provider 接口上是可选/可返回 Promise 的，测试里包一层断言，避免各用例重复写 */
async function captureOf(target: SaveTarget): Promise<SpellWandSnapshot> {
  const provider = createSpellWandProvider(target);
  return (await provider.capture(context)) as SpellWandSnapshot;
}

function restoreInto(target: SaveTarget, snapshot: unknown, warnings: string[] = []): void {
  const provider = createSpellWandProvider(target);
  provider.restore?.({ version: 1, data: snapshot } as never, { simulationTick: 0, warnings } as never);
}

describe("背包法杖存档", () => {
  it("capture 会把背包里的法杖逐把序列化", async () => {
    const target = makeTarget(true);
    const snapshot = await captureOf(target);
    expect(snapshot.wandId).toBe("wand.apprentice");
    expect(snapshot.stash).toHaveLength(1);
    expect(snapshot.stash?.[0].id).toBe("wand.gambler");
    expect(snapshot.stash?.[0].slots).toEqual(["spell.bolt", "spell.fireball"]);
  });

  it("restore 会把背包法杖放回 scratch，法力与冷却原样回来", async () => {
    const snapshot = await captureOf(makeTarget(true));
    const fresh = makeTarget(false);
    restoreInto(fresh, snapshot);
    const stash = (fresh.scratch as { wandStash?: { id: string; state: { mana: number; nextCastAt: number } }[] })
      .wandStash;
    expect(stash).toHaveLength(1);
    expect(stash?.[0].id).toBe("wand.gambler");
    // 关键：不得在加载时重新随机/重置，法力与冷却必须与存档一致
    expect(stash?.[0].state.mana).toBe(12);
    expect(stash?.[0].state.nextCastAt).toBe(7.5);
  });

  it("旧存档（没有 stash 字段）照常恢复，按只有一把法杖处理", async () => {
    const snapshot = await captureOf(makeTarget(true));
    const legacy = { ...snapshot } as Record<string, unknown>;
    delete legacy.stash;
    const fresh = makeTarget(false);
    restoreInto(fresh, legacy);
    expect((fresh.scratch as { weapon?: { wand: { id: string } } }).weapon?.wand.id).toBe("wand.apprentice");
    expect((fresh.scratch as { wandStash?: unknown }).wandStash).toBeUndefined();
  });
});
