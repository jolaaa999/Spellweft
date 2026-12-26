/**
 * WorldGen → WorldCore 的适配层。
 *
 * 职责边界（唯一一份，别在别处复制）：
 * - **坐标**：1 tile = 1 世界单位（cellSize = 1），worldgen 的 tile (x,z) 就是 world-core 的
 *   cell (x,z)，cell 中心在 (x + 0.5, z + 0.5)。世界放大缩小只改 cellSize，不改换算公式。
 * - **Chunk 尺寸**：world-core 的 chunkSize 直接取 worldgen 的 chunkSizeTiles，
 *   这样两边区块一一对应，适配层不需要任何「区块编号重映射」。
 * - **物质**：走 materials.ts 的 key 映射，不假定数字 ID 相同。
 * - **加载顺序**：每个 chunk 都是纯函数生成的，烘焙只写它自己覆盖的格，
 *   所以烘焙顺序不影响结果（有测试钉住）。
 */
import {
  WorldGrid,
  chunkChecksum,
  chunkOriginCell,
  EMPTY_MATERIAL,
  type ChunkGenerator,
  type ChunkStore,
  type MaterialId,
  type StoredChunkEntry,
} from "@spellweft/world-core";
import {
  generateChunk,
  generateWorld,
  worldChunkRange,
  type GeneratedChunk,
  type GeneratedWorld,
  type TileBounds,
  type Vec2,
  type WorldgenConfig,
} from "@spellweft/worldgen-core";
import type { TerrainService } from "@spellweft/combat-core";
import { createWorldMaterials, type WorldMaterials } from "./materials.ts";
import {
  tileMaterial,
  WorldgenChunkGenerator,
} from "./chunkGenerator.ts";
import {
  ChunkResidencyScheduler,
  DEFAULT_RESIDENCY_CONFIG,
  type ChunkPersistencePort,
  type LoadOutcome,
  type ResidencyConfig,
  type ResidencyHost,
  type ResidencyStats,
  type ResidencyTick,
} from "./residency.ts";
import { LocationDirectory } from "./locations.ts";
import { LocationProgress } from "./locationProgress.ts";
import { createTerrainService } from "./terrainService.ts";
import { makeSpawnFloor } from "./spawnFloor.ts";
import { PLAYER_TERRAIN_FOOTPRINT } from "./constants.ts";

/** 一个 tile 对应多少世界单位。改成非 1 时 cellSize 也要跟着改，两者必须相等。 */
export const CELL_SIZE_PER_TILE = 1;

export interface WorldRuntimeOptions {
  /** 世界种子：同一个种子必须复现同一地形 */
  seedInput: string;
  /** 世界生成配置覆盖（存档必须连同 config 一起保存） */
  config?: Partial<WorldgenConfig>;
  /** 地形材质颜色兜底（未映射到的物质用这个色） */
  fallbackColor?: string;
  /**
   * 外部持久化端口（逐出用）。不配它时：pristine 区块仍可按种子重建后逐出，
   * 但**被改过的区块拒绝逐出**（world-core 的既有约定：宁可报错也不丢地形）。
   */
  chunkStore?: ChunkStore;
  /** 异步写入通道（IndexedDB 等）。没有它调度器不会逐出任何被修改过的区块。 */
  persistence?: ChunkPersistencePort;
  /** 覆盖区域生成器（默认用 worldgen 真实生成流程；测试可注入假生成器） */
  chunkGenerator?: ChunkGenerator;
  /** 驻留调度参数覆盖（半径 / 预算 / 上限） */
  residency?: Partial<ResidencyConfig>;
}

/**
 * 出生点解析结果。
 *
 * 之所以要 `source`：出生点有三种合法来源，排错时必须能一眼看出「这次到底用了哪一条」。
 * 绝不允许「找不到就用区域中心」这种静默兜底——那会得到一个可能站在岩层里的出生点。
 */
export interface SpawnResolution {
  /** 世界坐标（战斗层直接用） */
  readonly x: number;
  readonly z: number;
  /** tile 坐标（权威，便于排查） */
  readonly tile: Vec2;
  readonly source: "location-anchor" | "location-nearby" | "location-entry" | "legacy-region-search";
  /** 用了哪个出生地点（legacy 路径为 null） */
  readonly locationId: string | null;
  /** 校验时用的地形足迹 */
  readonly footprintRadius: number;
}

