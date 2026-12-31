import {
  Color3,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  type Scene,
} from "../render/runtime";
import type { CombatState, EnemyState, ProjectileState, XpOrbState } from "@spellweft/combat-core";
import type { ElementId } from "@spellweft/spell-core";

import { isKnownElement } from "../vfx/elements";
import { InkBatch } from "../vfx/weave/InkBatch";
import { boltStyle, createBoltInk } from "./battleArt/bolt";
import { createCrystalInk, crystalTemplate } from "./battleArt/crystal";
import type { BattleInk } from "./battleArt/ink";
import { drawCrystal } from "./experience/flight";

/** 法术元素 → 投射物颜色；渲染层做映射，逻辑层只关心 element 字符串 */
export const ELEMENT_COLORS: Record<string, string> = {
  fire: "#f97316",
  ice: "#38bdf8",
  arcane: "#a855f7",
  lightning: "#fde047",
  poison: "#b8ef62",
} satisfies Record<ElementId, string>;

const PLAYER_COLOR = "#22d3ee";

/**
 * 场景实体视图：把模拟状态同步成 Babylon 网格。
 * 这一层完全被动——不修改任何游戏状态，只读 state 并写 mesh。
 * 所有 mesh 都用对象池 + 材质缓存，避免战斗中反复创建材质导致着色器编译卡顿。
 */
export interface ActorCoverage {
  isPlayerReady(): boolean;
  isEnemyReady(id: number): boolean;
}

export class SceneViews {
  private readonly scene: Scene;
  private readonly playerMesh: Mesh;
  private readonly playerMaterial: StandardMaterial;
  private readonly enemyTemplates: Record<string, Mesh> = {};
  private readonly projectileTemplate: Mesh;
  private readonly orbTemplate: Mesh;
  private readonly boltInk: BattleInk;
  private readonly crystalInk: BattleInk;
  private orbTrails?: InkBatch;
  private readonly reducedMotion: boolean;
  private readonly liveShots = new Set<number>();
  private readonly liveOrbs = new Set<number>();
  private readonly materials = new Map<string, StandardMaterial>();
  private readonly enemyMeshes = new Map<number, Mesh>();
  private readonly projectileMeshes = new Map<number, Mesh>();
  private readonly orbMeshes = new Map<number, Mesh>();
  private readonly projectilePool: Mesh[] = [];
  private readonly orbPool: Mesh[] = [];
  private elapsed = 0;
  /** 美术资源接管后只撤下已经就绪的角色后备。 */
  private suppressed = false;

  constructor(scene: Scene) {
    this.scene = scene;

    this.playerMaterial = new StandardMaterial("mat.player", scene);
    this.playerMaterial.diffuseColor = Color3.FromHexString(PLAYER_COLOR);
    this.playerMaterial.emissiveColor = Color3.FromHexString(PLAYER_COLOR).scale(0.35);

    this.playerMesh = MeshBuilder.CreateCapsule("player", { height: 1.6, radius: 0.45 }, scene);
    this.playerMesh.position.y = 0.9;
    this.playerMesh.material = this.playerMaterial;

    // 两种敌人形状不同：形状比颜色更容易在混战中快速区分行为
    this.enemyTemplates.melee = MeshBuilder.CreateIcoSphere("enemy.melee.template", { radius: 0.55, subdivisions: 2 }, scene);
    this.enemyTemplates.ranged = MeshBuilder.CreatePolyhedron("enemy.ranged.template", { type: 1, size: 0.55 }, scene);
    for (const template of Object.values(this.enemyTemplates)) {
      template.isVisible = false;
      template.isPickable = false;
    }

    this.reducedMotion = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.boltInk = createBoltInk(scene);
    this.crystalInk = createCrystalInk(scene);
    this.projectileTemplate = MeshBuilder.CreatePlane("projectile.template", { size: 1 }, scene);
    this.projectileTemplate.isVisible = false;
    this.projectileTemplate.isPickable = false;
    this.orbTemplate = crystalTemplate(scene);
  }

