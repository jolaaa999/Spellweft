import { describe, expect, it } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  createCombatState, detonatePlayerArea, drainEvents, enemyCriticalAt, pauseRun, pendingTelegraphs,
  resumeRun, spawnEnemy, stepCombat, vec3, type CombatState, type InputCommand,
} from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { beforeStepElitePhase, eliteBiome, eliteBiomes, eliteDefinition, eliteTell, isExpeditionElite } from "../src/game/expedition/elites";
import { addEncounterNotes, creatureKey, noteSightings, validNotes } from "../src/game/encounterNotes";
import { keeperStatus } from "../src/game/keeper";
import { keeperForBiome, rosterForBiome } from "../src/game/biomeContent";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import { Articulation, MAX_BONES, Sculpt, type Motion } from "../src/game/visual/folio/sculpt";
import { enemySheet } from "../src/game/visual/assets/woodlandActors";
import { craftCreature } from "../src/game/visual/folio/creatures";
import { createInitialProfile } from "../src/hub/data/content";
import { creaturePages, regions } from "../src/hub/data/codex";
import CreaturePortrait from "../src/hub/components/codex/CreaturePortrait.vue";
import { createRig, FIXED_DT, makeWeapon } from "./support";

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", wantsToFire: false, aimSource: "manual", aimDirection: vec3(1, 0, 0), targetId: null,
} };
function arena(seed = 59, arenaHalfSize = 32) {
  return createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), critical: true, arenaHalfSize,
    run: { seed, progressionEnabled: true }, spawn: null });
}
function advance(s: CombatState, ticks = 1) {
  for (let i = 0; i < ticks; i++) {
    beforeStepElitePhase(s);
    stepCombat(s, idle, FIXED_DT);
  }
}