/** 一次烘焙的统计 */
export interface ChunkBakeInfo {
  readonly chunkX: number;
  readonly chunkZ: number;
  /** 写入的非空气格数 */
  readonly cellsWritten: number;
  readonly regionId: string | null;
  readonly biomeId: string;
}

/**
 * 世界运行时：把随机世界与可破坏地形绑在一起。
 *
 * 它**不是**世界状态的第二份权威：地形格子永远只有 WorldGrid 一份，
 * 这里只负责「按需生成 + 烘焙 + 提供查询入口」。
 */
export class WorldRuntime implements ResidencyHost {
  readonly world: GeneratedWorld;
  readonly grid: WorldGrid;
  readonly materials: WorldMaterials;
  readonly worldChunks: { minChunkX: number; maxChunkX: number; minChunkZ: number; maxChunkZ: number };

  /** 地点目录（worldgen 数据的运行时投影，确定性只读） */
  readonly locations: LocationDirectory;
  /** 地形服务（唯一权威是 grid；这里只是形状转换，出生点校验与战斗层共用同一套判定） */
  readonly terrain: TerrainService;

  private readonly baked = new Set<string>();
  /**
   * 区块 → 它「未被破坏时」的校验和。
   *
   * 为什么需要：烘焙本身也是写格子，所以烘焙后的区块在 WorldGrid 眼里就是 modified，
   * 只靠 modified 标志无法区分「只是加载过」和「被玩家炸过」。存档时把 pristine 区块
   * 交给确定性生成器重建、只落盘真正被改过的区块，需要一个「原始状态」的参照物。
   * 烘焙完成的那一刻正是区块的 pristine 状态，就地记录最省内存也最不容易错位。
   */
  private readonly pristineChecksums = new Map<string, number>();
  private readonly fallbackColor: string;
  private cellsBaked = 0;
  /**
   * 网格单元坐标 → 世界坐标的平移量（单元单位）。
   *
   * 为什么需要它：worldgen 的 tile 坐标从 0 开始（0..767），而战斗层的场地是以原点为中心的
   * 对称范围（±arenaHalfSize）。把世界居中到原点，两张坐标系统才能对上，
   * 战斗层也不用知道「世界其实长在正象限里」。
   */
  readonly centerCellX: number;
  readonly centerCellZ: number;

  constructor(options: WorldRuntimeOptions) {
    this.world = generateWorld(options.seedInput, { config: options.config });
    this.materials = createWorldMaterials(this.world);
    this.fallbackColor = options.fallbackColor ?? "#4b5563";
    // world-core 的区块大小必须与 worldgen 一致，否则适配层要维护两张区块索引表
    this.grid = new WorldGrid({
      chunkSize: this.world.chunkSizeTiles,
      cellSize: CELL_SIZE_PER_TILE,
      materials: this.materials.registry,
    });
    this.worldChunks = worldChunkRange(this.world);
    const span = this.world.chunkSizeTiles * CELL_SIZE_PER_TILE;
    const tileCountX = (this.worldChunks.maxChunkX - this.worldChunks.minChunkX + 1) * span;
    const tileCountZ = (this.worldChunks.maxChunkZ - this.worldChunks.minChunkZ + 1) * span;
    this.centerCellX = this.worldChunks.minChunkX * span + tileCountX / 2;
    this.centerCellZ = this.worldChunks.minChunkZ * span + tileCountZ / 2;
    this.locations = new LocationDirectory(this.world.locations, (tileX, tileZ) => ({
      x: this.cellToWorldX(tileX),
      z: this.cellToWorldZ(tileZ),
    }));
    this.terrain = createTerrainService(this.grid, this.gridOffset);
    this.terrain.spawnFloor = makeSpawnFloor(this.grid, this.gridOffset);

    // 区域生成器与外部存储是「逐出」的两条恢复路径：缺生成器时 pristine 区块无法逐出，
    // 缺存储时被修改的区块无法逐出（world-core 会直接拒绝），所以都作为可选依赖注入。
    this.chunkGenerator = options.chunkGenerator ?? new WorldgenChunkGenerator(this.world, this.materials);
    this.grid.setChunkGenerator(this.chunkGenerator);
    if (options.chunkStore) this.grid.setChunkStore(options.chunkStore);
    this.persistence = options.persistence ?? null;
    this.residency = new ChunkResidencyScheduler(this, {
      config: { ...DEFAULT_RESIDENCY_CONFIG, ...options.residency },
      persistence: this.persistence,
    });
  }

