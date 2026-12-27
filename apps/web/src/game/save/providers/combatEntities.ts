import {
  createCombatState, restoreSurfaces, type SurfaceCell,
  type BossRuntime,
  type SpellField,
  type CombatEvent,
  type CombatState,
  type EnemyState,
  type PendingTrigger,
  type PlayerState,
  type ProjectileState,
  type SpawnConfig,
  type UpgradeDefinition,
  type XpOrbState,
} from "@spellweft/combat-core";
import { SPELLS } from "@spellweft/game-data";
import { REWARD_BY_ID } from "../../draft/gifts";
import { savedRewards } from "../../draft/library";
import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import { COMPONENT, type SaveTarget } from "../types.ts";
import { adoptRestoredWands } from "../wandStashAdopt";
import { captureWards, type WardSave } from "../../expedition/wards/director";
import { restoreWards } from "../../expedition/wards/snapshot";
import { captureGuardian, restoreGuardian, type GuardianSave } from "../../boss";
import { assertSelfConsistent, readBoss } from "./combatChecks";

/**
 * 战斗模拟快照。
 *
 * 这里保存的是**权威模拟状态**，不是渲染状态：
 * 玩家朝向/速度/无敌帧、敌人的攻击与蓄力计时、投射物的寿命与触发载荷、
 * 待激活触发队列、实体 id 分配器、RNG 游标、尚未被渲染层消费的事件，
 * 少任何一项，恢复后都会出现「多刷一批怪 / 多打一次伤害 / 弹道轨迹变了」这类不可解释的差异。
 */
export interface CombatSnapshot {
  critical?: CombatState["critical"];
  wards?: WardSave;
  tick: number;
  time: number;
  /** v1 的早期存档缺少遭遇状态与技能时钟。 */
  boss?: BossRuntime;
  encounter?: GuardianSave;
  skills?: CombatState["skills"];
  player: PlayerState;
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  /** v1 旧档没有持续场。 */
  fields?: SpellField[];
  /** 缺省为没有介质的旧档。数组保留首次铺设顺序，不保存渲染对象。 */
  surfaces?: SurfaceCell[];
  pickups: XpOrbState[];
  pendingTriggers: PendingTrigger[];
  events: CombatEvent[];
  nextProjectileId: number;
  nextEnemyId: number;
  nextOrbId: number;
  /** 战斗种子随机数游标（刷怪/升级/拾取共用） */
  rng: number;
  spawnTimer: number;
  explosionsDropped: number;
  maxExplosionsPerStep: number;
  arenaHalfSize: number;
  spawn: SpawnConfig | null;
  upgradePool: string[];
  /** 法杖 id：只用于交叉校验（真正的法杖状态在 spell.wand 里） */
  wandId: string;
}

export const combatProviderVersion = 1;

function clonePlayer(player: PlayerState): PlayerState {
  return { ...player, position: { ...player.position }, velocity: { ...player.velocity } };
}

function cloneEnemy(enemy: EnemyState): EnemyState {
  // 运行时会改写 AI 的冷却、招式及瞄准点。采集和恢复均要隔离嵌套数据。
  return structuredClone(enemy);
}

function cloneProjectile(projectile: ProjectileState): ProjectileState {
  return {
    ...projectile,
    ...(projectile.weave ? { weave: { ...projectile.weave } } : {}),
    ...(projectile.struckEnemyIds ? { struckEnemyIds: projectile.struckEnemyIds.slice() } : {}),
    position: { ...projectile.position },
    velocity: { ...projectile.velocity },
    payload: projectile.payload ? structuredClone(projectile.payload) : null,
    explosion: projectile.explosion ? { ...projectile.explosion } : null,
  };
}


