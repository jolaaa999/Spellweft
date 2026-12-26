import type { SpawnFloorRequest } from "@spellweft/combat-core";
import type { WorldGrid } from "@spellweft/world-core";

/**
 * 只读已加载的格子。在玩家所在的四连通分量里挑距离原候选最近的站位。
 * 同一个世界复用遍历空间，不生成新区块、不消耗战斗随机序列。
 */
export function makeSpawnFloor(grid: WorldGrid, offset: { x: number; z: number }) {
  const reach = 32;
  const side = reach * 2 + 1;
  const count = side * side;
  let seen: Uint8Array | undefined;
  let queue: Uint16Array | undefined;
  return function spawnFloor(req: SpawnFloorRequest) {
    const { origin, desired, footprint, minDistance, maxDistance, boundary, occupied } = req;
    const min2 = minDistance ** 2, max2 = (maxDistance ?? Infinity) ** 2;
    const centerX = Math.floor(origin.x + offset.x), centerZ = Math.floor(origin.z + offset.z);
    const free = (x: number, z: number) => {
      const sample = grid.queryTerrainCircle(x + offset.x, z + offset.z, footprint);
      return !sample.blocked && !sample.touchesUnloaded;
    };
    const canEnter = (x: number, z: number) => {
      if (Math.abs(x) > boundary || Math.abs(z) > boundary) return false;
      const d = (x - origin.x) ** 2 + (z - origin.z) ** 2;
      return d >= min2 && d <= max2 && !occupied.some(
        e => e.alive && (x - e.position.x) ** 2 + (z - e.position.z) ** 2 < 1,
      );
    };
    const legal = canEnter(desired.x, desired.z) && free(desired.x, desired.z);
    // 无上界的世界允许远点。这里只修正出生足迹，不复制整张世界的路径搜索。
    if (legal && Math.max(Math.abs(desired.x - origin.x), Math.abs(desired.z - origin.z)) >= reach) return desired;
    const cells = (seen ??= new Uint8Array(count));
    const visit = (queue ??= new Uint16Array(count));
    cells.fill(0);
    let front = 0, tail = 0;
    const add = (k: number) => {
      if (cells[k]) return;
      cells[k] = 1;
      const gx = centerX + k % side - reach, gz = centerZ + Math.floor(k / side) - reach;
      if (grid.getCellStatus(gx + .5, gz + .5) !== "empty") return;
      // 完整格的格心距边缘 .5。微格挖过的岩壁则必须逐片检查。
      if (grid.isMicroRefinedAtCell(gx, gz) && !free(gx + .5 - offset.x, gz + .5 - offset.z)) return;
      visit[tail++] = k;
    };
    add(reach * side + reach);
    let best = Infinity, bestX = 0, bestZ = 0;
    const desiredX = Math.floor(desired.x + offset.x), desiredZ = Math.floor(desired.z + offset.z);
    while (front < tail) {
      const k = visit[front++], i = k % side, j = Math.floor(k / side);
      const gx = centerX + i - reach, gz = centerZ + j - reach;
      if (legal && gx === desiredX && gz === desiredZ) return desired;
      const x = gx + .5 - offset.x, z = gz + .5 - offset.z;
      const score = (x - desired.x) ** 2 + (z - desired.z) ** 2;
      if (score < best && canEnter(x, z)) {
        best = score; bestX = x; bestZ = z;
      }
      if (i) add(k - 1);
      if (j) add(k - side);
      if (i < side - 1) add(k + 1);
      if (j < side - 1) add(k + side);
    }
    if (Number.isFinite(best)) return { x: bestX, z: bestZ };
    // 在封闭小室只允许合法的外围地面。不能将等待开凿的关卡变成零敌人。
    if (legal) return desired;
    const limit = Math.min(reach, Math.ceil(maxDistance ?? reach));
    for (let dx = -limit; dx <= limit; dx++) for (let dz = -limit; dz <= limit; dz++) {
      const x = centerX + dx + .5 - offset.x, z = centerZ + dz + .5 - offset.z;
      const score = (x - desired.x) ** 2 + (z - desired.z) ** 2;
      if (score >= best || !canEnter(x, z) || !free(x, z)) continue;
      best = score; bestX = x; bestZ = z;
    }
    return Number.isFinite(best) ? { x: bestX, z: bestZ } : null;
  };
}