  /** 区域生成器（逐出后按种子重建 pristine 区块） */
  readonly chunkGenerator: ChunkGenerator;
  /** 驻留调度器（每帧 tick 一次；外部可通过它注册保护、读取统计） */
  readonly residency: ChunkResidencyScheduler;
  private readonly persistence: ChunkPersistencePort | null;

  /** 单元坐标 → 世界坐标（取单元中心） */
  cellToWorldX(cellX: number): number {
    return cellX + 0.5 - this.centerCellX;
  }

  cellToWorldZ(cellZ: number): number {
    return cellZ + 0.5 - this.centerCellZ;
  }

  /** 世界坐标 → 单元坐标 */
  worldToCell(worldX: number, worldZ: number): { cellX: number; cellZ: number } {
    return { cellX: Math.floor(worldX + this.centerCellX), cellZ: Math.floor(worldZ + this.centerCellZ) };
  }

  /** 网格查询用的平移量（地形服务把它加到世界坐标上） */
  get gridOffset(): { x: number; z: number } {
    return { x: this.centerCellX, z: this.centerCellZ };
  }

  /** 世界坐标 → 该点所在 chunk（用于流式加载） */
  chunkOf(x: number, z: number): { chunkX: number; chunkZ: number } {
    const span = this.world.chunkSizeTiles * CELL_SIZE_PER_TILE;
    const cell = this.worldToCell(x, z);
    return { chunkX: Math.floor(cell.cellX / span), chunkZ: Math.floor(cell.cellZ / span) };
  }

  isInsideWorld(chunkX: number, chunkZ: number): boolean {
    return (
      chunkX >= this.worldChunks.minChunkX &&
      chunkX <= this.worldChunks.maxChunkX &&
      chunkZ >= this.worldChunks.minChunkZ &&
      chunkZ <= this.worldChunks.maxChunkZ
    );
  }

  /**
   * 区块是否「世界里有记录」：常驻或已逐出都算。
   *
   * 0.3 之后这个判断**不再等于「数据在内存里」**：逐出的区块仍然属于这个世界
   * （存档要枚举它、渲染层知道它存在、生成器能重建它）。要问「此刻能不能读格子」请用 isResident。
   */
  isKnown(chunkX: number, chunkZ: number): boolean {
    return this.baked.has(chunkX + "," + chunkZ);
  }

  /** 兼容旧名：历史上「烘焙」= 「已生成」，现在它的准确含义是 isKnown。 */
  isBaked(chunkX: number, chunkZ: number): boolean {
    return this.isKnown(chunkX, chunkZ);
  }

  /** 区块的逐格数据此刻是否真的在内存里（战斗热路径与渲染重建的判据） */
  isResident(chunkX: number, chunkZ: number): boolean {
    return this.grid.getChunkResidency(chunkX, chunkZ) === "resident";
  }

  /**
   * 把区块标记为「已烘焙」。
   * 存档恢复走的不是烘焙路径（数据是整块写进去的），但表现层与地形查询都依赖这个标志，
   * 所以恢复后必须显式补上，否则渲染层不会为它建网格。
   */
  markChunkBaked(chunkX: number, chunkZ: number): void {
    this.baked.add(chunkX + "," + chunkZ);
  }

  /**
   * 记录区块的原始（pristine）校验和。
   * 烘焙时自动调用；恢复 Modified 区块时由存档层用存档里记下的原始校验和回填，
   * 这样「恢复后再次保存」仍能正确区分 pristine / modified（否则会把整块都当被破坏过）。
   */
  recordChunkBaseline(chunkX: number, chunkZ: number): number | null {
    const chunk = this.grid.getChunk(chunkX, chunkZ);
    if (!chunk) return null;
    const checksum = chunkChecksum(chunk);
    this.pristineChecksums.set(chunkX + "," + chunkZ, checksum);
    return checksum;
  }

  /** 直接写入区块的原始校验和：恢复 Modified 区块时用存档记录的值回填基线 */
  setChunkBaseline(chunkX: number, chunkZ: number, checksum: number): void {
    this.pristineChecksums.set(chunkX + "," + chunkZ, checksum);
  }

  /** 区块当前的校验和；区块不存在返回 null */
  currentChunkChecksum(chunkX: number, chunkZ: number): number | null {
    const chunk = this.grid.getChunk(chunkX, chunkZ);
    return chunk ? chunkChecksum(chunk) : null;
  }

  /** 存档过的原始校验和；没有记录返回 null（说明这个区块不是本局烘焙出来的） */
  baselineChunkChecksum(chunkX: number, chunkZ: number): number | null {
    return this.pristineChecksums.get(chunkX + "," + chunkZ) ?? null;
  }

