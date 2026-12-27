import {
  resolveAiParams, resolveAttacks, type CombatEvent, type EnemyAiParams, type EnemyAttackSpec,
  type EnemyDefinition, type EnemyProjectileSpec, type EnemyState, type SpawnConfig, type Vec3,
} from "@spellweft/combat-core";
import { REWARD_BY_ID } from "../../draft/gifts";
import type { CombatSnapshot } from "./combatEntities";

const attacks = new Set(["melee", "shoot", "rush", "bolt", "aoe", "barrage", "charge"]);
const shapes = new Set(["circle", "line", "fan", "ring"]);
const states = new Set(["idle", "patrol", "chase", "reposition", "windup", "attack", "recovery", "hurt", "dead"]);
const archetypes = new Set(["melee", "ranged", "slime", "archer", "mage", "guardian"]);
const finite = Number.isFinite;
const positive = (n: number) => finite(n) && n > 0;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const label = (s: string) => typeof s === "string" && s.length > 0;

export function isFiniteVec(vec: Vec3): boolean {
  return !!vec && finite(vec.x) && finite(vec.y) && finite(vec.z);
}

function assertProjectile(shot: EnemyProjectileSpec) {
  if (!shot || !positive(shot.radius) || !positive(shot.lifetime) || !finite(shot.damage) ||
      shot.damage < 0 || !finite(shot.speed) || shot.speed < 0) throw Error("敌人发射参数非法");
}

function assertParams(params: EnemyAiParams) {
  if (!params || !archetypes.has(params.archetype) || typeof params.patrol !== "boolean" ||
      ![params.aggroRange, params.leashRange, params.patrolRadius, params.preferredRange, params.retreatRange,
        params.strafe, params.thinkInterval, params.hurtStagger, params.knockbackResist, params.enrageAt,
        params.enrageCooldownScale, params.separation].every(finite)) throw Error("敌人行为参数非法");
}

function assertAttacks(specs: EnemyAttackSpec[]) {
  if (!Array.isArray(specs)) throw Error("攻击表缺失");
  for (const spec of specs) {
    if (!spec || !label(spec.id) || !attacks.has(spec.kind) || !shapes.has(spec.shape) ||
        ![spec.damage, spec.windup, spec.cooldown, spec.minRange, spec.maxRange, spec.radius, spec.telegraphRadius].every(finite) ||
        spec.minRange > spec.maxRange || spec.damage < 0 || spec.windup < 0 || spec.cooldown < 0 || spec.radius < 0 ||
        // 散射会按 count 直接循环分配投射物。为存档留出远大于当前弹幕的余量。
        spec.count !== undefined && (!count(spec.count) || spec.count > 256)) throw Error("攻击表条目非法");
    for (const v of [spec.spread, spec.dashSpeed, spec.dashDuration, spec.recovery, spec.whiffRange,
      spec.minPhase, spec.followUpMinPhase]) {
      if (v !== undefined && !finite(v)) throw Error("攻击时序非法");
    }
    if (spec.projectile !== undefined) assertProjectile(spec.projectile);
  }
}

function assertBody(actor: EnemyDefinition | EnemyState) {
  if (!actor || !label(actor.name) || !positive(actor.maxHp) || !positive(actor.radius) ||
      ![actor.speed, actor.attackDamage, actor.attackRange, actor.attackCooldown].every(finite) || actor.attackDamage < 0 ||
      (actor.xp !== undefined && !finite(actor.xp)) ||
      (actor.behavior !== undefined && actor.behavior !== "melee" && actor.behavior !== "ranged") ||
      (actor.isBoss !== undefined && typeof actor.isBoss !== "boolean")) throw Error("敌人属性非法");
  if (actor.projectile != null) assertProjectile(actor.projectile);
}

export function assertEnemy(e: EnemyState) {
  assertBody(e);
  assertParams(e.params);
  assertAttacks(e.attacks);
  if (!label(e.definitionId) || typeof e.alive !== "boolean" || !isFiniteVec(e.velocity) ||
      ![e.hp, e.attackTimer, e.windupTimer, e.windupDuration, e.preferredRange, e.xp,
        e.knockbackX, e.knockbackZ, e.knockbackLeft].every(finite)) throw Error("敌人运动或生命状态非法");
  const ai = e.ai;
  if (!ai || !states.has(ai.behavior) || typeof ai.aggro !== "boolean" ||
      !Array.isArray(ai.cooldowns) || ai.cooldowns.length !== e.attacks.length ||
      (ai.attackKind !== null && !attacks.has(ai.attackKind)) ||
      (ai.attackSpecId !== null && !label(ai.attackSpecId)) ||
      ![ai.phase, ai.stateTime, ai.recoveryLeft, ai.hurtLeft, ai.aimX, ai.aimZ, ai.targetX, ai.targetZ,
        ai.lungeLeft, ai.lungeSpeed, ai.navX, ai.navZ, ai.navLeft, ai.navSign, ai.wanderX, ai.wanderZ,
        ai.thinkLeft, ai.comboStep].every(finite)) throw Error("敌人决策快照非法");
  for (const n of ai.cooldowns) if (!finite(n) || n < 0) throw Error("攻击冷却非法");
  const status = e.status;
  if (status !== undefined && (!status || ![status.wetSeconds, status.burnSeconds,
    status.burnDps, status.reactionCooldown].every(finite))) throw Error("元素状态非法");
}

