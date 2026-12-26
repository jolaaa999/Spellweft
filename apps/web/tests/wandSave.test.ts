import { APPRENTICE_WAND, SPELLS } from "@spellweft/game-data";
import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import type { ComponentSnapshot } from "@spellweft/save-core";
import {
  createSpellWandProvider,
  type SpellWandSnapshot,
} from "../src/game/save/providers/spellWand";
import type { SaveTarget } from "../src/game/save/types";

/**
 * 只构造 provider 真正会读的字段（combat.weapon）。
 * 这里刻意不 mock capture/restore 本身：跑的是生产路径，
 * 只有 SaveTarget 的其它组件（世界、地形、探索账本）被省略。
 */
function fakeTarget(wand: WandDefinition, slots: (string | null)[]): SaveTarget {
  return {
    // restore 不直接改 combat，而是把新武器写进 scratch，由整合层采纳（生产路径如此）
    scratch: {},
    combat: {
      weapon: {
        catalog: SPELLS,
        wand,
        build: { wandId: wand.id, slots: [...slots] },
        state: createWandState(wand),
      },
    },
  } as unknown as SaveTarget;
}

function snapshotOf(target: SaveTarget): ComponentSnapshot<SpellWandSnapshot> {
  const provider = createSpellWandProvider(target);
  // capture 允许是 async（provider 契约如此）；法杖 provider 实际上是同步采集的
  const data = provider.capture({} as Parameters<typeof provider.capture>[0]) as SpellWandSnapshot;
  return { providerId: provider.id, providerVersion: provider.version, simulationTick: 12, data };
}

/** provider 与 target 是绑定的：恢复必须用「目标局」自己的 provider */
function restoreInto(target: SaveTarget, snapshot: ComponentSnapshot<SpellWandSnapshot>): string[] {
  const provider = createSpellWandProvider(target);
  const warnings: string[] = [];
  // restore 在类型上是可选的（provider 可以只写不读），这里必须显式断言它存在
  provider.restore!(snapshot, { warnings } as unknown as Parameters<NonNullable<typeof provider.restore>>[1]);
  return warnings;
}

describe("法杖编辑结果的存档恢复（Wand & Spell 0.1）", () => {
  it("编辑过的槽位与常驻槽经 capture→restore 完整还原", () => {
    const editedWand: WandDefinition = {
      ...APPRENTICE_WAND,
      alwaysCast: ["spell.sharpen", null, "spell.spark_bolt", null],
    };
    // 槽位长度必须等于容量，否则 provider 会按「坏档」拒绝（这条规则本身也是被测对象）
    const cap = APPRENTICE_WAND.capacity;
    const editedSlots: (string | null)[] = Array.from({ length: cap }, (_u, i) =>
      ["spell.spark_bolt", null, "spell.icicle", null][i] ?? null,
    );

    const snapshot = snapshotOf(fakeTarget(editedWand, editedSlots));

    // 读档目标：另一把没有常驻、槽位不同的同款法杖
    const target = fakeTarget(
      { ...APPRENTICE_WAND },
      Array.from({ length: cap }, (_u, i) => (i === 0 || i === 1 ? "spell.spark_bolt" : null)),
    );
    const warnings = restoreInto(target, snapshot);
    expect(warnings.join()).toMatch(/法杖已恢复/);

    const weapon = (target as unknown as { scratch: { weapon: { wand: WandDefinition; build: { slots: (string | null)[] } } } }).scratch.weapon;
    expect(weapon.build.slots).toEqual(editedSlots);
    expect(weapon.wand.alwaysCast?.slice(0, 4)).toEqual(["spell.sharpen", null, "spell.spark_bolt", null]);
  });

  it("存档里的常驻法术在当前内容表不存在时拒绝恢复（不静默丢弃）", () => {
    const snapshot = snapshotOf(
      fakeTarget(
        { ...APPRENTICE_WAND, alwaysCast: ["spell.已经不存在的卡"] },
        Array.from({ length: APPRENTICE_WAND.capacity }, (_u, i) => (i === 0 ? "spell.spark_bolt" : null)),
      ),
    );
    const target = fakeTarget(
      { ...APPRENTICE_WAND },
      Array.from({ length: APPRENTICE_WAND.capacity }, (_u, i) => (i === 0 ? "spell.spark_bolt" : null)),
    );
    expect(() => restoreInto(target, snapshot)).toThrow(/常驻法术/);
  });
});
