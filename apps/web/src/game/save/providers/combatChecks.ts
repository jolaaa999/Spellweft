import {
  MAX_PENDING_TRIGGERS, MAX_SPELL_FIELDS, spellFieldElement, type BossRuntime, type ProjectileState,
  MAX_SURFACE_CELLS, MAX_SURFACE_POWER, MAX_SURFACE_VOLUME, SURFACE_PROFILES, surfaceCenter, surfaceKey,
} from "@spellweft/combat-core";
import {
  DEFAULT_CAST_BUDGET, SPELL_MEDIA, type PlannedProjectile, type PlannedTriggerPayload, type ProjectileWeave,
} from "@spellweft/spell-core";
import type { CombatSnapshot } from "./combatEntities";
import { LAST_LIGHT } from "../../expedition/wards/crown";
import { assertActorsAndQueues, assertEnemy, isFiniteVec } from "./combatActors";

const motions = new Set(["wave", "helix", "return", "orbit", "accelerate", "mine", "beam"]);
const elements = new Set(["arcane", "fire", "ice", "lightning", "poison"]);
const positiveId = (id: number) => Number.isSafeInteger(id) && id > 0;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const positive = (n: number) => Number.isFinite(n) && n > 0;

function validateWeave(weave: ProjectileWeave | undefined): void {
  if (weave === undefined) return;
  if (!weave || typeof weave !== "object" || Array.isArray(weave) ||
    (weave.motion !== undefined && !motions.has(weave.motion)) ||
    (weave.medium !== undefined && !SPELL_MEDIA.includes(weave.medium)) ||
    (weave.field !== undefined && (typeof weave.field !== "string" || !spellFieldElement(weave.field)))) {
    throw new Error("弹道类型非法");
  }
  const counts = { bounces: 6, pierce: 9, chain: 5, split: 8, dig: 4 } as const;
  for (const key of Object.keys(counts) as (keyof typeof counts)[]) {
    const value = weave[key];
    if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > counts[key])) {
      throw new Error("弹道次数越界 " + key);
    }
  }
  for (const [value, low, high] of [[weave.leech, 0, 0.3], [weave.push, 0, 4],
    [weave.angleOffset, -Math.PI, Math.PI], [weave.lateralOffset, -4, 4]] as const) {
    if (value !== undefined && (!Number.isFinite(value) || value < low || value > high)) throw new Error("弹道数值越界");
  }
}

function validateBody(p: PlannedProjectile | ProjectileState): void {
  if (!p || typeof p.spellId !== "string" || !elements.has(p.element) ||
    !Number.isFinite(p.damage) || p.damage < 0 || !positive(p.radius) || !positive(p.lifetime) ||
    typeof p.homing !== "boolean") throw Error("弹道实体参数非法");
  const blast = p.explosion;
  if (blast != null && (!positive(blast.radius) || !Number.isFinite(blast.damage) || blast.damage < 0 ||
    !Number.isFinite(blast.falloff) || blast.falloff < 0 || blast.falloff > 1)) throw Error("爆炸参数非法");
  validateWeave(p.weave);
}

/** 机体会先于上层弹丸消失，活跃子弹的第一层 depth 可以大于 1。每棵树各用一份解释器预算。 */
function validatePayload(payload: PlannedTriggerPayload, parent = 0, budget = { left: DEFAULT_CAST_BUDGET.maxProjectiles }): void {
  const limits = DEFAULT_CAST_BUDGET;
  if (!payload || !positiveId(payload.depth) || payload.depth > limits.maxNestingDepth ||
      (parent !== 0 && payload.depth !== parent + 1) || !positiveId(payload.chain) ||
      payload.chain > limits.maxTriggerChains || !Number.isFinite(payload.manaCost) ||
      !Array.isArray(payload.projectiles) || payload.projectiles.length > budget.left) {
    throw Error("法术载荷层次或数量非法");
  }
  const { hook, conditions } = payload;
  const expected = hook === "on-death" ? ["expire"] : hook === "on-timer" ? ["hit", "timer"]
    : hook === "on-hit" ? ["hit"] : null;
  // 旧命中弹可缺省条件。其他类型须带展开时的完整时序。
  if (!expected || !(conditions === undefined && hook === "on-hit") &&
      (!Array.isArray(conditions) || conditions.length !== expected.length ||
        // 结构化克隆保留空槽。先限定长度，再把空槽也交给验证器。
        Array.from(conditions).some((c, i) => !c || c.kind !== expected[i] ||
          (c.kind !== "hit" && (!Number.isFinite(c.atSeconds) || c.atSeconds! < 0))))) {
    throw Error("载荷触发条件非法");
  }
  budget.left -= payload.projectiles.length;
  for (const child of payload.projectiles) {
    validateBody(child);
    if (!positive(child.speed) || !Array.isArray(child.appliedModifiers) ||
        child.appliedModifiers.length > limits.maxSpellReads ||
        Array.from(child.appliedModifiers).some(id => typeof id !== "string")) throw Error("子弹道速度或修正非法");
    if (child.onHit !== undefined) validatePayload(child.onHit, payload.depth, budget);
  }
}

