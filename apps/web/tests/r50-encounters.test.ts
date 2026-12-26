import { describe, expect, it } from "vitest";
import { applyBurn, detonatePlayerArea, spawnEnemy, statusOf, type EnemyState } from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { createRecord, decodeRecord } from "@spellweft/save-core";
import { altarOffer } from "@spellweft/world-runtime";
import { ExplorationLedger, type ExplorationSnapshot } from "../src/game/explorationRuntime";
import { tagEncounterEnemy, type ActiveEncounter } from "../src/game/encounterBook";
import { AdventureSaveService, COMPONENT, type RestoredRuntime } from "../src/game/save";
import { createExplorationProvider } from "../src/game/save/providers/exploration";
import { adopt, createRig, tick, type Rig } from "./support";

function ledgerFor({ world, locationProgress }: Pick<RestoredRuntime, "world" | "locationProgress">) {
  return new ExplorationLedger(world.world, locationProgress, world.locations, { toTile: (x, z) => ({ x, z }) });
}

function setup() {
  const rig = createRig({ radius: 0 });
  const { world, locationProgress: progress, combat } = rig.target;
  const ledger = rig.target.explore = ledgerFor(rig.target);
  const [nest, otherNest] = world.locations.byKind("elite_nest");
  const vault = world.locations.byKind("hidden_vault").find(v => altarOffer(v).riskEnemies > 1)!;
  const wake = () => ledger.interact(nest.anchorWorld.x, nest.anchorWorld.z).encounters!;
  const risk = () => {
    progress.discover(vault.locationId);
    expect(ledger.recordChoice(vault.locationId, "risk")).toBe(true);
  };
  function guards(locationId: string, count: number) {
    const ids = Array.from({ length: count }, () => {
      const enemy = spawnEnemy(combat, ENEMY_ROSTER["enemy.slime"], combat.player.position);
      tagEncounterEnemy(enemy, locationId);
      return enemy.id;
    });
    expect(ledger.beginEncounter(locationId, ids)).toBe(true);
    return { locationId, enemyIds: ids };
  }
  return { rig, world, combat, progress, ledger, nest, otherNest, vault, wake, risk, guards };
}

function fighting() {
  const scene = setup();
  const { nest, vault, wake, risk, guards } = scene;
  const first = guards(nest.locationId, wake().count);
  risk();
  const second = guards(vault.locationId, altarOffer(vault).riskEnemies);
  return { ...scene, first, second };
}

async function coldLoad(source: Rig) {
  const next = createRig({ radius: 0 });
  next.saveStorage = source.saveStorage;
  next.chunkStorage = source.chunkStorage;
  next.service = new AdventureSaveService(next);
  const report = await next.service.loadLatest();
  if (!report.ok || !report.restored) throw Error(report.message ?? "冷读失败");
  adopt(next, report.restored);
  const ledger = next.target.explore = ledgerFor(next.target);
  ledger.restore(report.restored.exploration, next.target.combat.enemies);
  return { next, ledger, restored: report.restored, warnings: report.warnings };
}

async function savedRecord({ saveStorage, target }: Rig) {
  const pointer = await saveStorage.readPointer(target.runId);
  const record = await saveStorage.readRecord(pointer!.currentKey);
  const decoded = decodeRecord(record!);
  if (!decoded.ok) throw Error("信封损坏");
  const { components } = decoded.envelope;
  const data = components[COMPONENT.exploration].data as { exploration: ExplorationSnapshot };
  const { enemies } = components[COMPONENT.combat].data as { enemies: EnemyState[] };
  return { data, enemies, write: () => saveStorage.putRecordDirectly(createRecord(decoded.envelope)) };
}

