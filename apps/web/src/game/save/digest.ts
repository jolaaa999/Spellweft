import type { CombatState } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { digestOf, stableStringify } from "./codec.ts";
import { savedRests } from "../draft/resonance/beat";
import { captureWards } from "../expedition/wards/director";
import { captureExpedition } from "../expedition/progress";
import { captureGifts } from "../draft/adventure";
import { terrainDigest } from "./worldDigest.ts";
import type { SaveTarget } from "./types.ts";

/**
 * 权威状态摘要。
 *
 * 用途：Integration-0.4A 的「固定 Tick 对照」（场景 E）。
 * 只看玩家坐标是完全不够的判定 —— 恢复错怪物 hp、错法术牌堆、错 RNG 游标、错地形破坏，
 * 玩家坐标都可能一模一样。所以这里把**当前实际启用的全部权威模拟状态**都摆进来：
 * 战斗（玩家/敌人/投射物/经验球/待激活触发/id 分配器/RNG/刷怪计时）
 * + 法杖（槽位/牌堆/游标/洗牌次数/法力/施法计时/剩余次数）
 * + 世界（已烘焙区块地形摘要）+ 地点进度（发现/清理/奖励去重）。
 * 两边算出的摘要必须逐字节相同，任何差异都能定位到具体分区。
 */
export interface SimulationDigestSection {
  name: string;
  hash: string;
}

export interface SimulationDigestResult {
  /** 全量摘要：只有全部一致才有意义 */
  hash: string;
  /** 分区摘要：出问题时直接指向哪一块没恢复对 */
  sections: SimulationDigestSection[];
  tick: number;
  counts: { enemies: number; projectiles: number; pickups: number; chunks: number };
}

function combatSection(combat: CombatState) {
  return {
    time: combat.time,
    tick: combat.run.tick,
    combatTick: combat.tick,
    ...(combat.critical && {critical:combat.critical,wards:captureWards(combat)}),
    boss: combat.boss,
    skills: combat.skills ?? null,
    phase: combat.run.phase,
    player: combat.player,
    enemies: combat.enemies.map((enemy) => ({
      id: enemy.id,
      definitionId: enemy.definitionId,
      ...(enemy.critical && {critical:true}),
      position: enemy.position,
      velocity: enemy.velocity,
      hp: enemy.hp,
      attackTimer: enemy.attackTimer,
      windupTimer: enemy.windupTimer,
      ai: enemy.ai,
      status: enemy.status ?? null,
      alive: enemy.alive,
    })),
    projectiles: combat.projectiles.map((projectile) => ({
      id: projectile.id,
      spellId: projectile.spellId,
      ...(projectile.critical && {critical:true}),
      owner: projectile.owner,
      position: projectile.position,
      velocity: projectile.velocity,
      damage: projectile.damage,
      age: projectile.age,
      lifetime: projectile.lifetime,
      triggered: projectile.triggered,
      weave: projectile.weave ?? null,
      restingYaw: projectile.restingYaw ?? null,
      struckEnemyIds: projectile.struckEnemyIds ?? [],
      payload: projectile.payload,
      alive: projectile.alive,
    })),
    fields: combat.fields,
    // Map 直接传给稳定序列化会丢掉内容。顺序决定流动和满额淘汰，不能排序。
    surfaces: Array.from(combat.surfaces.values()),
    pickups: combat.pickups.map((orb) => ({ id: orb.id, position: orb.position, value: orb.value, age: orb.age })),
    pendingTriggers: combat.pendingTriggers,
    nextIds: {
      projectile: combat.nextProjectileId,
      enemy: combat.nextEnemyId,
      orb: combat.nextOrbId,
    },
    rng: combat.run.rng,
    spawnTimer: combat.run.spawnTimer,
    explosionsDropped: combat.explosionsDropped,
    arenaHalfSize: combat.arenaHalfSize,
  };
}

function runSection(target: SaveTarget) {
  const run = target.combat.run;
  const journey = captureExpedition(target.combat);
  const gifts = captureGifts(target.combat);
  const wandRests=savedRests(target.combat);
  return {
    phase: run.phase,
    controlMode: target.controlMode,
    kit: target.readKit?.() ?? null,
    durationSeconds: run.durationSeconds,
    seed: run.seed,
    elapsed: run.elapsed,
    kills: run.kills,
    level: run.level,
    xp: run.xp,
    xpToNext: run.xpToNext,
    pendingLevelUps: run.pendingLevelUps,
    offer: run.offer ? run.offer.map((upgrade) => upgrade.id) : null,
    inventory: run.inventory,
    takenUpgrades: run.takenUpgrades,
    ...(journey && { expedition:journey }),
    ...(gifts && { gifts }),
    ...(wandRests && { wandRests }),
  };
}

function wandSection(combat: CombatState) {
  const weapon = combat.weapon;
  const deck = weapon.state.deck;
  return {
    wandId: weapon.wand.id,
    capacity: weapon.wand.capacity,
    shuffle: weapon.wand.shuffle,
    alwaysCast: weapon.wand.alwaysCast ?? null,
    slots: weapon.build.slots,
    mana: weapon.state.mana,
    deckCursor: weapon.state.deckCursor,
    nextCastAt: weapon.state.nextCastAt,
    rechargeUntil: weapon.state.rechargeUntil,
    castCount: weapon.state.castCount,
    deck: deck
      ? {
          drawPile: deck.drawPile,
          drawIndex: deck.drawIndex,
          discard: deck.discard,
          slotCount: deck.slotCount,
          shuffleCount: deck.shuffleCount,
          rngSeed: deck.rngSeed,
        }
      : null,
    uses: weapon.state.uses ?? null,
  };
}

function locationsSection(target: SaveTarget) {
  return {
    progress: target.locationProgress.snapshot(),
    exploration: target.explore?.snapshot(target.combat.enemies) ?? null,
  };
}

/** 采集分区摘要；GameApp 与浏览器验收都直接用这一份 */
export function collectSimulationDigest(target: SaveTarget): SimulationDigestResult {
  const combat = target.combat;
  const sections: SimulationDigestSection[] = [
    { name: "combat", hash: digestOf(combatSection(combat)) },
    { name: "run", hash: digestOf(runSection(target)) },
    { name: "wand", hash: digestOf(wandSection(combat)) },
    { name: "terrain", hash: terrainDigest(target.world) },
    { name: "locations", hash: digestOf(locationsSection(target)) },
  ];
  return {
    hash: digestOf(sections.map((section) => section.name + ":" + section.hash)),
    sections,
    tick: combat.run.tick,
    counts: {
      enemies: combat.enemies.length,
      projectiles: combat.projectiles.length,
      pickups: combat.pickups.length,
      chunks: target.world.bakedChunks().length,
    },
  };
}

/** 人类可读的全量状态转储（对照失败时用来定位第一处差异） */
export function dumpSimulationState(target: SaveTarget): string {
  return stableStringify({
    combat: combatSection(target.combat),
    run: runSection(target),
    wand: wandSection(target.combat),
    locations: locationsSection(target),
    terrain: terrainDigest(target.world),
  });
}

/** 只取地形摘要（恢复后要核对地形是否逐块一致时用） */
export function currentTerrainDigest(world: WorldRuntime): string {
  return terrainDigest(world);
}
