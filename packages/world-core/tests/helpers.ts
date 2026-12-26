/**
 * 测试辅助工具。
 * 这里的东西不对外导出（不在 src 里），避免测试专用代码污染公共 API。
 */
import { createWorldSnapshot, type MaterialId, type WorldGrid } from "../src/index";

/** mulberry32：32 位确定性 PRNG。用固定种子代替 Math.random，测试才能复现。 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 按「单元中心」成片填充物质（闭区间，单元坐标）。 */
export function fillCellRegion(
  grid: WorldGrid,
  minCellX: number,
  minCellZ: number,
  maxCellX: number,
  maxCellZ: number,
  material: MaterialId,
): void {
  for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      grid.setMaterial(cellX + 0.5, cellZ + 0.5, material);
    }
  }
}

/**
 * 按**世界坐标矩形**填充（自动按 layout.cellSize 换算单元）。
 * 在 cellSize != 1 的世界里必须用它，否则会把单元索引当成世界坐标。
 */
export function fillWorldRect(
  grid: WorldGrid,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  material: MaterialId,
): void {
  const { cellSize } = grid.layout;
  const minCellX = Math.floor(minX / cellSize);
  const maxCellX = Math.floor(maxX / cellSize);
  const minCellZ = Math.floor(minZ / cellSize);
  const maxCellZ = Math.floor(maxZ / cellSize);
  const half = cellSize / 2;
  for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      grid.setMaterial(cellX * cellSize + half, cellZ * cellSize + half, material);
    }
  }
}

/** 世界的完整签名：任何一处数据不同都会让签名不同，用于确定性比对。 */
export function worldSignature(grid: WorldGrid): string {
  const snapshot = createWorldSnapshot(grid);
  return JSON.stringify({
    version: snapshot.formatVersion,
    layout: snapshot.layout,
    worldRevision: snapshot.worldRevision,
    checksum: snapshot.checksum,
    chunks: snapshot.chunks.map((chunk) => ({
      layer: chunk.layer,
      chunkX: chunk.chunkX,
      chunkZ: chunk.chunkZ,
      revision: chunk.revision,
      material: Array.from(chunk.material),
      damage: Array.from(chunk.damage),
    })),
  });
}
