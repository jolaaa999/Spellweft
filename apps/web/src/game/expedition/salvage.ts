import type { HarvestGrant } from "@spellweft/world-runtime";
import type { ResourceId } from "@spellweft/progression-core";

/**
 * 一站内的普通敌群掉的是矿屑。累计遇到门槛才交给探索账。
 * 不影响从地形、踏盘、猎印、宝箱与首领得到的完整材料。
 * 同一份记录跨检查点保存，回头清怪或切区不会重置。
 */
const LIMITS = {
  ore: [1, 4, 11, 22, 38, 60, 90, 132, 186, 260, 360, 490, 660],
  "mana-crystal": [1, 9, 24, 48, 84, 135, 220, 360, 580],
  "special-crystal": [12, 56],
} as const satisfies Partial<Record<ResourceId, readonly number[]>>;
type Material = keyof typeof LIMITS;
export type Salvage = Record<Material, number>;
const materials = Object.keys(LIMITS) as Material[];

export function newSalvage(): Salvage {
  return { ore: 0, "mana-crystal": 0, "special-crystal": 0 };
}

export function readSalvage(input: unknown): Salvage {
  const out = newSalvage();
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("采集记录缺失");
  for (const key of materials) {
    const n = (input as Salvage)[key];
    if (!Number.isInteger(n) || n < 0 || n > LIMITS[key].at(-1)!) throw Error("采集进度超出本域上限");
    out[key] = n;
  }
  return out;
}

const ordinaryEnemies = new Set(["enemy.slime", "enemy.chaser", "enemy.archer", "enemy.hexer", "enemy.mage"]);

export function refineDrops(
  book: Salvage | undefined,
  enemyId: string,
  drops: HarvestGrant[],
): HarvestGrant[] {
  if (!book || !drops.length || !ordinaryEnemies.has(enemyId.replace(/\.elite$/, ""))) return drops;
  const collected: HarvestGrant[] = [];
  for (const drop of drops) {
    if (!Object.hasOwn(LIMITS, drop.id)) {
      collected.push(drop);
      continue;
    }
    const id = drop.id as Material;
    const table = LIMITS[id];
    const start = book[id];
    const end = Math.min(table.at(-1)!, start + drop.count);
    book[id] = end;
    let count = 0;
    for (const limit of table) if (start < limit && end >= limit) count++;
    if (count) collected.push({ id, count });
  }
  return collected;
}
