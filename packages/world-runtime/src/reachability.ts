/**
 * 真实可达性校验（用 World Core 的固体判定，而不是 worldgen 的 tile 采样）。
 *
 * 为什么必须用真实网格：worldgen 的 `sampleTile` 只回答「生态层期望这里是什么」，
 * 地点场景与连接线开挖是在 chunk 生成阶段才落地的。实测同一点
 * `sampleTile` 说 solid、烘焙后的网格说 empty（出生点 anchor 就是这样）。
 * 拿 `sampleTile` 做可达性判定会得出「地点进不去」的错误结论，反之也可能放过真正的堵点。
 *
 * 另一条硬约束：**足迹**。地形是格子碰撞，实体半径 > 0.5 时在任何 1 格宽的通路里都会卡住
 * （实测 0.55 → 46/579 个连接格不可通行）。所以这里统一用 `terrainFootprint()` 的足迹，
 * 与 combat-core 的移动解算保持同一套数值。
 */
import { locationConnectorTiles, type SpecialLocation, type TileBounds, type Vec2 } from "@spellweft/worldgen-core";
import type { WorldRuntime } from "./adapter.ts";
import { PLAYER_TERRAIN_FOOTPRINT } from "./constants.ts";

export interface FootprintOptions {
  /** 地形足迹（世界单位）。默认用玩家足迹 */
  footprintRadius?: number;
}

export type CellVerdict = "passable" | "solid" | "unloaded";

/**
 * 单个 tile 在给定足迹下能否站人。
 *
 * 半径 ≤ 0.5 时，以格心为圆心的圆完全落在本格内（对角线最近点 ≈0.707 > 0.5），
 * 因此「能站」等价于「这一格已知且为空」——这也是 BFS 能跑得动的原因。
 * 半径 > 0.5 时退化为逐格精确的圆 vs 矩形判定（保守：碰到任何实体格都算不可站）。
 */
export function cellVerdict(runtime: WorldRuntime, tileX: number, tileZ: number, footprintRadius: number): CellVerdict {
  // 用 getCellStatus 而不是 getCellAtCell：BFS 里这条路径每帧被调用几十万次，
  // getCellAtCell 会分配 CellSample 对象，光分配就是几秒级开销。
  const status = runtime.grid.getCellStatus(tileX, tileZ);
  if (status === "unloaded") return "unloaded";
  if (status === "solid") return "solid";
  if (footprintRadius <= 0.5) return "passable";
  // 大足迹：本格与四邻格都不能是实体（保守近似，够用且不会误判为可通行）
  if (runtime.grid.getCellStatus(tileX - 1, tileZ) !== "empty") return "solid";
  if (runtime.grid.getCellStatus(tileX + 1, tileZ) !== "empty") return "solid";
  if (runtime.grid.getCellStatus(tileX, tileZ - 1) !== "empty") return "solid";
  if (runtime.grid.getCellStatus(tileX, tileZ + 1) !== "empty") return "solid";
  return "passable";
}

export interface TilePathResult {
  readonly reachable: boolean;
  /** 起点与终点是否相同（同格直接可达） */
  readonly sameTile: boolean;
  readonly visited: number;
  readonly path: Vec2[] | null;
  /** 预算用尽：此时 reachable = false 不代表真的不可达 */
  readonly exhausted: boolean;
  /**
   * 搜索区域被边界截断（有可通行格落在搜索矩形之外）。
   * 出现它时 reachable = false 只能说明「在这个范围内走不到」，不能宣称不可达。
   * 实测教训：用两点包围盒 + 3 个 chunk 的余量做出生区→Boss 判定会得到假阴性，
   * 因为走廊会绕出包围盒（余量 96 格 false，288 格 true）。
   */
  readonly clipped: boolean;
  readonly unloadedBlocked: number;
  /** 本次调用因为按需烘焙而新加载的区块数 */
  readonly bakedChunks: number;
}

