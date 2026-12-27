import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import {
  createCombatState, drainEvents, pauseRun, resumeRun, spawnEnemy, stepCombat, vec3,
  type CombatEvent, type CombatState, type SkillCastSpec, type XpOrbState,
} from "@spellweft/combat-core";
import { SLIME } from "@spellweft/game-data";
import { describe, expect, it, vi } from "vitest";
import { CombatAudioBinding } from "../src/audio/combatAudio";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { castAdventureSkill } from "../src/game/draft/adventure";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import { SceneViews } from "../src/game/views";
import { createRig, FIXED_DT, makeWeapon } from "./support";

const idle = { moveX: 0, moveZ: 0, dash: false };
const nova: SkillCastSpec = {
  id: "test.nova", kind: "nova", slot: "Q", manaCost: 0, damage: 20, radius: 6,
  count: 1, speed: 0, lifetime: 1, cooldown: 5, element: "fire", spread: 0, falloff: .8,
};

function run(progressionEnabled = true) {
  return createCombatState({
    weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 160, spawn: null,
    run: { seed: 62, progressionEnabled },
  });
}

function drop(s: CombatState, x: number, value = 8): XpOrbState {
  const orb = { id: s.nextOrbId++, position: vec3(x, .75, 0), age: 0, value, alive: true };
  s.pickups.push(orb);
  return orb;
}

describe("经验晶体从掉落到收取", () => {
  it("真实击杀只生成晶体。曲线加速后一次到账，声音与经验事件同批且不重播", () => {
    const s = run();
    const audio = { playSfx: vi.fn(() => true) };
    const binding = new CombatAudioBinding(audio as unknown as GameAudioService, () => s.time * 1000);
    spawnEnemy(s, { ...SLIME, maxHp: 1, xp: 8 }, vec3(4.2, 0, 0));
    expect(castAdventureSkill(s, nova, {}).ok).toBe(true);
    const kill = drainEvents(s);
    expect(kill.some(e => e.type === "enemy-died")).toBe(true);
    expect(binding.handleEvents(kill).map(c => c.id)).not.toContain("loot.xp");
    expect(s.pickups).toHaveLength(1);
    const seed = s.run.rng;
    const orb = s.pickups[0];
    let farthest = 0, peak = 0, first = 0;
    const awards: CombatEvent[] = [];
    for (let i = 0; i < 70; i++) {
      stepCombat(s, idle, FIXED_DT);
      const events = drainEvents(s);
      const picked = events.filter(e => e.type === "xp-picked");
      awards.push(...picked);
      const played = binding.handleEvents(events).filter(c => c.id === "loot.xp");
      expect(played).toHaveLength(picked.length);
      expect(binding.handleEvents(events)).toEqual([]);
      if (s.pickups.length) {
        expect(s.run.xp).toBe(0);
        farthest = Math.max(farthest, Math.abs(orb.position.z));
        const speed = Math.hypot(orb.vx!, orb.vz!);
        if (!i) first = speed;
        peak = Math.max(peak, speed);
      }
    }
    expect(first).toBeGreaterThan(0);
    expect(peak).toBeGreaterThan(first * 2);
    expect(farthest).toBeGreaterThan(.12);
    expect(awards).toMatchObject([{ type: "xp-picked", amount: 8 }]);
    expect(s.pickups).toHaveLength(0);
    expect(s.run.xp).toBe(8);
    expect(s.run.rng).toBe(seed);
  });

  it("相邻晶体分流，暂停冻结速度，拾取半径天赋和试法庭仍由战斗判定", () => {
    const s = run();
    const a = drop(s, 5), b = drop(s, 5);
    stepCombat(s, idle, FIXED_DT);
    expect(a.position.z * b.position.z).toBeLessThan(0);
    expect(a.position.x).not.toBe(b.position.x);
    const frozen = structuredClone(s.pickups);
    pauseRun(s);
    stepCombat(s, idle, 1);
    expect(s.pickups).toStrictEqual(frozen);
    resumeRun(s);
    s.playerMods = { pickupRadiusBonus: 4.5 };
    stepCombat(s, idle, FIXED_DT);
    expect(s.run.xp).toBe(16);
    expect(drainEvents(s).filter(e => e.type === "xp-picked")).toHaveLength(2);
    const trial = run(false);
    drop(trial, .1);
    stepCombat(trial, idle, FIXED_DT);
    expect(trial.run.xp).toBe(0);
    expect(drainEvents(trial).some(e => e.type === "xp-picked")).toBe(false);
  });

  it("第六杀保留回血，百米外的拾光者晶体不瞬移，能追上持续跑动和冲刺", () => {
    const s = run();
    const distant = drop(s, -100, 7);
    spawnEnemy(s, { ...SLIME, maxHp: 1, xp: 4 }, vec3(3, 0, 0));
    s.player.hp = 60;
    const clocks = new Map([["gift.talent.harvest", { acquired: 0, ready: 0, count: 5 }]]);
    expect(castAdventureSkill(s, nova, {}, clocks).ok).toBe(true);
    expect(s.player.hp).toBe(66);
    expect(distant).toMatchObject({ position: vec3(-100, .75, 0), magnet: true });
    expect(s.run.xp).toBe(0);
    for (let i = 0; i < 150; i++) {
      const { x, z } = distant.position;
      stepCombat(s, { ...idle, moveX: 1, dash: i === 14 }, FIXED_DT);
      expect(Math.hypot(distant.position.x - x, distant.position.z - z)).toBeLessThanOrEqual(80 * FIXED_DT + 1e-9);
    }
    expect(s.player.position.x).toBeGreaterThan(15);
    expect(s.pickups).toHaveLength(0);
    expect(drainEvents(s).filter(e => e.type === "xp-picked")).toHaveLength(2);
    expect(s.run.xp).toBe(11);
  });

  it("采集和恢复保留吸附速度，拒收损坏字段，旧档没有速度仍可读取", async () => {
    const { target } = createRig();
    const s = target.combat;
    const orb = drop(s, s.player.position.x + 12);
    orb.position.z = s.player.position.z;
    orb.magnet = true;
    stepCombat(s, idle, FIXED_DT);
    const provider = createCombatProvider(target);
    const data = await provider.capture({} as never);
    expect(data.pickups[0]).toStrictEqual(orb);
    expect(Number.isFinite(orb.vx) && Number.isFinite(orb.vz)).toBe(true);
    expect(provider.validate!(data)).toEqual({ ok: true });
    for (const bad of [{ vx: NaN }, { vz: Infinity }, { vx: -82 }, { vz: 82 }, { magnet: "yes" }, { value: -1 }]) {
      const broken = structuredClone(data);
      Object.assign(broken.pickups[0], bad);
      expect(provider.validate!(broken).ok).toBe(false);
    }
    for (const amount of [0, 8, -1, Infinity, NaN, null, "8"]) {
      const check = structuredClone(data);
      check.events.push({ type: "xp-picked", position: { ...s.player.position }, amount: 0 });
      Reflect.set(check.events.at(-1)!, "amount", amount);
      expect(provider.validate!(check).ok).toBe(amount === 0 || amount === 8);
    }
    target.scratch.world = target.world;
    target.scratch.weapon = s.weapon;
    await provider.restore!({ data } as never, { simulationTick: data.tick, warnings: [] } as never);
    expect(target.scratch.combat?.pickups).toEqual(s.pickups);
    const legacy = data.pickups[0];
    delete legacy.vx;
    delete legacy.vz;
    delete legacy.magnet;
    expect(provider.validate!(data)).toEqual({ ok: true });
    expect(target.scratch.combat?.pickups[0].magnet).toBe(true);
  });
});