export function createCombatProvider(target: SaveTarget): SnapshotProvider<CombatSnapshot> {
  return {
    id: COMPONENT.combat,
    version: combatProviderVersion,
    required: true,
    // 恢复顺序：先有世界（地形服务），先有法杖（战斗状态必须带 weapon 才能构造）
    requires: [COMPONENT.worldChunks, COMPONENT.spell],
    capture(context: SnapshotContext): CombatSnapshot {
      void context;
      const state = target.combat;
      const wards=captureWards(state);
      return {
        ...(wards&&{wards}),
        tick: state.run.tick,
        time: state.time,
        ...(state.critical && {critical:{ ...state.critical }}),
        boss: { ...state.boss },
        encounter: captureGuardian(state),
        skills: state.skills && structuredClone(state.skills),
        player: clonePlayer(state.player),
        enemies: state.enemies.map(cloneEnemy),
        projectiles: state.projectiles.map(cloneProjectile),
        fields: structuredClone(state.fields),
        surfaces: Array.from(state.surfaces.values(), cell => ({ ...cell })),
        pickups: state.pickups.map((orb) => ({ ...orb, position: { ...orb.position } })),
        pendingTriggers: state.pendingTriggers.map((trigger) => structuredClone(trigger)),
        events: state.events.map((event) => structuredClone(event)),
        nextProjectileId: state.nextProjectileId,
        nextEnemyId: state.nextEnemyId,
        nextOrbId: state.nextOrbId,
        rng: state.run.rng,
        spawnTimer: state.run.spawnTimer,
        explosionsDropped: state.explosionsDropped,
        maxExplosionsPerStep: state.maxExplosionsPerStep,
        arenaHalfSize: state.arenaHalfSize,
        spawn: state.spawn ? (structuredClone(state.spawn) as SpawnConfig) : null,
        upgradePool: savedRewards(state),
        wandId: state.weapon.wand.id,
      };
    },

    restore(snapshot: ComponentSnapshot<CombatSnapshot>, context: RestoreContext): void {
      const data = snapshot.data;
      const world = target.scratch.world;
      const weapon = target.scratch.weapon;
      if (!world) throw new Error("恢复顺序错误：战斗状态必须在 world.chunks 之后恢复");
      if (!weapon) throw new Error("恢复顺序错误：战斗状态必须在 spell.wand 之后恢复");
      if (data.wandId !== weapon.wand.id) {
        throw new Error("战斗快照记录的法杖 " + data.wandId + " 与法术快照 " + weapon.wand.id + " 不一致");
      }
      // Tick 必须与信封完全一致：两份数据来自同一次暂停采集，错开就说明中间有人推进过模拟
      if (data.tick !== context.simulationTick) {
        throw new Error(
          "战斗快照的 Tick " + String(data.tick) + " 与信封 Tick " + String(context.simulationTick) + " 不一致",
        );
      }
      const half = world.halfExtent();
      if (Math.abs(data.arenaHalfSize - half) > 1e-6) {
        throw new Error(
          "场地边界与重建世界不一致：存档 " + String(data.arenaHalfSize) + "，重建 " + String(half),
        );
      }
      assertSelfConsistent(data);
      const pool: UpgradeDefinition[] = [];
      for (const id of data.upgradePool) {
        const definition = REWARD_BY_ID.get(id);
        if (!definition) throw new Error("存档里的升级 " + id + " 在当前内容表里不存在");
        pool.push(definition);
      }
      const state: CombatState = createCombatState({
        weapon,
        arenaHalfSize: data.arenaHalfSize,
        playerPosition: { ...data.player.position },
        spawn: data.spawn,
        upgradePool: pool,
        terrain: world.terrain,
      });
      // 逐字段覆盖：工厂只保证结构合法，值必须以存档为准
      state.time = data.time;
      if (data.critical) {
        // 只读取本模块拥有的统计数据，额外的视图字段不能通过快照进入 HUD。
        const {incoming,outgoing,peak}=data.critical;
        state.critical={incoming,outgoing,peak};
      }
      state.tick = data.tick;
      state.boss = readBoss(data);
      state.run.bossDefeated = state.boss.defeated;
      if (state.boss.defeated) state.run.bossName = data.spawn?.boss?.definition.name ?? null;
      if (data.skills) state.skills = structuredClone(data.skills);
      state.player = clonePlayer(data.player);
      state.enemies = data.enemies.map(cloneEnemy);
      restoreWards(state,data.wards);
      restoreGuardian(state, data.encounter);
      state.projectiles = data.projectiles.map(cloneProjectile);
      state.fields = structuredClone(data.fields ?? []);
      state.surfaces = restoreSurfaces(data.surfaces ?? []);
      state.pickups = data.pickups.map((orb) => ({ ...orb, position: { ...orb.position } }));
      state.pendingTriggers = data.pendingTriggers.map((trigger) => structuredClone(trigger));
      state.events = data.events.map((event) => structuredClone(event));
      state.nextProjectileId = data.nextProjectileId;
      state.nextEnemyId = data.nextEnemyId;
      state.nextOrbId = data.nextOrbId;
      state.run.tick = data.tick;
      state.run.rng = data.rng;
      state.run.spawnTimer = data.spawnTimer;
      state.explosionsDropped = data.explosionsDropped;
      state.maxExplosionsPerStep = data.maxExplosionsPerStep;
      state.spawn = data.spawn ? (structuredClone(data.spawn) as SpawnConfig) : null;
      state.explosionsThisStep = 0;
      // 槽位里可能引用了当前内容表里不存在的法术：那是坏档，不能让它静默变成空槽
      for (const slot of weapon.build.slots) {
        if (slot !== null && !SPELLS[slot]) throw new Error("法杖槽位里的法术 " + slot + " 在当前内容表里不存在");
      }
      // 背包里的其它法杖：从 spell.wand 的暂存接管（0.2 存档没有这段，按空背包处理）
      adoptRestoredWands(state, target.scratch);
      target.scratch.combat = state;
      context.warnings.push(
        "战斗状态已恢复：Tick " + String(data.tick) + "，敌人 " + String(data.enemies.length) +
          "，投射物 " + String(data.projectiles.length) + "，经验球 " + String(data.pickups.length),
      );
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as CombatSnapshot;
      if (!data || typeof data.tick !== "number" || !Number.isInteger(data.tick)) {
        return { ok: false, message: "Tick 缺失或非整数" };
      }
      if (!data.player) return { ok: false, message: "玩家状态非法" };
      if (!Array.isArray(data.enemies) || !Array.isArray(data.projectiles)) {
        return { ok: false, message: "实体数组缺失" };
      }
      try {
        assertSelfConsistent(data);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "战斗实体非法" };
      }
    },
  };
}
