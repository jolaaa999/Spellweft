/** 测试公用工具：世界构造、签名、连通性 flood fill。 */

import {
  COMPACT_WORLDGEN_CONFIG,
  generateChunk,
  generateWorld,
  sampleTile,
  type BiomeId,
  type GeneratedWorld,
  type WorldgenConfig,
} from "../src/index.ts";
import { getProfile } from "../src/biome/profiles.ts";

/** 测试统一使用缩小配置：规则完全相同，只是世界更小、跑得更快 */
export const TEST_CONFIG: WorldgenConfig = COMPACT_WORLDGEN_CONFIG;

export function makeWorld(seed: string | number, config: WorldgenConfig = TEST_CONFIG): GeneratedWorld {
  return generateWorld(seed, { config });
}

/** 布局签名：用于"不同种子必须布局不同"的对比 */
export function layoutSignature(world: GeneratedWorld): string {
  return JSON.stringify({
    nodes: world.graph.nodes.map((node) => [node.id, node.biomeId, node.role]),
    edges: world.graph.edges.map((edge) => [edge.from, edge.to, edge.kind]),
    cells: world.layout.placements.map((placement) => [placement.regionId, placement.cell.gx, placement.cell.gz]),
  });
}

/** chunk 内容签名：用于顺序无关 / 同种子同内容对比 */
export function chunkSignature(world: GeneratedWorld, chunkX: number, chunkZ: number): string {
  return JSON.stringify(generateChunk(world, chunkX, chunkZ));
}

export interface FloodFillResult {
  reached: boolean;
  visited: number;
}

/**
 * 在地形层做四向 flood fill。
 * 只把 solid 当作墙——液体与危险地面可通行（游戏里是"能走但有代价"），
 * 这样测的是"通路的物理连通性"，而不是"安全通行"。
 */
export function floodFill(
  world: GeneratedWorld,
  start: { x: number; z: number },
  goal: { x: number; z: number },
): FloodFillResult {
  const bounds = world.worldBounds;
  const width = bounds.maxX - bounds.minX + 1;
  const height = bounds.maxZ - bounds.minZ + 1;
  const visited = new Uint8Array(width * height);
  const toIndex = (x: number, z: number): number => (z - bounds.minZ) * width + (x - bounds.minX);
  const startIndex = toIndex(start.x, start.z);
  const goalIndex = toIndex(goal.x, goal.z);
  const queue: number[] = [startIndex];
  visited[startIndex] = 1;
  let count = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    count += 1;
    if (current === goalIndex) return { reached: true, visited: count };
    const x = (current % width) + bounds.minX;
    const z = Math.floor(current / width) + bounds.minZ;
    const neighbors = [
      { x: x + 1, z },
      { x: x - 1, z },
      { x, z: z + 1 },
      { x, z: z - 1 },
    ];
    for (const neighbor of neighbors) {
      if (neighbor.x < bounds.minX || neighbor.x > bounds.maxX) continue;
      if (neighbor.z < bounds.minZ || neighbor.z > bounds.maxZ) continue;
      const index = toIndex(neighbor.x, neighbor.z);
      if (visited[index] === 1) continue;
      if (sampleTile(world, neighbor.x, neighbor.z).kind === "solid") continue;
      visited[index] = 1;
      queue.push(index);
    }
  }
  return { reached: false, visited: count };
}

/**
 * 从起点做一次 flood fill，返回"某格是否可达"的查询函数。
 *
 * 地点可达性测试要检查几十个目标点，逐个 flood fill 太慢，
 * 所以这里一次性铺开可达集，后续只做 O(1) 查询。
 */
export function reachableFrom(
  world: GeneratedWorld,
  start: { x: number; z: number },
  extraOpen?: (x: number, z: number) => boolean,
): (point: { x: number; z: number }) => boolean {
  const bounds = world.worldBounds;
  const width = bounds.maxX - bounds.minX + 1;
  const height = bounds.maxZ - bounds.minZ + 1;
  const visited = new Uint8Array(width * height);
  const toIndex = (x: number, z: number): number => (z - bounds.minZ) * width + (x - bounds.minX);

  const queue: number[] = [toIndex(start.x, start.z)];
  visited[queue[0]!] = 1;
  // 用下标游标代替 shift()：大地图上 shift 的时间复杂度会拖垮测试
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    const x = (current % width) + bounds.minX;
    const z = Math.floor(current / width) + bounds.minZ;
    const neighbors = [
      { x: x + 1, z },
      { x: x - 1, z },
      { x, z: z + 1 },
      { x, z: z - 1 },
    ];
    for (const neighbor of neighbors) {
      if (neighbor.x < bounds.minX || neighbor.x > bounds.maxX) continue;
      if (neighbor.z < bounds.minZ || neighbor.z > bounds.maxZ) continue;
      const index = toIndex(neighbor.x, neighbor.z);
      if (visited[index] === 1) continue;
      // 只把 solid 当墙：液体/危险地面算"能走但难受"，与 floodFill 口径保持一致。
      // extraOpen 用来把"生成器主动开凿的格"也算作通行（它们在地形场里仍是原样）。
      if (sampleTile(world, neighbor.x, neighbor.z).kind === "solid" && !extraOpen?.(neighbor.x, neighbor.z)) continue;
      visited[index] = 1;
      queue.push(index);
    }
  }

  return (point) => {
    if (point.x < bounds.minX || point.x > bounds.maxX) return false;
    if (point.z < bounds.minZ || point.z > bounds.maxZ) return false;
    return visited[toIndex(point.x, point.z)] === 1;
  };
}

/** 某生态的「签名地形 id」：没有写进 border 的那些，绝不允许出现在别的生态里 */
export function signatureTerrainIds(biomeId: BiomeId): string[] {
  const profile = getProfile(biomeId);
  const border = new Set(profile.border.terrainIds);
  return profile.terrainPool.map((entry) => entry.id).filter((id) => !border.has(id));
}