  /**
   * 区块是否仍处于 pristine 状态。
   * 「没有基线」一律按 modified 处理：宁可多存一份区块数据，也不能把被破坏的地形当成可重建。
   */
  isChunkPristine(chunkX: number, chunkZ: number): boolean {
    // 已逐出的区块看不到逐格数据，但逐出索引里记着它当时用的是哪条恢复路径：
    // "regenerate" 就意味着「逐出时它等于生成器输出」。不把这种情况算进来，
    // 已逐出的 pristine 区块会被误判成 modified，存档里就凭空多出一堆分片。
    const info = this.grid.getEvictedChunkInfo(chunkX, chunkZ);
    if (info) return info.recovery === "regenerate";
    const baseline = this.baselineChunkChecksum(chunkX, chunkZ);
    if (baseline === null) return false;
    return this.currentChunkChecksum(chunkX, chunkZ) === baseline;
  }

  /**
   * 区块当前的权威校验和：常驻算现值，已逐出用逐出时记下的值。
   * 逐出不改变地形数据，所以两者等价——这也是地形摘要能覆盖两种驻留状态的原因。
   */
  knownChunkChecksum(chunkX: number, chunkZ: number): number | null {
    const current = this.currentChunkChecksum(chunkX, chunkZ);
    if (current !== null) return current;
    return this.grid.getEvictedChunkInfo(chunkX, chunkZ)?.checksum ?? null;
  }

