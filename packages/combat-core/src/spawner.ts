import { nextRandom, randomRange, weightedIndex } from "./random";
import { terrainFootprint } from "./terrain";
import { vec3, vec3Distance } from "./math";
import { createEnemy } from "./factory";
import { currentStage } from "./run";
import type { CombatState, SpawnConfig, SpawnStage } from "./types";

/**
 * Boss 生成。
 *
 * 与普通刷怪完全分开：Boss 不吃「场上人数上限/补员间隔/阶段目标」这套规则，
 * 否则玩家杀得越快 Boss 越晚出现（或者干脆被 target 卡住永远不刷）。
 * 全局限一次，并且只由局内经过时间触发——不由帧率、不由玩家位置。
 */
function spawnBossIfDue(state: CombatState, config: SpawnConfig): void {
  const boss = config.boss;
  if (!boss || state.boss.spawned || state.boss.defeated) return;
  if (state.run.elapsed < boss.atSeconds) return;

  // 有实际地形时，只扣除脚下的占地。按整张地图打折会在外圈留下超过刷怪半径的空白带。
  const footprint = terrainFootprint(boss.definition.radius);
  const halfSize = state.terrain?.spawnFloor ? state.arenaHalfSize - footprint : state.arenaHalfSize * 0.9;
  let position = vec3(state.player.position.x, 0, state.player.position.z - boss.minDistance);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const angle = randomRange(state.run, 0, Math.PI * 2);
    const radius = randomRange(state.run, boss.minDistance, boss.minDistance + 6);
    const x = state.player.position.x + Math.cos(angle) * radius;
    const z = state.player.position.z + Math.sin(angle) * radius;
    if (Math.abs(x) > halfSize || Math.abs(z) > halfSize) continue;
    if (state.terrain && state.terrain.solidityAt(x, z) !== "empty") continue;
    position = vec3(x, 0, z);
    break;
  }

  if (state.terrain?.spawnFloor) {
    const site = state.terrain.spawnFloor({
      origin: state.player.position, desired: position, footprint,
      minDistance: boss.minDistance, maxDistance: boss.minDistance + 6, boundary: halfSize, occupied: state.enemies,
    });
    if (!site) return;
    position = vec3(site.x, 0, site.z);
  }
  const enemy = createEnemy(state.nextEnemyId++, boss.definition, position);
  state.enemies.push(enemy);
  state.boss.spawned = true;
  state.boss.enemyId = enemy.id;
  state.boss.phase = 1;
  state.events.push({
    type: "boss-spawned",
    enemyId: enemy.id,
    name: enemy.name,
    position: { ...enemy.position },
    phase: 1,
  });
}

/** 默认的难度曲线：靠数量与远程占比制造压力，不靠堆血量 */
export const DEFAULT_SPAWN_STAGES: SpawnStage[] = [
  // 开局就让「怪群」在场：目标是贴住 3 只，而不是开局长时间只有 1 只可打
  { from: 0, target: 3, interval: 1.3, rangedRatio: 0, batch: 1 },
  { from: 60, target: 5, interval: 1.1, rangedRatio: 0.2, batch: 1 },
  { from: 150, target: 7, interval: 0.9, rangedRatio: 0.3, batch: 2 },
  // 最后一分钟是压力峰值：数量与远程占比同时拉高
  { from: 240, target: 9, interval: 0.8, rangedRatio: 0.4, batch: 2 },
];

export function isStageActive(stage: SpawnStage, elapsed: number): boolean {
  return elapsed >= stage.from;
}

/**
 * 找一个安全、可达的生成点：
 * 1. 与玩家的距离必须不小于 minDistance（不给玩家「贴脸生成」的突然死亡）
 * 2. 必须在场地内
 * 3. 采样若干次，候选里随机挑一个，避免固定点位被玩家背熟
 */