describe("经验晶体的图形预算", () => {
  it("减少动态时保留小晶体和牵引位置，不分配尾迹，也不按时间抖动或自转", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const s = run();
    const orb = drop(s, 5);
    Object.assign(orb, { vx: -8, vz: .25, age: .15 });
    vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }) }));
    try {
      const views = new SceneViews(scene);
      views.update(s, FIXED_DT);
      const body = scene.getMeshByName("orb")!;
      const pos = body.position.clone();
      const rot = body.rotation.clone();
      expect(body.isVisible).toBe(true);
      expect(scene.getMeshByName("scenery.experience")).toBeNull();
      orb.age++;
      views.update(s, FIXED_DT);
      expect(body.rotation.equals(rot)).toBe(true);
      expect(body.position.equals(pos)).toBe(true);
      orb.position.x -= 1;
      views.update(s, FIXED_DT);
      expect(body.position.x).toBeLessThan(pos.x);
      views.dispose();
    } finally {
      vi.unstubAllGlobals();
      engine.dispose();
    }
  });

  it("缩小本体，低档保留牵引细线。大量掉落共用一个有限批次，复用和清退没有残迹", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera("eye", new Vector3(0, 13, -10), scene).setTarget(Vector3.Zero());
    const views = new SceneViews(scene);
    const s = run();
    try {
      const orb = drop(s, 4.5);
      Object.assign(orb, { vx: -12, vz: .2, age: .24 });
      const before = structuredClone(orb);
      views.update(s, FIXED_DT);
      const body = scene.getMeshByName("orb")!;
      const trail = scene.getMeshByName("scenery.experience")!;
      const base = body.scaling.x;
      expect(base).toBeGreaterThan(.4);
      expect(base).toBeLessThan(.6);
      expect(trail.subMeshes[0].indexCount).toBeGreaterThan(6);
      views.update(s, 0, false, null, .3);
      expect(trail.subMeshes[0].indexCount).toBe(6);
      expect(orb).toStrictEqual(before);
      orb.value = 28;
      views.update(s, 0);
      expect(body.scaling.x).toBeGreaterThan(base);
      expect(body.scaling.x).toBeLessThan(.7);
      s.playerMods = { pickupRadiusBonus: 4.5 };
      orb.position.x = 5.5;
      views.update(s, 0);
      expect(body.position.x).toBeCloseTo(1.34);
      expect(body.scaling.x).toBeLessThan(base);
      expect(orb.position.x).toBe(5.5);
      for (let i = 0; i < 100; i++) Object.assign(drop(s, 9), { age: .22, vx: -11, vz: 0 });
      views.update(s, FIXED_DT);
      expect(scene.meshes.filter(m => m.name === "scenery.experience")).toHaveLength(1);
      expect(trail.subMeshes[0].indexCount).toBeGreaterThanOrEqual(100 * 6);
      expect(trail.subMeshes[0].indexCount).toBeLessThanOrEqual(144 * 6);
      expect(trail.material!.getActiveTextures()).toHaveLength(0);
      views.reset();
      expect(trail.isVisible).toBe(false);
      expect(body.isVisible).toBe(false);
      s.pickups = [];
      drop(s, 14);
      views.update(s, 0);
      expect(trail.isVisible).toBe(false);
      expect(scene.meshes.filter(m => m.name === "orb" && m.isVisible)).toHaveLength(1);
      views.dispose();
      expect(scene.meshes).toHaveLength(0);
    } finally {
      engine.dispose();
    }
  });
});