  /** 已烘焙区块坐标列表（存档枚举用，顺序按 key 排序保证确定性） */
  bakedChunks(): { chunkX: number; chunkZ: number }[] {
    return Array.from(this.baked)
      .map((key) => {
        const [chunkX, chunkZ] = key.split(",");
        return { chunkX: Number(chunkX), chunkZ: Number(chunkZ) };
      })
      .sort((a, b) => a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
  }

  /**
   * 确保一个区块可用（常驻）。
   *
   * 三种情况都走这里，且都能返回 ChunkBakeInfo（恢复的区块 cellsWritten = 0）：
   * - 未生成 → 跑真实生成器烘焙；
   * - 已逐出 → 按 recovery 读回（生成器重建或载荷），**绝不按 fill 重填**；
   * - 已常驻 → 直接返回 null。
   *
   * 返回 null 表示「越界或本来就在内存里」——调用方不要把它当成错误。
   */
  ensureChunk(chunkX: number, chunkZ: number): ChunkBakeInfo | null {
    if (!this.isInsideWorld(chunkX, chunkZ)) return null;
    if (this.isResident(chunkX, chunkZ)) return null;

    const outcome = this.loadChunkNow(chunkX, chunkZ);
    if (outcome === "outside" || outcome === "blocked" || outcome === "resident") return null;
    if (outcome === "restored") {
      // 恢复的区块不产生「写入格数」，也不该改基线（基线来自存档或首次烘焙）
      return { chunkX, chunkZ, cellsWritten: 0, regionId: null, biomeId: "" };
    }
    const last = this.lastBake;
    if (last && last.chunkX === chunkX && last.chunkZ === chunkZ) return last;
    return { chunkX, chunkZ, cellsWritten: 0, regionId: null, biomeId: "" };
  }

  /**
   * 以世界坐标为中心加载半径内的区块；返回本次新加载的区块坐标。
   *
   * budget 是「本次最多生成几个区块」：单个区块的生成+烘焙实测 4~8ms，
   * 一次补齐 5 个新区块就是 20ms+ 的掉帧。按预算分帧补齐，玩家几乎感知不到，
   * 而半径 2（32 世界单位）远大于一帧的移动距离，不会出现「走到未加载边界」。
   */
  ensureAround(
    x: number,
    z: number,
    radiusChunks: number,
    budget: number = Number.POSITIVE_INFINITY,
  ): { chunkX: number; chunkZ: number }[] {
    const center = this.chunkOf(x, z);
    const loaded: { chunkX: number; chunkZ: number }[] = [];
    const missing: { chunkX: number; chunkZ: number; distance: number }[] = [];
    for (let chunkX = center.chunkX - radiusChunks; chunkX <= center.chunkX + radiusChunks; chunkX += 1) {
      for (let chunkZ = center.chunkZ - radiusChunks; chunkZ <= center.chunkZ + radiusChunks; chunkZ += 1) {
        // 逐出的区块也要重新纳入：它「知道存在」但此刻读不到格子，必须重新加载
        if (this.isResident(chunkX, chunkZ)) continue;
        if (!this.isInsideWorld(chunkX, chunkZ)) continue;
        missing.push({
          chunkX,
          chunkZ,
          distance: Math.hypot(chunkX - center.chunkX, chunkZ - center.chunkZ),
        });
      }
    }
    // 由近到远补齐：先保住玩家脚下与紧邻的区块，远处的下一帧再说
    missing.sort((a, b) => a.distance - b.distance || a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
    for (const target of missing.slice(0, Math.max(0, budget))) {
      if (this.ensureChunk(target.chunkX, target.chunkZ)) {
        loaded.push({ chunkX: target.chunkX, chunkZ: target.chunkZ });
      }
    }
    return loaded;
  }

  /**
   * 把一个 GeneratedChunk 烘进网格。
   *
   * 只写非空气格：空气是网格的默认值，逐格写空气会白白多出 1024 次写操作，
   * 也会把「区块已存在但全空」与「区块未加载」这两种情况混在一起。
   */
  bakeChunk(generated: GeneratedChunk): ChunkBakeInfo {
    // 区块必须先存在：setMaterial 只写，不负责创建
    this.grid.ensureChunk(generated.chunkX, generated.chunkZ, 0, EMPTY_MATERIAL);
    const size = generated.size;
    let cellsWritten = 0;

    for (let localZ = 0; localZ < size; localZ += 1) {
      for (let localX = 0; localX < size; localX += 1) {
        const paletteIndex = generated.tiles[localZ * size + localX] ?? 0;
        const tile = generated.palette[paletteIndex];
        const materialId = tileMaterial(this.materials, tile);
        if (materialId === EMPTY_MATERIAL) continue;
        // cell 坐标 = chunk 原点 + 块内偏移，与 worldgen 的 tile 坐标一一对应
        const cellX = chunkOriginCell(generated.chunkX, size) + localX;
        const cellZ = chunkOriginCell(generated.chunkZ, size) + localZ;
        this.grid.setMaterial(cellX, cellZ, materialId);
        cellsWritten += 1;
      }
    }

    this.cellsBaked += cellsWritten;
    // 同一区块重复烘焙时保留第一次（= 真正的原始状态），避免被二次烘焙覆盖
    const key = generated.chunkX + "," + generated.chunkZ;
    if (!this.pristineChecksums.has(key)) {
      this.recordChunkBaseline(generated.chunkX, generated.chunkZ);
    }
    // 烘焙刚刚把「生成器输出」原样写进网格，此刻它等于 pristine。
    // 必须显式清掉 modified（setMaterial 会把它置位），否则逐出时会误判成
    // 「玩家改过的区块」而强制写一份存储——既浪费空间，也丢掉了零成本重建这条路径。
    // 清不清得对由基线校验和兜底：逐出时的 checksum 与恢复时的重新生成结果必须一致。
    const baked = this.grid.getChunk(generated.chunkX, generated.chunkZ);
    if (baked) baked.modified = false;
    const info: ChunkBakeInfo = {
      chunkX: generated.chunkX,
      chunkZ: generated.chunkZ,
      cellsWritten,
      regionId: generated.regionId,
      biomeId: generated.biomeId,
    };
    this.lastBake = info;
    return info;
  }

  // 物质映射已抽到 chunkGenerator.ts 的 tileMaterial：烘焙与逐出重建必须用同一份规则

  /** 物质 ID → 渲染颜色 */
  colorOf(materialId: MaterialId): string {
    return this.materials.colorOf(materialId) ?? this.fallbackColor;
  }

  get bakedChunkCount(): number {
    return this.baked.size;
  }

  get bakedCellCount(): number {
    return this.cellsBaked;
  }

  /** 新建一份空的地点进度账本（发现/清理/奖励去重） */
  createLocationProgress(): LocationProgress {
    return new LocationProgress(this.locations);
  }

  /** 安全区（出生点/撤离点）：给动态刷怪排除用 */
  safeZones() {
    return this.locations.safeZones();
  }

  /** 确保某个 tile 所在的区块已烘焙（返回新烘焙的信息，已加载则 null） */
  ensureChunkOfTile(tileX: number, tileZ: number): ChunkBakeInfo | null {
    const span = this.world.chunkSizeTiles * CELL_SIZE_PER_TILE;
    return this.ensureChunk(Math.floor(tileX / span), Math.floor(tileZ / span));
  }

  /** 确保一块矩形区域内的所有区块都已烘焙（可达性校验用），返回新烘焙数量 */
  ensureRectBaked(bounds: TileBounds): number {
    const span = this.world.chunkSizeTiles * CELL_SIZE_PER_TILE;
    const minChunkX = Math.floor(bounds.minX / span);
    const maxChunkX = Math.floor(bounds.maxX / span);
    const minChunkZ = Math.floor(bounds.minZ / span);
    const maxChunkZ = Math.floor(bounds.maxZ / span);
    let baked = 0;
    for (let chunkX = minChunkX; chunkX <= maxChunkX; chunkX += 1) {
      for (let chunkZ = minChunkZ; chunkZ <= maxChunkZ; chunkZ += 1) {
        if (this.ensureChunk(chunkX, chunkZ)) baked += 1;
      }
    }
    return baked;
  }

  /**
   * 某个 tile 能否站人：用与战斗层相同的圆形查询 + 三态判定。
   * 未加载按「不能站」处理（未知就是墙），所以调用前要先 ensureChunkOfTile。
   */
  isTileStandable(tileX: number, tileZ: number, footprintRadius: number = PLAYER_TERRAIN_FOOTPRINT): boolean {
    const query = this.terrain.queryCircle(this.cellToWorldX(tileX), this.cellToWorldZ(tileZ), footprintRadius);
    if (query.blocked || query.touchesUnloaded) return false;
    return this.grid.getCellStatus(tileX, tileZ) === "empty";
  }

  /**
   * 出生点。
   *
   * 0.2 之后的正确来源是 `locations[kind="spawn"].anchor`：
   * 它是生成器保证过「落地可站立、且与主通路连通」的格。
   * 但**必须用 World Core 的真实判定复核**——实测存在 tile 采样说 solid、
   * 烘焙后（地点场景落地）却是 empty 的情况，反过来也可能有锚点被场景道具占住。
   *
   * 解析顺序（每一步都真校验，不做静默兜底）：
   * 1. spawn 地点 anchor
   * 2. anchor 周围 safeRadius 内的最近可站格（地点场景内偏移，仍然在同一安全区里）
   * 3. spawn 地点 entry（生成器保证入口是通的）
   * 4. 以上都失败 → 抛错（让问题暴露，而不是把玩家塞进墙里）
   *
   * 没有 spawn 地点的旧版世界（`locations.enabled = false` 或 v0.1 数据）：
   * 走显式的 legacy 路径（起始区域中心环搜），结果同样经过真实网格校验，
   * 并在 `source` 里标明 `legacy-region-search`，绝不假装是地点锚点。
   */
  findSpawnPoint(footprintRadius: number = PLAYER_TERRAIN_FOOTPRINT): SpawnResolution {
    const spawnLocation = this.locations.spawn();
    if (spawnLocation) {
      this.ensureChunkOfTile(spawnLocation.anchor.x, spawnLocation.anchor.z);
      if (this.isTileStandable(spawnLocation.anchor.x, spawnLocation.anchor.z, footprintRadius)) {
        return this.makeSpawn(spawnLocation.anchor, "location-anchor", spawnLocation.locationId, footprintRadius);
      }
      const radius = Math.max(4, spawnLocation.safeRadius);
      const nearby = this.searchStandableRing(spawnLocation.anchor, radius, footprintRadius);
      if (nearby) {
        return this.makeSpawn(nearby, "location-nearby", spawnLocation.locationId, footprintRadius);
      }
      this.ensureChunkOfTile(spawnLocation.entry.x, spawnLocation.entry.z);
      if (this.isTileStandable(spawnLocation.entry.x, spawnLocation.entry.z, footprintRadius)) {
        return this.makeSpawn(spawnLocation.entry, "location-entry", spawnLocation.locationId, footprintRadius);
      }
      throw new Error(
        "出生地点 " +
          spawnLocation.locationId +
          " 的锚点(" +
          spawnLocation.anchor.x +
          "," +
          spawnLocation.anchor.z +
          ")、半径 " +
          radius +
          " 内的邻格、以及入口(" +
          spawnLocation.entry.x +
          "," +
          spawnLocation.entry.z +
          ") 都无法站立；拒绝回退到区域中心",
      );
    }

    // legacy：没有 POI 的世界，用起始区域中心环搜，但同样走真实网格校验
    const start = this.world.regions.find((region) => region.id === this.world.startRegionId) ?? this.world.regions[0];
    if (!start) throw new Error("世界没有任何区域，无法确定出生点");
    const found = this.searchStandableRing({ x: Math.round(start.center.x), z: Math.round(start.center.z) }, 24, footprintRadius);
    if (!found) {
      throw new Error("旧版世界（无 POI）在起始区域中心 24 格内找不到可站立格，拒绝把玩家放进实心地形");
    }
    return this.makeSpawn(found, "legacy-region-search", null, footprintRadius);
  }

  private makeSpawn(tile: Vec2, source: SpawnResolution["source"], locationId: string | null, footprintRadius: number): SpawnResolution {
    return {
      x: this.cellToWorldX(tile.x),
      z: this.cellToWorldZ(tile.z),
      tile: { x: tile.x, z: tile.z },
      source,
      locationId,
      footprintRadius,
    };
  }

  /** 从 center 向外按环搜索最近的可站格（真实网格判定，遇到未加载会先烘焙该区块） */
  private searchStandableRing(center: Vec2, maxRing: number, footprintRadius: number): Vec2 | null {
    for (let ring = 0; ring <= maxRing; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dz = -ring; dz <= ring; dz += 1) {
          // 只扫环，避免重复检查内圈
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const tileX = center.x + dx;
          const tileZ = center.z + dz;
          this.ensureChunkOfTile(tileX, tileZ);
          if (this.isTileStandable(tileX, tileZ, footprintRadius)) return { x: tileX, z: tileZ };
        }
      }
    }
    return null;
  }

