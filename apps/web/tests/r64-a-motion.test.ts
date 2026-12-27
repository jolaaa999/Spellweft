import { describe, expect, it, vi } from "vitest";
import { Mesh, NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import {
  createCombatState, detonatePlayerArea, drainEvents, spawnEnemy, spawnSkillProjectile, vec3,
  type CombatState, type CombatEvent,
} from "@spellweft/combat-core";
import { SLIME } from "@spellweft/game-data";
import { ContactShadows, type ShadowTarget } from "../src/game/contactShadows";
import { FolioActors } from "../src/game/visual/folio/actors";
import { Fall } from "../src/game/visual/folio/fall";
import { craftHero } from "../src/game/visual/folio/heroes";
import { designFor } from "../src/game/visual/folio/heroes/forms";
import { wand } from "../src/game/visual/folio/heroes/wands";
import { advanceStride, HeroCadence } from "../src/game/visual/folio/heroes/cadence";
import { Articulation, MAX_BONES, Sculpt, type Motion } from "../src/game/visual/folio/sculpt";
import { FIXED_DT as dt, makeWeapon } from "./support";

function pose(): Motion {
  return { time: .25, dt, stride: 0, move: 0, cast: 0, special: 0, hurt: 0, dash: 0,
    attack: 0, windup: 0, fall: 0, victory: 0, steer: 0 };
}

function combat() {
  return createCombatState({ arenaHalfSize: 30, weapon: makeWeapon(["spell.spark_bolt"]) });
}

function withScene(run: (scene: Scene, state: CombatState, view: FolioActors) => void) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const actors = new FolioActors(scene);
  try {
    run(scene, combat(), actors);
  } finally {
    actors.dispose();
    scene.dispose();
    engine.dispose();
  }
}

const volley = (targetId: number): CombatEvent => ({
  type: "cast", projectileCount: 1, manaCost: 5, position: vec3(0, .75, 0),
  element: "fire", mode: "auto", aimSource: "auto", targetId,
});