  private getMaterial(colorHex: string): StandardMaterial {
    const cached = this.materials.get(colorHex);
    if (cached) return cached;

    const color = Color3.FromHexString(colorHex);
    const material = new StandardMaterial("mat.ent." + colorHex, this.scene);
    material.diffuseColor = color;
    material.emissiveColor = color.scale(0.55);
    this.materials.set(colorHex, material);
    return material;
  }

  private borrow(pool: Mesh[], template: Mesh, name: string, ink: BattleInk, order: number): Mesh {
    const mesh = pool.pop() ?? template.clone(name);
    mesh.material = ink.material;
    mesh.isVisible = true;
    mesh.isPickable = false;
    mesh.alphaIndex = order;
    return mesh;
  }

  private syncEnemy(enemy: EnemyState): void {
    const behavior = enemy.behavior === "ranged" ? "ranged" : "melee";
    let mesh = this.enemyMeshes.get(enemy.id);
    if (!mesh) {
      const template = this.enemyTemplates[behavior] ?? this.enemyTemplates.melee;
      mesh = template.clone("enemy." + String(enemy.id));
      mesh.isVisible = true;
      mesh.isPickable = false;
      this.enemyMeshes.set(enemy.id, mesh);
    }

    mesh.material = this.getMaterial(enemy.color);
    mesh.position.set(enemy.position.x, enemy.radius + 0.15, enemy.position.z);
    // 血量越低越扁：不做血条也能读出「快死了」
    const hpRatio = Math.max(0.2, enemy.hp / enemy.maxHp);
    mesh.scaling.setAll(0.7 + hpRatio * 0.45);

    // 蓄力时抖动，配合地面预警圈形成双重反馈
    if (enemy.windupTimer > 0) {
      const shake = Math.sin(this.elapsed * 60) * 0.06 * (enemy.windupTimer / Math.max(0.01, enemy.windupDuration));
      mesh.position.y += shake;
    }
  }

  private syncProjectile(projectile: ProjectileState): void {
    let mesh = this.projectileMeshes.get(projectile.id);
    if (!mesh) {
      mesh = this.borrow(this.projectilePool, this.projectileTemplate, "projectile", this.boltInk, 4);
      this.projectileMeshes.set(projectile.id, mesh);
    }

    mesh.position.set(projectile.position.x, projectile.position.y, projectile.position.z);
    mesh.scaling.setAll(Math.max(.18, projectile.radius * 2));
    this.boltInk.set(mesh, projectile.velocity.x, projectile.velocity.z,
      this.reducedMotion ? Math.min(.105, projectile.age) : projectile.age, boltStyle(projectile));
  }

  private syncOrb(orb: XpOrbState, state: CombatState, quality: number): void {
    let mesh = this.orbMeshes.get(orb.id);
    if (!mesh) {
      mesh = this.borrow(this.orbPool, this.orbTemplate, "orb", this.crystalInk, 1);
      this.orbMeshes.set(orb.id, mesh);
    }
    drawCrystal(mesh, this.crystalInk, orb, state, this.orbTrails, quality);
  }