function assertQueue(data: CombatSnapshot) {
  const seen = new Set<number>();
  if (!Array.isArray(data.pendingTriggers) || data.pendingTriggers.length > MAX_PENDING_TRIGGERS) {
    throw Error("待激活载荷数量非法");
  }
  for (const entry of data.pendingTriggers) {
    const id = entry.sourceProjectileId;
    if (!positiveId(id) || id >= data.nextProjectileId || seen.has(id) ||
        !isFiniteVec(entry.position) || !isFiniteVec(entry.fallbackDirection)) throw Error("触发来源重复或位置非法");
    // 已触发的贯穿母弹、刚消散的场可以与自己的待发项共用来源编号。
    if (data.projectiles.some(p => p.id === id && !p.triggered)) throw Error("待发载荷的母弹尚未触发");
    seen.add(id);
    validatePayload(entry.payload);
  }
}

/** 旧版仅保留实体。还原时仅识别最终守卫，不把共用 AI 的精英算作守卫。 */
export function readBoss(data: CombatSnapshot): BossRuntime {
  const alive = data.enemies.filter(e => e.alive && e.isBoss);
  if (alive.length > 1) throw Error("多个存活守卫，无法判定当前守卫");
  const guardian = alive[0];
  const boss = data.boss === undefined ? {
    spawned: !!guardian, defeated: false, enemyId: guardian?.id ?? null, phase: guardian?.ai.phase ?? 1,
  } : data.boss;
  const final = data.wards?.ascent?.tier === 6 && data.wards.route?.length === 3;
  const phaseOk = (phase: number) => phase === 1 || phase === 2 || (final && phase === 3);
  if (!boss || typeof boss.spawned !== "boolean" || typeof boss.defeated !== "boolean" ||
      !phaseOk(boss.phase) ||
      (boss.spawned && (!positiveId(boss.enemyId!) || boss.enemyId! >= data.nextEnemyId)) ||
      (!boss.spawned && (boss.defeated || boss.enemyId !== null)) ||
      (boss.spawned && !boss.defeated ? boss.enemyId !== guardian?.id : !!guardian)) {
    throw Error("守卫状态与存活实体不符");
  }
  const snap = data.encounter;
  if (boss.phase === 3 || snap?.phase === 3 || guardian?.ai.phase === 3) {
    if (!final || !boss.spawned || boss.phase !== 3 || snap?.phase !== 3 || !snap.injected ||
        (guardian && (guardian.ai.phase !== 3 || guardian.params.enrageAt !== 1 ||
          guardian.hp > guardian.maxHp * LAST_LIGHT + 1e-5))) throw Error("星冠阶段与终战记录不符");
  }
  if (snap !== undefined) {
    if (!snap || !boss.spawned || !phaseOk(snap.phase) ||
        typeof snap.injected !== "boolean" || !count(snap.carves) || !count(snap.cellsRemoved) ||
        !Number.isFinite(snap.lastElapsed) || snap.lastElapsed < 0 || snap.lastElapsed > data.time + 1e-6) {
      throw Error("守卫阶段快照非法");
    }
    const slam = snap.pendingSlam;
    if (slam !== null && (!slam || !snap.injected || !Number.isFinite(slam.x) || !Number.isFinite(slam.z) ||
        !positive(slam.fireAt) || Math.abs(slam.x) > data.arenaHalfSize + 4 ||
        Math.abs(slam.z) > data.arenaHalfSize + 4)) throw Error("守卫震地落点非法");
  }
  return { ...boss };
}