  // ───────────────── 驻留（0.4B）：加载 / 逐出 / 统计 ─────────────────

  /** 最近一次烘焙结果：ensureChunk 要把它原样交回给调用方做统计 */
  private lastBake: ChunkBakeInfo | null = null;
  /** 加载失败记录（校验和不符 / 载荷缺失 / 生成器不匹配），供 UI 明确报错 */
  private readonly loadErrors: { chunkX: number; chunkZ: number; message: string }[] = [];

  /**
   * 同步加载一个区块（调度器与 ensureChunk 的唯一入口）。
   *
   * 关键点：`evicted` 但 `persisted === false` 时**不能**调 loadChunk——
   * 那里会以 ChunkRecoveryError 拒绝（「数据还在路上」），
   * 用暂存区里的同一份载荷直接喂回即可，玩家不会因为一次未完成的写事务撞上一堵看不见的墙。
   */
  loadChunkNow(chunkX: number, chunkZ: number): LoadOutcome {
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const outcome = this.#loadChunkNow(chunkX, chunkZ);
    // 只对「真的生成了或恢复了」取样：resident 命中是每帧几十次的空转，
    // 记进去会把平均/P95 稀释成 0.1ms，指标就失去意义了。
    if (outcome === "generated" || outcome === "restored") {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      this.residency.noteLoadLatency(now - startedAt);
    }
    return outcome;
  }

