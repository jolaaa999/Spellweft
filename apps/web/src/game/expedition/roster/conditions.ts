import { SURFACE_SIZE, surfaceKey, type CombatState, type EnemyState, type SurfaceKind } from "@spellweft/combat-core";
import type { Species } from "./tactics";

type Point = { x: number; z: number };

function underfoot(s: CombatState, p: Point): SurfaceKind | undefined {
  if (!s.surfaces.size) return;
  const key = surfaceKey(Math.floor(p.x / SURFACE_SIZE), Math.floor(p.z / SURFACE_SIZE));
  const cell = s.surfaces.get(key);
  return cell && cell.expiresAt > s.time ? cell.kind : undefined;
}

function slippery(kind: SurfaceKind | undefined) {
  return kind === "water" || kind === "rime" || kind === "crystal";
}

function nearRock(s: CombatState, p: Point, reach: number) {
  const terrain = s.terrain;
  if (!terrain) return false;
  // 未载入的边界不算掩体。只查四个邻点，不沿整条射线搜索地物。
  return terrain.solidityAt(p.x + reach, p.z) === "solid" || terrain.solidityAt(p.x - reach, p.z) === "solid" ||
    terrain.solidityAt(p.x, p.z + reach) === "solid" || terrain.solidityAt(p.x, p.z - reach) === "solid";
}

function clearLane(s: CombatState, p: Point, distance: number) {
  if (!s.terrain) return true;
  const player = s.player.position;
  return !s.terrain.castRay(p, { x: player.x - p.x, z: player.z - p.z }, distance);
}

function hasAlly(s: CombatState, self: EnemyState, reach: number) {
  const p = self.position;
  for (const ally of s.enemies) {
    if (ally === self || !ally.alive || ally.hp <= 0 || ally.isBoss) continue;
    const dx = ally.position.x - p.x, dz = ally.position.z - p.z;
    if (dx * dx + dz * dz <= reach * reach) return true;
  }
  return false;
}

/** 只在附加招临近就绪且进入射程时采样。前摇开始后由核心按锁定坐标出手。 */
export function opportunity(s: CombatState, e: EnemyState, species: Species, biome: string, distance: number): boolean {
  const p = e.position;
  switch (species) {
    case "enemy.chaser": {
      const floor = underfoot(s, p);
      const ambush = floor === "oil" || floor === "blaze" || nearRock(s, p, biome === "mine" ? 2 : 1.45);
      return ambush && clearLane(s, p, distance);
    }
    case "enemy.slime":
      return (biome === "forest" || biome === "fungal" || slippery(underfoot(s, p))) && clearLane(s, p, distance);
    case "enemy.hexer": {
      const floor = underfoot(s, s.player.position);
      const v = s.player.velocity;
      const still = biome === "abyss" && v.x * v.x + v.z * v.z < .25;
      return (slippery(floor) || floor === "current" || still) && clearLane(s, p, distance);
    }
    case "enemy.archer":
      return biome === "ice" || nearRock(s, p, biome === "ruins" ? 2.1 : 1.6);
    case "enemy.mage": {
      const floor = underfoot(s, p);
      return floor === "blaze" || floor === "fume" || hasAlly(s, e, biome === "fungal" ? 5 : 3.8);
    }
  }
}