export interface TilePathOptions extends FootprintOptions {
  /** 最多访问多少个格子（安全阀，默认 40 万） */
  maxVisited?: number;
  /**
   * 搜索矩形（tile）。默认 = 整个世界边界。
   *
   * 为什么默认不取「两点包围盒 + 余量」：走廊是折线，会绕出任意包围盒，
   * 用包围盒会得到**假阴性**（实测余量 96 格时说「走不到 Boss」，实际要走 1327 步、绕到 288 格外）。
   * 需要更快时可以显式传小矩形，但要读 `clipped` 再下结论。
   */
  bounds?: TileBounds | null;
  marginTiles?: number;
}

/**
 * 4 连通 BFS：从 from 走到 to 是否真的能走通（按足迹判据，不挖任何一格）。
 *
 * 为什么用 BFS 而不是「沿折线打射线」：走廊是折线，射线只能验证直线段；
 * 而玩家实际是逐格移动的，必须验证整条通道。BFS 也是唯一能证明「没有绕路」的方法。
 */
export function findTilePath(runtime: WorldRuntime, from: Vec2, to: Vec2, options: TilePathOptions = {}): TilePathResult {
  const footprintRadius = options.footprintRadius ?? PLAYER_TERRAIN_FOOTPRINT;
  const maxVisited = options.maxVisited ?? 400_000;
  const marginTiles = options.marginTiles ?? runtime.world.chunkSizeTiles * 3;
  const bounds =
    options.bounds && options.bounds !== null
      ? options.bounds
      : options.bounds === null || options.marginTiles === undefined
        ? { minX: 0, minZ: 0, maxX: runtime.world.worldBounds.maxX, maxZ: runtime.world.worldBounds.maxZ }
        : {
            minX: Math.min(from.x, to.x) - marginTiles,
            minZ: Math.min(from.z, to.z) - marginTiles,
            maxX: Math.max(from.x, to.x) + marginTiles,
            maxZ: Math.max(from.z, to.z) + marginTiles,
          };

  const width = bounds.maxX - bounds.minX + 1;
  const height = bounds.maxZ - bounds.minZ + 1;
  const total = width * height;
  const startX = from.x - bounds.minX;
  const startZ = from.z - bounds.minZ;
  const goalX = to.x - bounds.minX;
  const goalZ = to.z - bounds.minZ;
  const sameTile = from.x === to.x && from.z === to.z;

  const inside = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < width && z < height;
  // 起点/终点落在搜索矩形外 → 明确报「截断」，不要让调用方误读成「不可达」
  if (!inside(startX, startZ) || !inside(goalX, goalZ)) {
    return {
      reachable: false,
      sameTile,
      visited: 0,
      path: null,
      exhausted: true,
      clipped: true,
      unloadedBlocked: 0,
      bakedChunks: 0,
    };
  }

  const seen = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  let bakedChunks = 0;
  let unloadedBlocked = 0;
  let visited = 0;
  let clipped = false;

  const passableAt = (x: number, z: number): boolean => {
    const tileX = bounds.minX + x;
    const tileZ = bounds.minZ + z;
    let verdict = cellVerdict(runtime, tileX, tileZ, footprintRadius);
    if (verdict === "unloaded") {
      // 按需烘焙：可达性校验要为「还没被流式层加载」的区块负责，
      // 否则整张世界都算「未知 = 墙」，结论毫无意义。
      if (runtime.ensureChunkOfTile(tileX, tileZ)) bakedChunks += 1;
      verdict = cellVerdict(runtime, tileX, tileZ, footprintRadius);
    }
    if (verdict === "unloaded") unloadedBlocked += 1;
    return verdict === "passable";
  };

  if (sameTile) {
    const ok = passableAt(startX, startZ);
    return {
      reachable: ok,
      sameTile,
      visited: 1,
      path: ok ? [{ ...from }] : null,
      exhausted: false,
      clipped: false,
      unloadedBlocked,
      bakedChunks,
    };
  }

  if (!passableAt(startX, startZ) || !passableAt(goalX, goalZ)) {
    return { reachable: false, sameTile, visited: 0, path: null, exhausted: false, clipped: false, unloadedBlocked, bakedChunks };
  }

  const startIndex = startZ * width + startX;
  const goalIndex = goalZ * width + goalX;
  seen[startIndex] = 1;
  queue[tail] = startIndex;
  tail += 1;

  let exhausted = false;
  while (head < tail) {
    const index = queue[head]!;
    head += 1;
    visited += 1;
    if (index === goalIndex) {
      const path: Vec2[] = [];
      let cursor = index;
      while (cursor !== -1) {
        path.push({ x: bounds.minX + (cursor % width), z: bounds.minZ + Math.floor(cursor / width) });
        cursor = parent[cursor]!;
      }
      path.reverse();
      return { reachable: true, sameTile, visited, path, exhausted: false, clipped: false, unloadedBlocked, bakedChunks };
    }
    if (visited >= maxVisited) {
      exhausted = true;
      break;
    }
    const x = index % width;
    const z = Math.floor(index / width);
    // 固定顺序展开（右、左、下、上），保证同样输入得到同样路径 → 结论可复现
    const neighbours: [number, number][] = [
      [x + 1, z],
      [x - 1, z],
      [x, z + 1],
      [x, z - 1],
    ];
    for (const [nx, nz] of neighbours) {
      if (nx < 0 || nz < 0 || nx >= width || nz >= height) {
        // 有邻居在矩形外：搜索范围不足以证伪「可达」，必须让调用方知道
        clipped = true;
        continue;
      }
      const nextIndex = nz * width + nx;
      if (seen[nextIndex]) continue;
      seen[nextIndex] = 1;
      if (!passableAt(nx, nz)) continue;
      parent[nextIndex] = index;
      queue[tail] = nextIndex;
      tail += 1;
    }
  }

  return { reachable: false, sameTile, visited, path: null, exhausted, clipped, unloadedBlocked, bakedChunks };
}

