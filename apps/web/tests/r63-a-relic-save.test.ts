import { describe, expect, it } from "vitest";
import {
  createCombatState, drainEvents, pauseRun, resumeRun, stepCombat, vec3,
  type CombatState, type InputCommand,
} from "@spellweft/combat-core";
import { attachRelic, afterRelicStep, captureRelic, readRelic, restoreRelic, type RelicSave } from "../src/game/relics";
import { adventureRewards } from "../src/game/draft/library";
import { knownSpells } from "../src/game/draft/known";
import { adventureSpawn } from "../src/game/draft/waves";
import { startSigil } from "../src/game/expedition/startSigil";
import { ordinary } from "../src/game/expedition/ascent";
import { beginExpedition } from "../src/game/expedition/progress";
import { startLedger } from "../src/game/records/ledger";
import { createRunStateProvider } from "../src/game/save/providers/runState";
import { createRig, FIXED_DT, makeWeapon } from "./support";

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", wantsToFire: false, aimSource: "none", targetId: null, aimDirection: null,
} };
const dash = { ...idle, moveZ: -1, dash: true };

function advance(s: CombatState, n: number, command = idle) {
  for (let i = 0; i < n; i++) {
    const from = s.events.length;
    stepCombat(s, command, FIXED_DT);
    afterRelicStep(s, from);
    drainEvents(s);
  }
}

function fresh() {
  return createCombatState({ weapon: makeWeapon(["spell.icicle"]), arenaHalfSize: 60, critical: true,
    run: { seed: 520, progressionEnabled: true } });
}