describe("织者的接触点和连续发力", () => {
  it.each([
    ["character.emberwright", "plume"],
    ["character.frostbell", "leftChime"],
    ["character.stormcaller", "leftRibbon"],
  ])("%s 支撑中段的脚速抵消前移，饰件受惯性牵引且不带偏杖尖", (id, mark) => {
    const shape = new Sculpt(), animate = craftHero(shape, id);
    const rig = new Articulation(shape.joints, shape.pins);
    expect(rig.size).toBeLessThanOrEqual(MAX_BONES);
    const sample = (extras: Partial<Motion>) => {
      rig.begin();
      animate(rig, { ...pose(), move: 1, ...extras });
      rig.finish();
      expect(rig.data.every(Number.isFinite)).toBe(true);
      return { left: rig.readMark("leftSole")!, tip: rig.readMark("tip")!, ornament: rig.readMark(mark)! };
    };
    const start = sample({});
    const next = sample({stride: advanceStride(0, .02, dt, 1.1, 0)});
    expect(start.left[1]).toBeCloseTo(0, 6);
    expect(next.left[1]).toBeCloseTo(0, 6);
    expect((next.left[2] - start.left[2]) * 1.1).toBeCloseTo(-.02, 4);
    const moving = sample({clothPitch: .8, clothTwist: -.8});
    expect(moving.tip).toEqual(start.tip);
    expect(moving.ornament).not.toEqual(start.ornament);
    for (const end of [{fall: 1}, {victory: 1}]) {
      expect(sample({...end, clothPitch: 1, clothTwist: -1, stroke: .9, prepare: 1})).toEqual(sample(end));
    }
  });

  it.each([
    ["character.emberwright", "orrery"],
    ["character.frostbell", "petal"],
    ["character.stormcaller", "tine"],
  ])("%s 固定手腕后杖头仍会随出手展开，收势后回位", (id, mark) => {
    const tool = new Sculpt(), animate = wand(tool, designFor(id));
    const rig = new Articulation(tool.joints, tool.pins);
    const sample = (cast: number) => {
      rig.begin();
      animate(rig, { ...pose(), cast });
      rig.finish();
      return { part: rig.readMark(mark)!, tip: rig.readMark("tip")! };
    };
    const rest = sample(0), shot = sample(1);
    const travel = Math.hypot(...shot.part.map((v, i) => v - rest.part[i]));
    expect(travel).toBeGreaterThan(.03);
    if (mark === "petal") expect(shot.tip).not.toEqual(rest.tip);
    else expect(shot.tip).toEqual(rest.tip);
    expect(sample(0)).toEqual(rest);
  });

  it("步相只认模拟位移，冲刺期间降低跨步频率，停止与重复绘制均不空跑", () => {
    const full = advanceStride(0, .12, dt * 2, 1.1, 0);
    const half = advanceStride(0, .06, dt, 1.1, 0);
    expect(half * 2).toBeCloseTo(full, 8);
    expect(advanceStride(0, .12, dt * 2, 1.1, 1)).toBeLessThan(.1 * full);
    expect(advanceStride(half, 0, dt, 1.1, 0)).toBe(half);
    expect(advanceStride(half, .06, 0, 1.1, 0)).toBe(half);
  });

  it("抬杖准备与实际出手分离，同帧齐射只蓄一次力，重绘不重复消费起手", () => {
    const cadence = new HeroCadence("character.emberwright"), m = pose();
    cadence.advance(m, Math.PI - .001, .09, true);
    expect(m.prepare).toBeGreaterThan(0);
    expect(m.extension).toBe(0);
    cadence.release(2);
    cadence.release(4);
    m.cast = m.follow = 1;
    cadence.advance(m, -Math.PI + .001, .26, true);
    expect(m.extension).toBeGreaterThan(0);
    expect(m.extension).toBeLessThan(.5);
    expect(m.stroke).toBeLessThan(0);
    expect(Math.abs(m.clothTwist!)).toBeLessThan(.01);
    for (let i = 0; i < 5; i++) cadence.advance(m, -Math.PI + .001, .25, true);
    expect(m.extension).toBeGreaterThan(.8);
    m.dt = 0;
    const held = {...m};
    cadence.advance(m, 1.5, .01, false);
    expect(m).toEqual(held);
  });

  it("追踪目标与连续移动可同时发生，预备时不生成施法事件，换角后重置杖光", () =>
    withScene((_scene, s, a) => {
      const target = spawnEnemy(s, SLIME, vec3(5, 0, 0));
      a.setAimIntent({mode: "auto", aimSource: "auto", targetId: target.id, wantsToFire: true, aimDirection: null});
      s.weapon.state.nextCastAt = .164;
      a.update(s, 0);
      for (let i = 0; i < 4; i++) {
        s.time += dt;
        s.player.position.z -= .078;
        a.update(s, dt);
      }
      expect(Math.sin(a.debug.yaw)).toBeGreaterThan(.98);
      expect(a.debug.motion.prepare).toBeGreaterThan(0);
      expect(a.debug.motion.cast).toBe(0);
      expect(a.debug.traces).toEqual([]);
      const step = a.debug.motion.stride;
      a.update(s, dt);
      expect(a.debug.motion.stride).toBe(step);
      a.handleEvents([volley(target.id)]);
      a.update(s, dt);
      expect(a.debug.motion.extension).toBeGreaterThan(0);
      const before = a.tip;
      a.update(s, 0);
      expect(a.tip).toEqual(before);
      a.setCharacter("character.frostbell");
      a.update(s, 0);
      expect(a.elements).toBe("ice");
      expect(a.debug.motion.extension).toBe(0);
      expect(a.debug.traces).toEqual([]);
      expect(s.events).toEqual([]);
    }));

  it("法术调光保留低画质灯位和暂停姿态，重置不丢偏好", () => withScene((_scene, s, a) => {
    for (const x of [3, 6, 9]) {
      spawnSkillProjectile(s, {spellId: "spell.spark_bolt", element: "fire", origin: vec3(x, 1, 0),
        direction: vec3(1, 0, 0), speed: 4, damage: 3, radius: .08, lifetime: 1, explosion: null});
    }
    a.setQuality(.3);
    a.update(s, dt);
    const full = a.debug.lights;
    expect(full).toHaveLength(2);
    a.setSpellLight(.55);
    a.update(s, 0);
    const dim = a.debug.lights;
    expect(dim.map(x => x.x)).toEqual(full.map(x => x.x));
    for (const [i, lamp] of dim.entries()) {
      expect(lamp.strength).toBeGreaterThan(full[i].strength * .55);
      expect(lamp.strength).toBeLessThan(full[i].strength * .75);
    }
    a.reset();
    a.update(s, 0);
    expect(a.debug.lights.map(x => x.strength)).toEqual(dim.map(x => x.strength));
    a.setSpellLight(-1);
    expect(a.debug.lights.every(x => x.strength === 0)).toBe(true);
    for (const level of [2, NaN]) {
      a.setSpellLight(level);
      expect(a.debug.lights.map(x => x.strength)).toEqual(full.map(x => x.strength));
    }
  }));

  it("本帧目标已消失时，联动与遗物弹不能劫持出杖方向", () => withScene((_scene, s, a) => {
    for (const spellId of ["spell.spark_bolt", "relic.forest", "weft.ripple"]) {
      spawnSkillProjectile(s, {spellId, element: "fire", origin: vec3(0, 1, 0),
        direction: spellId.startsWith("spell.") ? vec3(1, 0, 0) : vec3(0, 0, -1),
        speed: 4, damage: 3, radius: .08, lifetime: 1, explosion: null});
    }
    a.handleEvents([volley(89)]);
    a.update(s, dt);
    expect(Math.sin(a.debug.yaw)).toBeGreaterThan(.99);
  }));
});

