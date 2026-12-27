import { describe, expect, it } from "vitest";
import { createCombatState, stepCombat, type TerrainService } from "@spellweft/combat-core";
import { advanceVigil, newVigil, readVigil, vigilFrame, type VigilPort, type VigilSite } from "../src/game/expedition/vigil";
import { MAX_VIGIL_OMENS, type Station, type Omen } from "../src/game/expedition/vigil/types";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { FIXED_DT, makeWeapon } from "./support";

function start(biome: ExpeditionBiome, rank: Station = 1) {
  const site: VigilSite = { x: 12.5, z: -5.5, biome, rank };
  const s = createCombatState({ arenaHalfSize: 60, weapon: makeWeapon(["spell.spark_bolt"]) });
  const r = newVigil(), groups: number[] = [], messages: string[] = [], effects: string[] = [];
  const port: VigilPort = {
    ambush(n) { groups.push(n); return n; },
    message(text) { messages.push(text); },
    effect(kind) { effects.push(kind); },
  };
  const move = (x: number, z: number) => Object.assign(s.player.position, { x: site.x + x, z: site.z + z });
  move(1, 0);
  const frame = () => vigilFrame(r, site, s.player.position);
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) advanceVigil(r, site, s, FIXED_DT, port);
  };
  return { s, r, site, groups, messages, effects, move, frame, tick, port };
}

// +x 锁定后的安全区与基础回击数量独立列出，不使用实现的 contains 或 project 来选择落点。
const cases = [
  ["forest", "棘冠开花", -2.2, 0, 7],
  ["mine", "矿锤凿脉", 0, 2.5, 3],
  ["fungal", "孢链分株", 0, 2.38, 5],
  ["ice", "霜河夹道", 1.8, 1.4, 5],
  ["ruins", "暮钟三叩", 1.92, 2.17, 3],
  ["abyss", "蚀月暗流", -4.1, 0, 4],
] as const;

function fits(part: Omen, site: VigilSite) {
  const d = (x: number, z: number) => Math.hypot(x - site.x, z - site.z);
  if (part.kind !== "bar") {
    const size = part.kind === "disc" ? part.radius : part.outer;
    return size > 0 && d(part.x, part.z) + size <= 4.5 + 1e-8;
  }
  const c = Math.cos(part.yaw), s = Math.sin(part.yaw);
  return [-1, 1].every(a => [-1, 1].every(b =>
    d(part.x + (a * part.length * c - b * part.width * s) / 2,
      part.z + (a * part.length * s + b * part.width * c) / 2) <= 4.5 + 1e-8));
}

describe("六域守印 · 第三拍不提前开门", () => {
  for (const [biome, title, x, z, shots] of cases) {
    it(title + "连续三拍按脚底判定，离阵时机和答印用正式战斗步", () => {
      const { s, r, site, tick, frame, move, groups, effects } = start(biome);
      const rng = s.run.rng;
      let parts = 0;
      for (let beat = 0; beat < 3; beat++) {
        move(1, 0);
        tick(35);
        expect(groups).toHaveLength(beat);
        tick();
        expect(groups.at(-1)).toBe(4 + beat);
        tick(149);
        expect(frame().omens).toEqual([]);
        tick();
        const warned = frame();
        expect(warned).toMatchObject({ name: title, beats: beat, warning: 0, remaining: 1.9 });
        expect(warned.omens.length).toBeGreaterThan(parts);
        parts = warned.omens.length;
        expect(parts).toBeLessThanOrEqual(MAX_VIGIL_OMENS);
        expect(warned.omens.every(o => fits(o, site))).toBe(true);
        move(x, z);
        tick(95);
        expect(frame().omens).toEqual(warned.omens);
        expect(frame().warning).toBeCloseTo(95 / 96);
        tick();
        expect(frame()).toMatchObject({ result: "evaded", omens: [], beats: beat });
        s.player.dashCooldown = .8;
        tick(17);
        expect(s.projectiles).toHaveLength(beat * shots);
        expect(r.beats).toBe(beat);
        tick();
        expect(frame()).toMatchObject({ beats: beat + 1, flash: 1, result: "evaded" });
        expect(s.projectiles).toHaveLength((beat + 1) * shots);
        expect(s.player.dashCooldown).toBe(0);
      }
      expect(s.projectiles.every(p => p.spellId === "eclipse.seal." + biome && p.owner === "player")).toBe(true);
      expect(s.player.hp).toBe(s.player.maxHp);
      expect(s.run.rng).toBe(rng);
      expect(effects).toEqual(["trial", "trial", "reward"]);
      tick(600);
      expect(frame()).toMatchObject({ progress: 1, remaining: 0, beats: 3, flash: 0, omens: [] });
      expect(groups).toEqual([4, 5, 6]);
      expect(s.projectiles).toHaveLength(3 * shots);
      expect(s.run.phase).toBe("playing");
    });
  }

  it("三站分别需 15、18、21 秒，走出一毫米即暂停，重进无需从头再来", () => {
    for (const [rank, ticks] of [[1, 300], [2, 360], [3, 420]] as const) {
      const { r, s, tick, move, frame, groups } = start("mine", rank);
      move(4.5, 0);
      tick(ticks - 90);
      const frozen = frame();
      expect(frozen.inside).toBe(true);
      expect(frozen.warning).toBe(.25);
      move(4.501, 0);
      tick(71);
      expect(frame()).toMatchObject({ inside: false, remaining: 1.5 });
      expect(frame().omens.length).toBeGreaterThan(0);
      tick();
      expect(frame()).toMatchObject({ result: "evaded", omens: [], progress: frozen.progress });
      tick(600);
      expect(s.projectiles).toHaveLength(0);
      expect(r.beats).toBe(0);
      move(0, 0);
      tick(89);
      expect(r.beats).toBe(0);
      tick();
      expect(r.beats).toBe(1);
      expect(s.projectiles).toHaveLength(3);
      tick(2 * ticks - 1);
      expect(r.beats).toBe(2);
      tick();
      expect(r.beats).toBe(3);
      expect(groups).toEqual([3 + rank, 4 + rank, 5 + rank]);
    }
  });

  it("脚下锁定后可以在原时间内步行避开六域第一拍", () => {
    for (const [biome] of cases) {
      const { s, tick, frame } = start(biome);
      tick(186);
      for (let i = 0; i < 96; i++) {
        stepCombat(s, { moveX: 1, moveZ: 0, dash: false }, FIXED_DT);
        tick();
      }
      expect(frame().result, biome).toBe("evaded");
      expect(frame().inside).toBe(false);
      expect(frame().beats).toBe(0);
    }
  });

  it("墙和未加载格阻隔了全部退路时缩向对面，给被堵的角色保留安全区", () => {
    const terrain: TerrainService = {
      queryCircle: (x, z) => ({ blocked: x > 13.51, touchesUnloaded: x < 13.49 || Math.abs(z + 5.5) > .01, contacts: [] }),
      solidityAt: () => "empty", castRay: () => null,
      explode: () => ({ cellsRemoved: 0, incomplete: false }), damageCell: () => ({ remaining: 1, removed: false }),
    };
    for (const [biome] of cases) {
      const { s, r, tick, frame, site } = start(biome);
      s.terrain = terrain;
      tick(186);
      expect(r.pulse?.sheltered).toBe(true);
      expect(frame().omens.every(p => fits(p, site))).toBe(true);
      expect(readVigil(r, site, true, 3.1)).toEqual(r);
      tick(96);
      expect(frame().result).toBe("evaded");
    }
  });
});
