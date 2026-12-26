/**
 * 逻辑区域 → 世界坐标（要求 2）。
 *
 * 做法：宏观格网（cell grid）分配。
 * - 一个 cell 只能放一个区域，所以"不同区域空间重叠"在构造上不可能发生。
 * - 区域矩形相对 cell 内缩 regionPaddingChunks，因此相邻区域之间天然留有边界带。
 * - 区域矩形的边界是明确的整数坐标，可以逐 tile 判定归属，不存在"模糊归属"。
 * - 布局按图的 BFS 顺序铺开，相邻区域在空间上也尽量相邻，使走廊不会横穿整张地图。
 */

import type { RegionGraph, RegionLayout, RegionPlacement, ChunkBounds, TileBounds, Vec2 } from "../types.ts";
import type { WorldgenConfig } from "../config.ts";
import { createRng, hashString, mix32 } from "../rng.ts";
import { buildAdjacency } from "../topology/regionGraph.ts";
import { buildCorridorPath } from "./corridor.ts";
import { rectContains, rectsOverlap } from "./geometry.ts";

interface Cell {
  gx: number;
  gz: number;
}

const DIRECTIONS: Cell[] = [
  { gx: 0, gz: -1 },
  { gx: 1, gz: 0 },
  { gx: 0, gz: 1 },
  { gx: -1, gz: 0 },
];

const cellKey = (gx: number, gz: number): string => gx + "," + gz;

export function layoutRegionGraph(graph: RegionGraph, seed: number, config: WorldgenConfig): RegionLayout {
  const nodeCount = graph.nodes.length;
  const gridSize = Math.max(3, Math.ceil(Math.sqrt(nodeCount)));
  if (gridSize > config.maxGridSize) {
    throw new RangeError("区域数量 " + nodeCount + " 超出格网上限（maxGridSize=" + config.maxGridSize + "）");
  }
  const adjacency = buildAdjacency(graph);

  // 以起始区域为根做 BFS，记录父节点，保证布局沿图展开
  const order: { nodeId: string; parentId: string | null }[] = [];
  const visited = new Set<string>([graph.startId]);
  const queue: { nodeId: string; parentId: string | null }[] = [{ nodeId: graph.startId, parentId: null }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    for (const neighbor of adjacency.get(current.nodeId) ?? []) {
      if (visited.has(neighbor.regionId)) continue;
      visited.add(neighbor.regionId);
      queue.push({ nodeId: neighbor.regionId, parentId: current.nodeId });
    }
  }
  for (const node of graph.nodes) {
    if (!visited.has(node.id)) order.push({ nodeId: node.id, parentId: graph.startId });
  }

  const center = Math.floor(gridSize / 2);
  const occupied = new Set<string>();
  const cellOf = new Map<string, Cell>();
  const startCell: Cell = { gx: center, gz: center };
  cellOf.set(graph.startId, startCell);
  occupied.add(cellKey(startCell.gx, startCell.gz));

  const inGrid = (cell: Cell): boolean => cell.gx >= 0 && cell.gz >= 0 && cell.gx < gridSize && cell.gz < gridSize;

  for (const entry of order) {
    if (entry.nodeId === graph.startId) continue;
    const parent = cellOf.get(entry.parentId ?? graph.startId) ?? startCell;
    // 每个区域有自己的方向偏好（由 id 派生），让不同种子的布局形状不同
    const directionRng = createRng(mix32(seed, hashString("place.v2"), hashString(entry.nodeId)));
    // 在父节点四周的空格里，优先选"离心更远"的位置，
    // 让世界从起始区域向外铺开，而不是绕回来把 Boss 塞在起点旁边。
    const freeNeighbors: { cell: Cell; order: number }[] = [];
    directionRng.shuffle(DIRECTIONS).forEach((direction, order) => {
      const candidate = { gx: parent.gx + direction.gx, gz: parent.gz + direction.gz };
      if (inGrid(candidate) && !occupied.has(cellKey(candidate.gx, candidate.gz))) {
        freeNeighbors.push({ cell: candidate, order });
      }
    });
    let chosen: Cell | null = null;
    if (freeNeighbors.length > 0) {
      freeNeighbors.sort((a, b) => {
        const da = Math.max(Math.abs(a.cell.gx - startCell.gx), Math.abs(a.cell.gz - startCell.gz));
        const db = Math.max(Math.abs(b.cell.gx - startCell.gx), Math.abs(b.cell.gz - startCell.gz));
        if (da !== db) return db - da;
        return a.order - b.order;
      });
      chosen = freeNeighbors[0]!.cell;
    }
    if (!chosen) {
      // 父节点四周占满：向外螺旋找离父节点最近的空格，仍不够则报错（宁可失败也不要重叠）
      chosen = findNearestFreeCell(parent, gridSize, occupied);
    }
    if (!chosen) {
      throw new Error("区域布局失败：格网空间不足（区域数 " + nodeCount + "，格网 " + gridSize + "x" + gridSize + "）");
    }
    cellOf.set(entry.nodeId, chosen);
    occupied.add(cellKey(chosen.gx, chosen.gz));
  }

  const placements: RegionPlacement[] = [];
  for (const node of graph.nodes) {
    const cell = cellOf.get(node.id);
    if (!cell) throw new Error("区域 " + node.id + " 未获得格位");
    const chunkBounds = cellToChunkBounds(cell, config);
    const tileBounds: TileBounds = {
      minX: chunkBounds.minChunkX * config.chunkSizeTiles,
      minZ: chunkBounds.minChunkZ * config.chunkSizeTiles,
      maxX: (chunkBounds.maxChunkX + 1) * config.chunkSizeTiles - 1,
      maxZ: (chunkBounds.maxChunkZ + 1) * config.chunkSizeTiles - 1,
    };
    const center2: Vec2 = {
      x: tileBounds.minX + Math.floor((tileBounds.maxX - tileBounds.minX + 1) / 2),
      z: tileBounds.minZ + Math.floor((tileBounds.maxZ - tileBounds.minZ + 1) / 2),
    };
    placements.push({
      regionId: node.id,
      biomeId: node.biomeId,
      role: node.role,
      cell,
      chunkBounds,
      tileBounds,
      center: center2,
    });
  }

  // 防御性校验：任何重叠都说明布局逻辑出错，必须立刻炸掉而不是产出坏世界
  for (let i = 0; i < placements.length; i += 1) {
    for (let j = i + 1; j < placements.length; j += 1) {
      if (rectsOverlap(placements[i]!.tileBounds, placements[j]!.tileBounds)) {
        throw new Error("区域空间重叠：" + placements[i]!.regionId + " 与 " + placements[j]!.regionId);
      }
    }
  }

  const placementById = new Map(placements.map((placement) => [placement.regionId, placement]));
  const corridors = graph.edges
    .filter((edge) => placementById.has(edge.from) && placementById.has(edge.to))
    .map((edge) => {
      const from = placementById.get(edge.from)!;
      const to = placementById.get(edge.to)!;
      const radius = edge.kind === "secret" ? config.secretCorridorRadiusTiles : config.corridorRadiusTiles;
      return buildCorridorPath(edge, from.center, to.center, seed, radius);
    });

  let minGx = Number.POSITIVE_INFINITY;
  let minGz = Number.POSITIVE_INFINITY;
  let maxGx = Number.NEGATIVE_INFINITY;
  let maxGz = Number.NEGATIVE_INFINITY;
  for (const placement of placements) {
    minGx = Math.min(minGx, placement.cell.gx);
    minGz = Math.min(minGz, placement.cell.gz);
    maxGx = Math.max(maxGx, placement.cell.gx);
    maxGz = Math.max(maxGz, placement.cell.gz);
  }
  const cellTiles = config.regionCellChunks * config.chunkSizeTiles;
  const worldBounds: TileBounds = {
    minX: minGx * cellTiles,
    minZ: minGz * cellTiles,
    maxX: (maxGx + 1) * cellTiles - 1,
    maxZ: (maxGz + 1) * cellTiles - 1,
  };

  return {
    grid: { width: gridSize, height: gridSize },
    cellChunks: config.regionCellChunks,
    chunkSizeTiles: config.chunkSizeTiles,
    placements,
    corridors,
    worldBounds,
  };
}

