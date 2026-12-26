import { describe, expect, it } from "vitest";
import { decodeRecord } from "@spellweft/save-core";
import { EMPTY_MATERIAL } from "@spellweft/world-core";
import { createWorldGenProvider } from "../src/game/save/providers/worldGen.ts";
import { COMPONENT } from "../src/game/save/types.ts";
import { collectSimulationDigest, dumpSimulationState, emptyScratch } from "../src/game/save/index.ts";
import { adopt, advanceTicks, createRig, tick, type Rig } from "./support.ts";

/** 把某格挖空：模拟玩家用爆炸炸掉一段墙 */
function digCell(rig: Rig, cellX: number, cellZ: number): void {
  rig.target.world.grid.setMaterial(cellX, cellZ, EMPTY_MATERIAL);
}

/** 找一个玩家附近确实存在的实心格（用来挖） */
function findSolidCell(rig: Rig): { cellX: number; cellZ: number } {
  const player = rig.target.combat.player.position;
  const origin = rig.target.world.worldToCell(player.x, player.z);
  for (let radius = 2; radius < 16; radius += 1) {
    for (let dz = -radius; dz <= radius; dz += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const cellX = origin.cellX + dx;
        const cellZ = origin.cellZ + dz;
        if (rig.target.world.grid.getCellStatus(cellX, cellZ) === "solid") return { cellX, cellZ };
      }
    }
  }
  throw new Error("附近找不到实心格，无法验证地形破坏");
}

async function readEnvelope(rig: Rig, runId: string) {
  const pointer = await rig.saveStorage.readPointer(runId);
  if (!pointer) throw new Error("没有存档指针");
  const record = await rig.saveStorage.readRecord(pointer.currentKey);
  if (!record) throw new Error("指针指向的记录不存在");
  const decoded = decodeRecord(record);
  if (!decoded.ok) throw new Error("记录解码失败");
  return decoded.envelope;
}

describe("存档集成：组件契约", () => {
  // 组件数量随玩法扩展而增加：0.1 加入探索账本后是 8 个。
  // 这条断言的意义是"注册表没有悄悄少一个或多一个"，所以改数量必须同步改这里。
  it("注册八个组件且没有依赖缺口", () => {
    const rig = createRig();
    expect(rig.service.componentIds).toEqual(
      [
        COMPONENT.combat,
        COMPONENT.exploration,
        COMPONENT.locations,
        COMPONENT.run,
        COMPONENT.spell,
        COMPONENT.worldChunks,
        COMPONENT.worldMicro,
        COMPONENT.worldGen,
      ].sort(),
    );
    expect(rig.service.missingDependencies).toEqual([]);
  });

  it("保存后信封包含全部组件的权威数据", async () => {
    const rig = createRig();
    tick(rig, 30);
    const report = await rig.service.saveNow("manual");
    expect(report.ok).toBe(true);
    expect(report.tick).toBe(rig.target.combat.run.tick);
    const envelope = await readEnvelope(rig, rig.target.runId);
    expect(envelope.simulationTick).toBe(rig.target.combat.run.tick);
    expect(Object.keys(envelope.components).sort()).toEqual(rig.service.componentIds);
    // 每个组件都必须是非空数据（禁止用默认值伪造）
    for (const id of rig.service.componentIds) {
      expect(envelope.components[id]?.data).toBeTruthy();
    }
    const run = envelope.components[COMPONENT.run]?.data as { level: number; seed: number };
    expect(run.level).toBe(rig.target.combat.run.level);
    expect(run.seed).toBe(rig.target.combat.run.seed);
  });
});