  #loadChunkNow(chunkX: number, chunkZ: number): LoadOutcome {
    if (!this.isInsideWorld(chunkX, chunkZ)) return "outside";
    const key = chunkX + "," + chunkZ;
    const residency = this.grid.getChunkResidency(chunkX, chunkZ);
    if (residency === "resident") {
      this.baked.add(key);
      return "resident";
    }
    try {
      if (residency === "evicted") {
        // 先看会话暂存区：它就是「这台机器上此刻唯一可靠的副本」，
        // 命中就能同步恢复，玩家不会因为 IndexedDB 事务还在跑而撞上一堵看不见的墙。
        // （跨会话时 grid 是新建的，根本没有 evicted 记录，所以这里不需要异步读。）
        const staged = this.persistence?.readStaged({ layer: 0, chunkX, chunkZ });
        if (staged) {
          this.grid.restoreEvictedChunk(chunkX, chunkZ, 0, staged);
          this.baked.add(key);
          return "restored";
        }
        // 暂存区没有：pristine 走生成器重建；配了 ChunkStore 时走存储端口
        const restored = this.grid.loadChunk(chunkX, chunkZ, 0);
        if (!restored) return "blocked";
        this.baked.add(key);
        return "restored";
      }
      // ungenerated：只有这里才真的跑生成器（逐出恢复走的是上面那条分支）
      const generated = generateChunk(this.world, chunkX, chunkZ);
      this.bakeChunk(generated);
      this.baked.add(key);
      return "generated";
    } catch (error) {
      // 恢复失败绝不「凑合着用」：记下来交给 UI 明确报错，并让该区块保持不可用状态
      const message = error instanceof Error ? error.message : String(error);
      this.loadErrors.push({ chunkX, chunkZ, message });
      if (this.loadErrors.length > 32) this.loadErrors.shift();
      return "blocked";
    }
  }

  /** 取走加载失败记录（UI 用它显示「区块恢复失败」而不是静默换地形） */
  drainLoadErrors(): { chunkX: number; chunkZ: number; message: string }[] {
    const out = this.loadErrors.slice();
    this.loadErrors.length = 0;
    return out;
  }

  /**
   * 逐出一个 pristine 区块（零存储：恢复时用生成器重建）。
   * 注意 bakeChunk 已经把 modified 清成 false，所以这里走的是 world-core 的 regenerate 路径；
   * 万一区块其实被改过（基线校验和变化），world-core 会拒绝并要求走持久化路径。
   */
  evictRegenerableChunk(chunkX: number, chunkZ: number): boolean {
    try {
      this.grid.evictChunk(chunkX, chunkZ, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** 拷贝一份载荷（常驻或已逐出都支持；不改驻留状态、不发事件） */
  readChunkPayload(chunkX: number, chunkZ: number): StoredChunkEntry | null {
    try {
      return this.grid.readEvictedChunkData(chunkX, chunkZ, 0) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * 落盘确认后释放逐格数据：先 detach（persisted=false）再 markChunkPersisted。
   * 两行必须一起出现——分开调用就会出现「内存没了、存储也没认」的窗口。
   */
  detachPersistedChunk(chunkX: number, chunkZ: number): boolean {
    // 守门：暂存区里没有这份载荷就绝不释放逐格数据。
    // 这一条就是「唯一有效数据」的判据——没有它，一次忘记 stage 的调用
    // 就能把玩家炸出来的地形变成「内存没有、存储也没有」。
    const staged = this.persistence?.readStaged({ layer: 0, chunkX, chunkZ });
    if (!staged) return false;
    // 复核「暂存的是不是此刻的内容」。
    // stage → detach 之间隔着一次 IndexedDB 事务（实测约 90ms/块），窗口内这个区块
    // 完全可能又被写过（爆炸、玩家挖掘、maxResidentChunks 兜底逐出更靠近玩家的区块）。
    // 不比对就 detach 会留下「存储里是旧副本、逐出索引里是新 checksum」的组合：
    // 之后每次恢复都在 assertChecksum 抛错 → 该区块永久变成隐形墙，且之后所有存档都会失败。
    const current = this.currentChunkChecksum(chunkX, chunkZ);
    if (current !== null && current !== staged.checksum) return false;
    try {
      this.grid.detachChunk(chunkX, chunkZ, 0);
      this.grid.markChunkPersisted(chunkX, chunkZ, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** 世界里有记录的区块（常驻 ∪ 已逐出）：存档枚举用，绝不包含「从未生成」 */
  knownChunks(): { chunkX: number; chunkZ: number }[] {
    const list: { chunkX: number; chunkZ: number }[] = [];
    this.grid.forEachChunk((chunk) => list.push({ chunkX: chunk.chunkX, chunkZ: chunk.chunkZ }));
    for (const info of this.grid.evictedChunks()) list.push({ chunkX: info.chunkX, chunkZ: info.chunkZ });
    list.sort((a, b) => a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
    return list;
  }

  /** 逐出通知（表现层据此销毁该区块的网格与装饰） */
  drainEvictedChunks(): { layer: number; x: number; z: number }[] {
    return this.grid.drainEvictedChunks();
  }

  /** world-core 的内存账目（常驻逐格字节数会随逐出真实下降） */
  memoryUsage() {
    return this.grid.memoryUsage();
  }

  /** 每帧一次：加载玩家周围、逐出远处。冻结模拟期间不要调（快照枚举需要稳定驻留状态）。 */
  tickResidency(centerX: number, centerZ: number, nowMs: number): ResidencyTick {
    return this.residency.tick({ x: centerX, z: centerZ }, nowMs);
  }

  residencyStats(): ResidencyStats {
    return this.residency.stats();
  }

  /** 世界在水平方向的半边长（世界单位）：战斗层的 arenaHalfSize 用它 */
  halfExtent(): number {
    const span = this.world.chunkSizeTiles * CELL_SIZE_PER_TILE;
    const halfW = ((this.worldChunks.maxChunkX - this.worldChunks.minChunkX + 1) * span) / 2;
    const halfH = ((this.worldChunks.maxChunkZ - this.worldChunks.minChunkZ + 1) * span) / 2;
    return Math.min(halfW, halfH);
  }
}