export function findSpawnPosition(state: CombatState, config: SpawnConfig): ReturnType<typeof vec3> {
  const halfSize = state.terrain?.spawnFloor ? state.arenaHalfSize : state.arenaHalfSize * 0.92;
  const samples: { x: number; z: number }[] = [];
  let farthest = { x: 0, z: 0 };
  let farthestDistance = -Infinity;
  // 有上界时按「玩家周围的环形区域」采样：世界放大到几百单位后，
  // 在全场均匀采样会让敌人出现在视野之外，玩家永远打不到也看不到。
  const ringMax = config.maxDistance ?? null;

  for (let attempt = 0; attempt < 14; attempt += 1) {
    let x: number;
    let z: number;
    if (ringMax !== null) {
      const angle = randomRange(state.run, 0, Math.PI * 2);
      const radius = randomRange(state.run, config.minDistance, Math.max(config.minDistance, ringMax));
      x = state.player.position.x + Math.cos(angle) * radius;
      z = state.player.position.z + Math.sin(angle) * radius;
    } else {
      x = randomRange(state.run, -halfSize, halfSize);
      z = randomRange(state.run, -halfSize, halfSize);
    }
    // 场地边界仍然有效（环形采样可能越过边界）
    if (Math.abs(x) > halfSize || Math.abs(z) > halfSize) continue;
    const distance = Math.hypot(x - state.player.position.x, z - state.player.position.z);
    if (distance > farthestDistance) {
      farthestDistance = distance;
      farthest = { x, z };
    }
    if (distance < config.minDistance) continue;
    // 不许刷在实心地形里，也不许刷在未加载区块里（那里是什么都还不知道）
    if (state.terrain && state.terrain.solidityAt(x, z) !== "empty") continue;
    samples.push({ x, z });
  }

  const chosen = samples.length > 0 ? samples[Math.floor(nextRandom(state.run) * samples.length)] ?? farthest : farthest;
  return vec3(chosen.x, 0, chosen.z);
}

/**
 * 抽一只要刷的敌人。
 *
 * 有名册就按权重抽（史莱姆多、弓手少、法师最稀有），
 * 没有名册就沿用 P0 的「远程占比」二元抽——旧配置/单测行为不变。
 */
function pickDefinition(state: CombatState, config: SpawnConfig, stage: SpawnStage) {
  const roster = config.roster;
  if (roster && roster.length > 0) {
    const index = weightedIndex(
      state.run,
      roster.map((entry) => entry.weight),
    );
    const picked = roster[index] ?? roster[0];
    if (picked) return picked.definition;
  }
  const useRanged = nextRandom(state.run) < stage.rangedRatio;
  return useRanged ? config.ranged : config.melee;
}

/**
 * 按时间阶段补充敌人。
 * 只在「场上数量低于目标」时才补，且受硬上限约束，避免无限堆积。
 */
export function updateSpawner(state: CombatState, dt: number): void {
  const config = state.spawn;
  if (!config) return;

  // Boss 先判定：它不受下面「场上人数 / 补员间隔」的节流影响
  spawnBossIfDue(state, config);

  const stage = currentStage(config.stages, state.run.elapsed);
  const alive = state.enemies.length;
  if (alive >= config.maxAlive) return;
  // 已经达标就不再倒数计时：一旦有人倒下，下一帧立刻开始补员，手感更「跟得上」
  if (alive >= stage.target) return;

  state.run.spawnTimer -= dt;
  if (state.run.spawnTimer > 0) return;

  // 缺口越大补得越快：连续补员让场上人数贴住阶段目标，
  // 否则在玩家 DPS 高于补员速度时，场面会退化成「每次只冒一只、立刻被秒」。
  const deficit = stage.target - alive;
  const burst = deficit >= 3;
  const count = Math.min(stage.batch + (burst ? 1 : 0), deficit, config.maxAlive - alive);
  for (let index = 0; index < count; index += 1) {
    const definition = pickDefinition(state, config, stage);
    const position = findSpawnPosition(state, config);
    // 极端情况下生成点可能离玩家太近，直接换一个最远的候选点
    const finalPosition = vec3Distance(position, state.player.position) >= config.minDistance ? position : findSpawnPosition(state, config);
    const floor = state.terrain?.spawnFloor;
    const footprint = terrainFootprint(definition.radius);
    const site = floor ? floor({
      origin: state.player.position, desired: finalPosition, footprint,
      minDistance: config.minDistance, maxDistance: config.maxDistance, boundary: state.arenaHalfSize - footprint, occupied: state.enemies,
    }) : finalPosition;
    if (!site) continue;
    const enemy = createEnemy(state.nextEnemyId++, definition, vec3(site.x, 0, site.z));
    state.enemies.push(enemy);
  }

  state.run.spawnTimer = burst ? stage.interval * 0.5 : stage.interval;
}
