import { describe, expect, it } from "vitest";
import {
  createCombatState, GUARDIAN_BOSS_PLAN, spawnEnemy, spawnSkillProjectile, vec3,
  type CombatState,
} from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { WorldRuntime } from "@spellweft/world-runtime";
import { eliteBiomes, eliteDefinition } from "../src/game/expedition/elites";
import { preparePack } from "../src/game/expedition/roster";
import {
  advanceWards, captureWards, guardReadout, hasWards, startWards, wardFrame,
  type WardSave,
} from "../src/game/expedition/wards/director";
import { FORMS } from "../src/game/expedition/wards/forms";
import { guardianKit } from "../src/game/expedition/wards/guardian";
import { restoreWards } from "../src/game/expedition/wards/snapshot";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";
import { FIXED_DT, makeWeapon } from "./support";

// 这里单独推进防御时钟，不经过碰撞；实弹由下方 SpellTrial 的完整固定步覆盖。
function clock(s: CombatState, seconds: number) {
  for (let i = 0; i < Math.round(seconds / FIXED_DT); ++i) {
    s.time += FIXED_DT;
    advanceWards(s, FIXED_DT);
  }
}
function practice(biome: ExpeditionBiome) {
  const trial = new SpellTrial("tide", PRACTICE_WAND, ["spell.icicle"], [], undefined, 13, true, { biome, rank: 2 });
  const s = trial.state, actor = s.enemies[0];
  actor.hp = Math.floor(actor.maxHp * .67);
  clock(s, 1.15);
  expect(guardReadout(s, actor.id)?.phase).toBe("active");
  return { trial, s, actor };
}
function shoot(trial: SpellTrial, side = 1, damage = 100) {
  const s = trial.state, actor = s.enemies[0];
  const before = actor.hp;
  spawnSkillProjectile(s, { spellId: "spell.icicle", origin: { ...actor.position, y: .72 },
    direction: vec3(side, 0, 0), speed: 13, damage, element: "ice", radius: .16, lifetime: 1, explosion: null });
  const events = trial.step(vec3(1, 0, 0), false);
  const hit = events.find(event => event.type === "projectile-hit");
  expect(hit).toBeDefined();
  return (before - actor.hp) / (hit && "critical" in hit && hit.critical ? 2 : 1);
}