function assertDefinition(def: EnemyDefinition) {
  assertBody(def);
  if (!label(def.id) || (def.attacks !== undefined && !Array.isArray(def.attacks))) throw Error("敌人定义非法");
  // 按线上生成路径解析旧档中缺省的 AI 与攻击表，避免另造默认值。
  assertParams(resolveAiParams(def));
  assertAttacks(resolveAttacks(def));
}

function assertSpawn(config: SpawnConfig | null) {
  if (config === null) return;
  if (!config || !Array.isArray(config.stages) || !config.stages.length || !finite(config.minDistance) ||
      config.maxDistance !== undefined && !finite(config.maxDistance) ||
      !count(config.maxAlive) || config.maxAlive > 4096) throw Error("刷怪配置非法");
  for (const stage of config.stages) {
    if (!stage || !count(stage.target) || !count(stage.batch) || !finite(stage.from) ||
        !finite(stage.rangedRatio) || !positive(stage.interval)) throw Error("刷怪阶段非法");
  }
  assertDefinition(config.melee);
  assertDefinition(config.ranged);
  if (config.roster !== undefined) {
    if (!Array.isArray(config.roster)) throw Error("刷怪名册非法");
    for (const slot of config.roster) {
      if (!slot || !finite(slot.weight) || slot.weight < 0) throw Error("刷怪权重非法");
      assertDefinition(slot.definition);
    }
  }
  if (config.boss !== undefined) {
    if (!config.boss || !finite(config.boss.atSeconds) || !finite(config.boss.minDistance)) throw Error("守卫出场时序非法");
    assertDefinition(config.boss.definition);
  }
}

const positional = new Set<CombatEvent["type"]>([
  "surface-reaction", "element-reaction", "cast", "projectile-hit", "weave-beam", "explosion", "terrain-hit",
  "terrain-explosion", "trigger-activated", "enemy-died", "enemy-telegraph", "enemy-fired", "enemy-attack-missed",
  "player-dash", "enemy-aoe", "boss-spawned", "boss-phase", "boss-defeated", "xp-picked",
]);
function assertEvent(event: CombatEvent) {
  if (!event) throw Error("战斗事件缺失");
  switch (event.type) {
    case "player-died": return;
    case "player-hit": if (finite(event.damage)) return; break;
    case "upgrade-applied": if (label(event.upgradeId)) return; break;
    case "level-up": if (count(event.level)) return; break;
    case "victory": if (finite(event.elapsed) && count(event.kills) && count(event.level)) return; break;
    default:
      if (!positional.has(event.type) || !isFiniteVec(event.position)) break;
      if (event.type === "weave-beam" && !isFiniteVec(event.from)) break;
      if (event.type === "element-reaction" && !Array.isArray(event.enemyIds)) break;
      if (event.type === "cast" && !count(event.projectileCount)) break;
      if (event.type === "xp-picked" && (!finite(event.amount) || event.amount < 0)) break;
      if ("radius" in event && !finite(event.radius)) break;
      return;
  }
  throw Error("战斗事件损坏");
}

export function assertActorsAndQueues(data: CombatSnapshot) {
  const p = data.player;
  if (!p || !positive(p.maxHp) || !positive(p.radius) || typeof p.alive !== "boolean" ||
      p.hp < 0 || p.hp > p.maxHp || p.alive !== (p.hp > 0) ||
      ![p.hp, p.yaw, p.dashTimer, p.dashCooldown, p.invulnerableTimer].every(finite)) throw Error("玩家生命或移动状态非法");
  if (!finite(data.spawnTimer) || !count(data.explosionsDropped) || !count(data.maxExplosionsPerStep)) {
    throw Error("刷怪时钟或爆炸预算非法");
  }
  assertSpawn(data.spawn);
  if (!Array.isArray(data.upgradePool) || !Array.isArray(data.events) || !Array.isArray(data.pickups)) {
    throw Error("战斗队列缺失");
  }
  for (const id of data.upgradePool) if (!REWARD_BY_ID.has(id)) throw Error("存档里的升级 " + id + " 在当前内容表里不存在");
  for (const event of data.events) assertEvent(event);
  const used = new Set<number>();
  for (const orb of data.pickups) {
    if (!orb || !count(orb.id) || !orb.id || orb.id >= data.nextOrbId || used.has(orb.id) || !isFiniteVec(orb.position) ||
        (orb.vx !== undefined && (!finite(orb.vx) || Math.abs(orb.vx) > 81)) ||
        (orb.vz !== undefined && (!finite(orb.vz) || Math.abs(orb.vz) > 81)) ||
        (orb.magnet !== undefined && typeof orb.magnet !== "boolean") ||
        typeof orb.alive !== "boolean" || !finite(orb.value) || orb.value < 0 || !finite(orb.age) || orb.age < 0) throw Error("经验球快照非法");
    used.add(orb.id);
  }
}
