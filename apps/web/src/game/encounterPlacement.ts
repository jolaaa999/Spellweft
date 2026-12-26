import { terrainFootprint, vec3, type CombatState, type EnemyDefinition, type Vec3 } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";

type Point = { x: number; z: number };
type Tile = { x: number; z: number; steps: number };
const MAX_STEPS = 12;
const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/**
 * 限定在玩家脚下可走通的一块地形里。沿格心四连通，不能穿过对角墙缝。
 * 距离按真实路径计。地形使用移动足迹，站位间距使用命中半径。
 * 一次规划整队，找不到足够空位就让本次交互可重试，不能减员发奖。
 */
export function encounterPositions(
  world: WorldRuntime,
  { player, enemies }: Pick<CombatState, "player" | "enemies">,
  group: EnemyDefinition[],
  origin: Point,
): Vec3[] {
  if (group.length === 0) return [];
  const footprint = Math.max(terrainFootprint(player.radius), ...group.map(d => terrainFootprint(d.radius)));
  const start = world.worldToCell(player.position.x, player.position.z);
  const tiles: Tile[] = [];
  const seen = new Set<string>();
  function visit(cx: number, cz: number, steps: number) {
    const key = cx + "," + cz;
    if (seen.has(key)) return;
    seen.add(key);
    if (world.isTileStandable(cx, cz, footprint)) tiles.push({ x: cx, z: cz, steps });
  }
  visit(start.cellX, start.cellZ, 0);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.steps >= MAX_STEPS) break;
    for (const [dx, dz] of SIDES) visit(t.x + dx, t.z + dz, t.steps + 1);
  }

  const spots: Vec3[] = [];
  const taken = enemies.filter(e => e.alive).map(e => ({ position: e.position, radius: e.radius }));
  for (const [i, enemy] of group.entries()) {
    const angle = 2 * Math.PI * i / group.length;
    const goalX = origin.x + Math.cos(angle) * 2.2;
    const goalZ = origin.z + Math.sin(angle) * 2.2;
    let best: Vec3 | undefined;
    let bestScore = Infinity;
    for (const t of tiles) {
      const x = world.cellToWorldX(t.x), z = world.cellToWorldZ(t.z);
      const score = (x - goalX) ** 2 + (z - goalZ) ** 2 + t.steps ** 2 * 0.15;
      if (score >= bestScore) continue;
      // 保留一次反应的余地，防止调查按钮刚松开就吃到贴身撞击。
      if (Math.hypot(x - player.position.x, z - player.position.z) < player.radius + enemy.radius + 0.8) continue;
      if (taken.some(o => Math.hypot(x - o.position.x, z - o.position.z) < enemy.radius + o.radius + 0.1)) continue;
      best = vec3(x, 0, z);
      bestScore = score;
    }
    if (!best) return [];
    spots.push(best);
    taken.push({ position: best, radius: enemy.radius });
  }
  return spots;
}