describe("六域护盾的恢复、反制与存档生命周期", () => {
  it.each(eliteBiomes)("%s 有限恢复，不跨越半血变招，行动结束后不无限补盾", biome => {
    const { s, actor } = practice(biome);
    const first = wardFrame(s).cues[0];
    expect(first).toMatchObject({ biome, phase: "active", name: FORMS[biome].name });
    expect(first.shield).toBeGreaterThan(0);
    const before = actor.hp;
    clock(s, first.remaining + .1);
    expect(actor.hp).toBeGreaterThan(before);
    expect(guardReadout(s, actor.id)).toMatchObject({ phase: "healed", healed: actor.hp - before });
    actor.ai.phase = 2;
    actor.hp = Math.floor(actor.maxHp * .49);
    clock(s, 14);
    expect(actor.hp).toBeLessThanOrEqual(actor.maxHp / 2);
    const after = captureWards(s)!.cycles[0];
    expect(after.totalRestored).toBeLessThanOrEqual(actor.maxHp * .18);
    expect(after.rotation).toBe(2);
    expect(after.phase).toBe("idle");
    clock(s, 32);
    expect(captureWards(s)!.cycles[0]).toEqual(after);
  });

  it.each(["forest", "fungal", "ruins", "abyss"] as const)("%s 连续站位才会破盾，破盾不回血", biome => {
    const { trial, s, actor } = practice(biome);
    const cue = wardFrame(s).cues[0];
    expect(cue.anchor).not.toBeNull();
    const anchor = cue.anchor!;
    const put = (right: boolean) => {
      const outside = right === (biome === "abyss");
      s.player.position.x = anchor.x + (outside ? cue.anchorRadius + .3 : 0);
      s.player.position.z = anchor.z;
    };
    put(true);
    clock(s, .2);
    expect(wardFrame(s).cues[0].interference).toBeGreaterThan(0);
    put(false);
    clock(s, .04);
    expect(wardFrame(s).cues[0].interference).toBe(0);
    put(true);
    clock(s, .65);
    expect(guardReadout(s, actor.id)).toMatchObject({ phase: "broken", shield: 0 });
    expect(shoot(trial)).toBeCloseTo(116);
    const hurt = actor.hp;
    clock(s, 2);
    expect(actor.hp).toBe(hurt);
    expect(guardReadout(s, actor.id)).toBeUndefined();
  });

  it("甲王按来弹方向判定，正面吃冰系弱点，背面穿透", () => {
    const front = practice("mine"), back = practice("mine");
    expect(shoot(front.trial)).toBeCloseTo(73);
    expect(shoot(back.trial, -1)).toBeCloseTo(100);
  });

  it("盾量、站位、时钟和伤害拦截在恢复后延续，快照与实物隔离", () => {
    const first = practice("forest");
    const cue = wardFrame(first.s).cues[0];
    Object.assign(first.s.player.position, cue.anchor!);
    clock(first.s, .2);
    const archive = captureWards(first.s)!;
    const next = practice("forest");
    next.s.time = first.s.time;
    Object.assign(next.s.player.position, first.s.player.position);
    restoreWards(next.s, JSON.parse(JSON.stringify(archive)));
    expect(captureWards(next.s)).toEqual(archive);
    clock(next.s, .22);
    expect(guardReadout(next.s, next.actor.id)?.phase).toBe("broken");
    expect(shoot(next.trial)).toBeCloseTo(116);
    expect(captureWards(first.s)).toEqual(archive);
    expect(archive.cycles[0].phase).toBe("active");
  });

  it("拒绝伪造的地貌、盾量、重复编号、越界锚点和超时护盾", () => {
    const { s } = practice("ice");
    const saved = captureWards(s)!;
    const corrupt: ((copy: WardSave) => void)[] = [
      copy => { copy.cycles[0].home = "ruins"; },
      copy => { copy.cycles[0].barrier = copy.cycles[0].capacity + 1; },
      copy => { copy.cycles.push(structuredClone(copy.cycles[0])); },
      copy => { copy.cycles[0].anchor = { x: 1000, z: 1000 }; },
      copy => { copy.cycles[0].seconds = 1e5; },
      copy => { copy.route.push("ice"); },
    ];
    for (const change of corrupt) {
      const copy = structuredClone(saved);
      change(copy);
      expect(() => restoreWards(s, copy)).toThrow(/敌方防御/);
      expect(captureWards(s)).toEqual(saved);
    }
  });

  it("无战术的老局保留原守卫，新局的三枚猎印只改变本局守卫", () => {
    const original = createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 32, spawn: null });
    restoreWards(original, undefined);
    expect(hasWards(original)).toBe(false);
    expect(guardianKit(original)).toBe(GUARDIAN_BOSS_PLAN);
    const current = practice("ruins").s;
    startWards(current, ["forest", "ice", "ruins"]);
    expect(guardianKit(current).attacks.slice(-3).map(a => a.id)).toEqual([
      "guardian.echo.forest", "guardian.echo.ice", "guardian.echo.ruins",
    ]);
    expect(guardianKit(current).phases[0].attackIds).not.toContain("guardian.echo.ruins");
    expect(guardianKit(current).phases.at(-1)?.attackIds).toContain("guardian.echo.ruins");
    expect(guardianKit(original).attacks.some(a => a.id.startsWith("guardian.echo."))).toBe(false);
    expect(eliteDefinition("ice", 1).maxHp).toBeGreaterThan(eliteDefinition("ice", 1, false).maxHp);
  });

  it("弓手跨越冰域边界后，按敌人实际 tile 选择分岔箭", () => {
    const world = new WorldRuntime({ seedInput: "spellweft-20261027" });
    const s = createCombatState({ weapon: makeWeapon(["spell.icicle"]), spawn: null,
      arenaHalfSize: world.halfExtent(), playerPosition: vec3(238.5, 0, -266.5) });
    const archer = spawnEnemy(s, ENEMY_ROSTER["enemy.archer"], vec3(248.5, 0, -266.5));
    preparePack(s, "forest", 1, false);
    const prepare = (area: typeof world | string) => {
      archer.ai.cooldowns.fill(.2);
      archer.ai.cooldowns[archer.attacks.length - 1] = 0;
      archer.ai.comboStep = 1;
      preparePack(s, area, 1, false);
      return archer.ai.cooldowns.at(-1);
    };
    expect(prepare("forest")).toBeGreaterThan(0);
    expect(prepare(world)).toBe(0);
  });
});
