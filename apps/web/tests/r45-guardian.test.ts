import { expect, it } from "vitest";
import { NullEngine, Scene } from "@babylonjs/core";
import type { CombatState } from "@spellweft/combat-core";
import { BossView } from "../src/game/bossView";
import { CharacterVisuals } from "../src/game/visual/characters/characterVisuals";

it("守卫由单独模型绘制，普通角色和死亡补帧不会再叠一张精灵", () => {
  const layer = Object.create(CharacterVisuals.prototype);
  Object.assign(layer, { enemies: new Map(), createView() { throw new Error("重复的守卫精灵"); } });
  layer.syncEnemies({ enemies: [{ id: 1, alive: true, definitionId: "enemy.guardian", isBoss: true, position: {x:0,z:1} }] }, 0.01);
  layer.markEnemyDead(1, 0, 1, "enemy.guardian");
});

it("模型跟随位置、阶段及蓄力，换局隐藏，释放无残留", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const guardian = { isBoss: true, alive: true, ai: { phase: 1 }, position: { x: 2, z: 4 }, windupTimer: 0, hp: 100, maxHp: 100 };
  const state = { enemies: [guardian] } as unknown as CombatState;
  const view = new BossView(scene);
  view.update(state, 0.1);
  expect(scene.getTransformNodeByName("boss.root")?.position.asArray()).toEqual([2, 0, 4]);
  const arm = scene.getMeshByName("boss.gauntlet.1")!;
  const idle = arm.position.y;
  const count = scene.meshes.length;
  guardian.ai.phase = 2;
  guardian.windupTimer = 0.5;
  for (let i = 0; i < 20; i++) view.update(state, 0.03);
  expect(arm.position.y).toBeGreaterThan(idle);
  expect(view.state).toEqual({ visible: true, phase: 2 });
  expect(scene.meshes.length).toBe(count);
  guardian.alive = false;
  view.update(state, 0.02);
  expect(arm.isEnabled()).toBe(false);
  view.reset();
  view.dispose();
  expect(scene.meshes.length).toBe(0);
  expect(scene.transformNodes.length).toBe(0);
  scene.dispose();
  engine.dispose();
});
