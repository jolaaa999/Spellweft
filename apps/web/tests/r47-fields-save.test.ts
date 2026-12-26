import { describe, expect, it } from "vitest";
import { vec3 } from "@spellweft/combat-core";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService } from "@spellweft/world-runtime";
import { adopt, createRig, tick } from "./support";
import { createCombatProvider, type CombatSnapshot } from "../src/game/save/providers/combatEntities";

const input = { cast: { wantsToFire: true, targetId: null, aimSource: "manual", mode: "manual",
  aimDirection: vec3(1, 0, 0) } } as const;

describe("织法飞行状态与旧存档", () => {
  it("碰撞中心位于实心格内部，反射点应回到真实表面", () => {
    const rig = createRig({ slots: ["spell.rubber"] });
    const s = rig.target.combat;
    const grid = new WorldGrid();
    grid.ensureChunk(0, 0);
    grid.setMaterial(6.5, 4.5, DEFAULT_MATERIAL_IDS.rock);
    s.player.position = vec3(4.5, 0, 4.25);
    s.terrain = createTerrainService(grid);
    s.spawn = null;
    tick(rig, 1, input);
    tick(rig, 3);
    expect(s.projectiles[0]?.velocity.x).toBeLessThan(0);
    expect(s.projectiles[0]?.position.x).toBeLessThan(6);
    expect(s.projectiles[0]?.position.z).toBeCloseTo(4.25);
    tick(rig, 2);
    expect(s.projectiles[0]?.position.x).toBeLessThan(5.5);
    expect(s.events.filter(e => e.type === "terrain-hit")).toHaveLength(1);
  });

  it("快照持有自己的反弹和命中列表，破损数据拒绝恢复，旧档没有场时可读", async () => {
    const rig = createRig({ slots: ["spell.floe_disc"] });
    const { target } = rig;
    tick(rig, 1, input);
    const projectile = target.combat.projectiles[0]!;
    expect(projectile.weave?.bounces).toBe(4);
    projectile.struckEnemyIds = [18];
    const provider = createCombatProvider(target);
    const data = await provider.capture({} as never) as CombatSnapshot;
    projectile.weave!.bounces = 0;
    projectile.struckEnemyIds.push(19);
    expect(data.projectiles[0]?.weave?.bounces).toBe(4);
    expect(data.projectiles[0]?.struckEnemyIds).toEqual([18]);
    const restore = () => {
      target.scratch.weapon = target.combat.weapon;
      target.scratch.world = target.world;
      provider.restore!({ data } as never, { simulationTick: data.tick, warnings: [] } as never);
    };
    data.projectiles[0]!.weave!.bounces = 1e8;
    expect(restore).toThrow(/弹道/);
    delete data.projectiles[0]!.weave;
    delete data.projectiles[0]!.struckEnemyIds;
    delete data.fields;
    restore();
    expect(target.scratch.combat?.fields).toEqual([]);
    data.fields = [{ age: NaN } as NonNullable<CombatSnapshot["fields"]>[number]];
    expect(restore).toThrow(/持续场/);
  });

  it("含苞钟留置后存取档，无目标也沿入射方向释放载荷", async () => {
    const rig = createRig({ slots: ["spell.bud_watch", "spell.spark_bolt"] });
    const state = rig.target.combat;
    state.spawn = null;
    tick(rig, 1, { cast: { ...input.cast, aimDirection: vec3(-1, 0, 0) } });
    tick(rig, 28);
    const mine = state.projectiles[0]!;
    expect(mine.velocity.x).toBeCloseTo(0);
    expect(mine.restingYaw).toBeCloseTo(-Math.PI / 2);
    const provider = createCombatProvider(rig.target);
    const broken = await provider.capture({} as never) as CombatSnapshot;
    broken.projectiles[0]!.restingYaw = Infinity;
    expect(provider.validate!(broken)).toMatchObject({ ok: false });
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    tick(rig, 22);
    const control = rig.service.digest().sections;
    const result = await rig.service.loadLatest();
    if (!result.ok || !result.restored) throw new Error("恢复失败");
    adopt(rig, result.restored);
    tick(rig, 22);
    const child = rig.target.combat.projectiles.find(p => p.spellId === "spell.spark_bolt");
    expect(child?.velocity.x).toBeLessThan(0);
    expect(rig.service.digest().sections).toEqual(control);
  });

  it("使用真实引星囊留下的重力场，保存与恢复后重演相同的 48 Tick", async () => {
    const rig = createRig({ slots: ["spell.star_purse"] });
    tick(rig, 1, input);
    tick(rig, 27);
    const fields = structuredClone(rig.target.combat.fields);
    expect(fields[0]?.kind).toBe("gravity");
    expect(rig.target.combat.projectiles.length).toBeGreaterThan(0);
    const saved = await rig.service.saveNow("manual");
    expect(saved.ok).toBe(true);
    tick(rig, 48);
    const control = rig.service.digest();
    const next = structuredClone(rig.target.combat.fields);
    const load = await rig.service.loadLatest();
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    adopt(rig, load.restored);
    expect(rig.target.combat.fields).toEqual(fields);
    tick(rig, 48);
    expect(rig.target.combat.fields).toEqual(next);
    expect(rig.service.digest().sections).toEqual(control.sections);
  });
});