describe("六域狩猎精英", () => {
  it("每域一种、三档共用图鉴键，普通名册与巢穴队长原样保留", () => {
    expect(new Set(eliteBiomes)).toEqual(new Set(["forest", "mine", "fungal", "ice", "ruins", "abyss"]));
    const attacks = new Set<string>(), ids = new Set<string>();
    for (const biome of eliteBiomes) {
      const defs = [1, 2, 3].map(rank => eliteDefinition(biome, rank));
      const [a, b, c] = defs;
      ids.add(a.id);
      expect(a.maxHp).toBeLessThan(b.maxHp);
      expect(b.maxHp).toBeLessThan(c.maxHp);
      expect(a.ai).toEqual(c.ai);
      expect(c.attacks).not.toBe(a.attacks);
      expect(keeperForBiome(biome)?.id).toBe(["mine", "ice", "ruins"].includes(biome)
        ? "enemy.crystal_brute" : "enemy.fungal_queen");
      expect(rosterForBiome(biome)?.some(entry => isExpeditionElite(entry.definition.id))).toBe(false);
      for (const def of defs) {
        expect(def.isBoss).toBe(false);
        expect(def.archetype).not.toBe("guardian");
        expect(def.id).toBe(a.id);
        expect(usesHuntKey(def.id)).toBe(true);
        expect(eliteBiome(def.id)).toBe(biome);
        expect(def.attacks!.length).toBeGreaterThanOrEqual(3);
        expect(def.attacks!.some(t => t.minPhase === 2)).toBe(true);
        for (const t of def.attacks!) {
          expect(t.windup).toBeGreaterThan(.7);
          expect(eliteTell(t.id)).toBeTruthy();
          if (t.projectile) expect(t.projectile.damage).toBe(t.damage);
          if (t.kind === "rush") expect(t.telegraphRadius).toBeCloseTo(t.dashDuration! * t.dashSpeed!);
          if (t.kind === "aoe") expect(t.windup * 2.5).toBeGreaterThan(t.radius + .55);
        }
      }
      attacks.add(a.attacks!.map(t => t.kind).join("/"));
    }
    expect(ids.size).toBe(6);
    const fallback = Array.from(ids, id => enemySheet(id));
    expect(fallback.every(Boolean)).toBe(true);
    expect(new Set(fallback).size).toBe(6);
    expect(attacks.size).toBe(6);
  });

  it.each(eliteBiomes)("%s 真实前摇后能伤人，击败后仍可继续探索", biome => {
    const s = arena(), before = { ...s.boss };
    const e = spawnEnemy(s, eliteDefinition(biome, 2), vec3(6, 0, 0));
    advance(s, 240);
    expect(s.events.findIndex(v => v.type === "enemy-telegraph")).toBeGreaterThanOrEqual(0);
    expect(s.events.findIndex(v => v.type === "player-hit")).toBeGreaterThan(
      s.events.findIndex(v => v.type === "enemy-telegraph"));
    expect(s.player.hp).toBeGreaterThan(0);
    expect(s.player.hp).toBeLessThan(s.player.maxHp);
    detonatePlayerArea(s, e.position, { radius: 2, falloff: 0, damage: e.maxHp * 2 }, "spell.fireball");
    advance(s);
    expect(s.events.filter(v => v.type === "enemy-died")).toMatchObject([{ definitionId: e.definitionId }]);
    expect(s.events.some(v => v.type.startsWith("boss-") || v.type === "victory")).toBe(false);
    expect(s.boss).toEqual(before);
    expect(s.run.kills).toBe(1);
    expect(s.run.bossDefeated).toBe(false);
    expect(s.run.phase).not.toBe("victory");
  });

  it.each(eliteBiomes)("%s 半血招式经过正常选招，暂停时不换阶段，不覆盖既有守卫", biome => {
    const s = arena();
    const boss = spawnEnemy(s, ENEMY_ROSTER["enemy.guardian"], vec3(28, 0, 0));
    const e = spawnEnemy(s, eliteDefinition(biome, 3), vec3(6, 0, 0));
    const next = e.attacks.findIndex(t => t.minPhase === 2);
    e.ai.cooldowns.fill(20);
    e.ai.cooldowns[next] = 0;
    advance(s);
    expect(e.windupTimer).toBe(0);
    pauseRun(s);
    e.hp = e.maxHp * .5;
    advance(s, 5);
    expect(e.ai.phase).toBe(1);
    resumeRun(s);
    advance(s, 41);
    expect(e.ai.phase).toBe(2);
    expect(e.ai.attackSpecId).toBe(e.attacks[next].id);
    expect(e.windupTimer).toBeGreaterThan(0);
    expect(keeperStatus(s)?.signal).toContain(eliteTell(e.attacks[next].id)!);
    expect(s.boss).toMatchObject({ enemyId: boss.id, phase: 1, defeated: false });
    expect(s.events.some(v => v.type === "boss-phase")).toBe(false);
  });

  it("战斗快照恢复蓄力、暴击和本地阶段，保留锁定点和其余冷却", async () => {
    const { target } = createRig();
    const seed = Array.from({ length: 500 }, (_, i) => i + 1).find(n => enemyCriticalAt(n, 1, 1));
    expect(seed).toBeDefined();
    const s = target.combat = arena(seed, target.world.halfExtent());
    const e = spawnEnemy(s, eliteDefinition("ruins", 1), vec3(6, 0, 0));
    advance(s, 48);
    expect(e.ai.attackKind).toBe("aoe");
    expect(e.critical).toBe(true);
    expect(keeperStatus(s)?.signal).toContain("暴击");
    e.hp = e.maxHp * .4;
    advance(s);
    drainEvents(s);
    const warning = pendingTelegraphs(s);
    expect(warning).toHaveLength(1);
    const provider = createCombatProvider(target);
    const ctx = { runId: target.runId, simulationTick: s.tick };
    const data = await provider.capture({ ...ctx, captureId: "hunter", startedAt: 0 });
    expect(provider.validate!(data).ok).toBe(true);
    target.scratch.world = target.world;
    target.scratch.weapon = s.weapon;
    await provider.restore!({ data, providerId: provider.id, providerVersion: provider.version, simulationTick: s.tick },
      { ...ctx, revision: 1, warnings: [] });
    const loaded = target.scratch.combat!;
    beforeStepElitePhase(loaded);
    expect(loaded.enemies[0].ai).toEqual(e.ai);
    expect(loaded.enemies[0].ai.cooldowns).not.toBe(e.ai.cooldowns);
    expect(loaded.enemies[0].ai.phase).toBe(2);
    expect(loaded.boss.spawned).toBe(false);
    expect(pendingTelegraphs(loaded)).toEqual(warning);
    expect(drainEvents(loaded)).toHaveLength(0);
  });

  it("目击累计同一局同一种一次，拒绝伪造 ID 和越界计数；旧八种编号保持不变", async () => {
    const s = arena(), seen: Record<string, number> = {};
    spawnEnemy(s, eliteDefinition("ice", 2), vec3(4, 0, 0));
    spawnEnemy(s, eliteDefinition("ice", 3), vec3(9, 0, 0));
    spawnEnemy(s, eliteDefinition("abyss", 3), vec3(20, 0, 0));
    noteSightings(seen, s);
    expect(seen).toEqual({ "enemy.elite_ice": 0 });
    expect(validNotes({ "enemy.elite_ice": 2 }, 1)).toBe(false);
    for (const fake of ["enemy.elite_missing", "enemy.elite_ice.elite", "enemy.elite_guardian", "toString"]) {
      expect(usesHuntKey(fake)).toBe(false);
      expect(creatureKey(fake)).toBeNull();
      expect(validNotes({ [fake]: 0 }, 1)).toBe(false);
    }
    const profile = createInitialProfile("猎手", null, "local");
    profile.bestiary = addEncounterNotes({ "enemy.slime": { journeys: 3, kills: 17 } }, seen, 0);
    const pages = creaturePages(profile);
    expect(pages).toHaveLength(14);
    expect(pages[0]).toMatchObject({ number: "01", id: "enemy.slime", kills: 17 });
    expect(pages[7]).toMatchObject({ number: "08", id: "enemy.guardian" });
    const drawings = new Set<string>();
    for (const entry of pages.slice(8)) {
      const biome = eliteBiome(entry.id)!;
      expect(entry.known).toBe(biome === "ice");
      expect(entry.stageHp).toEqual([1, 2, 3].map(rank => eliteDefinition(biome, rank).maxHp));
      expect(regions.find(r => r.huntId === entry.id)?.id).toBe(biome);
      expect(entry.rank).toBe("狩猎精英");
      const html = await renderToString(createSSRApp(CreaturePortrait, { entry }));
      expect(html).toContain("<svg");
      expect(html.includes("veiled")).toBe(!entry.known);
      drawings.add(html);
    }
    expect(drawings.size).toBe(6);
  });

  it("六套立体造型在每招姿态下关节矩阵有限，预警挂点随动作变化", () => {
    const signatures = new Set<string>();
    for (const biome of eliteBiomes) {
      const h = eliteDefinition(biome, 1);
      const tool = new Sculpt(), paint = craftCreature(tool, h.id);
      const puppet = new Articulation(tool.joints, tool.pins);
      expect(puppet.size).toBeLessThanOrEqual(MAX_BONES);
      expect(tool.indices.length).toBeGreaterThan(1800);
      signatures.add(tool.xyz.length + "/" + tool.indices.length);
      const m: Motion = { time: 1, dt: FIXED_DT, stride: .36, move: 0, cast: 0, special: 0, hurt: 0, dash: 0,
        attack: 0, windup: 0, fall: 0, victory: 0, steer: .51 };
      const positions = new Set<string>();
      for (const t of h.attacks!) {
        for (const windup of [0, .85]) {
          puppet.begin();
          paint(puppet, { ...m, windup, phase: t.minPhase ?? 1, attackKind: t.kind });
          puppet.finish();
          expect(puppet.data.every(Number.isFinite)).toBe(true);
          const mark = puppet.readMark("muzzle");
          expect(mark?.every(Number.isFinite)).toBe(true);
          positions.add(String(mark));
        }
      }
      expect(positions.size).toBeGreaterThan(1);
    }
    expect(signatures.size).toBe(6);
  });
});

function usesHuntKey(id: string) {
  return isExpeditionElite(id) && creatureKey(id) === id;
}
