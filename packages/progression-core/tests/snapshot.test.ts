import { describe, expect, it } from "vitest";
import {
  EMBERWRIGHT_TREE,
  ITEM_CATALOG,
  PROGRESSION_SNAPSHOT_VERSION,
  RELIC_CATALOG,
  TALENT_TREE,
  acquireRelic,
  addItem,
  allocateTalent,
  createInventory,
  createMetaProgressionState,
  createProgressionSnapshot,
  createRunProgressionState,
  createSpellLibrary,
  createTalentState,
  inspectProgressionSnapshot,
  restoreProgressionSnapshot,
  validateProgressionSnapshot,
  type MetaProgressionState,
  type RunProgressionState,
} from "../src/index";

const STARTING_SPELLS = {
  seed: "seed-1",
  count: 2,
  spellIds: ["spell.spark", "spell.homing"],
  castableIds: ["spell.spark"],
  guaranteedCastableId: "spell.spark",
};

function buildMeta(): MetaProgressionState {
  const allocated = allocateTalent(createTalentState(3), TALENT_TREE, "talent.magic.well");
  const meta = createMetaProgressionState({
    talents: allocated.ok ? allocated.state : createTalentState(3),
    library: createSpellLibrary(["spell.spark", "spell.homing"]),
    stashCapacity: 6,
    resources: { wallet: { ore: 4 } } as never,
  });
  return meta;
}

function buildRun(): RunProgressionState {
  const run = createRunProgressionState({ runId: "run-snapshot", seed: "seed-1", startingSpells: STARTING_SPELLS });
  const withRelic = acquireRelic(run.relics, RELIC_CATALOG, "relic.blood-pact");
  return {
    ...run,
    relics: withRelic.ok ? withRelic.bag : run.relics,
    backpack: addItem(run.backpack, ITEM_CATALOG["item.ore"]!, 3).inventory,
  };
}

describe("状态快照 v2", () => {
  it("带版本号、局内外分离，并且能通过校验", () => {
    const snapshot = createProgressionSnapshot(buildMeta(), buildRun());
    expect(snapshot.version).toBe(PROGRESSION_SNAPSHOT_VERSION);
    expect(snapshot.run?.runId).toBe("run-snapshot");
    // 局外状态里不存在任何局内字段
    expect(Object.keys(snapshot.meta).sort()).toEqual(["characters", "library", "resources", "stash", "talents"]);
    expect(validateProgressionSnapshot(snapshot)).toEqual({ ok: true });
    expect(inspectProgressionSnapshot(snapshot)).toEqual([]);
  });

  it("经过 JSON 往返后内容不变（含预算与事件账本）", () => {
    const snapshot = createProgressionSnapshot(buildMeta(), buildRun());
    const restored: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(restored).toEqual(snapshot);
    expect(validateProgressionSnapshot(restored)).toEqual({ ok: true });
    expect(restoreProgressionSnapshot(restored)).toEqual({ ok: true, snapshot, migrated: false });
  });

  it("快照与运行中状态不共享引用", () => {
    const meta = buildMeta();
    const snapshot = createProgressionSnapshot(meta);
    meta.talents.spent = 999;
    expect(snapshot.meta.talents.spent).not.toBe(999);
  });

  it("缺失局内账本时能被诊断出来", () => {
    const snapshot = createProgressionSnapshot(buildMeta(), buildRun());
    const broken = JSON.parse(JSON.stringify(snapshot)) as Record<string, any>;
    delete broken.run.events;
    delete broken.run.budget;
    expect(inspectProgressionSnapshot(broken)).toEqual(
      expect.arrayContaining(["run-budget-missing", "run-events-missing-ledger"]),
    );
  });

  it("版本不匹配或结构缺失时拒绝读取", () => {
    expect(validateProgressionSnapshot({ version: 999, meta: {} })).toEqual({
      ok: false,
      reason: "unsupported-version",
    });
    expect(validateProgressionSnapshot({ version: 2 })).toEqual({ ok: false, reason: "missing-meta" });
    expect(validateProgressionSnapshot(null)).toEqual({ ok: false, reason: "not-an-object" });
    const restore = restoreProgressionSnapshot(42);
    expect(restore.ok).toBe(false);
  });

  it("v1 旧档能迁移到 v2，局内缺少的账本被补齐", () => {
    const v1 = {
      profile: {
        version: 1,
        talents: createTalentState(2),
        characters: { [EMBERWRIGHT_TREE.characterId]: { characterId: EMBERWRIGHT_TREE.characterId, level: 2, spentPoints: 0, unlocked: [] } },
        library: createSpellLibrary(["spell.spark"]),
        stash: createInventory(6),
        resources: { wallet: { ore: 2 }, receipts: {} },
      },
      run: {
        runId: "legacy-run",
        relics: { runId: "legacy-run", entries: [] },
        backpack: createInventory(4),
        startingSpells: ["spell.spark", "spell.homing"],
        startingSpellSeed: 7,
      },
    };

    const restored = restoreProgressionSnapshot(v1);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.migrated).toBe(true);
    expect(restored.snapshot.version).toBe(PROGRESSION_SNAPSHOT_VERSION);

    const run = restored.snapshot.run;
    expect(run?.runId).toBe("legacy-run");
    expect(run?.startingSpells.seed).toBe(7);
    expect(run?.startingSpells.spellIds).toEqual(["spell.spark", "spell.homing"]);
    // 老档没有预算与事件账本，迁移后必须补上，否则续玩时去重失效
    expect(run?.budget.config.perEventActions).toBeGreaterThan(0);
    expect(run?.events.seen).toEqual([]);
    // 老档没有 claims 字段，迁移后必须补成空对象
    expect(restored.snapshot.meta.resources.claims).toEqual({});
  });
});