export interface MultiTargetsResult {
  readonly results: { id: string; reachable: boolean; steps: number; path: Vec2[] | null }[];
  readonly visited: number;
  readonly exhausted: boolean;
  readonly clipped: boolean;
  readonly bakedChunks: number;
}

/**
 * 一次 BFS 同时求「从一个起点到多个目标」的可达性。
 *
 * 为什么要多目标版本：出生区 → Boss + 出生区 → 每个撤离点，如果每个目标各跑一遍 BFS，
 * 单次 ~2.3 秒（要按需烘焙 200+ 区块），四个目标就是 10 秒。
 * 地球人都知道：同一个连通域只需要罗一次。
 */
export function findTilePaths(
  runtime: WorldRuntime,
  from: Vec2,
  targets: { id: string; tile: Vec2 }[],
  options: TilePathOptions = {},
): MultiTargetsResult {
  const footprintRadius = options.footprintRadius ?? PLAYER_TERRAIN_FOOTPRINT;
  const maxVisited = options.maxVisited ?? 400_000;
  const bounds = options.bounds ?? { minX: 0, minZ: 0, maxX: runtime.world.worldBounds.maxX, maxZ: runtime.world.worldBounds.maxZ };
  const width = bounds.maxX - bounds.minX + 1;
  const height = bounds.maxZ - bounds.minZ + 1;
  const total = width * height;
  const pending = new Map<number, string>();
  for (const target of targets) {
    const x = target.tile.x - bounds.minX;
    const z = target.tile.z - bounds.minZ;
    if (x < 0 || z < 0 || x >= width || z >= height) continue;
    pending.set(z * width + x, target.id);
  }

  const seen = new Uint8Array(total);
  const parent = new Int32Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  let visited = 0;
  let bakedChunks = 0;
  let clipped = false;

  const passableAt = (x: number, z: number): boolean => {
    const tileX = bounds.minX + x;
    const tileZ = bounds.minZ + z;
    let verdict = cellVerdict(runtime, tileX, tileZ, footprintRadius);
    if (verdict === "unloaded") {
      if (runtime.ensureChunkOfTile(tileX, tileZ)) bakedChunks += 1;
      verdict = cellVerdict(runtime, tileX, tileZ, footprintRadius);
    }
    return verdict === "passable";
  };

  const found = new Map<string, Vec2[]>();
  const startX = from.x - bounds.minX;
  const startZ = from.z - bounds.minZ;
  if (startX >= 0 && startZ >= 0 && startX < width && startZ < height && passableAt(startX, startZ)) {
    const startIndex = startZ * width + startX;
    seen[startIndex] = 1;
    queue[tail] = startIndex;
    tail += 1;
    let exhausted = false;
    while (head < tail) {
      const index = queue[head]!;
      head += 1;
      visited += 1;
      const targetId = pending.get(index);
      if (targetId !== undefined) {
        const path: Vec2[] = [];
        let cursor = index;
        while (cursor !== -1) {
          path.push({ x: bounds.minX + (cursor % width), z: bounds.minZ + Math.floor(cursor / width) });
          cursor = parent[cursor]!;
        }
        path.reverse();
        found.set(targetId, path);
        pending.delete(index);
        if (pending.size === 0) break;
      }
      if (visited >= maxVisited) {
        exhausted = true;
        break;
      }
      const x = index % width;
      const z = Math.floor(index / width);
      for (const [nx, nz] of [
        [x + 1, z],
        [x - 1, z],
        [x, z + 1],
        [x, z - 1],
      ] as const) {
        if (nx < 0 || nz < 0 || nx >= width || nz >= height) {
          clipped = true;
          continue;
        }
        const nextIndex = nz * width + nx;
        if (seen[nextIndex]) continue;
        seen[nextIndex] = 1;
        if (!passableAt(nx, nz)) continue;
        parent[nextIndex] = index;
        queue[tail] = nextIndex;
        tail += 1;
      }
    }
    return {
      results: targets.map((target) => {
        const path = found.get(target.id) ?? null;
        return { id: target.id, reachable: path !== null, steps: path ? path.length - 1 : -1, path };
      }),
      visited,
      exhausted,
      clipped,
      bakedChunks,
    };
  }

  return {
    results: targets.map((target) => ({ id: target.id, reachable: false, steps: -1, path: null })),
    visited,
    exhausted: false,
    clipped,
    bakedChunks,
  };
}

