import { describe, expect, it } from "vitest";
import { createCombatState, PLAYER_DEFAULTS, spawnEnemy, stepCombat, vec3, type TerrainService } from "@spellweft/combat-core";
import { eclipseStatus, newEclipse, readEclipse, resumeEclipse, tickEclipse } from "../src/game/expedition/eclipse";
import { eliteDefinition } from "../src/game/expedition/elites";
import type { EclipseTier } from "../src/game/expedition/ascent";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { FIXED_DT, makeWeapon } from "./support";

function setup(biome: ExpeditionBiome, tier: EclipseTier, cycle = 0) {
  const s = createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 45 });
  const ctx: Parameters<typeof tickEclipse>[2] = { biome, tier, rank: 1, boss: false, encounter: false, enabled: true };
  const r = newEclipse();
  r.cycle = cycle;
  r.delay = 0;
  s.player.velocity.x = 5;
  const tick = (n = 1) => {
    for (let i = 0; i < n; ++i) tickEclipse(r, s, ctx, FIXED_DT);
  };
  return { s, ctx, r, tick };
}

// 独立给出朝 +X 时的危险点和安全点。判定测试不从图形或规则表倒推答案。
const examples = [
  ["forest", 0, "棘根分岔", 3.8, 0, -2.3, 0],
  ["forest", 1, "回钩荆篱", 4, 1.9, 2.2, 0],
  ["mine", 0, "矿脉断层", 8.5, 0, 0, 1.7],
  ["mine", 1, "错层落锤", 2.8, 2, 0, 2.15],
  ["fungal", 0, "连生孢囊", 2.25, 1.52, -2.45, 0],
  ["fungal", 1, "轮生菌盖", 0, 0, 2.4, 0],
  ["ice", 0, "镜湖开裂", 2, 2, 2.3, 0],
  ["ice", 1, "六棱霜刺", 3, 0, 0, 3],
  ["ruins", 0, "古钟震波", 4.4, 0, 2.2, 0],
  ["ruins", 1, "重钟共鸣", 7.2, 0, 2.2, 0],
  ["abyss", 0, "裂隙回潮", 2, 0, -2.65, 0],
  ["abyss", 1, "双月潮汐", -1.75, 0, 0, 2.48],
] as const;

