import { describe, expect, it } from "vitest";
import {
  EMBERWRIGHT_TREE,
  ITEM_CATALOG,
  RELIC_CATALOG,
  TALENT_TREE,
  acquireRelic,
  addItem,
  assertRunIsolation,
  createCharacterProgress,
  createMetaProgressionState,
  createRunProgressionState,
  createSpellLibrary,
  createTalentState,
  finishRun,
  metaEffectInputs,
  runEffectInputs,
  type MetaProgressionState,
  type ProgressionContent,
  type RunProgressionState,
  type StartingSpellRoll,
} from "../src/index";

const STARTING_SPELLS: StartingSpellRoll = {
  seed: "run-seed",
  count: 2,
  spellIds: ["spell.spark", "spell.homing"],
  castableIds: ["spell.spark"],
  guaranteedCastableId: "spell.spark",
};

const CONTENT: ProgressionContent = {
  talentTree: TALENT_TREE,
  characterTree: EMBERWRIGHT_TREE,
  relicCatalog: RELIC_CATALOG,
  itemCatalog: ITEM_CATALOG,
};

function buildMeta(): MetaProgressionState {
  const meta = createMetaProgressionState({
    talents: createTalentState(3),
    library: createSpellLibrary(["spell.spark", "spell.homing"]),
    characters: { [EMBERWRIGHT_TREE.characterId]: createCharacterProgress(EMBERWRIGHT_TREE, 2) },
    stashCapacity: 12,
  });
  return meta;
}

function buildRun(): RunProgressionState {
  const run = createRunProgressionState({
    runId: "run-lifecycle",
    seed: "run-seed",
    startingSpells: STARTING_SPELLS,
    backpackCapacity: 6,
  });
  const relic = acquireRelic(run.relics, RELIC_CATALOG, "relic.blood-pact");
  let backpack = run.backpack;
  backpack = addItem(backpack, ITEM_CATALOG["item.ore"]!, 5).inventory;
  backpack = addItem(backpack, ITEM_CATALOG["item.heal-potion"]!, 2).inventory;
  backpack = addItem(backpack, ITEM_CATALOG["item.relic-case"]!, 1).inventory;
  return { ...run, relics: relic.ok ? relic.bag : run.relics, backpack };
}

describe("局内/局外状态隔离", () => {
  it("局内状态里没有局外字段", () => {
    const run = buildRun();
    expect(assertRunIsolation(run)).toEqual([]);
    expect(Object.keys(run).sort()).toEqual([
      "backpack",
      "budget",
      "events",
      "finished",
      "relics",
      "runId",
      "seed",
      "startedAt",
      "startingSpells",
    ]);
  });

  it("偷偷把局外状态塞进局内会被指出来", () => {
    const run = buildRun() as RunProgressionState & { talents?: unknown };
    run.talents = createTalentState(9);
    expect(assertRunIsolation(run)).toContain("run-leaks-meta-field:talents");
  });

  it("装配输入把两层拼起来，但局外面板只看局外", () => {
    const meta = buildMeta();
    const run = buildRun();

    const inRun = runEffectInputs(meta, run, CONTENT);
    expect(inRun.relics?.bag.entries).toHaveLength(1);
    expect(inRun.items?.inventory.slots.length).toBe(3);

    const metaOnly = metaEffectInputs(meta, CONTENT);
    expect(metaOnly.relics).toBeUndefined();
    expect(metaOnly.items).toBeUndefined();
  });

  it("结束一局不改动天赋 / 角色 / 永久库", () => {
    const meta = buildMeta();
    const run = buildRun();
    const before = JSON.stringify({
      talents: meta.talents,
      characters: meta.characters,
      library: meta.library,
    });

    const finished = finishRun({ meta, run, outcome: "extracted", itemCatalog: ITEM_CATALOG, now: 100 });
    expect(finished.ok).toBe(true);

    const after = JSON.stringify({
      talents: finished.meta.talents,
      characters: finished.meta.characters,
      library: finished.meta.library,
    });
    expect(after).toBe(before);
  });

  it("安全撤离：材料结算 + 非材料进仓库 + 遗物清空", () => {
    const finished = finishRun({ meta: buildMeta(), run: buildRun(), outcome: "extracted", itemCatalog: ITEM_CATALOG, now: 1 });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;

    expect(finished.receipt?.granted.ore).toBe(5);
    expect(finished.meta.resources.wallet.ore).toBe(5);
    // 药剂与遗物匣搬进仓库
    expect(finished.deposited).toEqual([
      { itemId: "item.heal-potion", count: 2 },
      { itemId: "item.relic-case", count: 1 },
    ]);
    expect(finished.run.backpack.slots).toEqual([]);
    expect(finished.run.finished).toBe(true);
    expect(finished.run.relics.entries).toEqual([]);
    expect(finished.clearedRelics).toEqual(["relic.blood-pact"]);
  });

  it("死亡：材料只保留一半，非材料直接损失", () => {
    const finished = finishRun({ meta: buildMeta(), run: buildRun(), outcome: "death", itemCatalog: ITEM_CATALOG, now: 2 });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;

    expect(finished.receipt?.granted.ore).toBe(2); // 5 × 0.5 向下取整
    expect(finished.meta.resources.wallet.ore).toBe(2);
    expect(finished.deposited).toEqual([]);
    expect(finished.meta.stash.slots).toEqual([]);
    expect(finished.run.backpack.slots).toEqual([]);
  });

  it("同一局重复结束不会重复发放资源", () => {
    const first = finishRun({ meta: buildMeta(), run: buildRun(), outcome: "extracted", itemCatalog: ITEM_CATALOG, now: 3 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = finishRun({ meta: first.meta, run: first.run, outcome: "extracted", itemCatalog: ITEM_CATALOG, now: 4 });
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("already-finished");
    expect(second.meta.resources.wallet.ore).toBe(first.meta.resources.wallet.ore);
    expect(Object.keys(second.meta.resources.receipts)).toHaveLength(1);
  });
});
