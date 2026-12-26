import { describe, expect, it } from "vitest";
import { NullEngine, Scene } from "@babylonjs/core";
import { createCombatState, createPlayer, spawnEnemy, vec3, type CombatEvent, type CombatState } from "@spellweft/combat-core";
import { beforeStepElitePhase, eliteDefinition } from "../src/game/expedition/elites";
import { FolioActors } from "../src/game/visual/folio/actors";
import { Articulation, Sculpt, type Motion } from "../src/game/visual/folio/sculpt";
import { craftHero } from "../src/game/visual/folio/heroes";
import { ContactResponse, Footing, compression, contactWeight } from "../src/game/visual/folio/response";
import { FIXED_DT as dt, makeWeapon } from "./support";

function resting(): Motion {
  return { time: .2, dt, stride: 0, move: 0, cast: 0, special: 0, hurt: 0, dash: 0,
    attack: 0, windup: 0, fall: 0, victory: 0, steer: 0 };
}

function withActors(run: (state: CombatState, view: FolioActors) => void) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const view = new FolioActors(scene);
  try {
    run(createCombatState({ arenaHalfSize: 36, weapon: makeWeapon(["spell.spark_bolt"]) }), view);
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
  }
}

describe("绘本动作与手感", () => {
  it("真实位移驱动起步，顶墙、重复绘制同一步、急转与传送分别处理", () => {
    const footing = new Footing(), player = createPlayer(), m = resting();
    let time = 0;
    const sample = (elapsed: number) => {
      time += elapsed;
      footing.sample(player, time, dt);
      footing.project(m, 0, 0, dt);
    };
    sample(0);
    player.velocity.z = 6.5;
    sample(dt);
    expect(footing.vz).toBe(0);
    player.position.z += 6.5 * dt;
    sample(dt);
    expect(m.driveZ).toBeCloseTo(1);
    sample(0);
    expect(footing.vz).toBeCloseTo(6.5);
    expect(m.plant).toBe(0);
    player.position.z -= 6.5 * dt;
    sample(dt);
    expect(m.driveZ).toBeLessThan(0);
    expect(m.plant).toBe(1);
    player.position.x += 15;
    sample(dt);
    expect([footing.vx, footing.vz, m.driveX, m.driveZ, m.plant]).toEqual([0, 0, 0, 0, 0]);
  });

  it.each(["character.emberwright", "character.frostbell", "character.stormcaller"])(
    "%s 迈步、反向、冲刺收势时至少一只脚贴地，出杖和回弹作用到同一杖尖", id => {
      const sculpt = new Sculpt(), pose = craftHero(sculpt, id);
      const rig = new Articulation(sculpt.joints, sculpt.pins);
      function sample(extra: Partial<Motion>) {
        rig.begin();
        pose(rig, { ...resting(), ...extra });
        rig.finish();
        expect(rig.data.every(Number.isFinite)).toBe(true);
        const right = rig.readMark("rightSole")!, left = rig.readMark("leftSole")!;
        expect(Math.min(right[1], left[1])).toBeCloseTo(0, 5);
        return rig.readMark("tip")!;
      }
      for (let i = 0; i < 12; i++) {
        sample({ stride: i * Math.PI / 6, move: 1, dash: i / 12, steer: i * Math.PI / 5,
          plant: .45, landing: .61, turn: .55, driveX: .71, driveZ: -.67 });
      }
      const follow = sample({ cast: .62, follow: 1 }), recover = sample({ cast: .62, recoil: 1 });
      expect(Math.hypot(follow[0] - recover[0], follow[1] - recover[1], follow[2] - recover[2])).toBeGreaterThan(.045);
      for (const end of [{ fall: 1 }, { victory: 1 }]) {
        expect(sample({ ...end, plant: 1, landing: 1, driveX: 1, turn: 1, follow: 1, recoil: 1 })).toEqual(sample(end));
      }
    });

  it("手动瞄准不伪造开火，E 成功后使用技能朝向，原地暂停不继续收杖", () => withActors((s, a) => {
    a.update(s, 0);
    a.setAimIntent({ mode: "manual", aimSource: "manual", targetId: null, aimDirection: vec3(1, 0, 0), wantsToFire: false });
    for (let i = 0; i < 14; i++) {
      s.time += dt;
      s.player.position.z -= .09;
      a.update(s, dt);
    }
    expect(Math.sin(a.debug.yaw)).toBeGreaterThan(.99);
    expect(a.debug.motion.cast).toBe(0);
    expect(a.debug.traces).toEqual([]);
    const player = structuredClone(s.player);
    a.notifySkillCast("E", 0);
    for (let i = 0; i < 4; i++) { s.time += dt; a.update(s, dt); }
    expect(a.debug.motion.follow).toBeGreaterThan(.9);
    const before = a.tip;
    a.update(s, 0);
    expect(a.tip).toEqual(before);
    for (let i = 0; i < 4; i++) { s.time += dt; a.update(s, dt); }
    expect(Math.cos(a.debug.yaw)).toBeGreaterThan(.98);
    for (let i = 0; i < 4; i++) { s.time += dt; a.update(s, dt); }
    expect(a.debug.motion.recoil).toBeGreaterThan(.9);
    expect(s.player).toEqual(player);
    expect(s.events).toEqual([]);
  }));

  it("续局仅剩冷却不重放冲刺，真正冲刺结束后落地并恢复", () => withActors((s, a) => {
    s.player.dashCooldown = .57;
    a.update(s, 0);
    expect(a.debug.motion.dash).toBe(0);
    expect(a.debug.traces).toEqual([]);
    s.time += dt;
    s.player.dashTimer = .16;
    s.player.dashCooldown = .9;
    s.player.position.z += .325;
    a.update(s, dt);
    expect(a.debug.motion.dash).toBeGreaterThan(.9);
    s.time += dt;
    s.player.dashTimer = 0;
    a.update(s, dt);
    expect(a.debug.motion.landing).toBe(1);
    for (let i = 0; i < 32; i++) { s.time += dt; a.update(s, dt); }
    expect(a.debug.motion.landing).toBeLessThan(.01);
    expect(a.debug.motion.dash).toBe(0);
  }));

  it("普通、重击与暴击的压身幅度递增，持续场不盖住暴击，回弹只来一次", () => {
    const hit = (damage: number, critical = false) => contactWeight({
      type: "player-hit", damage, critical, sourceId: 10, sourceKind: "melee",
    });
    expect(hit(8)).toBeLessThan(hit(19));
    expect(hit(19)).toBeLessThan(hit(8, true));
    const contact = new ContactResponse(), m = resting();
    contact.strike(hit(8, true));
    contact.strike(hit(6));
    contact.advance(m, dt);
    expect(m.hurt).toBe(1);
    expect(compression(m)).toBeLessThan(.93);
    contact.advance(m, .146);
    expect(compression(m)).toBeGreaterThan(1);
    contact.advance(m, .11);
    expect(compression(m)).toBe(1);
    expect(m.rebound).toBe(0);
  });

  it("半血收势避开已有前摇，恢复二阶段不重播，连击只取最强一次", () => withActors((s, a) => {
    const e = spawnEnemy(s, eliteDefinition("mine", 2), vec3(5, 0, 0));
    a.update(s, 0);
    e.windupTimer = .5;
    e.windupDuration = 1;
    e.hp = e.maxHp * .4;
    beforeStepElitePhase(s);
    a.update(s, dt);
    expect(a.debug.roster[0].gather).toBe(0);
    e.windupTimer = 0;
    for (let i = 0; i < 18; i++) a.update(s, dt);
    const crouch = a.debug.roster[0];
    expect(crouch.gather).toBeGreaterThan(.75);
    expect(crouch.compression).toBeLessThan(.94);
    a.reset();
    a.update(s, 0);
    expect(a.debug.roster[0]).toMatchObject({ gather: 0, unfurl: 1, compression: 1 });
    const hit: CombatEvent = { type: "projectile-hit", enemyId: e.id, damage: 12, spellId: "spell.fireball",
      position: e.position, critical: true, source: "direct", element: "fire", projectileId: 1 };
    a.handleEvents([hit, { ...hit, source: "surface", damage: 1, critical: false }]);
    a.update(s, dt);
    expect(a.debug.roster[0].hit).toBe(1);
    expect(e.ai.phase).toBe(2);
    expect(s.boss.spawned).toBe(false);
  }));
});
