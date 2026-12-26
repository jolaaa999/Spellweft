import { createWandState } from "@spellweft/spell-core";
import { describe, it } from "vitest";
import {
  applyUpgrade,
  createCombatState,
  drainEvents,
  stepCombat,
  type CombatEvent,
  type CombatState,
  type InputCommand,
} from "../src/index";
import {
  APPRENTICE_WAND,
  ARENA,
  SANDBOX_WAND,
  SPAWN_CONFIG,
  SPELLS,
  STARTING_SLOTS,
  UPGRADE_POOL,
} from "../../game-data/src/index";

/**
 * 节奏分析脚本（默认跳过，避免污染常规测试）。
 *
 * 跑法（PowerShell）：
 *   $env:SPELLWEFT_ANALYZE = "1"
 *   pnpm --filter @spellweft/combat-core test
 *
 * 它用固定种子的真实模拟跑完整局，记录分时段的怪物数、击杀、受伤来源、升级时间点等，
 * 输出 JSON 便于对照调整。**这里不修改任何游戏数值**，只观测。
 */

const ANALYZE = process.env.SPELLWEFT_ANALYZE === "1";

type Strategy = "stand" | "kite" | "jink";

interface Bucket {
  from: number;
  to: number;
  enemiesAvg: number;
  enemiesMax: number;
  kills: number;
  damageTaken: number;
  levelUps: number;
  samples: number;
}

function makeCombat(seed: number, override?: { wandId?: string; slots?: (string | null)[] }): CombatState {
  const wand = override?.wandId ? { ...SANDBOX_WAND } : { ...APPRENTICE_WAND };
  const slots: (string | null)[] = override?.slots ? [...override.slots] : [...STARTING_SLOTS];
  while (slots.length < wand.capacity) slots.push(null);
  return createCombatState({
    weapon: { catalog: SPELLS, wand, build: { wandId: wand.id, slots }, state: createWandState(wand) },
    arenaHalfSize: ARENA.halfSize,
    run: { durationSeconds: 300, seed, progressionEnabled: true },
    spawn: SPAWN_CONFIG,
    upgradePool: UPGRADE_POOL,
  });
}

/** 三种策略：站着不动 / 直线逃跑 / 逃跑 + 侧向抖动 + 躲弹丸 */
function command(state: CombatState, strategy: Strategy, elapsed: number): InputCommand {
  if (strategy === "stand") return { moveX: 0, moveZ: 0, dash: false };

  const player = state.player.position;
  let nearest: { x: number; z: number } | null = null;
  let nearestDistance = Infinity;
  for (const enemy of state.enemies) {
    const distance = Math.hypot(enemy.position.x - player.x, enemy.position.z - player.z);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = enemy.position;
    }
  }

  let nearestProjectile = Infinity;
  for (const projectile of state.projectiles) {
    if (projectile.owner !== "enemy") continue;
    const distance = Math.hypot(projectile.position.x - player.x, projectile.position.z - player.z);
    nearestProjectile = Math.min(nearestProjectile, distance);
  }

  if (!nearest) return { moveX: 0, moveZ: 0, dash: false };

  const awayX = player.x - nearest.x;
  const awayZ = player.z - nearest.z;
  const length = Math.hypot(awayX, awayZ) || 1;
  let moveX = (awayX / length) * (nearestDistance < 8 ? 1 : 0);
  let moveZ = (awayZ / length) * (nearestDistance < 8 ? 1 : 0);

  if (strategy === "jink") {
    // 侧向抖动：垂直于「远离方向」来回移动，模拟人类躲避弹道
    const jink = Math.sin(elapsed * 2.2);
    moveX += (-awayZ / length) * jink * 0.9;
    moveZ += (awayX / length) * jink * 0.9;
  }

  const edge = ARENA.halfSize - 3;
  if (Math.abs(player.x) > edge) moveX -= Math.sign(player.x);
  if (Math.abs(player.z) > edge) moveZ -= Math.sign(player.z);

  const dash = strategy === "jink" ? nearestDistance < 3.2 || nearestProjectile < 3 : nearestDistance < 3.2;
  return { moveX, moveZ, dash };
}

function bucketOf(buckets: Bucket[], elapsed: number): Bucket {
  const index = Math.min(buckets.length - 1, Math.floor(elapsed / 30));
  return buckets[index] as Bucket;
}

