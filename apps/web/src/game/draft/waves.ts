import { SPAWN_CONFIG } from "@spellweft/game-data";
import type { EnemyDefinition, SpawnConfig, SpawnStage } from "@spellweft/combat-core";
import { rosterForBiome, stagesForBiome } from "../biomeContent";

/** 短推进、收束、第二次冲锋。降档只暂缓补员，绝不移除场上敌人。 */
const waves: SpawnStage[] = [
  { from:   0, target:  6, interval: 1.25, rangedRatio: .10, batch: 2 },
  { from:  15, target:  9, interval: 1.06, rangedRatio: .12, batch: 2 },
  { from:  36, target:  5, interval: 1.35, rangedRatio: .12, batch: 1 },
  { from:  44, target: 12, interval: 1.05, rangedRatio: .16, batch: 3 },
  { from:  68, target: 15, interval:  .95, rangedRatio: .18, batch: 3 },
  { from:  84, target:  7, interval: 1.30, rangedRatio: .16, batch: 2 },
  { from:  94, target: 17, interval:  .90, rangedRatio: .20, batch: 3 },
  { from: 119, target: 20, interval:  .82, rangedRatio: .22, batch: 4 },
  { from: 140, target:  6, interval: 1.40, rangedRatio: .10, batch: 1 },
  { from: 150, target:  7, interval: 1.36, rangedRatio: .12, batch: 1 },
  { from: 210, target: 10, interval: 1.15, rangedRatio: .16, batch: 2 },
];

function skirmisher(base: EnemyDefinition) {
  // 只为随机补员配置轻型个体。探索守卫、精英和最终首领保留各自模板。
  if (base.isBoss || base.id.endsWith(".elite")) return base;
  const hit = (damage: number) => Math.max(1, Math.round(damage * .78));
  return {
    ...base,
    maxHp: Math.max(1, Math.round(base.maxHp * .53)),
    xp: Math.max(1, Math.round((base.xp ?? 10) * .62)),
    attackDamage: hit(base.attackDamage),
    ...(base.projectile && { projectile: { ...base.projectile, damage: hit(base.projectile.damage) } }),
    ...(base.attacks && { attacks: base.attacks.map(a => ({
      ...a, damage: hit(a.damage),
      ...(a.projectile && { projectile: { ...a.projectile, damage: hit(a.projectile.damage) } }),
    })) }),
  };
}
/** 只在清场足够快时加密两段怪潮。开局、喘息段和守卫仍按原节奏进行。 */
export type Pressure = 0 | 1 | 2;
export function wavePressure(elapsed:number, kills:number, tier:number):Pressure {
  if (elapsed<44 || elapsed>=140 || tier<2 || kills<100 || (elapsed>=84 && elapsed<94)) return 0;
  return elapsed>=94 && kills>=310 && tier>=3 ? 2 : 1;
}

export function localWaves(biomeId: string | null, pressure:Pressure=0) {
  const native = rosterForBiome(biomeId) ?? SPAWN_CONFIG.roster;
  return {
    maxAlive: pressure===2 ? 30 : pressure===1 ? 26 : 23,
    maxDistance: pressure ? 14 : 15.5,
    stages: stagesForBiome(waves, biomeId).map(stage=>{
      if (!pressure || stage.from<44 || stage.from===84 || stage.from>=140) return stage;
      const high=stage.from>=94;
      return {
        ...stage, target:stage.target+(high ? 3*pressure+2 : 3),
        batch:stage.batch+(high ? pressure+1 : 1),
        interval:stage.interval*(high ? 1-.115*pressure : .925),
      };
    }),
    roster: native?.map(entry => ({ ...entry, definition: skirmisher(entry.definition) })),
  };
}
export function adventureSpawn(): SpawnConfig {
  return { ...SPAWN_CONFIG, ...localWaves("forest"), minDistance:8.5 };
}