export interface LocationArrivalReport {
  readonly locationId: string;
  readonly kind: string;
  readonly mode: string;
  readonly entryPassable: boolean;
  readonly anchorPassable: boolean;
  readonly connectorTiles: number;
  /** 连接线上按足迹走不过去的格数（open_route 必须为 0） */
  readonly connectorBlocked: number;
  /** 连接线上仍然是实体的格数（dig_route 的障碍必须 > 0） */
  readonly connectorSolid: number;
  /** worldgen 声明的「需要玩家挖几格」 */
  readonly declaredDigTiles: number;
  readonly routeToEntryReachable: boolean;
  readonly verdict: "open_ok" | "requires_dig" | "blocked_problem";
  readonly notes: string[];
}

/**
 * 单个地点的抵达审计。
 *
 * - `open_route`：连接线每一格都能走（按足迹）、且从主通路格能走到入口 → `open_ok`
 * - `dig_route`：连接线上**必须**还剩实体格（障碍没被我们挖掉）→ `requires_dig`
 *
 * 注意：运行时从不主动挖开通往地点的连接线。挖矿是玩家的行为，
 * 我们只负责「不要把本该让玩家挖的墙提前挖掉」。
 */
export function auditLocationArrival(
  runtime: WorldRuntime,
  location: RuntimeLocationView,
  options: FootprintOptions = {},
): LocationArrivalReport {
  const footprintRadius = options.footprintRadius ?? PLAYER_TERRAIN_FOOTPRINT;
  const connector = locationConnectorTiles(location.access);
  for (const tile of connector) runtime.ensureChunkOfTile(tile.x, tile.z);
  runtime.ensureChunkOfTile(location.anchor.x, location.anchor.z);

  const notes: string[] = [];
  let connectorBlocked = 0;
  let connectorSolid = 0;
  for (const tile of connector) {
    const verdict = cellVerdict(runtime, tile.x, tile.z, footprintRadius);
    if (verdict === "solid") connectorSolid += 1;
    else if (verdict === "unloaded") {
      connectorBlocked += 1;
      notes.push("连接线经过未加载区块：" + tile.x + "," + tile.z);
    }
    if (verdict !== "passable") connectorBlocked += 1;
  }

  const entryVerdict = cellVerdict(runtime, location.entry.x, location.entry.z, footprintRadius);
  const anchorVerdict = cellVerdict(runtime, location.anchor.x, location.anchor.z, footprintRadius);
  const path = findTilePath(runtime, location.routeAnchor, location.entry, { footprintRadius, maxVisited: 120_000 });

  const entryPassable = entryVerdict === "passable";
  const anchorPassable = anchorVerdict === "passable";
  if (!entryPassable) notes.push("入口格不可站：" + entryVerdict);
  if (location.access.mode === "dig_route" && connectorSolid === 0) {
    notes.push("dig_route 的连接线上没有剩余实体格：障碍可能已被提前挖掉");
  }
  if (location.access.mode === "open_route" && connectorBlocked > 0) {
    notes.push("open_route 的连接线有 " + connectorBlocked + " 格按足迹走不通");
  }

  let verdict: LocationArrivalReport["verdict"];
  if (location.access.mode === "open_route") {
    verdict = entryPassable && connectorBlocked === 0 && path.reachable ? "open_ok" : "blocked_problem";
  } else {
    verdict = connectorSolid > 0 ? "requires_dig" : "blocked_problem";
  }

  return {
    locationId: location.locationId,
    kind: location.kind,
    mode: location.access.mode,
    entryPassable,
    anchorPassable,
    connectorTiles: connector.length,
    connectorBlocked,
    connectorSolid,
    declaredDigTiles: location.access.digTiles,
    routeToEntryReachable: path.reachable,
    verdict,
    notes,
  };
}