function analyze(seed: number, strategy: Strategy, override?: { wandId?: string; slots?: (string | null)[] }) {
  const state = makeCombat(seed, override);
  const buckets: Bucket[] = [];
  for (let i = 0; i < 10; i += 1) {
    buckets.push({ from: i * 30, to: (i + 1) * 30, enemiesAvg: 0, enemiesMax: 0, kills: 0, damageTaken: 0, levelUps: 0, samples: 0 });
  }

  const damageTakenLog: { t: number; amount: number; source: string; enemies: number }[] = [];
  const levelUps: { t: number; level: number }[] = [];
  let telegraphMelee = 0;
  let telegraphRanged = 0;
  let enemyShots = 0;
  let hitsProjectile = 0;
  let hitsMelee = 0;
  let kills = 0;
  let orbsPicked = 0;
  // 伤害构成：直击 vs 爆炸溅射，按法术归因（P0.1 起事件里带 spellId）
  let damageDirect = 0;
  let damageExplosion = 0;
  const damageBySpell: Record<string, number> = {};
  let casts = 0;
  let manaSpent = 0;
  let explosionEvents = 0;
  let explosionAffected = 0;
  let triggerActivations = 0;

  for (let step = 0; step < 60 * 300; step += 1) {
    const elapsed = state.run.elapsed;
    stepCombat(state, command(state, strategy, elapsed), 1 / 60);
    const events: CombatEvent[] = drainEvents(state);

    for (const event of events) {
      switch (event.type) {
        case "enemy-died": {
          kills += 1;
          bucketOf(buckets, elapsed).kills += 1;
          break;
        }
        case "enemy-telegraph": {
          if (event.kind === "ranged") telegraphRanged += 1;
          else telegraphMelee += 1;
          break;
        }
        case "enemy-fired": {
          enemyShots += 1;
          break;
        }
        case "player-hit": {
          if (event.sourceKind === "projectile") hitsProjectile += 1;
          else hitsMelee += 1;
          damageTakenLog.push({ t: +elapsed.toFixed(1), amount: event.damage, source: event.sourceKind, enemies: state.enemies.length });
          bucketOf(buckets, elapsed).damageTaken += event.damage;
          break;
        }
        case "xp-picked": {
          orbsPicked += 1;
          break;
        }
        case "cast": {
          casts += 1;
          manaSpent += event.manaCost;
          break;
        }
        case "projectile-hit": {
          if (event.source === "explosion") damageExplosion += event.damage;
          else damageDirect += event.damage;
          damageBySpell[event.spellId] = (damageBySpell[event.spellId] ?? 0) + event.damage;
          break;
        }
        case "explosion": {
          explosionEvents += 1;
          explosionAffected += event.affected;
          break;
        }
        case "trigger-activated": {
          triggerActivations += 1;
          break;
        }
        case "level-up": {
          levelUps.push({ t: +elapsed.toFixed(1), level: event.level });
          bucketOf(buckets, elapsed).levelUps += 1;
          break;
        }
        default:
          break;
      }
    }

    const bucket = bucketOf(buckets, state.run.elapsed);
    bucket.enemiesAvg += state.enemies.length;
    bucket.samples += 1;
    bucket.enemiesMax = Math.max(bucket.enemiesMax, state.enemies.length);

    if (state.run.phase === "levelup") {
      const offer = state.run.offer ?? [];
      // 只用「先拿法术、其次扩容」的朴素策略，避免用策略差异掩盖难度问题
      const capacity = offer.find((item) => item.effect.kind === "wand-capacity");
      const pick = state.run.inventory.length > 0 && capacity ? capacity : offer.find((item) => item.effect.kind === "grant-spell") ?? offer[0];
      if (pick) applyUpgrade(state, pick.id);
    }

    if (state.run.phase !== "playing" && state.run.phase !== "levelup") break;
  }

  const survived = +state.run.elapsed.toFixed(1);
  return {
    strategy,
    seed,
    phase: state.run.phase,
    survived,
    kills,
    killsPerMin: +((kills / Math.max(1, survived)) * 60).toFixed(1),
    level: state.run.level,
    finalHp: Math.max(0, Math.round(state.player.hp)),
    orbsPicked,
    levelUps,
    damageTakenLog,
    telegraphs: { melee: telegraphMelee, ranged: telegraphRanged },
    enemyShots,
    hits: { projectile: hitsProjectile, melee: hitsMelee },
    buckets: buckets.map((bucket) => ({
      window: String(bucket.from) + "-" + String(bucket.to) + "s",
      enemiesAvg: +(bucket.enemiesAvg / Math.max(1, bucket.samples)).toFixed(2),
      enemiesMax: bucket.enemiesMax,
      kills: bucket.kills,
      damage: bucket.damageTaken,
      levelUps: bucket.levelUps,
    })),
    wand: state.weapon.build.slots.filter((slot) => slot !== null).length,
    casts,
    manaSpent: +manaSpent.toFixed(0),
    manaPerSec: +(manaSpent / Math.max(1, survived)).toFixed(1),
    damage: {
      direct: +damageDirect.toFixed(0),
      explosion: +damageExplosion.toFixed(0),
      total: +(damageDirect + damageExplosion).toFixed(0),
      explosionShare: damageDirect + damageExplosion > 0
        ? +((damageExplosion / (damageDirect + damageExplosion)) * 100).toFixed(1)
        : 0,
      dps: +((damageDirect + damageExplosion) / Math.max(1, survived)).toFixed(1),
      bySpell: Object.fromEntries(
        Object.entries(damageBySpell)
          .sort((a, b) => b[1] - a[1])
          .map(([id, amount]) => [id.replace("spell.", ""), +amount.toFixed(0)]),
      ),
    },
    explosions: { events: explosionEvents, avgAffected: explosionEvents > 0 ? +(explosionAffected / explosionEvents).toFixed(2) : 0 },
    triggerActivations,
  };
}