describe("死亡余势和单批接触影", () => {
  it("真实命中触发余势，暂停保留相同位置和灯光，活体离场不触发死亡", () =>
    withScene((_scene, s, a) => {
      const e = spawnEnemy(s, {...SLIME, maxHp: 1}, vec3(3, 0, 0));
      spawnEnemy(s, SLIME, vec3(0, 0, 6));
      a.update(s, 0);
      detonatePlayerArea(s, vec3(2, 0, 0), {radius: 1.7, damage: 100, falloff: 1}, "skill.nova");
      a.handleEvents(drainEvents(s));
      const before = structuredClone(e);
      s.enemies.length = 0;
      a.update(s, dt);
      expect(a.debug.roster).toHaveLength(1);
      const fallen = a.debug.roster[0];
      expect(fallen.death).toBe(true);
      expect(a.isEnemyReady(e.id)).toBe(false);
      const anchors = a.getShadowAnchors();
      expect(anchors[0].soleL).toBeDefined();
      expect([anchors[1].x, anchors[1].z]).toEqual(fallen.position);
      const lights = a.debug.lights;
      expect(lights.length).toBeGreaterThan(1);
      a.update(s, 0);
      expect(a.debug.roster[0]).toEqual(fallen);
      expect(a.debug.lights).toEqual(lights);
      for (let i = 0; i < 14; i++) a.update(s, .05);
      expect(a.debug.roster).toHaveLength(0);
      expect(e).toEqual(before);
      expect(s.run.kills).toBe(1);
      expect(s.events).toEqual([]);
    }));

  it("惯性沿真实击退方向，撞墙缩短，减少动态跳过额外位移", () => {
    const s = combat(), e = spawnEnemy(s, SLIME, vec3(3, 0, 0));
    detonatePlayerArea(s, vec3(3, 0, -1), {radius: 1.7, damage: 999, falloff: 1}, "skill.nova");
    const aim = (still: boolean) => new Fall(3, 0, 1.3, e, s, undefined, still);
    expect(aim(false).dz).toBeGreaterThan(.1);
    expect(aim(false).dx).toBeCloseTo(0, 6);
    const forbidden = (): never => { throw Error("表现层不得修改地形"); };
    s.terrain = {
      solidityAt: forbidden, queryCircle: forbidden, explode: forbidden, damageCell: forbidden,
      castRay: () => ({distance: .19, x: 3, z: .19, normalX: 0, normalZ: -1, crossedUnloaded: false}),
    };
    expect(aim(false).dz).toBeCloseTo(.03, 5);
    expect(aim(true).dz).toBe(0);
  });

  it("一批阴影区分双脚接触，重复帧不上传顶点，回收后不残留鞋印", () => withScene(scene => {
    const batch = new ContactShadows(scene);
    const mesh = scene.getMeshByName("shadow.source") as Mesh;
    const target: ShadowTarget = {x: 1, z: 0, size: 2, soleL: [.8, .06, 0], soleR: [1.2, .25, 0]};
    const uploads = vi.spyOn(mesh, "updateVerticesData");
    try {
      batch.update([target]);
      expect(mesh.subMeshes[0].indexCount).toBe(6);
      expect(mesh.getVerticesData("soles")![0]).toBeCloseTo(-.1);
      const tone = mesh.getVerticesData(VertexBuffer.ColorKind)!;
      expect([tone[1], tone[2]]).toEqual([1, 0]);
      uploads.mockClear();
      batch.update([target]);
      expect(uploads).not.toHaveBeenCalled();
      batch.update([{x: 1, z: 0, size: 2}]);
      expect(mesh.getVerticesData("soles")![0]).toBe(0);
      expect(mesh.getVerticesData(VertexBuffer.ColorKind)![1]).toBe(0);
      batch.update([]);
      expect(mesh.isEnabled()).toBe(false);
    } finally {
      uploads.mockRestore();
      batch.dispose();
    }
  }));
});