describe("存档集成：分片与地形", () => {
  it("未破坏的地形全部按 pristine 记录，不落片段", async () => {
    const rig = createRig();
    tick(rig, 10);
    const report = await rig.service.saveNow("manual");
    expect(report.ok).toBe(true);
    const manifest = await rig.chunkStorage.readManifest(report.chunkSetId ?? "");
    expect(manifest).not.toBeNull();
    const baked = rig.target.world.bakedChunks().length;
    expect(manifest?.chunkCount).toBe(baked);
    expect(manifest?.modifiedCount).toBe(0);
    expect(manifest?.pristineCount).toBe(baked);
    expect(manifest?.storedBytes).toBe(0);
  });

  it("破坏过的区块按 modified 落片段，恢复后缺口仍在", async () => {
    const rig = createRig();
    tick(rig, 10);
    const cell = findSolidCell(rig);
    digCell(rig, cell.cellX, cell.cellZ);
    expect(rig.target.world.grid.getCellStatus(cell.cellX, cell.cellZ)).toBe("empty");
    const beforeDigest = rig.service.digest();

    const report = await rig.service.saveNow("manual");
    expect(report.ok).toBe(true);
    expect(report.modifiedChunks).toBe(1);
    expect(report.pristineChunks).toBeGreaterThan(0);

    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    adopt(rig, load.restored);
    // 缺口必须还在：不能因为「按种子重建」把墙补回去
    expect(rig.target.world.grid.getCellStatus(cell.cellX, cell.cellZ)).toBe("empty");
    expect(rig.service.digest().sections.find((item) => item.name === "terrain")?.hash).toBe(
      beforeDigest.sections.find((item) => item.name === "terrain")?.hash,
    );
  });
});

describe("存档集成：完整恢复与固定 Tick 对照", () => {
  it("保存 → 恢复 → 继续推进，权威状态摘要逐字节一致", async () => {
    const rig = createRig({ wandId: "wand.gambler", slots: ["spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt"] });
    // 先打一会儿，让场上出现敌人/投射物/经验球与洗牌过的牌堆
    advanceTicks(rig, 240);
    const saved = await rig.service.saveNow("manual");
    expect(saved.ok).toBe(true);
    const baselineTick = rig.target.combat.run.tick;
    expect(baselineTick).toBe(240);

    // 对照组：不中断继续跑 180 Tick
    advanceTicks(rig, 180);
    const control = collectSimulationDigest(rig.target);
    expect(control.tick).toBe(baselineTick + 180);
    const controlDump = dumpSimulationState(rig.target);

    // 实验组：恢复回保存点，再跑同样 180 Tick
    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    adopt(rig, load.restored);
    expect(rig.target.combat.run.tick).toBe(baselineTick);
    advanceTicks(rig, 180);
    const restored = collectSimulationDigest(rig.target);

    expect(restored.tick).toBe(control.tick);
    expect(restored.sections).toEqual(control.sections);
    expect(restored.hash).toBe(control.hash);
    // 摘要相同还不够：直接比全量状态转储，差异会打印出第一处不一致的字段
    expect(dumpSimulationState(rig.target)).toBe(controlDump);
  });

  it("法杖牌堆 / 洗牌次数 / 法力 / RNG 在恢复后与未中断对照一致", async () => {
    const rig = createRig({ wandId: "wand.croupier", slots: ["spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt"] });
    advanceTicks(rig, 200);
    const beforeState = structuredClone(rig.target.combat.weapon.state);
    await rig.service.saveNow("manual");

    advanceTicks(rig, 120);
    const control = structuredClone(rig.target.combat.weapon.state);

    const load = await rig.service.loadLatest();
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    adopt(rig, load.restored);
    expect(rig.target.combat.weapon.state.deck).toEqual(beforeState.deck);
    expect(rig.target.combat.weapon.state.mana).toBe(beforeState.mana);
    expect(rig.target.combat.weapon.wand.id).toBe("wand.croupier");
    advanceTicks(rig, 120);
    expect(rig.target.combat.weapon.state.deck).toEqual(control.deck);
    expect(rig.target.combat.weapon.state.mana).toBe(control.mana);
    expect(rig.target.combat.weapon.state.castCount).toBe(control.castCount);
  });
});