describe.runIf(ANALYZE)("节奏分析", () => {
  it("三种策略 × 三个种子的完整数据", () => {
    const strategies: Strategy[] = ["stand", "kite", "jink"];
    const summary: unknown[] = [];
    for (const strategy of strategies) {
      for (const seed of [1, 2, 3]) {
        const result = analyze(seed, strategy);
        summary.push({
          strategy: result.strategy,
          seed: result.seed,
          phase: result.phase,
          survived: result.survived,
          kills: result.kills,
          killsPerMin: result.killsPerMin,
          level: result.level,
          finalHp: result.finalHp,
          orbsPicked: result.orbsPicked,
          telegraphs: result.telegraphs,
          enemyShots: result.enemyShots,
          hits: result.hits,
          levelUpTimes: result.levelUps.map((item) => item.t + "@L" + String(item.level)),
          casts: result.casts,
          manaSpent: result.manaSpent,
          manaPerSec: result.manaPerSec,
          damageDealt: result.damage,
          explosions: result.explosions,
          triggerActivations: result.triggerActivations,
          buckets: result.buckets,
        });
        // eslint-disable-next-line no-console
        console.log("ANALYSIS " + JSON.stringify(summary[summary.length - 1]));
      }
    }
  });

  /**
   * 火球构筑对照：起始法杖没有火球，光跑默认构筑看不到爆炸的影响。
   * 这里换一根法力更大的验收法杖，把火球塞进构筑，只看「爆炸带来了什么」。
   * 仍然只观测，不动任何数值。
   */
  it("火球构筑：爆炸伤害占比与生存时间对照", () => {
    const slots: (string | null)[] = ["spell.spark_bolt", "spell.spitter", "spell.fireball", "spell.homing", null];
    for (const strategy of ["stand", "kite", "jink"] as Strategy[]) {
      for (const seed of [1, 2, 3]) {
        const result = analyze(seed, strategy, { wandId: SANDBOX_WAND.id, slots });
        // eslint-disable-next-line no-console
        console.log(
          "ANALYSIS_FIREBALL " +
            JSON.stringify({
              strategy: result.strategy,
              seed: result.seed,
              phase: result.phase,
              survived: result.survived,
              kills: result.kills,
              killsPerMin: result.killsPerMin,
              level: result.level,
              finalHp: result.finalHp,
              casts: result.casts,
              manaPerSec: result.manaPerSec,
              damageDealt: result.damage,
              explosions: result.explosions,
              triggerActivations: result.triggerActivations,
            }),
        );
      }
    }
  });
});
