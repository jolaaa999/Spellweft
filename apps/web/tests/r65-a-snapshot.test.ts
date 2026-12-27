import { describe, expect, it } from "vitest";
import { createCombatState } from "@spellweft/combat-core";
import {
  advanceVigil, newVigil, readVigil, resumeVigil, vigilFrame, type VigilPort, type VigilSite,
} from "../src/game/expedition/vigil";
import { FIXED_DT, makeWeapon } from "./support";

function encounter(biome: VigilSite["biome"] = "mine") {
  const site: VigilSite = { rank: 1, biome, x: -7.5, z: 4.5 };
  const s = createCombatState({ arenaHalfSize: 50, weapon: makeWeapon(["spell.spark_bolt"]) });
  const waves: number[] = [], effects: string[] = [];
  const port: VigilPort = {
    ambush(n) { waves.push(n); return 0; }, message() {}, effect(kind) { effects.push(kind); },
  };
  const move = (x: number, z: number) => Object.assign(s.player.position, { x: site.x + x, z: site.z + z });
  move(1, 0);
  const battle = { state: newVigil(), elapsed: 0 };
  const frame = () => vigilFrame(battle.state, site, s.player.position);
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      advanceVigil(battle.state, site, s, FIXED_DT, port);
      battle.elapsed += FIXED_DT;
    }
  };
  const reload = () => {
    const serialized = JSON.parse(JSON.stringify(battle.state));
    const frameBefore = frame();
    battle.state = readVigil(serialized, site, true, battle.elapsed);
    expect(battle.state).toEqual(serialized);
    expect(battle.state.answers).not.toBe(serialized.answers);
    expect(frame()).toEqual(frameBefore);
  };
  return { s, waves, effects, move, battle, tick, frame, reload, port, site };
}