describe("存档集成：一致性与失败处理", () => {
  it("采集期间 Tick 推进则拒绝写盘", async () => {
    const rig = createRig();
    let calls = 0;
    const rogueGate: { getTick: () => number; pause: () => () => void } = {
      getTick: () => {
        calls += 1;
        // 每次调用都往前推：模拟「采集期间世界仍在推进」的坏门控
        return rig.target.combat.run.tick + calls;
      },
      pause: () => () => {},
    };
    const { AdventureSaveService } = await import("../src/game/save/index.ts");
    const service = new AdventureSaveService({
      target: rig.target,
      gate: rogueGate,
      saveStorage: rig.saveStorage,
      chunkStorage: rig.chunkStorage,
    });
    const report = await service.saveNow("manual");
    expect(report.ok).toBe(false);
    expect(report.code).toBe("tick-advanced");
    const envelope = await rig.saveStorage.readPointer(rig.target.runId);
    expect(envelope).toBeNull();
  });

  it("配额不足时保存失败且旧存档仍可完整恢复", async () => {
    const rig = createRig();
    tick(rig, 60);
    const first = await rig.service.saveNow("manual");
    expect(first.ok).toBe(true);
    const savedTick = rig.target.combat.run.tick;
    tick(rig, 60);

    rig.service.injectFailure("quota-exceeded", { stage: "chunks" });
    const failed = await rig.service.saveNow("manual");
    expect(failed.ok).toBe(false);
    expect(failed.code).toBe("quota-exceeded");
    expect(failed.message).toContain("区块快照写入失败");

    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    expect(load.revision).toBe(1);
    expect(load.tick).toBe(savedTick);
  });

  it("信封写入失败时不报告成功，且旧存档没有被部分覆盖", async () => {
    const rig = createRig();
    tick(rig, 60);
    const first = await rig.service.saveNow("manual");
    expect(first.ok).toBe(true);
    const chunkCell = findSolidCell(rig);
    digCell(rig, chunkCell.cellX, chunkCell.cellZ);
    tick(rig, 30);

    rig.service.injectFailure("write-failed", { stage: "envelope" });
    const failed = await rig.service.saveNow("manual");
    expect(failed.ok).toBe(false);
    expect(failed.code).toBe("write-failed");

    // 旧信封仍指向旧区块集：恢复出来必须是「未破坏」的地形与旧 Tick
    const load = await rig.service.loadLatest();
    expect(load.ok).toBe(true);
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    expect(load.revision).toBe(1);
    expect(load.restored.world.grid.getCellStatus(chunkCell.cellX, chunkCell.cellZ)).not.toBe("empty");
  });
});

describe("存档集成：版本与种子校验", () => {
  it("世界种子被篡改时拒绝恢复", async () => {
    const rig = createRig();
    const provider = createWorldGenProvider(rig.target);
    const snapshot = await provider.capture({
      runId: rig.target.runId,
      simulationTick: 0,
      captureId: "t",
      startedAt: 0,
    });
    rig.target.scratch = emptyScratch();
    const tampered = { ...snapshot, seedInput: "spellweft-999999" };
    expect(() =>
      provider.restore?.(
        { providerId: COMPONENT.worldGen, providerVersion: 1, simulationTick: 0, data: tampered },
        { runId: rig.target.runId, simulationTick: 0, revision: 1, warnings: [] },
      ),
    ).toThrow(/签名|出生点/);
  });

  it("生成器契约版本不一致时拒绝恢复", async () => {
    const rig = createRig();
    const provider = createWorldGenProvider(rig.target);
    const snapshot = await provider.capture({
      runId: rig.target.runId,
      simulationTick: 0,
      captureId: "t",
      startedAt: 0,
    });
    const tampered = { ...snapshot, contractVersion: 1 };
    expect(() =>
      provider.restore?.(
        { providerId: COMPONENT.worldGen, providerVersion: 1, simulationTick: 0, data: tampered },
        { runId: rig.target.runId, simulationTick: 0, revision: 1, warnings: [] },
      ),
    ).toThrow(/契约版本/);
  });
});
