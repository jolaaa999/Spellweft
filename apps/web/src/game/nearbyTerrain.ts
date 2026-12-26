import { PLAYER_TERRAIN_FOOTPRINT, type WorldRuntime } from "@spellweft/world-runtime";
import type { HudTerrainLayer, HudTerrainMap } from "../ui/hud";
import { woodlandRoute, type Trail } from "./forest/route";
import { biomeOfChunk } from "./terrainArt";

type PlayerSpot = { x: number; z: number; yaw?: number };
type LoadedChunk = NonNullable<ReturnType<WorldRuntime["grid"]["getChunk"]>>;

interface Patch {
  cx: number;
  cz: number;
  source: LoadedChunk | undefined;
  revision: number;
  /** 只采样与当前底图相交的部分。 */
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
}

interface Survey {
  west: number;
  south: number;
  patches: Patch[];
  layer: HudTerrainLayer;
}

// 画面显示半径至多 22 米。底图每走 8 格换一次纸，局部移动和转身只改变投影。
// 只有当前世界和当前这张纸有缓存。区块逐出不会增加 worldRevision，因此逐帧检查引用。
const surveys = new WeakMap<WorldRuntime, Survey>();
const STRIDE = 8;
const SIDE = 56;

function buildPatches(world: WorldRuntime, west: number, south: number): Patch[] {
  const span = world.grid.layout.chunkSize;
  const patches: Patch[] = [];
  for (let cz = Math.floor(south / span); cz * span < south + SIDE; cz++) {
    for (let cx = Math.floor(west / span); cx * span < west + SIDE; cx++) {
      patches.push({
        cx, cz, source: undefined, revision: -1,
        startX: Math.max(west, cx * span), startZ: Math.max(south, cz * span),
        endX: Math.min(west + SIDE, (cx + 1) * span), endZ: Math.min(south + SIDE, (cz + 1) * span),
      });
    }
  }
  return patches;
}

function markAt(
  world: WorldRuntime, chunk: LoadedChunk, tileX: number, tileZ: number, trail?: Trail,
): string {
  const { grid } = world;
  const x = tileX - chunk.chunkX * chunk.size, z = tileZ - chunk.chunkZ * chunk.size;
  const material = chunk.getMaterial(x, z);
  const wx = world.cellToWorldX(tileX), wz = world.cellToWorldZ(tileZ);
  if (grid.materials.isSolid(material)) {
    // 微格摘要只要还有一片残石就仍是实心。爆心有孔不等于整个人能走进去。
    const { micro } = grid;
    const block = micro.blockForCell(tileX, tileZ);
    if (!block) return "#";
    const { blockCells, microPerCell } = micro.layout;
    const summary = micro.cellSummary(block, tileX - block.mx * blockCells, tileZ - block.mz * blockCells);
    if (summary.solidCount === microPerCell ** 2) return "#";
    const hit = world.terrain.queryCircle(wx, wz, PLAYER_TERRAIN_FOOTPRINT);
    if (hit.touchesUnloaded) return "?";
    if (hit.blocked) return "%";
  }
  // 仅在空地上套用场景自己的旧道磨损值，不生成新的路线或据点。
  return trail && trail(wx, wz) >= .4 ? "+" : ".";
}

function readLayer(world: WorldRuntime, west: number, south: number): HudTerrainLayer {
  const old = surveys.get(world);
  const sameWindow = old && old.west === west && old.south === south ? old : undefined;
  const patches = sameWindow?.patches ?? buildPatches(world, west, south);
  let rows: string[] | undefined;
  for (const patch of patches) {
    const { cx, cz, startX, startZ, endX, endZ } = patch;
    const chunk = world.grid.getChunk(cx, cz);
    const revision = chunk?.revision ?? -1;
    if (patch.source === chunk && patch.revision === revision) continue;
    patch.source = chunk;
    patch.revision = revision;
    const isForest = chunk && biomeOfChunk(world.world.regions, cx, cz, world) === "forest";
    const trail = isForest ? woodlandRoute(world) : undefined;
    for (let z = startZ; z < endZ; z++) {
      const row = SIDE - 1 - (z - south);
      let stripe = "";
      if (chunk) {
        for (let x = startX; x < endX; x++) stripe += markAt(world, chunk, x, z, trail);
      } else {
        stripe = "?".repeat(endX - startX);
      }
      const current = rows?.[row] ?? sameWindow?.layer.rows[row] ?? "?".repeat(SIDE);
      const left = startX - west, right = endX - west;
      // 耐久变化但仍然走不通时，无须请求重绘整张底图。
      if (current.slice(left, right) === stripe) continue;
      rows ??= sameWindow?.layer.rows.slice() ?? Array<string>(SIDE).fill("?".repeat(SIDE));
      rows[row] = current.slice(0, left) + stripe + current.slice(right);
    }
  }
  if (sameWindow && !rows) return sameWindow.layer;
  const layer = Object.freeze({
    left: world.cellToWorldX(west) - .5,
    top: world.cellToWorldZ(south + SIDE - 1) + .5,
    rows: Object.freeze(rows ?? Array<string>(SIDE).fill("?".repeat(SIDE))),
  });
  surveys.set(world, { west, south, patches, layer });
  return layer;
}

/** 已驻留的地形只读快照。不烘焙、不消费脏块队列、不向 HUD 传递 WorldRuntime。 */
export function readNearbyTerrain(
  world: WorldRuntime, player: PlayerSpot, previous?: HudTerrainMap | null,
): HudTerrainMap {
  const { x, z } = player;
  const yaw = player.yaw ?? 0;
  const { cellX, cellZ } = world.worldToCell(x, z);
  const inset = (SIDE - STRIDE) / 2;
  const west = Math.floor(cellX / STRIDE) * STRIDE - inset;
  const south = Math.floor(cellZ / STRIDE) * STRIDE - inset;
  const layer = readLayer(world, west, south);
  if (previous?.layer === layer && previous.x === x && previous.z === z && previous.yaw === yaw) return previous;
  return Object.freeze({ x, z, yaw, layer });
}