describe("星蚀地貌", () => {
  for (const [biome, cycle, name, x, z, safeX, safeZ] of examples) {
    it(name + "锁定地面后不追人，落地只判一次，青印能断掉追击", () => {
      for (const safe of [false, true]) {
        const { r, s, tick } = setup(biome, 6, cycle);
        const rng = s.run.rng;
        tick();
        expect(eclipseStatus(r)).toMatchObject({ name, danger: true, duration: r.pulse!.remaining });
        expect(eclipseStatus(r)!.hint).toContain("青印");
        const ticks = Math.ceil(r.pulse!.remaining * 60 - 1e-7);
        expect(ticks).toBeGreaterThan(70);
        s.player.velocity.x = -1;
        s.player.position.x = safe ? safeX : x;
        s.player.position.z = safe ? safeZ : z;
        tick(ticks - 1);
        expect(s.events).toEqual([]);
        expect(r.pulse).toMatchObject({ x: 0, z: 0, turn: 0 });
        tick();
        expect(r.pulse!.phase).toBe(safe ? "broken" : "hit");
        expect(eclipseStatus(r)).toMatchObject({ danger: false, duration: .5 });
        tick(30);
        if (safe) expect(r.pulse).toBeNull();
        else expect(r.pulse).toMatchObject({ beat: 2, phase: "warning", x, z });
        expect(s.events).toHaveLength(safe ? 0 : 1);
        expect(s.run.rng).toBe(rng);
      }
    });
  }

  it("六阶全部首段给足步行反应距离，不用冲刺或瞬移就能到达青印", () => {
    // 与核心震地回归使用同一保守速度，预留 15 帧看清预警和转向。
    for (const [biome, cycle, name, , , x, z] of examples) {
      const { r, s, tick } = setup(biome, 6, cycle);
      s.playerMods = { moveSpeedMultiplier: 2.5 / PLAYER_DEFAULTS.moveSpeed };
      tick();
      for (let i = 0; i < 180 && r.pulse?.phase === "warning"; i++) {
        const dx = x - s.player.position.x, dz = z - s.player.position.z;
        const walking = i >= 15 && Math.hypot(dx, dz) > .08;
        stepCombat(s, { moveX: walking ? dx : 0, moveZ: walking ? dz : 0, dash: false }, FIXED_DT);
        tick();
      }
      expect(r.pulse!.phase, name).toBe("broken");
      expect(s.player.hp).toBe(s.player.maxHp);
    }
  });

  it("启用前不倒数，首次预警按固定步出现，阶位越高间隔越短，五阶隔轮连击", () => {
    const waits: number[] = [];
    for (const tier of [0, 1, 2, 3, 4, 5, 6] as const) {
      const { r, s, ctx, tick } = setup("mine", tier, 1);
      Object.assign(r, newEclipse(), { cycle: 1 });
      ctx.enabled = false;
      tick(750);
      expect(r.delay).toBe(8.5);
      ctx.enabled = true;
      tick(509);
      expect(eclipseStatus(r)).toBeUndefined();
      tick();
      if (!tier) {
        expect(r.pulse).toBeNull();
        expect(s.events).toEqual([]);
        continue;
      }
      expect(eclipseStatus(r)!.name).toBe(tier < 3 ? "矿脉断层" : "错层落锤");
      expect(eclipseStatus(r)!.hint.includes("青印")).toBe(tier === 6);
      s.player.position.x = 12;
      tick(Math.ceil(r.pulse!.remaining * 60 - 1e-7) + 30);
      if (tier < 6) waits.push(r.delay);
      if (tier === 5) {
        tick(Math.round(r.delay * 60));
        expect(eclipseStatus(r)!.hint).toContain("青印");
      }
    }
    expect(waits).toEqual([18, 15, 13, 11, 10]);
  });

  it("直路追击落点固定，继续直行会撞上矿轨，停步即可避开同一招", () => {
    for (const running of [true, false]) {
      const { r, s, tick } = setup("mine", 6, 1);
      tick();
      s.player.position.x = 5;
      s.player.velocity.x = PLAYER_DEFAULTS.moveSpeed;
      tick(Math.ceil(r.pulse!.remaining * 60 - 1e-7) + 30);
      expect(r.pulse).toMatchObject({ beat: 2, intercept: true, phase: "warning" });
      expect(eclipseStatus(r)!.hint).toContain("前路");
      expect(readEclipse(r, s, 6)).toEqual(r);
      const x = r.pulse!.x;
      expect(x).toBeGreaterThan(5);
      for (let i = 0; i < 160 && r.pulse?.phase === "warning"; i++) {
        stepCombat(s, { moveX: Number(running || i < 15), moveZ: 0, dash: false }, FIXED_DT);
        tick();
      }
      expect(r.pulse!.x).toBe(x);
      expect(r.pulse!.phase).toBe(running ? "hit" : "evaded");
    }
  });

  it("真实机关伤害沿用减伤、无敌与死亡，交叠的冰棱不重复扣血", () => {
    for (const mode of ["减伤", "无敌", "致死"] as const) {
      const { r, s, tick } = setup("ice", 4, 1);
      s.playerMods = { damageTakenMultiplier: .5 };
      if (mode === "无敌") s.player.invulnerableTimer = .5;
      if (mode === "致死") s.player.hp = 1;
      tick();
      tick(Math.ceil(r.pulse!.remaining * 60 - 1e-7));
      if (mode === "无敌") {
        expect(r.pulse!.phase).toBe("blocked");
        expect(s.events).toEqual([]);
      } else {
        expect(s.events.filter(e => e.type === "player-hit")).toEqual([
          { type: "player-hit", sourceId: 0, sourceKind: "area", damage: 6 },
        ]);
        if (mode === "致死") {
          tick(2400);
          expect(s.run.phase).toBe("gameover");
          expect(s.events.filter(e => e.type === "player-died")).toHaveLength(1);
        } else expect(s.player.hp).toBe(s.player.maxHp - 6);
      }
    }
  });

  it("条带、内环和扇区缺口按脚底压线判伤，向安全侧迈出一毫米不受伤", () => {
    for (const gap of [0, .001]) {
      const a = Math.PI * .74 + gap / 2;
      for (const [biome, x, z] of [
        ["mine", 0, .69 + gap], ["ruins", 2.2 + 1.26 - gap, 0],
        ["abyss", -1.12 + 2 * Math.cos(a), 2 * Math.sin(a)],
      ] as const) {
        const { r, s, tick } = setup(biome, 1);
        tick();
        Object.assign(s.player.position, { x, z });
        r.pulse!.remaining = FIXED_DT;
        tick();
        expect(r.pulse!.phase, biome).toBe(gap ? "evaded" : "hit");
      }
    }
  });

  it("精英前摇延后起招，起招后不撤回或拖延已显示的预警", () => {
    const { r, s, tick, ctx } = setup("forest", 3);
    ctx.encounter = true;
    ctx.rank = 3;
    const enemy = spawnEnemy(s, eliteDefinition("forest", 3), vec3(2, 0, 0));
    enemy.windupTimer = .4;
    tick();
    expect(r.pulse).toBeNull();
    enemy.windupTimer = 0;
    tick(36);
    expect(r.pulse!.rank).toBe(3);
    enemy.windupTimer = .9;
    tick(Math.ceil(r.pulse!.remaining * 60 - 1e-7));
    expect(s.player.hp).toBe(s.player.maxHp - 16);
  });

  it("换域、换站、降阶和交互锁在落地前一帧都撤销，重新启用没有补扣", () => {
    for (const patch of [{ biome: "ice" }, { rank: 2 }, { tier: 2 }, { enabled: false }] as const) {
      const { r, ctx, tick, s } = setup("abyss", 6);
      tick();
      r.pulse!.remaining = FIXED_DT;
      Object.assign(ctx, patch);
      tick();
      expect(r.pulse).toBeNull();
      ctx.enabled = true;
      tick(180);
      expect(s.events).toEqual([]);
      expect(eclipseStatus(r)).toBeUndefined();
    }
  });

  it("沿途遇墙或未加载区时改向，找不到可走路径则暂缓", () => {
    const { s, r, tick } = setup("mine", 6);
    const terrain: TerrainService = {
      queryCircle: (x, z) => ({ blocked: x > .01, touchesUnloaded: Math.abs(z) > .01, contacts: [] }),
      solidityAt: () => "empty", castRay: () => null,
      explode: () => ({ cellsRemoved: 0, incomplete: false }),
      damageCell: () => ({ remaining: 1, removed: false }),
    };
    s.terrain = terrain;
    tick();
    expect(r.pulse!.turn).toBe(4);
    Object.assign(r, { pulse: null, delay: 0 });
    terrain.queryCircle = () => ({ blocked: false, touchesUnloaded: true, contacts: [] });
    tick(300);
    expect(r.pulse).toBeNull();
    expect(s.events).toEqual([]);
  });

  it("暂停与升级冻结预警，继续存档有额外反应时间，恢复已结算余波不重播伤害", () => {
    const { s, ctx, r, tick } = setup("forest", 6);
    tick();
    r.pulse!.remaining = FIXED_DT;
    const saved = JSON.parse(JSON.stringify(r));
    for (const phase of ["paused", "levelup"] as const) {
      s.run.phase = phase;
      tick(90);
      expect(r).toEqual(saved);
    }
    s.run.phase = "playing";
    const restored = readEclipse(saved, s, ctx.tier);
    expect(restored).toEqual(r);
    resumeEclipse(restored);
    expect(restored.pulse!.remaining).toBe(1);
    expect(saved).toEqual(r);
    tick();
    expect(s.events).toHaveLength(1);
    const outcome = readEclipse(structuredClone(r), s, ctx.tier);
    resumeEclipse(outcome);
    s.player.invulnerableTimer = 0;
    for (let i = 0; i < 30; i++) tickEclipse(outcome, s, ctx, FIXED_DT);
    expect(s.events).toHaveLength(1);
    expect(outcome.pulse).toMatchObject({ beat: 2, phase: "warning" });
    expect(readEclipse(outcome, s, 6)).toEqual(outcome);
  });

  it("拒绝非法时间、越界落点、跨阶和不可达组合，不接受外部伤害值", () => {
    const { r, s, tick } = setup("abyss", 3);
    tick();
    for (const patch of [
      { remaining: 0 }, { remaining: Infinity }, { remaining: 9 }, { biome: "__proto__" },
      { x: 46 }, { z: NaN }, { rank: 0 }, { rank: "1" }, { turn: 16 }, { turn: -1 },
      { phase: "broken", remaining: .1 }, { phase: "none" }, { intercept: true }, { beat: 2 }, { tier: 5 },
    ]) expect(() => readEclipse({ ...r, pulse: { ...r.pulse, ...patch } }, s, 3)).toThrow();
    for (const row of [null, false, [], { ...r, version: 2 }, { ...r, cycle: 8 }, { ...r, delay: .1 }])
      expect(() => readEclipse(row, s, 3)).toThrow();
    expect(() => readEclipse(r, s, 0)).toThrow();
    expect(readEclipse({ ...r, pulse: { ...r.pulse, damage: 999 } }, s, 3)).toEqual(r);
  });
});