function cellToChunkBounds(cell: Cell, config: WorldgenConfig): ChunkBounds {
  const pad = config.regionPaddingChunks;
  return {
    minChunkX: cell.gx * config.regionCellChunks + pad,
    minChunkZ: cell.gz * config.regionCellChunks + pad,
    maxChunkX: (cell.gx + 1) * config.regionCellChunks - pad - 1,
    maxChunkZ: (cell.gz + 1) * config.regionCellChunks - pad - 1,
  };
}

function findNearestFreeCell(
  from: Cell,
  gridSize: number,
  occupied: Set<string>,
): Cell | null {
  for (let radius = 1; radius <= gridSize * 2; radius += 1) {
    const ring: Cell[] = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
        const cell = { gx: from.gx + dx, gz: from.gz + dz };
        if (cell.gx < 0 || cell.gz < 0 || cell.gx >= gridSize || cell.gz >= gridSize) continue;
        if (occupied.has(cellKey(cell.gx, cell.gz))) continue;
        ring.push(cell);
      }
    }
    if (ring.length > 0) {
      // 同环内按 (到父节点的曼哈顿距离, 坐标) 排序，保证结果确定
      ring.sort((a, b) => {
        const da = Math.abs(a.gx - from.gx) + Math.abs(a.gz - from.gz);
        const db = Math.abs(b.gx - from.gx) + Math.abs(b.gz - from.gz);
        if (da !== db) return da - db;
        if (a.gx !== b.gx) return a.gx - b.gx;
        return a.gz - b.gz;
      });
      return ring[0]!;
    }
  }
  return null;
}

/** 查询某个世界坐标落在哪个区域；边界带返回 null */
export function findPlacementAt(layout: RegionLayout, x: number, z: number): RegionPlacement | null {
  for (const placement of layout.placements) {
    if (rectContains(placement.tileBounds, x, z)) return placement;
  }
  return null;
}