  /** 角色接管不影响敌弹、未被光流接管的玩家弹或经验晶体。 */
  setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed;
    this.playerMesh.setEnabled(!suppressed);
    for (const mesh of this.enemyMeshes.values()) mesh.dispose();
    this.enemyMeshes.clear();
  }

  /** 角色独立补位。试法庭也可只借用这一层，不会重复绘制弹体与经验球。 */
  syncActors(state: CombatState, dt: number, coverage?: ActorCoverage | null): void {
    this.elapsed += dt;
    const groupCovered = this.suppressed && coverage === undefined;
    const player = state.player;
    this.playerMesh.position.set(player.position.x, 0.9, player.position.z);
    this.playerMesh.rotation.y = player.yaw;
    // 受击无敌期间闪烁，配合 HUD 红闪给出明确反馈
    this.playerMesh.visibility = player.invulnerableTimer > 0 ? (Math.sin(this.elapsed * 40) > 0 ? 0.45 : 1) : 1;
    this.playerMesh.setEnabled(player.alive && !groupCovered && !coverage?.isPlayerReady());

    const aliveEnemies = new Set<number>();
    for (const enemy of state.enemies) {
      if (!enemy.alive || enemy.isBoss || groupCovered || coverage?.isEnemyReady(enemy.id)) continue;
      aliveEnemies.add(enemy.id);
      this.syncEnemy(enemy);
    }
    for (const [id, mesh] of this.enemyMeshes) {
      if (aliveEnemies.has(id)) continue;
      mesh.dispose();
      this.enemyMeshes.delete(id);
    }

  }

  update(state: CombatState, dt: number, spellLayer = false, coverage?: ActorCoverage | null, quality = 1): void {
    this.syncActors(state, dt, coverage);
    this.syncProjectiles(state, spellLayer);
    this.syncOrbsOnly(state, quality);
  }

  /** 实战光流已接管的弹体不再叠加默认球。敌弹和缺少画笔的弹体继续使用几何体。 */
  private syncProjectiles(state: CombatState, spellLayer: boolean): void {
    const alive = this.liveShots;
    alive.clear();
    for (const projectile of state.projectiles) {
      if (!projectile.alive) continue;
      if (spellLayer && projectile.owner === "player" && isKnownElement(projectile.element)) continue;
      alive.add(projectile.id);
      this.syncProjectile(projectile);
    }
    for (const [id, mesh] of this.projectileMeshes) {
      if (alive.has(id)) continue;
      mesh.isVisible = false;
      this.projectilePool.push(mesh);
      this.projectileMeshes.delete(id);
    }
  }

  /** 精简同步：只维护经验球（美术接管时的路径） */
  private syncOrbsOnly(state: CombatState, quality: number): void {
    if (!state.pickups.length && !this.orbMeshes.size) return;
    const aliveOrbs = this.liveOrbs;
    aliveOrbs.clear();
    // 试法庭和减少动态模式不分配尾迹网格。高档每颗最多三笔，低档只保留一笔。
    if (!this.reducedMotion && state.pickups.length) {
      this.orbTrails ??= new InkBatch(this.scene, 144, "scenery.experience");
    }
    this.orbTrails?.begin();
    const detail = this.orbTrails && state.pickups.length * 3 > this.orbTrails.capacity ? .3 : quality;
    for (const orb of state.pickups) {
      if (!orb.alive) continue;
      aliveOrbs.add(orb.id);
      this.syncOrb(orb, state, detail);
    }
    this.orbTrails?.flush();
    for (const [id, mesh] of this.orbMeshes) {
      if (aliveOrbs.has(id)) continue;
      mesh.isVisible = false;
      this.orbPool.push(mesh);
      this.orbMeshes.delete(id);
    }
  }

  reset(): void {
    this.elapsed = 0;
    this.orbTrails?.begin();
    this.orbTrails?.flush();
    this.liveShots.clear();
    this.liveOrbs.clear();
    for (const mesh of this.enemyMeshes.values()) mesh.dispose();
    this.enemyMeshes.clear();
    for (const [id, mesh] of this.projectileMeshes) {
      mesh.isVisible = false;
      this.projectilePool.push(mesh);
      this.projectileMeshes.delete(id);
    }
    for (const [id, mesh] of this.orbMeshes) {
      mesh.isVisible = false;
      this.orbPool.push(mesh);
      this.orbMeshes.delete(id);
    }
    // 美术接管时不要在这里把胶囊重新显示出来
    this.playerMesh.setEnabled(!this.suppressed);
    this.playerMesh.visibility = 1;
  }

  /** 相机跟随的目标点 */
  getPlayerPosition(): Vector3 {
    return this.playerMesh.position;
  }

  dispose(): void {
    this.reset();
    for (const mesh of this.projectilePool) mesh.dispose();
    this.projectilePool.length = 0;
    for (const mesh of this.orbPool) mesh.dispose();
    this.orbPool.length = 0;
    for (const template of Object.values(this.enemyTemplates)) template.dispose();
    this.projectileTemplate.dispose();
    this.orbTemplate.dispose();
    this.orbTrails?.dispose();
    this.boltInk.dispose();
    this.crystalInk.dispose();
    this.playerMesh.dispose();
    this.playerMaterial.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
  }
}