function validateShot(p: ProjectileState) {
  if (p.restingYaw !== undefined && (!Number.isFinite(p.restingYaw) || Math.abs(p.restingYaw) > Math.PI)) {
    throw new Error("留置弹道朝向非法");
  }
  // 旧档可省略。结构化克隆会保留稀疏数组，some/every 会跳过其中的空位。
  const hits = p.struckEnemyIds;
  if (hits !== undefined) {
    if (!Array.isArray(hits) || hits.length > 10) throw new Error("弹道命中记录非法");
    const seen = new Set<number>();
    for (const id of hits) {
      if (!positiveId(id) || seen.has(id)) throw new Error("弹道命中记录非法");
      seen.add(id);
    }
  }
  validateBody(p);
  if (typeof p.alive !== "boolean" || typeof p.triggered !== "boolean" || !count(p.chain) ||
      p.chain > DEFAULT_CAST_BUDGET.maxTriggerChains || !isFiniteVec(p.velocity) || !Number.isFinite(p.age) || p.age < 0 ||
      (p.owner !== "player" && p.owner !== "enemy")) throw Error("飞行参数非法");
  if (p.payload != null) validatePayload(p.payload);
}

function assertFields(data: CombatSnapshot, used: Set<number>) {
  if (data.fields === undefined) return;
  if (!Array.isArray(data.fields) || data.fields.length > MAX_SPELL_FIELDS) throw new Error("持续场数量非法");
  for (const f of data.fields) {
    if (!f || !Number.isSafeInteger(f.id) || f.id < 1 || f.id >= data.nextProjectileId || used.has(f.id) ||
      !elements.has(f.element) || typeof f.kind !== "string" || f.element !== spellFieldElement(f.kind) ||
      !f.position || !isFiniteVec(f.position) || typeof f.spellId !== "string" ||
      ![f.age, f.lifetime, f.nextPulse, f.damage, f.radius].every(Number.isFinite) ||
      f.age < 0 || f.lifetime > 3 || f.age >= f.lifetime || f.nextPulse < 0 || f.nextPulse > f.lifetime + 0.001 ||
      f.damage < 0 || f.damage > 24 || f.radius <= 0 || f.radius > 4) throw new Error("持续场记录非法");
    used.add(f.id);
  }
}

/** 允许旧档缺省。坐标、寿命和来源必须与当前战斗一致，禁止覆盖同一格。 */
function assertSurfaces(data: CombatSnapshot, activeIds: Set<number>) {
  if (data.surfaces === undefined) return;
  if (!Array.isArray(data.surfaces) || data.surfaces.length > MAX_SURFACE_CELLS) throw Error("地表数量非法");
  const cells = new Set<string>();
  for (const cell of data.surfaces) {
    if (!cell || typeof cell.kind !== "string" || !Object.hasOwn(SURFACE_PROFILES, cell.kind) ||
        !Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.z) ||
        Math.max(Math.abs(surfaceCenter(cell.x)), Math.abs(surfaceCenter(cell.z))) > data.arenaHalfSize ||
        !positiveId(cell.id) || cell.id >= data.nextProjectileId || activeIds.has(cell.id) ||
        typeof cell.spellId !== "string" || !cell.spellId || cell.spellId.length > 120 ||
        !positiveId(cell.volume) || cell.volume > MAX_SURFACE_VOLUME ||
        !Number.isFinite(cell.power) || cell.power < 1 || cell.power > MAX_SURFACE_POWER ||
        !Number.isFinite(cell.bornAt) || cell.bornAt < 0 || cell.bornAt > data.time ||
        !Number.isFinite(cell.expiresAt) || cell.expiresAt <= data.time ||
        Math.abs(cell.expiresAt - cell.bornAt - SURFACE_PROFILES[cell.kind].lifetime) > 1e-6) {
      throw Error("地表内容非法");
    }
    const key = surfaceKey(cell.x, cell.z);
    if (cells.has(key)) throw Error("地表格重复");
    cells.add(key);
  }
}


/**
 * 自检：id 分配器必须大于所有在用 id、坐标必须有限、id 不能重复。
 * 这三条一旦破了，恢复出来的世界会在下一步立刻出现「两个实体同 id」或「瞬移」。
 */
