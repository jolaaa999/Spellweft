import { hud } from "../../ui/hud";
import { readTerrainCell } from "../terrainProbe";
import type { InspectionPort } from "./port";

type Context=Pick<InspectionPort,
  "combat" | "explore" | "locationProgress" | "markers" | "terrainView" | "world"
>;

export function mapProbes(host:Context){
  return {
    /**
     * 世界地形调试钩子：Integration-0.2 的浏览器验收要能直接查地形状态，
     * 而不是靠截图猜。只读，不提供任何写地形的入口。
     */
    world: () => ({
      seed: host.world.world.seedInput,
      regions: host.world.world.regions.length,
      startRegionId: host.world.world.startRegionId,
      spawnedChunks: host.world.bakedChunkCount,
      bakedCells: host.world.bakedCellCount,
      chunkRange: host.world.worldChunks,
      meshes: host.terrainView.stats,
    }),
    /**
     * 地点数据（Integration-0.3）：数量、分类、可见标记、最近一个。
     * 浏览器验收靠它判断「地点是否真的进了运行时」，而不是看截图猜。
     */
    locations: () => {
      const player = host.combat.player.position;
      const nearest = host.markers.nearest(player.x, player.z, Number.POSITIVE_INFINITY);
      const kinds: Record<string, number> = {};
      for (const location of host.world.locations.all()) {
        kinds[location.kind] = (kinds[location.kind] ?? 0) + 1;
      }
      const spawnLocation = host.world.locations.spawn();
      const boss = host.world.locations.bossLair();
      return {
        count: host.world.locations.size,
        kinds,
        markers: host.markers.stats,
        markersByKind: host.markers.builtByKind(),
        safeZones: host.world.safeZones().length,
        spawn: spawnLocation
          ? {
              id: spawnLocation.locationId,
              anchorTile: spawnLocation.anchor,
              anchorWorld: spawnLocation.anchorWorld,
              safeRadius: spawnLocation.safeRadius,
              access: {
                mode: spawnLocation.access.mode,
                entry: spawnLocation.entry,
                routeAnchor: spawnLocation.routeAnchor,
                digTiles: spawnLocation.access.digTiles,
              },
            }
          : null,
        boss: boss ? { id: boss.locationId, anchorTile: boss.anchor, anchorWorld: boss.anchorWorld } : null,
        extractions: host.world.locations.extractions().map((location) => ({
          id: location.locationId,
          anchorWorld: location.anchorWorld,
          mode: location.access.mode,
        })),
        nearest: nearest
          ? {
              id: nearest.location.locationId,
              kind: nearest.location.kind,
              label: nearest.label,
              distance: Math.round(nearest.distance * 10) / 10,
            }
          : null,
      };
    },
    /**
     * 探索状态（World Exploration 0.1 验收）。
     *
     * 全部直接读真实账本：区域、已发现地点、已领奖键、本局采集、事件，
     * 不看 UI 文案，避免"界面写了但系统没动"。
     */
    // 只读快照：给浏览器验证用，不提供任何改状态的能力
    hud: () => JSON.parse(JSON.stringify(hud)),
    exploration: () => {
      const explore = host.explore;
      const player = host.combat.player.position;
      const region = explore?.region ?? null;
      const target = explore?.interactableAt(player.x, player.z) ?? null;
      const progress = host.locationProgress;
      return {
        region: region ? { id: region.regionId, biome: region.biomeId, label: region.label } : null,
        target: target ? { id: target.locationId, kind: target.kind, name: target.displayName } : null,
        harvest: explore?.harvestTotals ?? null,
        visited: explore?.visitedRegionIds.slice() ?? [],
        events: explore?.eventCount ?? 0,
        // 0.3 验收用：当前追踪目标与祭坛选择（只读）
        tracked: explore?.trackedId ?? null,
        choices: explore?.choicesSnapshot ?? {},
        discovered: host.world.locations.all()
          .filter((l) => progress.isDiscovered(l.locationId))
          .map((l) => l.locationId),
        cleared: host.world.locations.all()
          .filter((l) => progress.isCleared(l.locationId))
          .map((l) => l.locationId),
        claimed: host.world.locations.all()
          .filter((l) => progress.claimedCount(l.locationId) > 0)
          .map((l) => l.locationId),
        player: { x: Math.round(player.x * 10) / 10, z: Math.round(player.z * 10) / 10 },
        teleport: null,
      };
    },
    /** 把玩家挪到指定区域中心（冒烟用：验证区域事件真的会触发） */
    gotoRegion: (regionId: string) => {
      const placement = host.world.world.layout.placements.find((p) => p.regionId === regionId);
      if (!placement) return null;
      const x = host.world.cellToWorldX(placement.center.x);
      const z = host.world.cellToWorldZ(placement.center.z);
      host.combat.player.position.x = x;
      host.combat.player.position.z = z;
      return { regionId, x: Math.round(x), z: Math.round(z) };
    },
    /** 把玩家挪到最近的指定类型地点旁（冒烟用；走真实坐标，不伪造账本） */
    gotoLocation: (kind: string) => {
      const candidates = host.world.locations.all().filter((l) => l.kind === kind);
      if (candidates.length === 0) return null;
      const player = host.combat.player.position;
      let best = candidates[0];
      let bestDistance = Infinity;
      for (const location of candidates) {
        const distance = Math.hypot(location.anchorWorld.x - player.x, location.anchorWorld.z - player.z);
        if (distance < bestDistance) { best = location; bestDistance = distance; }
      }
      host.combat.player.position.x = best.anchorWorld.x + 1.4;
      host.combat.player.position.z = best.anchorWorld.z;
      return { id: best.locationId, kind: best.kind, distanceBefore: Math.round(bestDistance) };
    },
    /** 世界坐标下的地形三态查询 */
    terrainAt: (x: number, z: number) => host.world.grid.getCellStatus(x + host.world.gridOffset.x, z + host.world.gridOffset.z),
    /**
     * 微单元查询（World Micro 0.2）：这一格是否被细化、格内还剩多少实心微单元（0–1）。
     *
     * 为什么不能只看 terrainAt：terrainAt 走的是**粗格**三态，玩家用火球在岩壁上
     * 啃出半格的坑时，粗格仍然是 solid —— 只看它会把「格内局部破坏」误判成「地形没变」。
     * remaining 是微单元实心占比：1=原封未动，0=整格被啃穿，中间值就是真实的局部缺口。
     * 只读，不提供任何写地形的入口。
     */
    microAt: (x: number, z: number) => readTerrainCell(host.world, x, z),
    /** 世界坐标 → 单元坐标（调试对齐用） */
    cellAt: (x: number, z: number) => host.world.worldToCell(x, z),
  };
}