/** auditLocationArrival 只需要这些字段（避免把整个 RuntimeLocation 绑进来） */
export interface RuntimeLocationView {
  readonly locationId: string;
  readonly kind: string;
  readonly anchor: Vec2;
  readonly entry: Vec2;
  readonly routeAnchor: Vec2;
  readonly access: SpecialLocation["access"];
}

/**
 * 只查主走廊中心线（不跑 BFS，几十毫秒级）。
 *
 * 走廊是连通性的骨架：骨架每个格都能走，才谈得上「区域之间走得通」。
 * 单独拆出来是为了让「骨架没断」这个断言不必付出一次全图 BFS 的代价。
 */
export function auditCorridorPassability(
  runtime: WorldRuntime,
  options: FootprintOptions = {},
): { tiles: number; blocked: { x: number; z: number }[] } {
  const footprintRadius = options.footprintRadius ?? PLAYER_TERRAIN_FOOTPRINT;
  let tiles = 0;
  const blocked: { x: number; z: number }[] = [];
  for (const corridor of runtime.world.layout.corridors) {
    for (let index = 0; index < corridor.points.length - 1; index += 1) {
      const a = corridor.points[index]!;
      const b = corridor.points[index + 1]!;
      const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
      for (let step = 0; step <= steps; step += 1) {
        const x = Math.round(a.x + ((b.x - a.x) * step) / Math.max(1, steps));
        const z = Math.round(a.z + ((b.z - a.z) * step) / Math.max(1, steps));
        runtime.ensureChunkOfTile(x, z);
        tiles += 1;
        if (cellVerdict(runtime, x, z, footprintRadius) !== "passable") blocked.push({ x, z });
      }
    }
  }
  return { tiles, blocked };
}

