import type { WorldRuntime } from "@spellweft/world-runtime";

/** 仅供开发版。分子分母都以这一格内的微单元为单位。 */
export function readTerrainCell(world: WorldRuntime, x: number, z: number) {
  const { cellX, cellZ } = world.worldToCell(x, z);
  const { grid } = world, { micro } = grid;
  const { blockCells, microPerCell } = micro.layout;
  const total = microPerCell ** 2;
  const block = micro.blockForCell(cellX, cellZ);
  const cell = grid.getCellAtCell(cellX, cellZ);
  const coarse = cell.status;
  const remaining = block
    ? micro.cellSummary(block, cellX - block.mx * blockCells, cellZ - block.mz * blockCells).solidCount
    : coarse === "solid" ? total : 0;
  const shape = block ? Array.from({ length: total }, (_, index) => {
    const mx = cellX * microPerCell + index % microPerCell;
    const mz = cellZ * microPerCell + Math.floor(index / microPerCell);
    return micro.materialAtMicro(mx, mz);
  }) : Array(total).fill(coarse === "unloaded" ? null : cell.material);
  return { refined: !!block, remaining, total, coarse, shape, point: world.terrain.solidityAt(x, z) };
}

/** 在完整实心格的中心炸出小缺口，保留整格移除入口供驻留测试使用。 */
export function chipNearPlayer(world: WorldRuntime, player: { x: number; z: number }) {
  const origin = world.worldToCell(player.x, player.z);
  for (let ring = 1; ring <= 16; ring++) {
    for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
      const cellX = origin.cellX + dx, cellZ = origin.cellZ + dz;
      if (!world.grid.getCellAtCell(cellX, cellZ).solid) continue;
      const worldX = world.cellToWorldX(cellX), worldZ = world.cellToWorldZ(cellZ);
      const whole = readTerrainCell(world, worldX, worldZ);
      if (whole.remaining !== whole.total) continue;
      const change = world.terrain.explode(worldX, worldZ, .32, 9999);
      const after = readTerrainCell(world, worldX, worldZ);
      if (change.incomplete || !after.refined || after.remaining === 0 || after.remaining >= after.total) {
        throw new Error("局部开凿没有在完整单格内形成可验证的缺口");
      }
      return { cellX, cellZ, worldX, worldZ, before: whole.coarse, after: after.coarse, point: after.point };
    }
  }
  throw new Error("玩家周围没有可供局部开凿的完整格");
}