describe("星冕 · 固定步与冷读", () => {
  it("增援落空也不重刷，存档跨过锁定、离阵落地、再入、答印和完成边界均不补发", () => {
    const { s, site, waves, effects, move, battle, tick, reload, frame } = encounter();
    expect(readVigil(newVigil(), site, false, 0)).toEqual(newVigil());
    for (let i = 0; i < 3; i++) {
      move(1, 0);
      tick(35);
      reload();
      tick();
      reload();
      expect(waves).toHaveLength(i + 1);
      tick(150);
      reload();
      expect(frame().warning).toBe(0);
      move(5, 0);
      tick(95);
      reload();
      tick();
      reload();
      expect(frame().result).toBe("evaded");
      tick(120);
      expect(waves).toHaveLength(i + 1);
      move(1, 0);
      tick(113);
      reload();
      expect(frame().beats).toBe(i);
      tick();
      reload();
      expect(battle.state.answers).toHaveLength(i + 1);
      expect(s.projectiles).toHaveLength((i + 1) * 3);
    }
    tick(2000);
    reload();
    expect(waves).toEqual([4, 5, 6]);
    expect(effects).toEqual(["trial", "trial", "reward"]);
    expect(s.projectiles).toHaveLength(9);
    expect(s.run.phase).toBe("playing");
  });

  it("最后一帧保存，只有真实接管才补足一秒，重复调用与暂停不延长保护", () => {
    const { s, battle, waves, frame, tick, reload } = encounter();
    tick(281);
    reload();
    const saved = structuredClone(battle.state);
    const warning = frame().omens;
    expect(frame().warning).toBeCloseTo(95 / 96);
    resumeVigil(battle.state);
    expect(frame().remaining).toBeCloseTo(1.3);
    expect(frame().warning).toBeCloseTo(36 / 96);
    tick(20);
    resumeVigil(battle.state);
    const holding = frame();
    s.run.phase = "paused";
    tick(180);
    expect(frame()).toEqual(holding);
    s.run.phase = "playing";
    tick(39);
    expect(battle.state).toEqual(saved);
    expect(frame().omens).toEqual(warning);
    expect(frame().warning).toBeCloseTo(95 / 96);
    expect(s.events).toEqual([]);
    tick();
    expect(frame().result).toBe("hit");
    reload();
    resumeVigil(battle.state);
    tick(18);
    expect(s.events.filter(e => e.type === "player-hit")).toHaveLength(1);
    expect(frame().beats).toBe(1);
    expect(waves).toEqual([4]);
    expect(s.projectiles).toHaveLength(3);
  });

  it("纵向锁定的裂缝按整长半宽落地，压线命中，越过一毫米即安全", () => {
    for (const gap of [0, .001]) {
      const { move, tick, frame, s } = encounter();
      move(0, 1);
      tick(186);
      expect(frame().omens[0]).toMatchObject({ kind: "bar", yaw: Math.PI / 2, width: 1.42, length: 8.52 });
      move(.71 + gap, 2);
      tick(96);
      expect(frame().result).toBe(gap ? "evaded" : "hit");
      expect(s.player.hp).toBe(s.player.maxHp - (gap ? 0 : 12));
    }
  });

  it("圆与环只在显示的危险区内生效，同一拍叠加不多次扣血", () => {
    for (const [biome, x, z, hit] of [
      ["forest", -.54, 0, true], ["forest", -.541, 0, false],
      ["ruins", 0, 3.34, true], ["ruins", 0, 3.339, false], ["ruins", 3.45, 0, true],
    ] as const) {
      const { s, move, frame, tick } = encounter(biome);
      s.playerMods = { damageTakenMultiplier: .5 };
      tick(186);
      move(x, z);
      tick(96);
      expect(frame().result).toBe(hit ? "hit" : "evaded");
      expect(s.player.hp).toBe(s.player.maxHp - (hit ? 6 : 0));
      expect(s.events.filter(e => e.type === "player-hit")).toHaveLength(Number(hit));
    }
  });

  it("无敌可挡，预警致死立即停止，不能答印、重置冲刺或补足后续波次", () => {
    for (const shield of [true, false]) {
      const { s, tick, waves, effects, frame } = encounter();
      s.player.hp = 1;
      s.player.dashCooldown = .5;
      s.player.invulnerableTimer = shield ? .3 : 0;
      tick(282);
      expect(frame().result).toBe(shield ? "blocked" : "hit");
      if (shield) {
        expect(s.player.hp).toBe(1);
        tick(18);
        expect(s.player.dashCooldown).toBe(0);
        expect(s.run.phase).toBe("playing");
      } else {
        const lethal = frame();
        tick(1200);
        expect(frame()).toEqual(lethal);
        expect(s.player.dashCooldown).toBe(.5);
        expect(s.run.phase).toBe("gameover");
        expect(waves).toEqual([4]);
        expect(effects).toEqual(["mistake"]);
        expect(s.events.filter(e => e.type === "player-died")).toHaveLength(1);
        expect(s.projectiles).toHaveLength(0);
      }
    }
  });

  it("异常时间、升级与终态不消费时钟，视图反复读取和改动返回数组均不能影响落点", () => {
    const { s, port, site, battle, tick, frame } = encounter();
    tick(238);
    const before = structuredClone(battle.state), aimed = frame();
    for (const dt of [NaN, Infinity, 0, -1]) advanceVigil(battle.state, site, s, dt, port);
    for (const phase of ["paused", "levelup", "victory", "gameover"] as const) {
      s.run.phase = phase;
      tick(300);
      expect(frame()).toEqual(aimed);
    }
    s.run.phase = "playing";
    s.run.bossDefeated = true;
    tick(30);
    const copy = frame();
    copy.omens[0].x = 1000;
    copy.omens.pop();
    expect(frame()).toEqual(aimed);
    expect(battle.state).toEqual(before);
  });

  it("拒绝伪造猎场、提前完成、越权落点、损坏计时、无猎印的已激活状态和跨站冒领", () => {
    const { battle, site, tick } = encounter();
    tick(210);
    const armed = structuredClone(battle.state), pulse = armed.pulse!;
    const load = (raw: unknown) => readVigil(raw, site, true, 200);
    for (const patch of [
      { version: 2 }, { charge: -1 }, { charge: 300 }, { charge: .5 }, { charge: NaN },
      { station: null }, { beats: 1 }, { beats: 3 }, { answers: ["evaded"] }, { flash: 1 },
      { damage: 0 }, { pulse: undefined }, { charge: 185 }, { pulse: { ...pulse, left: 73 } },
      { pulse: { ...pulse, left: -1 } }, { pulse: { ...pulse, left: 0 } },
      { pulse: { ...pulse, yaw: 4 } }, { pulse: { ...pulse, yaw: NaN } },
      { pulse: { ...pulse, omens: [] } }, { pulse: { ...pulse, impact: "hit" } },
      { pulse: { ...pulse, sheltered: 1 } },
    ]) expect(() => load({ ...armed, ...patch })).toThrow("星冕守印");
    for (const raw of [null, undefined, [], 6, {}]) expect(() => load(raw)).toThrow();
    for (const elapsed of [-1, 3.49, NaN, Infinity]) expect(() => readVigil(armed, site, true, elapsed)).toThrow();
    expect(() => readVigil(armed, site, false, 300)).toThrow();
    for (const patch of [{ biome: "ice" }, { rank: 2 }, { x: 13.5 }] as const) {
      expect(() => readVigil(armed, { ...site, ...patch }, true, 300)).toThrow();
    }
    tick(90);
    const answer = battle.state;
    expect(load(answer)).toEqual(answer);
    expect(() => load({ ...answer, answers: ["broken"] })).toThrow();
    expect(() => load({ ...answer, charge: 1 })).toThrow();
    expect(() => load({ ...answer, pulse })).toThrow();
  });
});