export interface WorldArrivalAudit {
  readonly spawn: { x: number; z: number; source: string; locationId: string | null; standable: boolean };
  readonly boss: { locationId: string | null; reachable: boolean; steps: number; visited: number; exhausted: boolean };
  readonly extractions: { locationId: string; reachable: boolean; steps: number }[];
  readonly corridors: { tiles: number; blocked: number };
  readonly locations: {
    total: number;
    openOk: number;
    requiresDig: number;
    blocked: number;
    problems: { locationId: string; verdict: string; notes: string[] }[];
  };
  readonly bakedChunks: number;
  /** 可达性 BFS 是否被搜索边界截断（true 时「不可达」的结论不可信） */
  readonly clipped: boolean;
}

/**
 * 整世界的抵达审计：出生点 → Boss、出生点 → 各撤离点、主通路线、每个地点的连接线。
 *
 * 这是「Integration 级」的验收工具：单包测试只能证明各自的数据自洽，
 * 只有跑到真实网格上才能回答「玩家到底走不走得到」。
 */
export function auditWorldArrival(runtime: WorldRuntime, options: FootprintOptions = {}): WorldArrivalAudit {
  const footprintRadius = options.footprintRadius ?? PLAYER_TERRAIN_FOOTPRINT;
  const spawn = runtime.findSpawnPoint(footprintRadius);
  const spawnTile = spawn.tile;

  // 主走廊中心线：走廊是连通性的骨架，骨架断了后面全是空谈
  const corridor = auditCorridorPassability(runtime, { footprintRadius });

  const boss = runtime.locations.bossLair();
  // 一次 BFS 覆盖 Boss + 所有撤离点（各跑一遍会重复烘焙两三百个区块）
  const targets: { id: string; tile: Vec2 }[] = [];
  if (boss) targets.push({ id: boss.locationId, tile: boss.entry });
  for (const location of runtime.locations.extractions()) targets.push({ id: location.locationId, tile: location.entry });
  const multi = findTilePaths(runtime, spawnTile, targets, { footprintRadius, maxVisited: 400_000 });
  const byId = new Map(multi.results.map((result) => [result.id, result]));
  const bossResult = boss ? byId.get(boss.locationId) : undefined;
  const extractions = runtime.locations
    .extractions()
    .map((location) => {
      const result = byId.get(location.locationId);
      return { locationId: location.locationId, reachable: result?.reachable ?? false, steps: result?.steps ?? -1 };
    });

  const problems: { locationId: string; verdict: string; notes: string[] }[] = [];
  let openOk = 0;
  let requiresDig = 0;
  let blocked = 0;
  for (const location of runtime.locations.all()) {
    const report = auditLocationArrival(runtime, location, { footprintRadius });
    if (report.verdict === "open_ok") openOk += 1;
    else if (report.verdict === "requires_dig") requiresDig += 1;
    else {
      blocked += 1;
      problems.push({ locationId: report.locationId, verdict: report.verdict, notes: report.notes });
    }
  }

  return {
    spawn: {
      x: spawn.x,
      z: spawn.z,
      source: spawn.source,
      locationId: spawn.locationId,
      standable: cellVerdict(runtime, spawnTile.x, spawnTile.z, footprintRadius) === "passable",
    },
    boss: {
      locationId: boss?.locationId ?? null,
      reachable: bossResult?.reachable ?? false,
      steps: bossResult?.steps ?? -1,
      visited: multi.visited,
      exhausted: multi.exhausted,
    },
    extractions,
    corridors: { tiles: corridor.tiles, blocked: corridor.blocked.length },
    locations: {
      total: runtime.locations.size,
      openOk,
      requiresDig,
      blocked,
      problems,
    },
    bakedChunks: runtime.bakedChunkCount,
    clipped: multi.clipped,
  };
}
