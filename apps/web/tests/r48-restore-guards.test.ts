import { describe, expect, it } from "vitest";
import { NullEngine, Scene } from "@babylonjs/core";
import { pendingTelegraphs, spawnEnemy, vec3 } from "@spellweft/combat-core";
import { ARCANE_GUARDIAN } from "@spellweft/game-data";
import { createCombatProvider, type CombatSnapshot } from "../src/game/save/providers/combatEntities";
import { EnemyTelegraphView } from "../src/game/enemyTelegraphView";
import { bossSpawnHook } from "../src/game/boss";
import { createRig, tick } from "./support";

async function arrange() {
  const rig = createRig({ slots: ["spell.floe_disc"] });
  const target = rig.target;
  const s = target.combat;
  s.spawn = null;
  tick(rig, 1, { cast: { wantsToFire: true, targetId: null, aimSource: "manual", mode: "manual",
    aimDirection: vec3(1, 0, 0) } });
  const shot = s.projectiles[0]!;
  const guardian = spawnEnemy(s, ARCANE_GUARDIAN, { ...shot.position });
  const provider = createCombatProvider(target);
  const data = await provider.capture({} as never) as CombatSnapshot;
  const restore = () => {
    target.scratch.world = target.world;
    target.scratch.weapon = s.weapon;
    provider.restore!({ data } as never, { simulationTick: data.tick, warnings: [] } as never);
    return target.scratch.combat!;
  };
  return { rig, id: guardian.id, data, provider, restore };
}

describe("投射物命中日志的恢复边界", () => {
  it.each([false, 0, "", null, {}, "1", [0], [-1], ["1"], [1.5], [1, 1],
    Array.from({ length: 11 }, (_, i) => i + 1), new Array(2)].map(value => ({ value })))(
    "拒绝损坏的命中日志 $value，且不把损坏的实例交给续局", async ({ value }) => {
      const { rig, data, provider, restore } = await arrange();
      data.projectiles[0]!.struckEnemyIds = value as number[];
      expect(provider.validate!(data)).toMatchObject({ ok: false });
      expect(restore).toThrow(/命中/);
      expect(rig.target.scratch.combat).toBeFalsy();
    },
  );

  it("未填写和空列表允许命中，合法列表在读档后仍跳过已命中目标", async () => {
    const { rig, id, data, provider, restore } = await arrange();
    for (const previous of [undefined, [], [id]]) {
      data.projectiles[0]!.struckEnemyIds = previous;
      expect(provider.validate!(data)).toMatchObject({ ok: true });
      const loaded = rig.target.combat = restore();
      const hp = loaded.enemies[0]!.hp;
      tick(rig, 1);
      if (previous?.length) {
        expect(loaded.enemies[0]!.hp).toEqual(hp);
        expect(loaded.projectiles[0]!.struckEnemyIds).toEqual([id]);
      } else {
        expect(loaded.enemies[0]!.hp).toBeLessThan(hp);
        expect(previous ?? []).toEqual([]);
      }
    }
  });
});

describe("固定步的敌人预警", () => {
  it("零步多次绘制和慢帧不截断末帧，出手时同步移除", () => {
    const { combat } = createRig().target;
    const enemy = spawnEnemy(combat, ARCANE_GUARDIAN, vec3(10, 0, 10));
    bossSpawnHook.update({ state: combat, elapsed: 0, biomeId: null });
    enemy.ai.attackSpecId = "guardian.slam";
    enemy.windupTimer = 1 / 60;
    const [{ event, age }] = pendingTelegraphs(combat);
    const engine = new NullEngine();
    const view = new EnemyTelegraphView(new Scene(engine));
    try {
      expect(view.add(event, age)).toBe(true);
      for (const dt of [0, 0.008, 0.009, 0.1, 0.25]) {
        view.update(dt, combat.enemies);
        expect(view.activeCount).toBe(1);
      }
      enemy.windupTimer = 0;
      view.update(0, combat.enemies);
      expect(view.activeCount).toBe(0);
    } finally {
      view.dispose();
      engine.dispose();
    }
  });

  it("同一敌人预警只保留最后一个落点，取消的前摇和已退场敌人立即清除", () => {
    const { combat } = createRig().target;
    const enemy = spawnEnemy(combat, ARCANE_GUARDIAN, vec3(10, 0, 10));
    bossSpawnHook.update({ state: combat, elapsed: 0, biomeId: null });
    enemy.ai.attackSpecId = "guardian.slam";
    enemy.windupTimer = 0.7;
    const [{ event }] = pendingTelegraphs(combat);
    const engine = new NullEngine();
    const view = new EnemyTelegraphView(new Scene(engine));
    try {
      view.add(event);
      view.add({ ...event, position: vec3(1, 0, 3) });
      expect(view.activeCount).toBe(1);
      enemy.alive = false;
      view.update(0, combat.enemies);
      expect(view.activeCount).toBe(0);
      view.add(event);
      view.update(0, []);
      expect(view.activeCount).toBe(0);
    } finally {
      view.dispose();
      engine.dispose();
    }
  });
});
