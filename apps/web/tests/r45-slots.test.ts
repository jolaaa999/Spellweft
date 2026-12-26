import { describe, expect, it, vi } from "vitest";
import { GameApp } from "../src/game/GameApp";
import { createSerialSaveChain } from "../src/game/save/autosave";
import { AdventureSaveService } from "../src/game/save/service";
import { probeAdventureSave } from "../src/hub/adapters/adventureProbe";
import { createRig, tick } from "./support";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

describe("多个冒险槽并存", () => {
  it("继续、大厅索引和指定槽一致，旧档不能抢占新档，缺失槽不回退", async () => {
    const first = createRig();
    const next = createRig({ seedInput: "spellweft-20268946" });
    const second = new AdventureSaveService({
      target: next.target, gate: next.gate,
      saveStorage: first.saveStorage, chunkStorage: first.chunkStorage,
    });
    tick(first, 3);
    tick(next, 6);
    await first.service.saveNow();
    await second.saveNow();
    const probe = await probeAdventureSave({ storage: first.saveStorage });
    expect(probe.occupiedRunIds?.sort()).toEqual([first.target.runId, next.target.runId].sort());
    expect(probe.runId).toBe(next.target.runId);
    expect((await first.service.latestSummary())?.runId).toBe(next.target.runId);
    expect((await first.service.latestSummary(first.target.runId))?.simulationTick).toBe(3);
    expect(await first.service.latestSummary("run.missing")).toBeNull();
    expect((await first.service.loadLatest()).runId).toBe(next.target.runId);
    const game = Object.assign(Object.create(GameApp.prototype), {
      saveTarget: next.target, saveService: second, saveChain: createSerialSaveChain(),
    });
    expect(await game.discardRunSave()).toBe(true);
    expect(await game.getSaveRunId()).toBe(next.target.runId);
    expect((await first.service.latestSummary())?.runId).toBe(first.target.runId);
  });

  it("药剂只显示实际恢复量，满血不消耗", () => {
    const player = { alive: true, hp: 99, maxHp: 100 };
    const game = Object.assign(Object.create(GameApp.prototype), {
      potions: 2, combat: { run: { phase: "playing" }, player }, notify: vi.fn(), syncHud: vi.fn(),
    });
    expect(game.useHealPotion()).toBe(true);
    expect(game.notify).toHaveBeenCalledWith(expect.stringContaining("恢复 1 点"));
    expect(player.hp).toBe(100);
    expect(game.useHealPotion()).toBe(false);
    expect(game.potions).toBe(1);
  });
});