export function assertSelfConsistent(data: CombatSnapshot): void {
  if (!count(data.tick) || !Number.isFinite(data.time) || data.time < 0 || !positive(data.arenaHalfSize) ||
      !positiveId(data.nextEnemyId) || !positiveId(data.nextOrbId) || !positiveId(data.nextProjectileId)) {
    throw Error("战斗时钟、场地或分配器非法");
  }
  if (data.skills !== undefined) {
    for (const slot of ["E", "Q"] as const) {
      const ready = data.skills?.[slot]?.readyAt;
      if (ready === undefined || !Number.isFinite(ready) || ready < 0) throw Error("角色技能冷却非法");
    }
  }
  readBoss(data);
  assertQueue(data);
  assertActorsAndQueues(data);
  const stats=data.critical;
  if (stats!==undefined && (!stats || Array.isArray(stats) || !count(stats.incoming) || !count(stats.outgoing) ||
      !Number.isFinite(stats.peak) || stats.peak<0 || (stats.peak===0)!==(stats.outgoing===0))) {
    throw Error("暴击统计损坏");
  }
  for (const e of data.events) {
    if (e.type==="enemy-died" && (!positiveId(e.enemyId)||typeof e.definitionId!=="string"||
        !e.definitionId.trim()||e.definitionId.length>150))throw Error("击杀记录缺少有效的敌人标识");
    if (e.type==="cast" && e.drawnSlots!==undefined && (!Array.isArray(e.drawnSlots)||
        e.drawnSlots.length>1024||Array.from(e.drawnSlots).some(i=>!Number.isSafeInteger(i)||Math.abs(i)>1024))) throw Error("施法槽位回执非法");
    if (e.type==="enemy-aoe"&&e.listenerAt!==undefined&&!isFiniteVec(e.listenerAt)) throw Error("近险落点非法");
    if ("critical" in e && e.critical!==undefined && (!stats || typeof e.critical!=="boolean" ||
        !["projectile-hit","player-hit","enemy-telegraph","enemy-aoe","enemy-fired"].includes(e.type))) {
      throw Error("事件携带无效暴击标记");
    }
    if (e.type==="projectile-hit" && ((e.critical && !positive(e.damage)) ||
        (e.targetPosition!==undefined && !isFiniteVec(e.targetPosition)))) throw Error("暴击伤害或目标位置无效");
    if (e.type==="player-hit" && ((e.critical && !positive(e.damage)) ||
        (e.position!==undefined && !isFiniteVec(e.position)))) throw Error("角色暴击伤害或受击坐标非法");
  }
  const enemyIds = new Set<number>();
  for (const enemy of data.enemies) {
    if (!positiveId(enemy.id) || enemyIds.has(enemy.id)) throw new Error("敌人 id 重复：" + String(enemy.id));
    enemyIds.add(enemy.id);
    if (enemy.id >= data.nextEnemyId) {
      throw new Error("敌人 id " + String(enemy.id) + " 不小于下一个可用 id " + String(data.nextEnemyId));
    }
    if (!isFiniteVec(enemy.position)) throw new Error("敌人 " + String(enemy.id) + " 坐标非法");
    assertEnemy(enemy);
    if (enemy.critical!==undefined && (!stats || typeof enemy.critical!=="boolean" ||
        (enemy.critical && enemy.windupTimer<=0 && enemy.ai.lungeLeft<=0))) throw Error("敌人暴击锁定失效");
  }
  const projectileIds = new Set<number>();
  for (const projectile of data.projectiles) {
    if (!positiveId(projectile.id) || projectileIds.has(projectile.id)) throw new Error("投射物 id 重复：" + String(projectile.id));
    projectileIds.add(projectile.id);
    validateShot(projectile);
    if (projectile.critical!==undefined && (!stats || projectile.owner!=="enemy" ||
        typeof projectile.critical!=="boolean")) throw Error("敌方飞弹暴击标记无效");
    if (projectile.id >= data.nextProjectileId) {
      throw new Error(
        "投射物 id " + String(projectile.id) + " 不小于下一个可用 id " + String(data.nextProjectileId),
      );
    }
    if (!isFiniteVec(projectile.position)) throw new Error("投射物 " + String(projectile.id) + " 坐标非法");
  }
  // 持续场与地表允许共用已消散的母弹编号。
  assertSurfaces(data, projectileIds);
  assertFields(data, projectileIds);
  if (!isFiniteVec(data.player.position) || !isFiniteVec(data.player.velocity)) throw new Error("玩家坐标非法");
  if (!Number.isFinite(data.rng)) throw new Error("战斗 RNG 游标非法");
}