describe("遗物时间与存档", () => {
  it("真实远征：候种时暂停、保存和两次冷读取，每个副本仅绽放一次", async () => {
    const rig = createRig({ runSeed: 20261027, radius: 2 });
    const { combat: s, world } = rig.target;
    s.spawn = adventureSpawn();
    const library = knownSpells();
    s.upgradePool = adventureRewards(library);
    s.critical = { incoming: 0, outgoing: 0, peak: 0 };
    startSigil(s, "character.emberwright", ordinary());
    beginExpedition(s, world, ordinary());
    rig.target.wandRun = { runId: "run.relic.63", pickups: [], library };
    rig.target.readKit = () => ({ potions: 0, mods: { ...s.playerMods }, relic: { id: "forest", rank: 2 } });
    startLedger(s, rig.target.wandRun);
    attachRelic(s, { id: "forest", rank: 2 });
    advance(s, 1, dash);
    advance(s, 14);
    expect(pauseRun(s).ok).toBe(true);
    const before = captureRelic(s)!;
    expect(before.pending).toBeDefined();
    const provider = createRunStateProvider(rig.target);
    const raw = await provider.capture({
      runId: rig.target.runId, simulationTick: s.run.tick, captureId: "relic.equipped", startedAt: 0,
    });
    expect(provider.validate?.(raw)).toEqual({ ok: true });
    for (const relic of [undefined, { ...before, rank: 3 }, { ...before, id: "abyss" }]) {
      expect(provider.validate?.({ ...raw, relic })).toMatchObject({
        ok: false, message: "遗物与出发装配不符",
      });
    }
    advance(s, 80);
    expect(captureRelic(s)).toEqual(before);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    for (let i = 0; i < 2; i++) {
      const load = await rig.service.loadLatest();
      if (!load.ok || !load.restored) throw Error("遗物读档失败 " + JSON.stringify(load));
      const copy = load.restored.combat;
      expect(captureRelic(copy)).toEqual(before);
      expect(copy.run.phase).toBe("playing");
      advance(copy, 15);
      expect(copy.projectiles.filter(p => p.spellId === "relic.forest")).toHaveLength(0);
      advance(copy, 1);
      expect(copy.projectiles.filter(p => p.spellId === "relic.forest")).toHaveLength(6);
      expect(copy.fields.filter(f => f.spellId === "relic.forest")).toHaveLength(1);
      expect(captureRelic(copy)?.pending).toBeUndefined();
      expect(readRelic(copy)?.count).toBe(1);
    }
    expect(resumeRun(s).ok).toBe(true);
    advance(s, 16);
    expect(s.projectiles.filter(p => p.spellId === "relic.forest")).toHaveLength(6);
  }, 30000);

  it("接续第九拍的第二声，过期、迁移伪造和二次装配不被接受", () => {
    const s = fresh();
    attachRelic(s, {id: "ruins", rank: 3});
    const fire: InputCommand = { ...idle, cast: {
      mode: "manual", aimSource: "manual", aimDirection: vec3(1, 0, 0), targetId: null, wantsToFire: true,
    } };
    for (let i = 0; i < 600 && s.weapon.state.castCount < 9; i++) advance(s, 1, fire);
    const snap = captureRelic(s)!;
    expect(snap.pending).toBeDefined();
    const copy = () => structuredClone(s);
    const resumed = copy();
    restoreRelic(resumed, snap);
    expect(captureRelic(resumed)).toEqual(snap);
    expect(() => restoreRelic(resumed, snap)).toThrow("遗物");
    for (const replacement of [
      { rank: 1 }, { rank: 4 }, { id: "unknown" }, { version: 8 },
      { pending: { ...snap.pending, x: 81 } }, { pending: { ...snap.pending, z: 42 } },
      { pending: { ...snap.pending, yaw: Number.NaN } }, { last: s.time + .01 },
      { last: s.time - .44 }, { last: null }, { count: -1 }, { count: 1.5 },
      { count: s.run.tick + 2 }, { pips: 9 }, { pips: 3.5 },
    ]) {
      const rejected = copy();
      expect(() => restoreRelic(rejected, { ...snap, ...replacement } as RelicSave)).toThrow("遗物");
      expect(captureRelic(rejected)).toBeUndefined();
    }
    snap.pending!.x += 1;
    expect(captureRelic(resumed)!.pending!.x).not.toBe(snap.pending!.x);
    advance(s, 21);
    advance(resumed, 21);
    expect(captureRelic(resumed)).toEqual(captureRelic(s));
    expect(resumed.projectiles.filter(p => p.spellId === "relic.ruins")).toEqual(
      s.projectiles.filter(p => p.spellId === "relic.ruins"));
    expect(resumed.projectiles.filter(p => p.spellId === "relic.ruins")).toHaveLength(2);
  });

  it("待发、阶位与场上的真实弹体相符才允许续玩，不能移除遗物却保留其弹体", () => {
    const s = fresh();
    attachRelic(s, { id: "forest", rank: 3 });
    advance(s, 1, dash);
    advance(s, 30);
    const snap = captureRelic(s)!;
    const restored = structuredClone(s);
    restoreRelic(restored, snap);
    expect(captureRelic(restored)).toEqual(snap);
    expect(() => restoreRelic(structuredClone(s), undefined)).toThrow("遗物");
    expect(() => restoreRelic(structuredClone(s), { ...snap, rank: 2 })).toThrow("遗物");
    const wrong = structuredClone(s);
    wrong.fields[0].kind = "burn";
    expect(() => restoreRelic(wrong, snap)).toThrow("遗物");
  });

  it("多颗晶体只预蓄一轮，旧事件反复消费、冷却结束和恢复都不自动补射", () => {
    const s = fresh();
    s.run.xpToNext = 1000;
    attachRelic(s, {id: "fungal", rank: 2});
    const drop = (where: CombatState) => {
      where.pickups.push({ position: vec3(0,.75,0), id: where.nextOrbId++, value: 2, age: 0, alive: true });
    };
    for (let i = 0; i < 45; i++) drop(s);
    stepCombat(s, idle, FIXED_DT);
    afterRelicStep(s, 0);
    const snap = captureRelic(s)!;
    expect(snap).toMatchObject({pips: 5, count: 1});
    const t = structuredClone(s);
    restoreRelic(t, snap);
    afterRelicStep(t, 0);
    expect(captureRelic(t)).toEqual(snap);
    advance(t, 230);
    expect(readRelic(t)).toMatchObject({count: 1, pips: 5, readyIn: 0});
    drop(t);
    advance(t, 1);
    expect(readRelic(t)).toMatchObject({count: 2, pips: 0});
    const original = structuredClone(s);
    original.nextOrbId = 11;
    expect(() => restoreRelic(original, snap)).toThrow("遗物");
  });
});