describe("守卫归属与续局", () => {
  it("巢穴与宝库同时战斗，部分击杀后冷读保留各自余敌", async () => {
    const { rig, combat, ledger, nest, vault, first, second } = fighting();
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    expect((await savedRecord(rig)).data.exploration.encounters).toEqual([first, second]);
    const victim = combat.enemies[0]!;
    victim.hp = 0.25;
    applyBurn(statusOf(victim), 120);
    tick(rig, 1);
    expect(combat.run.kills).toBe(1);
    expect(combat.enemies).not.toContain(victim);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    expect(ledger.activeEncounters).toEqual([first, second]);
    const remaining = [{ ...first, enemyIds: first.enemyIds.slice(1) }, second];
    expect((await savedRecord(rig)).data.exploration.encounters).toEqual(remaining);
    const cold = await coldLoad(rig);
    expect(cold.restored.exploration?.encounters).toEqual(remaining);
    expect(cold.ledger.activeEncounters).toEqual(remaining);
    expect(cold.ledger.choiceOf(vault.locationId)).toBe("risk");
    expect(cold.ledger.harvestHaul()).toEqual([]);
    expect(cold.restored.locationProgress.hasClaimed(nest.locationId, "nest.clear")).toBe(false);
    expect(cold.restored.locationProgress.hasClaimed(vault.locationId, "altar.risk")).toBe(false);
    expect(cold.ledger.endEncounter(nest.locationId)).toBe(true);
    expect(cold.ledger.endEncounter(nest.locationId)).toBe(false);
    expect(cold.ledger.hasEncounter(vault.locationId)).toBe(true);
    expect(cold.ledger.activeEncounters).toEqual([second]);
    expect((await coldLoad(rig)).ledger.activeEncounters).toEqual(remaining);
  });

  it("已死守卫未移出列表不误报，混有失联活人时仍警告", async () => {
    const { rig, combat, ledger, progress, first, second } = fighting();
    for (const enemy of combat.enemies) if (second.enemyIds.includes(enemy.id)) enemy.position.x += 8;
    // 主动技能立刻经过 killEnemy，下一次 stepCombat 才从战斗列表移除死者。
    const hits = detonatePlayerArea(combat, combat.player.position, { radius: 1, damage: 999, falloff: 1 }, "skill.nova");
    expect(hits).toBe(first.enemyIds.length);
    expect(combat.enemies.filter(e => !e.alive).map(e => e.id)).toEqual(first.enemyIds);
    expect(ledger.endEncounter(first.locationId)).toBe(true);
    expect(progress.claimReward(first.locationId, "nest.clear")).toBe(true);
    progress.markCleared(first.locationId);
    expect((await rig.service.saveNow()).ok).toBe(true);
    const slot = await savedRecord(rig);
    expect(slot.enemies.every(e => "encounterLocationId" in e)).toBe(true);
    const valid = await coldLoad(rig);
    expect(valid.warnings.join()).not.toContain("守卫归属");
    expect(valid.ledger.activeEncounters).toEqual([second]);
    expect(valid.restored.locationProgress.isCleared(first.locationId)).toBe(true);
    expect(valid.restored.combat.enemies.filter(e => "encounterLocationId" in e).map(e => e.id)).toEqual(second.enemyIds);

    // 去掉宝库关联，让失联活人排在死者前。后续死者不能覆盖前面检测到的警告。
    slot.data.exploration = { ...slot.data.exploration, encounters: [] };
    slot.enemies.reverse();
    slot.write();
    const mixed = await coldLoad(rig);
    expect(mixed.warnings.join()).toContain("守卫归属");
    expect(mixed.ledger.activeEncounters).toEqual([]);
    expect(mixed.restored.combat.enemies.every(e => !("encounterLocationId" in e))).toBe(true);
  });

  it("注册拒绝未发现、未唤醒、重复、跨组冲突、无效号码与过量守卫", () => {
    const { ledger, progress, nest, otherNest, wake, vault, risk, world } = setup();
    const id = nest.locationId;
    expect(ledger.beginEncounter(id, [1])).toBe(false);
    progress.discover(id);
    expect(ledger.beginEncounter(id, [1])).toBe(false);
    wake();
    for (const ids of [[], [0], [-1], [2.5], [NaN], [Infinity], [Number.MAX_SAFE_INTEGER + 1], [1, 1], [1, 2, 3, 4]]) {
      expect(ledger.beginEncounter(id, ids)).toBe(false);
    }
    expect(ledger.beginEncounter(id, [1, 2])).toBe(true);
    expect(ledger.beginEncounter(id, [3])).toBe(false);
    risk();
    expect(ledger.beginEncounter(vault.locationId, [2, 3])).toBe(false);
    expect(ledger.beginEncounter(vault.locationId, [3])).toBe(true);
    progress.claimReward(otherNest.locationId, "nest.wake");
    expect(ledger.beginEncounter(otherNest.locationId, [4])).toBe(false);
    progress.discover(otherNest.locationId);
    expect(ledger.beginEncounter(otherNest.locationId, [4])).toBe(true);
    const ruin = world.locations.byKind("arcane_ruin")[0].locationId;
    progress.discover(ruin);
    progress.claimReward(ruin, "nest.wake");
    expect(ledger.beginEncounter(ruin, [5])).toBe(false);
    expect(ledger.beginEncounter("loc.unknown", [5])).toBe(false);
    // 一帧同时结束多处时，迭代中移除不能跳过下一条。
    const ended: string[] = [];
    for (const group of ledger.activeEncounters) {
      if (ledger.endEncounter(group.locationId)) ended.push(group.locationId);
    }
    expect(ended).toEqual([id, vault.locationId, otherNest.locationId]);
    expect(ledger.activeEncounters).toEqual([]);
  });

  it("领取钥匙与清理状态优先，旧档已拿杖仍可补打未结算的巢穴", () => {
    const { ledger, progress, wake, nest, otherNest, vault, world } = setup();
    wake();
    progress.claimReward(nest.locationId, "loot.wand");
    expect(ledger.beginEncounter(nest.locationId, [1])).toBe(true);
    ledger.endEncounter(nest.locationId);
    progress.claimReward(nest.locationId, "nest.clear");
    expect(ledger.beginEncounter(nest.locationId, [1])).toBe(false);
    progress.discover(otherNest.locationId);
    progress.claimReward(otherNest.locationId, "nest.wake");
    progress.markCleared(otherNest.locationId);
    expect(ledger.beginEncounter(otherNest.locationId, [2])).toBe(false);
    progress.discover(vault.locationId);
    expect(ledger.beginEncounter(vault.locationId, [3])).toBe(false);
    ledger.recordChoice(vault.locationId, "safe");
    expect(ledger.beginEncounter(vault.locationId, [3])).toBe(false);
    for (const key of ["vault.open", "altar.safe", "altar.risk"]) {
      const fresh = world.createLocationProgress();
      const next = ledgerFor({ world, locationProgress: fresh });
      fresh.discover(vault.locationId);
      fresh.claimReward(vault.locationId, key);
      next.recordChoice(vault.locationId, "risk");
      expect(next.beginEncounter(vault.locationId, [4])).toBe(false);
    }
  });

  it("登记、每帧只读视图、快照、provider 暂存及账本接管均隔离嵌套数据", () => {
    const { ledger, first, second, combat, rig } = fighting();
    const expected = structuredClone([first, second]);
    first.enemyIds[0] = 9000;
    expect(Reflect.set(ledger.activeEncounters[0].enemyIds, 0, 9001)).toBe(false);
    expect(Reflect.set(ledger.activeEncounters[0], "locationId", "fake")).toBe(false);
    expect(Reflect.set(ledger.activeEncounters, "length", 0)).toBe(false);
    expect(ledger.activeEncounters).toEqual(expected);
    ledger.completeEvent("test", "cache", "找到宝箱");
    const original = ledger.snapshot();
    const provider = createExplorationProvider(rig.target);
    provider.restore!({ data: { exploration: original } } as never, {} as never);
    const staged = rig.target.scratch.exploration!;
    Reflect.set(original.encounters![0].enemyIds, 0, 9002);
    original.events.test.message = "误改";
    expect(staged.encounters).toEqual(expected);
    expect(ledger.snapshot().events.test.message).toBe("找到宝箱");
    expect(ledger.activeEncounters).toEqual(expected);
    const resumed = ledgerFor(rig.target);
    resumed.restore(staged, combat.enemies);
    Reflect.set(staged.encounters![1].enemyIds, 0, 9003);
    expect(resumed.activeEncounters).toEqual(expected);
    expect(resumed.snapshot().events.test.message).toBe("找到宝箱");
    resumed.restore(null, combat.enemies);
    expect(resumed.activeEncounters).toEqual([]);
  });

  it("恢复时拒绝伪造、重复和残缺引用，不凭残留的唤醒记录、风险或旧账本发奖", () => {
    const { ledger, first, second, combat, rig } = fighting();
    const resumed = ledgerFor(rig.target);
    const snapshot = ledger.snapshot();
    const check = (encounters: unknown, enemies = combat.enemies) => {
      resumed.restore({ ...snapshot, encounters: encounters as ActiveEncounter[] }, enemies);
      return resumed.activeEncounters;
    };
    resumed.restore(snapshot);
    expect(resumed.activeEncounters).toEqual([]);
    expect(check([first, second])).toEqual([first, second]);
    for (const invalid of [null, {}, ["bad"], [null], [{ ...first, enemyIds: "1" }]]) expect(check(invalid)).toEqual([]);
    for (const enemyIds of [[], [1, 1, 2], [1, 2, 999], [1, 2], [0, 2, 3], ["1", 2, 3]]) {
      expect(check([{ ...first, enemyIds }, second])).toEqual([second]);
    }
    expect(check([second, first, first])).toEqual([second]);
    for (const rows of [[first, second], [second, first]]) {
      const overlap = { ...rows[0], enemyIds: [...rows[0].enemyIds.slice(1), rows[1].enemyIds[0]] };
      expect(check([overlap, rows[1]])).toEqual([]);
      expect(check([rows[1], overlap])).toEqual([]);
    }
    const [guard, ...others] = combat.enemies;
    expect(check([first, second], others)).toEqual([second]);
    expect(check([first, second], [...combat.enemies, guard])).toEqual([second]);
    for (const patch of [{ isBoss: true }, { hp: 0 }, { alive: false }, { encounterLocationId: undefined }]) {
      expect(check([first, second], [{ ...guard, ...patch }, ...others])).toEqual([second]);
    }
    expect(check([{ ...first, reward: [{ id: "ore", count: 999 }] }, second])).toEqual([first, second]);
    expect(resumed.harvestHaul()).toEqual([]);
  });

  it("冷读剔除跨组冲突的双方，敌人仍在，重新挑战后能再次存读", async () => {
    const { rig, first, second, combat } = fighting();
    expect((await rig.service.saveNow()).ok).toBe(true);
    const slot = await savedRecord(rig);
    const forged = { ...first, enemyIds: [first.enemyIds[0], first.enemyIds[1], second.enemyIds[0]] };
    slot.data.exploration = { ...slot.data.exploration, encounters: [second, forged] };
    slot.write();
    const { restored, next, ledger, warnings } = await coldLoad(rig);
    expect(restored.exploration?.encounters).toEqual([]);
    expect(warnings.join()).toContain("守卫归属");
    expect(ledger.activeEncounters).toEqual([]);
    expect(ledger.harvestHaul()).toEqual([]);
    expect(restored.combat.enemies.map(e => e.id)).toEqual(combat.enemies.map(e => e.id));
    expect(restored.combat.enemies.every(e => !("encounterLocationId" in e))).toBe(true);
    expect(combat.enemies.every(e => "encounterLocationId" in e)).toBe(true);
    const retry = spawnEnemy(restored.combat, ENEMY_ROSTER["enemy.slime"], restored.combat.player.position);
    tagEncounterEnemy(retry, first.locationId);
    expect(ledger.beginEncounter(first.locationId, [retry.id])).toBe(true);
    expect((await next.service.saveNow()).ok).toBe(true);
    expect((await coldLoad(next)).ledger.activeEncounters).toEqual([{ locationId: first.locationId, enemyIds: [retry.id] }]);
  });

  it("普通野怪不能顶替守卫，坏组不连累别处真实战斗", async () => {
    const { rig, first, second, combat } = fighting();
    const neutral = spawnEnemy(combat, ENEMY_ROSTER["enemy.slime"], combat.player.position);
    expect((await rig.service.saveNow()).ok).toBe(true);
    const slot = await savedRecord(rig);
    const forged = { ...first, enemyIds: [neutral.id, ...first.enemyIds.slice(1)] };
    slot.data.exploration = { ...slot.data.exploration, encounters: [forged, second] };
    slot.write();
    const { restored, ledger } = await coldLoad(rig);
    expect(restored.exploration?.encounters).toEqual([second]);
    expect(ledger.activeEncounters).toEqual([second]);
    expect(ledger.harvestHaul()).toEqual([]);
  });

  it.each([1, 2] as const)("v%i 旧档没有守卫关联，恢复原有进度且不补发奖励", async version => {
    const { rig, first, second, ledger } = fighting();
    ledger.grantHarvestDirect([{ id: "ore", count: 2 }]);
    ledger.track("obj." + first.locationId, first.locationId);
    expect((await rig.service.saveNow()).ok).toBe(true);
    const slot = await savedRecord(rig);
    const { harvest, visitedRegions, events, tracked, choices } = slot.data.exploration;
    slot.data.exploration = { version, harvest, visitedRegions, events, ...(version === 2 ? { tracked, choices } : {}) };
    for (const enemy of slot.enemies) Reflect.deleteProperty(enemy, "encounterLocationId");
    slot.write();
    const loaded = await coldLoad(rig);
    expect(loaded.ledger.activeEncounters).toEqual([]);
    expect(loaded.ledger.harvestTotals.ore).toBe(2);
    expect(loaded.ledger.trackedId).toBe(version === 2 ? tracked : null);
    expect(loaded.ledger.choiceOf(second.locationId)).toBe(version === 2 ? "risk" : null);
    expect(loaded.restored.locationProgress.hasClaimed(first.locationId, "nest.wake")).toBe(true);
    expect(loaded.restored.locationProgress.hasClaimed(first.locationId, "nest.clear")).toBe(false);
    expect(loaded.restored.locationProgress.hasClaimed(second.locationId, "altar.risk")).toBe(false);
  });
});
