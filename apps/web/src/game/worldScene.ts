import {
  Color3,
  Mesh,
  StandardMaterial,
  VertexData,
  type Scene,
  type Texture,
} from "../render/runtime";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { TerrainSight } from "./terrainSight";
import type { ArtLibrary, UvRect } from "./artAssets";
import {
  createForestMaterials,
  ForestMaterials,
  MASK_E,
  MASK_N,
  MASK_S,
  MASK_W,
  SIDE_V_BOTTOM,
  SIDE_V_TOP,
  TILE_UNITS,
  type ForestMaterialSet,
} from "./forestMaterials";
import { fbm2, hash2, valueNoise } from "./noise";
import {
  biomeOfChunk,
  fringeTileIdForMaterial,
  groundIdForBiome,
  groundTintForBiome,
  patchGroundIdForBiome,
  sideTileIdForMaterial,
  tileIdForMaterial,
  type RegionLike,
} from "./terrainArt";
import { decorateWallBuffers } from "./wallVariation";
import { canopyLight, groundShade, RIDGE_HEIGHT as BLOCK_HEIGHT, shapeRidge } from "./ridgeModel";
import { createDetailMaterial, TerrainDetails } from "./terrainDetails";
import { crestColor, surfaceFor, SurfaceFloor } from "./biomeSurface";
import { crestUv, sculptCliff } from "./biomes/escarpment";
import { trailFragments } from "./biomes/traces";
import { BiomeMaterials } from "./biomes/materials";
import { Boundary, meadowUv } from "./biomes/boundary";
import { attachWash, bindWash, type Wash } from "./biomes/wash";
import { ForestShadow, gladeColor, trailAt } from "./forestFloor";
import { sculptForest } from "./forest/stoneEdge";
import { inlayTrail } from "./forest/oldRoad";
import { exposedRuns, RimSamples, RIM_SIDES } from "./forest/rimSamples";
import { woodlandRoute } from "./forest/route";
import { crownClipsMarker, markerClearance, type MarkerClearance } from "./forestLantern";

/**
 * 地形渲染层（美术版，Art-0.3 材质包路径）。
 *
 * 三条边界：
 * - **只读** WorldGrid：不写任何地形状态（地形唯一的写入方是战斗/地形核心）。
 * - **按区块建网格**：一个区块只建"方块顶面 / 方块侧面 / 地面 / 两层覆盖 / 草皮悬边"，
 *   绝不为单个格子建 Mesh。
 * - **分帧重建**：脏区块排队重建，每帧只处理固定数量，避免爆炸后同帧重建一堆区块。
 */

/** 侧壁顶部的明度（贴图已经是中性亮度，顶部不再额外压暗） */
const SIDE_TOP_SHADE = 1.0;
/** 侧壁底部的明度：墙根压暗，相当于画上去的环境遮蔽（材质包岩壁本身偏暗，别压太狠） */
const SIDE_BOTTOM_SHADE = 0.49;
/**
 * 侧壁 UV 的纵向裁切带，显式传给 decorateWallBuffers。
 * 这里不再让墙变体模块自己猜"这批缓冲是不是侧壁"（薄顶面会误判），
 * 而是由建墙的这两条路径直接声明：pushSide 出来的缓冲是侧壁，顶面不是。
 */
const SIDE_V_BAND: readonly [number, number] = [SIDE_V_BOTTOM, SIDE_V_TOP];
/** 地面高度：略微抬起，避免和竞技场底板 z-fighting */
const GROUND_Y = 0.02;
/** 草叶细节层高度：压在底色之上、泥土之下，避免两层互相闪烁 */
const LITTER_Y = 0.042;
/** 泥土覆盖层高度：比底色高一点点就能稳定压住，不需要大位移 */
const DIRT_Y = 0.05;
/** 墙顶草皮悬边下垂的高度 */
const FRINGE_HEIGHT = 0.34;
/** 草皮悬边的顶端高度：比方块顶面再高 0.05，让草叶"探出"墙沿 */
const LIP_TOP = BLOCK_HEIGHT + 0.05;
/** 地面细分：每格切成 GROUND_SUBDIV×GROUND_SUBDIV 个四边形，顶点的明暗才连得起来 */
const GROUND_SUBDIV = 2;
/** 旧 atlas 路径的地面贴图密度（材质包路径改用 TILE_UNITS 世界 UV） */
const GROUND_TILING = 0.36;
/** 重建时向外多取几格邻居：算遮挡/过渡要用，否则区块边界会出现硬边 */
const PAD = 3;
/** 旧路径地面斑块的扇形段数 */
const PATCH_SEGMENTS = 10;
/** 每帧最多重建几个区块：重建比地形模拟贵一个数量级，必须限流 */
const MAX_REBUILDS_PER_FRAME = 2;
/**
 * 每帧最多重建几个微块。
 * 一个微块最多 64×64 个微单元，建一次比区块便宜，但仍不能一帧把整片爆炸全建完；
 * 4 个块 ≈ 一次火球炸出的全部微块，玩家看到的是「这一发炸完立刻有坑」。
 */
const MAX_MICRO_REBUILDS_PER_FRAME = 4;

/** 把值夹到 0..1 */
function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * 逐格明度扰动：只有一张图块时整片方块会"一模一样"，
 * 用格坐标哈希做轻微明暗差（±6%）就能打散这种重复感，不增加任何贴图。
 */
function cellShade(cellX: number, cellZ: number): number {
  let h = (cellX * 73856093) ^ (cellZ * 19349663);
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return 0.94 + ((h >>> 0) % 1000) / 1000 * 0.12;
}

/**
 * 泥土覆盖强度 0..1（按**点**求值，不是按格）。
 *
 * 为什么必须按点：覆盖层的顶点 alpha 由这里给出。如果按"每格一个常量"，
 * 相邻两格的 alpha 就会有一道台阶，几百个台阶连起来就是一格一格的网格
 * ——这正是 Art-0.3 要消灭的棋盘格。按点求值后相邻格共享角点的值，alpha 连续。
 *
 * occlusion 是遮挡采样器（0..1，墙根大），负责"墙根露土"。
 */
function dirtCoverage(
  cellX: number,
  cellZ: number,
  occlusion: (pointX: number, pointZ: number) => number,
): number {
  const bare = fbm2(cellX * 0.088, cellZ * 0.088, 211);
  const patch = clamp01((bare - 0.525) / 0.22);
  const wall = clamp01(occlusion(cellX, cellZ) / 1.6);
  return clamp01(Math.max(patch * 0.76, wall * 0.87));
}

/**
 * 草叶细节层的覆盖强度 0..1。
 *
 * 这一层是**全地面覆盖**的，不是一个"斑块"：
 * grass_base_clean 是一张被放大过的软纹理，单独铺满整片地面时既平又单调，
 * 再叠一张不同尺度、不同笔触的草叶图（grass_herbs_02）并把强度压在 0.2~0.55，
 * 才是打散"整片贴图重复感"的正解 —— 单靠噪声调色只会让地面更糊。
 * 低频噪声只负责"哪里草叶更密"，不会让覆盖中断。
 */
function detailCoverage(cellX: number, cellZ: number): number {
  const zone = fbm2(cellX * 0.045, cellZ * 0.045, 223);
  const fine = fbm2(cellX * 0.13, cellZ * 0.13, 229);
  return clamp01(0.34 + zone * 0.34 + fine * 0.14);
}

type TerrainShade = Pick<ForestShadow, "at">;

function woodlandShade(runtime: WorldRuntime, span: number, originX: number, originZ: number,
  reserved?: MarkerClearance, biome = "forest", edge?: Boundary, casters?: number[]): TerrainShade {
  const grid = runtime.grid;
  const cast = (source: string, layer = 0) => new ForestShadow(span, runtime.cellToWorldX(originX) - 0.5, runtime.cellToWorldZ(originZ) - 0.5,
    (i, j) => grid.getCellAtCell(originX + i, originZ + j).material !== 0,
    (i, j) => {
      const x = originX + i, z = originZ + j;
      if (edge?.neighbors.length && edge.source(runtime.cellToWorldX(x), runtime.cellToWorldZ(z)) !== source) return false;
      if (crownClipsMarker(reserved, runtime.cellToWorldX(x), runtime.cellToWorldZ(z))) return false;
      if (grid.isMicroRefinedAtCell(x, z)) {
        const block = grid.micro.blockForCell(x, z);
        if (!block) return false;
        const { blockCells, microPerCell } = grid.micro.layout;
        const summary = grid.micro.cellSummary(block, x - block.mx * blockCells, z - block.mz * blockCells);
        if (summary.solidCount !== microPerCell ** 2) return false;
      }
      // ForestShadow 扫描的外圈宽五格。按投影层和有序位置记录全部实际投影者。
      casters?.push(((span + 10) * layer + j + 5) * (span + 10) + i + 5);
      return true;
    }, source);
  const own = cast(biome);
  if (!edge?.neighbors.length) return own;
  const others = edge.neighbors.map((name, index) => cast(name, index+1));
  return {
    at(x, z) {
      let shade = own.at(x, z);
      for (const neighbor of others) shade = Math.max(shade, neighbor.at(x, z));
      return shade;
    },
  };
}

/** 大格与微块共享同一套岩面噪声、角点苔色和边缘遮蔽，切换精度时不改变远景。 */
function ridgeColors(
  localX: number, localZ: number, x0: number, z0: number, x1: number, z1: number,
  tiled: boolean, shade: number, wallTopTint: Color3, surface: ReturnType<typeof surfaceFor>,
  solidIn: (x: number, z: number) => boolean,
  trees?: TerrainShade,
): Color3[] {
  // 暴露的边缘压暗当作 AO。注意别压过头：一根孤立的 1×1 石柱八个方向全暴露，
  // 旧系数（0.06×1.6）会把它算到 0.23，配上材质包本来就偏暗的岩面就是一块黑。
  let edgeOcc = 0;
  if (!trees && !surface) {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dz === 0) continue;
        if (!solidIn(localX + dx, localZ + dz)) edgeOcc += dx !== 0 && dz !== 0 ? 0.02 : 0.05;
      }
    }
  }
  const topShade = Math.max(0.6, 1 - edgeOcc * 0.9);
  // 岩面没有可平铺的细节纹理，明暗不均匀感只能靠顶点色：
  // 两层噪声（大块起伏 + 细碎斑驳）叠出"石头有明有暗"的观感
  const wallTone = (wx: number, wz: number): number =>
    tiled
      ? 0.74 + fbm2(wx * 0.23, wz * 0.23, 97) * 0.34 + fbm2(wx * 0.83, wz * 0.83, 101) * 0.12
      : shade;
  // 四个角各取一次，墙顶的明暗就跨格连续了
  return [x0, x0, x1, x1].map((wx, index) => {
    const wz = index === 0 || index === 3 ? z0 : z1;
    const tone = wallTone(wx, wz) * topShade;
    // 共角点以周围四格判断暴露程度，成片苔斑会自然跨过格子和区块边界。
    const i = localX + (index > 1 ? 1 : 0);
    const j = localZ + (index === 1 || index === 2 ? 1 : 0);
    const rim = tiled && !(solidIn(i - 1, j - 1) && solidIn(i, j - 1) && solidIn(i - 1, j) && solidIn(i, j));
    if (surface) {
      const hue = crestColor(surface, wx, wz, rim, tone);
      const obscurity = trees?.at(i, j) ?? 0;
      return new Color3(hue.r * (1 - obscurity * .45), hue.g * (1 - obscurity * .41), hue.b * (1 - obscurity * .32));
    }
    const moss = tiled ? canopyLight(wx, wz) : 0;
    if (trees) {
      const sun = (0.83 + moss * 0.39 - Number(rim) * 0.09) * tone;
      const cast = trees.at(i, j);
      return new Color3((0.45 + moss * 0.42 + Number(rim) * 0.16) * sun * (1 - cast * 0.67),
        (0.72 + moss * 0.27 + Number(rim) * 0.21) * sun * (1 - cast * 0.57),
        (0.73 - moss * 0.22) * sun * (1 - cast * 0.34));
    }
    const edge = rim ? 0.21 + fbm2(wx * 0.63, wz * 0.63, 1063) * 0.7 : 0;
    return new Color3((wallTopTint.r + moss * 0.32 + edge * 0.4) * tone,
      (wallTopTint.g + moss * 0.17 + edge * 0.54) * tone,
      (wallTopTint.b - moss * 0.25 - edge * 0.21) * tone);
  });
}

/** 微块坐标（与 world-core 的 MicroBlockAddress 同构；这里只需要两个数字，不额外引依赖） */
interface MicroBlockRef {
  readonly mx: number;
  readonly mz: number;
}

/** 微块接手顶面、侧面及其上的装饰和投影，生命周期一致。 */
interface MicroBlockEntry {
  top: Mesh | null;
  side: Mesh | null;
  details: Mesh[];
  revision: number;
  rim: RimSamples;
}

function sameValues(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

interface ChunkMeshEntry {
  readonly occupied: Uint8Array;
  readonly refined: Uint8Array;
  readonly casters: number[];
  /** 方块顶面（旧路径里顶面+侧面合并在这块） */
  top: Mesh | null;
  /** 方块侧面（仅材质包路径拆分） */
  side: Mesh | null;
  ground: Mesh | null;
  /** 过渡覆盖层 A：泥土（旧路径里放"斑块层"） */
  overlayA: Mesh | null;
  /** 过渡覆盖层 B：落叶（旧路径为 null） */
  overlayB: Mesh | null;
  /** 墙顶草皮悬边（旧路径里放"草带"） */
  lip: Mesh | null;
  revision: number;
  rim?: RimSamples;
}

/** 区块重建回调：植被/装饰层靠它跟着地形一起刷新 */
export interface TerrainViewHooks {
  onChunkRebuilt?: (chunkX: number, chunkZ: number, sameScenery: boolean) => void;
}

export class WorldTerrainView {
  private readonly scene: Scene;
  private readonly runtime: WorldRuntime;
  private readonly terrainMaterial: StandardMaterial;
  private readonly unknownMaterial: StandardMaterial;
  private readonly fringeMaterial: StandardMaterial;
  private readonly groundMaterials = new Map<string, StandardMaterial>();
  private readonly patchMaterials = new Map<string, StandardMaterial>();
  private readonly chunkMeshes = new Map<string, ChunkMeshEntry>();
  private readonly microMeshes = new Map<string, MicroBlockEntry>();
  private microDetailMaterial: StandardMaterial | null = null;
  private readonly unknownMeshes = new Map<string, Mesh>();
  private readonly microQueue: MicroBlockRef[] = [];
  private readonly microQueued = new Set<string>();
  private readonly queue: { chunkX: number; chunkZ: number }[] = [];
  private readonly queued = new Set<string>();
  private readonly sight = new TerrainSight();
  private readonly distant = new Map<string, { chunkX: number; chunkZ: number }>();
  private regions: readonly RegionLike[];
  private hooks: TerrainViewHooks = {};
  private art: ArtLibrary | null = null;
  private forestLibrary: ForestMaterials | null = null;
  private forestSkin: ForestMaterialSet | null = null;
  private readonly biomeSkin = new BiomeMaterials();
  private rebuilds = 0;
  private microRebuilds = 0;

  constructor(scene: Scene, runtime: WorldRuntime) {
    this.scene = scene;
    this.runtime = runtime;
    this.regions = (runtime.world.regions ?? []) as unknown as readonly RegionLike[];

    // 顶点色与贴图相乘：顶面用白色，侧面压暗，既保留贴图细节又有高度感
    this.terrainMaterial = new StandardMaterial("mat.terrain", scene);
    this.terrainMaterial.diffuseColor = new Color3(1, 1, 1);
    this.terrainMaterial.specularColor = new Color3(0.04, 0.04, 0.06);
    this.terrainMaterial.emissiveColor = new Color3(0.05, 0.05, 0.06);
    this.terrainMaterial.backFaceCulling = true;

    // 墙顶植被（旧 atlas 路径）：一条从墙顶垂下的草带，底边靠顶点 alpha 淡出
    this.fringeMaterial = new StandardMaterial("mat.fringe", scene);
    this.fringeMaterial.diffuseColor = new Color3(1, 1, 1);
    this.fringeMaterial.specularColor = new Color3(0, 0, 0);
    this.fringeMaterial.emissiveColor = new Color3(0.04, 0.05, 0.04);
    this.fringeMaterial.disableDepthWrite = true;
    this.fringeMaterial.backFaceCulling = false;

    this.unknownMaterial = new StandardMaterial("mat.unknown", scene);
    this.unknownMaterial.diffuseColor = new Color3(0.06, 0.06, 0.1);
    this.unknownMaterial.emissiveColor = new Color3(0.1, 0.08, 0.18);
    this.unknownMaterial.specularColor = new Color3(0, 0, 0);
    this.unknownMaterial.alpha = 0.85;
  }

  setHooks(hooks: TerrainViewHooks): void {
    this.hooks = hooks;
  }

  /**
   * 装入美术资源后必须整体重建：已建好的网格还是纯色的，
   * 不重建会出现「半张贴图半张纯色」的割裂画面。
   */
  setArt(art: ArtLibrary | null): void {
    this.art = art;
    this.terrainMaterial.diffuseTexture = art?.atlas("terrain") ?? null;
    this.fringeMaterial.diffuseTexture = art?.atlas("terrain") ?? null;
    this.terrainMaterial.emissiveColor = art ? new Color3(0.04, 0.045, 0.05) : new Color3(0.1, 0.1, 0.12);
    this.rebuildExisting();
  }

  /**
   * 装入森林材质包（Art-0.3）。
   * 传 null 表示没有材质包，地形退回 Art-0.2 的 atlas 路径 —— 这是刻意的降级开关，
   * 不能让"美术资源加载失败"变成"地面消失"。
   */
  setForestMaterials(library: ForestMaterials | null): void {
    this.forestLibrary = library;
    this.biomeSkin.dispose();
    this.forestSkin?.dispose();
    this.forestSkin = library ? createForestMaterials(this.scene, library) : null;
    if (this.forestSkin) {
      attachWash(this.forestSkin.groundBase, "ground");
      attachWash(this.forestSkin.mossTop, "crest");
      attachWash(this.forestSkin.mossSide, "wall");
    }
    this.rebuildExisting();
  }

  /** 材质换了必须把旧网格整个丢掉重建（revision 未变会被跳过） */
  private rebuildExisting(): void {
    const keys = [...this.chunkMeshes.keys()];
    for (const entry of this.chunkMeshes.values()) this.disposeEntry(entry);
    this.chunkMeshes.clear();
    for (const key of keys) {
      const [chunkX, chunkZ] = key.split(",").map(Number);
      this.markChunk(chunkX, chunkZ);
    }
    // 驻留区块重建时会补排覆盖它的微块，不能直接枚举还在内存里的已逐出微块数据。
    this.clearMicroMeshes();
  }

  /**
   * 全量重建：切换或恢复世界后必须调用（Integration-0.4A 的恢复链路依赖它）。
   *
   * 与 rebuildExisting 的区别：那个只重建「已经有网格的区块」，
   * 而恢复出来的世界一个网格都没有、也没有脏标记 —— 必须按当前驻留状态重新排队，
   * 否则玩家会看到「脚下没有地形，却撞得到墙」。返回入队数量。
   */
  rebuildAll(): number {
    for (const entry of this.chunkMeshes.values()) this.disposeEntry(entry);
    this.chunkMeshes.clear();
    this.clearMicroMeshes();
    for (const mesh of this.unknownMeshes.values()) mesh.dispose();
    this.unknownMeshes.clear();
    this.queue.length = 0;
    this.queued.clear();
    this.distant.clear();
    for (const chunk of this.runtime.knownChunks()) {
      // 已逐出的区块没有逐格数据，画不出东西；它的网格由逐出流程负责释放
      if (!this.runtime.isResident(chunk.chunkX, chunk.chunkZ)) continue;
      this.markChunk(chunk.chunkX, chunk.chunkZ);
    }
    return this.queue.length;
  }

  /**
   * 释放一个区块的渲染资源（该区块被逐出时调用）。
   *
   * 只销毁这个区块自己的网格。材质是**跨区块共享**的（terrain / fringe / unknown /
   * ground.* / patch.* 以及材质包里的岩壁与草皮），碰它们会让其它区块一起变白或丢贴图，
   * 所以这里绝不 dispose 任何材质或纹理。
   */
  releaseChunk(chunkX: number, chunkZ: number): void {
    const key = chunkX + "," + chunkZ;
    const existing = this.chunkMeshes.get(key);
    if (existing) {
      this.disposeEntry(existing);
      this.chunkMeshes.delete(key);
    }
    // 队列里还没重建的也要撤掉：否则下一帧会为一个已不在内存里的区块建网格
    const queuedAt = this.queue.findIndex((item) => item.chunkX === chunkX && item.chunkZ === chunkZ);
    if (queuedAt >= 0) this.queue.splice(queuedAt, 1);
    this.queued.delete(key);
    this.distant.delete(key);
    this.forChunkBlocks(chunkX, chunkZ, (mx, mz) => {
      const blockKey = mx + "," + mz;
      const entry = this.microMeshes.get(blockKey);
      if (entry) {
        this.disposeMicroEntry(entry);
        this.microMeshes.delete(blockKey);
      }
      if (!this.microQueued.delete(blockKey)) return;
      const index = this.microQueue.findIndex((item) => item.mx === mx && item.mz === mz);
      if (index >= 0) this.microQueue.splice(index, 1);
    });
    const unknown = this.unknownMeshes.get(key);
    if (unknown) {
      unknown.dispose();
      this.unknownMeshes.delete(key);
    }
    this.refreshOutside(chunkX, chunkZ, false);
  }

  /** 相邻网格只在受影响的共边确实改变时入队，仍受原有分帧预算限制。 */
  private refreshOutside(x: number, z: number, micro: boolean): void {
    const visitMicro = (mx: number, mz: number, side: number) => {
      const entry = this.microMeshes.get(mx + "," + mz);
      if (!entry || entry.revision < 0 || !entry.rim.changed(side)) return;
      entry.revision = -1;
      this.markMicroBlock(mx, mz);
    };
    for (let i = 0; i < RIM_SIDES.length; i++) {
      const [dx, dz] = RIM_SIDES[i];
      const nx = x + dx, nz = z + dz;
      const side = i ^ 1;
      if (micro) {
        visitMicro(nx, nz, side);
        continue;
      }
      const entry = this.chunkMeshes.get(nx + "," + nz);
      // 同帧另一个邻区也可能改变已排队区块的另一侧，仍要逐侧检查它覆盖的微块。
      if (!entry?.rim?.changed(side)) continue;
      entry.revision = -1;
      this.markChunk(nx, nz);
      // 逐出和重新驻留时，细化过的邻块没有自己的 dirty 通知。
      this.forChunkBlocks(nx, nz, (mx, mz) => visitMicro(mx, mz, side));
    }
  }

  /** 把一个区块标记为需要重建（新烘焙或地形被破坏） */
  markChunk(chunkX: number, chunkZ: number): void {
    const key = chunkX + "," + chunkZ;
    if (this.queued.has(key)) return;
    this.queued.add(key);
    this.queue.push({ chunkX, chunkZ });
  }

  /** 把一个微块标记为需要重建（微单元被破坏、或材质包换了） */
  markMicroBlock(mx: number, mz: number): void {
    const key = mx + "," + mz;
    if (this.microQueued.has(key)) return;
    this.microQueued.add(key);
    this.microQueue.push({ mx, mz });
  }

  /** 仅访问覆盖当前区块的微块地址，默认 32/16 布局固定为四个，负坐标向下取整。 */
  private forChunkBlocks(chunkX: number, chunkZ: number, visit: (mx: number, mz: number) => void): void {
    const layout = this.runtime.grid.micro.layout;
    if (!layout) return;
    const span = this.runtime.world.chunkSizeTiles;
    const size = layout.blockCells;
    const lastX = Math.floor(((chunkX + 1) * span - 1) / size);
    const lastZ = Math.floor(((chunkZ + 1) * span - 1) / size);
    for (let mz = Math.floor(chunkZ * span / size); mz <= lastZ; mz++) {
      for (let mx = Math.floor(chunkX * span / size); mx <= lastX; mx++) visit(mx, mz);
    }
  }

  private disposeMicroEntry(entry: MicroBlockEntry): void {
    entry.top?.dispose();
    entry.side?.dispose();
    for (const mesh of entry.details) mesh.dispose();
  }

  private clearMicroMeshes(): void {
    for (const entry of this.microMeshes.values()) this.disposeMicroEntry(entry);
    this.microMeshes.clear();
    this.microQueue.length = 0;
    this.microQueued.clear();
  }

  /**
   * 每帧调用：消费地形脏区块 + 处理重建队列。
   * 返回本帧重建的区块数（性能面板要用）。
   */
  sync(focus?: { x: number; z: number }, aspect?: number, duel = false): number {
    const grid = this.runtime.grid;
    for (const address of grid.drainDirtyChunks()) {
      this.markChunk(address.x, address.z);
      this.refreshOutside(address.x, address.z, false);
    }
    // 微块是独立的重建单位：区块只在「第一次细化」时脏一次，
    // 之后坑继续变大只重建这一个微块，不会牵动整个区块。
    for (const address of grid.drainDirtyMicroBlocks()) {
      this.markMicroBlock(address.mx, address.mz);
      this.refreshOutside(address.mx, address.mz, true);
    }

    if (focus && aspect !== undefined && aspect > 0 && Number.isFinite(aspect)) {
      const span = this.runtime.world.chunkSizeTiles;
      const { cellX, cellZ } = this.runtime.worldToCell(focus.x, focus.z);
      const moved = this.sight.update(cellX, cellZ, aspect, duel);
      if (moved) {
        for (const [key, target] of this.distant) {
          if (!this.sight.includes(target.chunkX, target.chunkZ, span)) continue;
          this.distant.delete(key);
          this.queue.push(target);
        }
      }
      // queued 统一去重，逐出会从两处撤掉。已生成的地形始终走原有脏队列。
      for (let i = this.queue.length - 1; i >= 0; --i) {
        const target = this.queue[i];
        if (this.sight.includes(target.chunkX, target.chunkZ, span)) continue;
        const key = target.chunkX + "," + target.chunkZ;
        if (this.chunkMeshes.has(key)) continue;
        this.distant.set(key, target);
        this.queue.splice(i, 1);
      }
    } else if (this.distant.size) {
      // 无相机的工具和显式全量同步仍然可以排空驻留区块。
      for (const target of this.distant.values()) this.queue.push(target);
      this.distant.clear();
    }
    // 首屏、换肤、大步跨区或宽屏切换都先顾及最近几块。原有每帧预算不变。
    if (focus && this.queue.length > MAX_REBUILDS_PER_FRAME && (this.chunkMeshes.size === 0 || aspect !== undefined)) {
      const { cellX, cellZ } = this.runtime.worldToCell(focus.x, focus.z);
      const span = this.runtime.world.chunkSizeTiles;
      const distanceSq = ({ chunkX, chunkZ }: { chunkX: number; chunkZ: number }) =>
        ((chunkX + 0.5) * span - cellX - 0.5) ** 2 + ((chunkZ + 0.5) * span - cellZ - 0.5) ** 2;
      this.queue.sort((a, b) => distanceSq(a) - distanceSq(b));
    }

    let rebuiltNow = 0;
    while (this.queue.length > 0 && rebuiltNow < MAX_REBUILDS_PER_FRAME) {
      const next = this.queue.shift();
      if (!next) break;
      this.queued.delete(next.chunkX + "," + next.chunkZ);
      this.rebuildChunk(next.chunkX, next.chunkZ);
      rebuiltNow += 1;
    }

    let microRebuiltNow = 0;
    while (this.microQueue.length > 0 && microRebuiltNow < MAX_MICRO_REBUILDS_PER_FRAME) {
      const next = this.microQueue.shift();
      if (!next) break;
      this.microQueued.delete(next.mx + "," + next.mz);
      this.rebuildMicroBlock(next.mx, next.mz);
      microRebuiltNow += 1;
    }
    this.microRebuilds += microRebuiltNow;
    this.rebuilds += rebuiltNow;
    return rebuiltNow + microRebuiltNow;
  }

  /** 地面材质按贴图 ID 缓存：同一区域共用一份材质，避免反复编译着色器 */
  private groundMaterial(groundId: string): StandardMaterial | null {
    if (!this.art) return null;
    const texture = this.art.ground(groundId) ?? this.art.ground("ground.grass");
    if (!texture) return null;
    const cached = this.groundMaterials.get(groundId);
    if (cached) {
      if (cached.diffuseTexture !== texture) cached.diffuseTexture = texture;
      return cached;
    }
    const material = new StandardMaterial("mat.ground." + groundId, this.scene);
    material.diffuseTexture = texture as Texture;
    material.diffuseColor = new Color3(0.9, 0.93, 0.88);
    material.specularColor = new Color3(0.02, 0.02, 0.03);
    material.emissiveColor = new Color3(0.045, 0.05, 0.045);
    this.groundMaterials.set(groundId, material);
    return material;
  }

  /** 斑块层材质（旧 atlas 路径）：必须走 alpha 混合，边缘靠顶点 alpha 淡出 */
  private patchMaterial(groundId: string): StandardMaterial | null {
    if (!this.art) return null;
    const texture = this.art.ground(groundId);
    if (!texture) return null;
    const cached = this.patchMaterials.get(groundId);
    if (cached) {
      if (cached.diffuseTexture !== texture) cached.diffuseTexture = texture;
      return cached;
    }
    const material = new StandardMaterial("mat.patch." + groundId, this.scene);
    material.diffuseTexture = texture as Texture;
    material.diffuseColor = new Color3(1.02, 1.04, 1);
    material.specularColor = new Color3(0, 0, 0);
    material.emissiveColor = new Color3(0.04, 0.045, 0.04);
    material.disableDepthWrite = true;
    this.patchMaterials.set(groundId, material);
    return material;
  }

  /**
   * 建/重建一个微块的网格（World Micro 0.2）。
   *
   * 几何策略（为什么不是无脑逐微单元）：
   * - **完整格**仍画一个整格四边形：细化后的整块地形有 256 格，
   *   逐微单元会变成 4096 个四边形、顶点数翻 16 倍，而这些面根本看不出区别；
   * - **残缺格**才拆成 4×4 个 0.25 四边形，坑沿的锯齿就是玩家看到的"被啃掉"；
   * - 侧面按"实心微单元朝向空气的那一面"生成——洞壁因此是竖直的，
   *   与整格地形的侧壁规则一致，不会出现悬空的面。
   * 顶面/侧面同样复用区块网格的材质与贴图 UV 规则，避免两套光照/贴图对不上。
   */
  private rebuildMicroBlock(mx: number, mz: number): void {
    const key = mx + "," + mz;
    const grid = this.runtime.grid;
    const block = grid.micro.blockAt(mx, mz);
    const existing = this.microMeshes.get(key);
    if (!block) {
      if (existing) this.disposeMicroEntry(existing);
      this.microMeshes.delete(key);
      return;
    }
    if (existing && existing.revision === block.revision) return;

    const layout = grid.micro.layout;
    const { blockCells, blockDim, microPerCell, microSize } = layout;
    const cellSize = grid.layout.cellSize;
    const originCellX = mx * blockCells;
    const originCellZ = mz * blockCells;
    // 块左上角的世界坐标（cellToWorldX 给的是格心，减半格得到边界）
    const baseX = this.runtime.cellToWorldX(originCellX) - cellSize / 2;
    const baseZ = this.runtime.cellToWorldZ(originCellZ) - cellSize / 2;
    const chunkSize = grid.layout.chunkSize;
    const chunkX = Math.floor(originCellX / chunkSize);
    const chunkZ = Math.floor(originCellZ / chunkSize);
    // 逐出不会删除微块数据。等待岩顶所在的区块入场，避免在未知区或旧岩顶上叠画。
    if (!this.chunkMeshes.has(chunkX + "," + chunkZ)) return;
    const biomeId = biomeOfChunk(this.regions, chunkX, chunkZ, this.runtime);
    const reserved = markerClearance(this.runtime, biomeId, originCellX, originCellZ, blockCells);
    const details = new TerrainDetails(reserved);
    const skin = this.forestSkin;
    const useForest = skin !== null && biomeId === "forest";
    const surface = skin ? surfaceFor(biomeId) : undefined;
    const forestSkin = useForest || surface ? skin : null;
    const tiled = forestSkin !== null;
    const boundary = tiled ? new Boundary(surface?.id ?? "forest", this.runtime, this.regions, chunkX, chunkZ) : undefined;
    const trees = surface || biomeId === "forest"
      ? woodlandShade(this.runtime, blockCells, originCellX, originCellZ, reserved, biomeId, boundary) : undefined;
    const materials = this.runtime.materials;
    const art = this.art;

    // 块内实心表：邻接判断查数组；只有块边界才需要回落到世界查询
    const solid = new Uint8Array(blockDim * blockDim);
    // 同一遍扫描同步得到每个大格的支撑数量。岩顶明暗取周围一格，块外才读粗格摘要。
    const stride = blockCells + 2;
    const support = new Uint16Array(stride * stride);
    const cellIndex = (x: number, z: number): number => (z + 1) * stride + x + 1;
    const cellSolid = (x: number, z: number): boolean => support[cellIndex(x, z)] > 0;
    const border = (x: number, z: number): void => {
      support[cellIndex(x, z)] = grid.getCellAtCell(originCellX + x, originCellZ + z).solid ? 1 : 0;
    };
    for (let n = -1; n <= blockCells; n++) {
      border(n, -1);
      border(n, blockCells);
      if (n >= 0 && n < blockCells) {
        border(-1, n);
        border(blockCells, n);
      }
    }
    for (let lz = 0; lz < blockDim; lz += 1) {
      const row = lz * blockDim;
      const cellRow = cellIndex(0, Math.floor(lz / microPerCell));
      for (let lx = 0; lx < blockDim; lx += 1) {
        const material = block.material[row + lx];
        if (material !== 0 && materials.isSolid(material)) {
          solid[row + lx] = 1;
          support[cellRow + Math.floor(lx / microPerCell)]++;
        }
      }
    }
    const solidAt = (lx: number, lz: number): boolean => {
      if (lx >= 0 && lz >= 0 && lx < blockDim && lz < blockDim) return solid[lz * blockDim + lx] === 1;
      const microX = mx * blockDim + lx;
      const microZ = mz * blockDim + lz;
      const coarse = grid.getCellAtCell(Math.floor(microX / microPerCell), Math.floor(microZ / microPerCell));
      // 逐出区块的微块仍可能存在。未知边缘要完整收口，不能隔着封存数据藏掉邻面。
      return coarse.solid && (grid.micro.isSolidMicro(microX, microZ) ?? true);
    };

    const topPositions: number[] = [];
    const topColors: number[] = [];
    const topUvs: number[] = [];
    const topIndices: number[] = [];
    const sidePositions: number[] = [];
    const sideColors: number[] = [];
    const sideUvs: number[] = [];
    const sideIndices: number[] = [];

    const topTileUv = tiled ? 1 / TILE_UNITS.wallTop : 0;
    const sideTileUv = tiled ? 1 / TILE_UNITS.wallSide : 0;
    const wallTopTint = useForest ? new Color3(0.60, 0.93, 0.86) : new Color3(1.06, 1.1, 0.96);
    const sideTopTint = surface ? new Color3(...surface.side)
      : new Color3(SIDE_TOP_SHADE * 0.99, SIDE_TOP_SHADE * 0.96, SIDE_TOP_SHADE * 1.02);
    const sideBottomTint = surface ? sideTopTint.scale(SIDE_BOTTOM_SHADE)
      : new Color3(SIDE_BOTTOM_SHADE, SIDE_BOTTOM_SHADE * 0.98, SIDE_BOTTOM_SHADE * 1.06);

    /**
     * 顶面四边形。uv 交给世界坐标（材质包）或 tile 矩形（旧图集）：
     * 旧图集用 f0/f1 把一格的贴图按比例切给微单元，避免每个 0.25 格都重复整张贴图。
     */
    const pushTop = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      corners: readonly Color3[],
      uv: UvRect | null,
      f0x: number,
      f0z: number,
      f1x: number,
      f1z: number,
    ): void => {
      const base = topPositions.length / 3;
      topPositions.push(x0, BLOCK_HEIGHT, z0, x0, BLOCK_HEIGHT, z1, x1, BLOCK_HEIGHT, z1, x1, BLOCK_HEIGHT, z0);
      for (let index = 0; index < 4; index += 1) {
        if ((surface || trees) && f1x - f0x < 1) {
          // 受损格的每片残面仅取大格色带的相应区间，避免微单元各自重复整格渐变。
          const x = index < 2 ? f0x : f1x;
          const z = index === 0 || index === 3 ? f0z : f1z;
          const sample = (k: "r" | "g" | "b") =>
            (corners[0][k] * (1 - x) + corners[3][k] * x) * (1 - z) +
            (corners[1][k] * (1 - x) + corners[2][k] * x) * z;
          topColors.push(sample("r"), sample("g"), sample("b"), 1);
          continue;
        }
        const color = corners[Math.min(index, corners.length - 1)];
        topColors.push(color.r, color.g, color.b, 1);
      }
      if (topTileUv > 0) {
        topUvs.push(x0 * topTileUv, z0 * topTileUv, x0 * topTileUv, z1 * topTileUv,
          x1 * topTileUv, z1 * topTileUv, x1 * topTileUv, z0 * topTileUv);
      } else if (uv) {
        const du = uv.u1 - uv.u0;
        const dv = uv.v1 - uv.v0;
        topUvs.push(
          uv.u0 + f0x * du, uv.v0 + f0z * dv,
          uv.u0 + f0x * du, uv.v0 + f1z * dv,
          uv.u0 + f1x * du, uv.v0 + f1z * dv,
          uv.u0 + f1x * du, uv.v0 + f0z * dv,
        );
      } else {
        topUvs.push(0, 0, 0, 1, 1, 1, 1, 0);
      }
      topIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    /** 竖直墙皮：绕序与顶面相反（与区块侧面同一约定，见 rebuildChunk 的注释） */
    const pushSide = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      topColor: Color3,
      bottomColor: Color3,
      uv: UvRect | null,
      f0: number,
      f1: number,
    ): void => {
      const base = sidePositions.length / 3;
      sidePositions.push(x0, 0, z0, x1, 0, z1, x1, BLOCK_HEIGHT, z1, x0, BLOCK_HEIGHT, z0);
      sideColors.push(bottomColor.r, bottomColor.g, bottomColor.b, 1);
      sideColors.push(bottomColor.r, bottomColor.g, bottomColor.b, 1);
      sideColors.push(topColor.r, topColor.g, topColor.b, 1);
      sideColors.push(topColor.r, topColor.g, topColor.b, 1);
      if (useForest) {
        // 苔崖在 shapeRidge 中用共享端点展开，先预留墙面变奏的相位偏移。
        sideUvs.push(0.5, 0.18, 0.5, 0.18, 0.5, 0.71, 0.5, 0.71);
      } else if (sideTileUv > 0) {
        const alongX = Math.abs(z1 - z0) < 1e-6;
        const a0 = (alongX ? x0 : z0) * sideTileUv;
        const a1 = (alongX ? x1 : z1) * sideTileUv;
        sideUvs.push(a0, SIDE_V_BOTTOM, a1, SIDE_V_BOTTOM, a1, SIDE_V_TOP, a0, SIDE_V_TOP);
      } else if (uv) {
        const du = uv.u1 - uv.u0;
        sideUvs.push(
          uv.u0 + f0 * du, uv.v0,
          uv.u0 + f1 * du, uv.v0,
          uv.u0 + f1 * du, uv.v1,
          uv.u0 + f0 * du, uv.v1,
        );
      } else {
        sideUvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      }
      sideIndices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    const toneAt = (worldX: number, worldZ: number, cellX: number, cellZ: number): number =>
      tiled
        ? 0.86 + fbm2(worldX * 0.42, worldZ * 0.42, 97) * 0.22
        : cellShade(cellX, cellZ);

    // ---- 顶面：完整格一个四边形，残缺格 4×4 ----
    const microPerCellArea = microPerCell * microPerCell;
    for (let cellLocalZ = 0; cellLocalZ < blockCells; cellLocalZ += 1) {
      for (let cellLocalX = 0; cellLocalX < blockCells; cellLocalX += 1) {
        const microBaseX = cellLocalX * microPerCell;
        const microBaseZ = cellLocalZ * microPerCell;
        const solidCount = support[cellIndex(cellLocalX, cellLocalZ)];
        if (solidCount === 0) continue;

        const cellX = originCellX + cellLocalX;
        const cellZ = originCellZ + cellLocalZ;
        const x0 = baseX + cellLocalX * cellSize;
        const z0 = baseZ + cellLocalZ * cellSize;
        const x1 = x0 + cellSize;
        const z1 = z0 + cellSize;
        const shade = toneAt(x0, z0, cellX, cellZ);
        const corners = ridgeColors(cellLocalX, cellLocalZ, x0, z0, x1, z1, tiled, shade, wallTopTint, surface, cellSolid, trees);

        if (solidCount === microPerCellArea) {
          if (biomeId) {
            details.ridgeAt(this.runtime.cellToWorldX(cellX), this.runtime.cellToWorldZ(cellZ), biomeId,
              cellLocalX, cellLocalZ, cellSolid);
          }
          const material = block.material[microBaseZ * blockDim + microBaseX];
          const key2 = materials.keyOf(material);
          const topTile = art ? tileIdForMaterial(key2) : null;
          const uv = topTile && art ? art.uv("terrain", topTile) : null;
          pushTop(x0, z0, x1, z1, corners, uv, 0, 0, 1, 1);
          continue;
        }

        // 残缺格：逐微单元画，UV 按格内比例切分
        for (let dz = 0; dz < microPerCell; dz += 1) {
          const microLocalZ = microBaseZ + dz;
          const mz0 = baseZ + microLocalZ * microSize;
          const f0z = dz / microPerCell;
          const f1z = (dz + 1) / microPerCell;
          for (let dx = 0; dx < microPerCell; dx += 1) {
            const microLocalX = microBaseX + dx;
            if (solid[microLocalZ * blockDim + microLocalX] === 0) continue;
            const mzX = baseX + microLocalX * microSize;
            const f0x = dx / microPerCell;
            const f1x = (dx + 1) / microPerCell;
            const material = block.material[microLocalZ * blockDim + microLocalX];
            const key2 = materials.keyOf(material);
            const topTile = art ? tileIdForMaterial(key2) : null;
            const uv = topTile && art ? art.uv("terrain", topTile) : null;
            pushTop(mzX, mz0, mzX + microSize, mz0 + microSize, corners, uv, f0x, f0z, f1x, f1z);
          }
        }
      }
    }

    // ---- 侧面：实心微单元朝向空气的四个方向 ----
    for (let lz = 0; lz < blockDim; lz += 1) {
      for (let lx = 0; lx < blockDim; lx += 1) {
        if (solid[lz * blockDim + lx] === 0) continue;
        const x0 = baseX + lx * microSize;
        const z0 = baseZ + lz * microSize;
        const x1 = x0 + microSize;
        const z1 = z0 + microSize;
        const cellLocalX = Math.floor(lx / microPerCell);
        const cellLocalZ = Math.floor(lz / microPerCell);
        const cellX = originCellX + cellLocalX;
        const cellZ = originCellZ + cellLocalZ;
        const shade = useForest ? 1 : surface
          ? toneAt(baseX + cellLocalX * cellSize, baseZ + cellLocalZ * cellSize, cellX, cellZ)
          : toneAt(x0, z0, cellX, cellZ);
        const sideTop = sideTopTint.scale(shade);
        const sideBottom = sideBottomTint.scale(shade);
        const material = block.material[lz * blockDim + lx];
        const key2 = materials.keyOf(material);
        const sideTile = art ? sideTileIdForMaterial(key2) : null;
        const uv = sideTile && art ? art.uv("terrain", sideTile) : null;
        const f0 = (lx % microPerCell) / microPerCell;
        const f1 = ((lx % microPerCell) + 1) / microPerCell;
        if (!solidAt(lx, lz - 1)) pushSide(x0, z0, x1, z0, sideTop, sideBottom, uv, f0, f1);
        if (!solidAt(lx, lz + 1)) pushSide(x1, z1, x0, z1, sideTop, sideBottom, uv, f0, f1);
        if (!solidAt(lx - 1, lz)) pushSide(x0, z1, x0, z0, sideTop, sideBottom, uv, f0, f1);
        if (!solidAt(lx + 1, lz)) pushSide(x1, z0, x1, z1, sideTop, sideBottom, uv, f0, f1);
      }
    }

    // 墙体变体：程序化 UV 相位 / 图集镜像 + 低频明度调制。
    // 只改顶点缓冲，不新增材质/网格，draw call 与合批方式完全不变。
    // worldScaledUv 取决于当前走材质包路径（世界坐标铺 UV）还是旧图集路径。
    decorateWallBuffers(topPositions, topColors, topUvs, forestSkin !== null, null); // 顶面：显式声明不是侧壁，V 不夹取
    decorateWallBuffers(sidePositions, sideColors, sideUvs, forestSkin !== null, SIDE_V_BAND);
    const faces = { positions: sidePositions, colors: sideColors, uvs: sideUvs, indices: sideIndices };
    if (useForest) {
      sculptForest(topPositions, faces, {
        x: baseX, z: baseZ, span: blockCells, solid: cellSolid,
        intact: (x, z) => support[cellIndex(x, z)] === microPerCellArea,
      });
    } else if (surface) {
      crestUv(topPositions, topUvs, surface, topColors);
      const intact = (x: number, z: number) => support[cellIndex(x, z)] === microPerCellArea;
      sculptCliff(topPositions, faces, surface, (x, z) => intact(Math.floor(x - baseX), Math.floor(z - baseZ)),
        { x: baseX, z: baseZ, span: blockCells, solid: cellSolid, intact,
          shoulder: boundary?.neighbors.includes("forest") ? (x, z) => boundary.shoulder(x, z) : undefined });
      boundary?.join(
        { positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices },
        originCellX, originCellZ, blockCells, true, faces);
    } else {
      shapeRidge(topPositions, faces, BLOCK_HEIGHT, undefined, biomeId === "forest");
    }
    let topMesh: Mesh | null;
    let sideMesh: Mesh | null;
    if (forestSkin) {
      const region = surface && this.biomeSkin.for(this.scene, surface);
      const crest = { positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices };
      topMesh = this.commitMesh("terrain.micro.top." + key, topPositions, topColors, topUvs, topIndices,
        existing?.top ?? null, useForest ? forestSkin.mossTop : region?.crest ?? forestSkin.wallTop, false,
        undefined, boundary?.paint("crest", crest, forestSkin, this.biomeSkin));
      sideMesh = this.commitMesh("terrain.micro.side." + key, faces.positions, faces.colors, faces.uvs, faces.indices,
        existing?.side ?? null, useForest ? forestSkin.mossSide : region?.wall ?? forestSkin.wallSide, false,
        undefined, boundary?.paint("wall", faces, forestSkin, this.biomeSkin));
    } else {
      const merged = mergeGeometry(
        { positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices },
        { positions: sidePositions, colors: sideColors, uvs: sideUvs, indices: sideIndices },
      );
      topMesh = this.commitMesh("terrain.micro." + key, merged.positions, merged.colors, merged.uvs,
        merged.indices, existing?.top ?? null, this.terrainMaterial, false);
      existing?.side?.dispose();
      sideMesh = null;
    }
    if (existing) for (const mesh of existing.details) mesh.dispose();
    const detailMaterial = this.microDetailMaterial ??= createDetailMaterial(this.scene);
    const meshes = details.build("micro." + key, detailMaterial);
    this.microMeshes.set(key, {
      top: topMesh, side: sideMesh, details: meshes, revision: block.revision,
      rim: new RimSamples(grid, originCellX, originCellZ, blockCells),
    });
  }

  /** 建/重建一个区块的合并网格 */
  private rebuildChunk(chunkX: number, chunkZ: number): void {
    const key = chunkX + "," + chunkZ;
    const chunk = this.runtime.grid.getChunk(chunkX, chunkZ);
    const existing = this.chunkMeshes.get(key);
    if (!chunk) {
      if (existing) this.disposeEntry(existing);
      this.chunkMeshes.delete(key);
      return;
    }
    if (existing && existing.revision === chunk.revision) return;

    const span = chunk.size;
    const grid = this.runtime.grid;
    const originCellX = chunkX * span;
    const originCellZ = chunkZ * span;
    const art = this.art;
    const half = 0.5;
    const biomeId = biomeOfChunk(this.regions, chunkX, chunkZ, this.runtime);
    const reserved = markerClearance(this.runtime, biomeId, originCellX, originCellZ, span);
    const skin = this.forestSkin;
    const useForest = skin !== null && biomeId === "forest";
    const surface = skin ? surfaceFor(biomeId) : undefined;
    const forestSkin = useForest || surface ? skin : null;
    const tiled = forestSkin !== null;
    const boundary = tiled ? new Boundary(surface?.id ?? "forest", this.runtime, this.regions, chunkX, chunkZ) : undefined;
    const casters: number[] = [];
    const trees = surface || biomeId === "forest"
      ? woodlandShade(this.runtime, span, originCellX, originCellZ, reserved, biomeId, boundary, casters) : undefined;

    /** 带外扩的实心格查询：地面 AO 与过渡遮罩都要看到区块外的邻格 */
    const stride = span + PAD * 2;
    const solidPad = new Uint8Array(stride * stride);
    for (let pz = -PAD; pz < span + PAD; pz += 1) {
      for (let px = -PAD; px < span + PAD; px += 1) {
        const solid = grid.getCellAtCell(originCellX + px, originCellZ + pz).material !== 0;
        solidPad[(pz + PAD) * stride + (px + PAD)] = solid ? 1 : 0;
      }
    }
    // 仅复用相同采样值的平面层。相邻区块外沿失效（revision = -1）时按原路径重建。
    const sameBase = !!forestSkin && !!existing && existing.revision >= 0 &&
      sameValues(existing.occupied, solidPad);
    const refined = new Uint8Array(span * span);
    const solidIn = (localX: number, localZ: number): boolean => {
      const px = localX + PAD;
      const pz = localZ + PAD;
      if (px < 0 || pz < 0 || px >= stride || pz >= stride) return true;
      return solidPad[pz * stride + px] === 1;
    };

    /** 与 groundColorAt 共用的墙角遮蔽：0..1，四面为墙时约 2.0 */
    const occlusionAt = (localCellX: number, localCellZ: number): number => {
      let occ = 0;
      for (let dz = -2; dz <= 2; dz += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (dx === 0 && dz === 0) continue;
          if (!solidIn(localCellX + dx, localCellZ + dz)) continue;
          occ += 1 / (1 + dx * dx + dz * dz);
        }
      }
      return occ;
    };

    // ---- 方块体 ----
    const topPositions: number[] = [];
    const topColors: number[] = [];
    const topUvs: number[] = [];
    const topIndices: number[] = [];
    const sidePositions: number[] = [];
    const sideColors: number[] = [];
    const sideUvs: number[] = [];
    const sideIndices: number[] = [];

    const topTileUv = tiled ? 1 / TILE_UNITS.wallTop : 0;
    const sideTileUv = tiled ? 1 / TILE_UNITS.wallSide : 0;
    const lipTileUv = useForest ? 1 / TILE_UNITS.lip : 0;

    /**
     * 追加一个四边形（朝上的面）。
     * uv 走"世界坐标"时四个角各算各的，贴图因此跨区块严格连续；
     * 旧 atlas 路径仍然用同一张 tile 的四个角。
     */
    const pushQuad = (
      ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number,
      y: number, cornerColors: Color3[], uv: UvRect | null,
    ): void => {
      const base = topPositions.length / 3;
      topPositions.push(ax, y, az, bx, y, bz, cx, y, cz, dx, y, dz);
      for (let index = 0; index < 4; index += 1) {
        const color = cornerColors[Math.min(index, cornerColors.length - 1)];
        topColors.push(color.r, color.g, color.b, 1);
      }
      if (topTileUv > 0) {
        // 世界坐标 UV：注意 z 越小是"北"，与遮罩图集的上边缘一致
        topUvs.push(ax * topTileUv, az * topTileUv, bx * topTileUv, bz * topTileUv,
          cx * topTileUv, cz * topTileUv, dx * topTileUv, dz * topTileUv);
      } else if (uv) {
        topUvs.push(uv.u0, uv.v0, uv.u0, uv.v1, uv.u1, uv.v1, uv.u1, uv.v0);
      } else {
        topUvs.push(0, 0, 0, 1, 1, 1, 1, 0);
      }
      topIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    /**
     * 追加一面竖直的墙皮（从地面到墙顶）。
     * 顶亮底暗：墙根的环境遮蔽用顶点色画出来，比加实时阴影便宜太多。
     * 材质包路径下 U 沿墙走向按世界坐标排（同一面连续的墙不会被切断），
     * V 覆盖整块墙高 —— 侧壁因此是"一整块岩壁"而不是一张贴图被拉满。
     */
    const pushSide = (
      x0: number, z0: number, x1: number, z1: number,
      topColor: Color3, bottomColor: Color3, uv: UvRect | null,
    ): void => {
      const base = sidePositions.length / 3;
      sidePositions.push(x0, 0, z0, x1, 0, z1, x1, BLOCK_HEIGHT, z1, x0, BLOCK_HEIGHT, z0);
      sideColors.push(bottomColor.r, bottomColor.g, bottomColor.b, 1);
      sideColors.push(bottomColor.r, bottomColor.g, bottomColor.b, 1);
      sideColors.push(topColor.r, topColor.g, topColor.b, 1);
      sideColors.push(topColor.r, topColor.g, topColor.b, 1);
      if (useForest) {
        sideUvs.push(0.5, 0.18, 0.5, 0.18, 0.5, 0.71, 0.5, 0.71);
      } else if (sideTileUv > 0) {
        // 判断这面墙是沿 X 还是沿 Z 延伸，U 取对应的世界坐标
        const alongX = Math.abs(z1 - z0) < 1e-6;
        const u0 = (alongX ? x0 : z0) * sideTileUv;
        const u1 = (alongX ? x1 : z1) * sideTileUv;
        sideUvs.push(u0, SIDE_V_BOTTOM, u1, SIDE_V_BOTTOM, u1, SIDE_V_TOP, u0, SIDE_V_TOP);
      } else if (uv) {
        sideUvs.push(uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1);
      } else {
        sideUvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      }
      /**
       * 侧壁绕序必须和顶面/地面**相反**。
       *
       * 顶面用 (0,1,2),(0,2,3) 时法线朝上、正面朝向相机；同一套顺序套到竖直面上，
       * 朝向相机的墙面却成了背面 → 被背面剔除，墙身整片消失，只剩下两侧边缘的
       * 细条在斜视角下看着像"尖刺"，并且能从缺口直接看到后面的地面。
       * （实测：把侧面材质 backFaceCulling 关掉、或把索引 1/2 对调，墙身立刻完整。）
       */
      sideIndices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    // ---- 墙顶草皮悬边 ----
    const lipPositions: number[] = [];
    const lipColors: number[] = [];
    const lipUvs: number[] = [];
    const lipIndices: number[] = [];

    /**
     * 追加一片墙沿垂草（材质包路径：grass_lip_alpha_01）。
     * a/b 是墙沿两端的世界坐标（沿墙方向），向外偏移一点点盖住方块硬边。
     */
    const pushLip = (a0: number, b0: number, a1: number, b1: number): void => {
      const base = lipPositions.length / 3;
      lipPositions.push(a0, LIP_TOP - FRINGE_HEIGHT, b0, a1, LIP_TOP - FRINGE_HEIGHT, b1,
        a1, LIP_TOP, b1, a0, LIP_TOP, b0);
      // 岩沿下缘融入墙身，上缘向阳处叶色偏暖。
      const tint = canopyLight(a0, b0);
      lipColors.push(0.30, 0.53, 0.52, 0, 0.30, 0.53, 0.52, 0,
        0.72 + tint * 0.4, 1.08, 0.98, 0.83, 0.72 + tint * 0.4, 1.08, 0.98, 0.83);
      const alongX = Math.abs(b1 - b0) < 1e-6;
      const u0 = (alongX ? a0 : b0) * lipTileUv;
      const u1 = (alongX ? a1 : b1) * lipTileUv;
      // v=1 是贴图顶边（草叶），v=0 是底边（透明）
      lipUvs.push(u0, 0, u1, 0, u1, 1, u0, 1);
      lipIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const OUT = 0.02;
    const hasMicro = grid.micro.blockCount > 0;

    /** 旧 atlas 路径的草带：顶点 alpha 从顶到底淡出 */
    const pushFringeLegacy = (a0: number, b0: number, a1: number, b1: number, uv: UvRect | null): void => {
      const base = lipPositions.length / 3;
      lipPositions.push(a0, BLOCK_HEIGHT - FRINGE_HEIGHT, b0, a1, BLOCK_HEIGHT - FRINGE_HEIGHT, b1,
        a1, BLOCK_HEIGHT, b1, a0, BLOCK_HEIGHT, b0);
      lipColors.push(0.8, 0.95, 0.78, 0, 0.8, 0.95, 0.78, 0, 1.06, 1.12, 1.02, 1, 1.06, 1.12, 1.02, 1);
      if (uv) {
        lipUvs.push(uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1);
      } else {
        lipUvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      }
      lipIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    // 统计本区块最常见的物质：贴图缺失时要靠它给地面底板选色（降级路径）
    const materialCounts = new Map<number, number>();
    for (let localZ = 0; localZ < span; localZ += 1) {
      for (let localX = 0; localX < span; localX += 1) {
        const material = chunk.getMaterial(localX, localZ);
        if (material === 0) continue;
        materialCounts.set(material, (materialCounts.get(material) ?? 0) + 1);
      }
    }
    let dominantMaterial = 0;
    let dominantCount = 0;
    for (const [material, count] of materialCounts) {
      if (count > dominantCount) {
        dominantCount = count;
        dominantMaterial = material;
      }
    }

    // 墙面颜色：材质包路径下顶面偏苔绿、侧面偏冷灰，用顶点色把两套贴图拉到一个色调
    // 岩顶背光处偏冷，保留苔绿向阳边沿。
    const wallTopTint = useForest
      ? new Color3(0.60, 0.93, 0.86)
      : new Color3(1.06, 1.1, 0.96);
    const sideTopTint = surface ? new Color3(...surface.side)
      : new Color3(SIDE_TOP_SHADE * 0.99, SIDE_TOP_SHADE * 0.96, SIDE_TOP_SHADE * 1.02);
    const sideBottomTint = surface ? sideTopTint.scale(SIDE_BOTTOM_SHADE)
      : new Color3(SIDE_BOTTOM_SHADE, SIDE_BOTTOM_SHADE * 0.98, SIDE_BOTTOM_SHADE * 1.06);

    for (let localZ = 0; localZ < span; localZ += 1) {
      for (let localX = 0; localX < span; localX += 1) {
        // 已细化的格子交给微块网格画：整格四边形会盖住坑洞
        if (grid.isMicroRefinedAtCell(originCellX + localX, originCellZ + localZ)) {
          refined[localZ * span + localX] = 1;
          continue;
        }
        const material = chunk.getMaterial(localX, localZ);
        if (material === 0) continue;
        const worldX = this.runtime.cellToWorldX(originCellX + localX);
        const worldZ = this.runtime.cellToWorldZ(originCellZ + localZ);
        const x0 = worldX - half;
        const z0 = worldZ - half;
        const x1 = worldX + half;
        const z1 = worldZ + half;

        // 数字 material → 稳定素材 key：贴图映射只认 key，不认运行时编号
        const materialKey = this.runtime.materials.keyOf(material);
        const topTile = art ? tileIdForMaterial(materialKey) : null;
        const topUv = topTile && art ? art.uv("terrain", topTile) : null;
        const sideTile = sideTileIdForMaterial(materialKey);
        const sideUv = sideTile && art ? art.uv("terrain", sideTile) : null;
        const fringeTile = fringeTileIdForMaterial(materialKey);
        const fringeUv = fringeTile && art ? art.uv("terrain", fringeTile) : null;

        const shade = useForest ? 1 : tiled
          ? 0.86 + fbm2(x0 * 0.42, z0 * 0.42, 97) * 0.22
          : cellShade(originCellX + localX, originCellZ + localZ);
        const corners = ridgeColors(localX, localZ, x0, z0, x1, z1, tiled, shade, wallTopTint, surface, solidIn, trees);
        pushQuad(x0, z0, x0, z1, x1, z1, x1, z0, BLOCK_HEIGHT, corners, topUv);

        const openX0 = !solidIn(localX - 1, localZ);
        const openX1 = !solidIn(localX + 1, localZ);
        const openZ0 = !solidIn(localX, localZ - 1);
        const openZ1 = !solidIn(localX, localZ + 1);
        const sideTop = sideTopTint.scale(shade);
        const sideBottom = sideBottomTint.scale(shade);
        if (openZ0) {
          pushSide(x0, z0, x1, z0, sideTop, sideBottom, sideUv);
          if (useForest) pushLip(x0, z0 - OUT, x1, z0 - OUT);
          else if (!surface) pushFringeLegacy(x0, z0 - OUT, x1, z0 - OUT, fringeUv);
        }
        if (openZ1) {
          pushSide(x1, z1, x0, z1, sideTop, sideBottom, sideUv);
          if (useForest) pushLip(x1, z1 + OUT, x0, z1 + OUT);
          else if (!surface) pushFringeLegacy(x1, z1 + OUT, x0, z1 + OUT, fringeUv);
        }
        if (openX0) {
          pushSide(x0, z1, x0, z0, sideTop, sideBottom, sideUv);
          if (useForest) pushLip(x0 - OUT, z1, x0 - OUT, z0);
          else if (!surface) pushFringeLegacy(x0 - OUT, z1, x0 - OUT, z0, fringeUv);
        }
        if (openX1) {
          pushSide(x1, z0, x1, z1, sideTop, sideBottom, sideUv);
          if (useForest) pushLip(x1 + OUT, z0, x1 + OUT, z1);
          else if (!surface) pushFringeLegacy(x1 + OUT, z0, x1 + OUT, z1, fringeUv);
        }

        // 未细化侧也能看见邻格的不完整边，粗摘要为空时上面已经画了整面。
        if (!hasMicro) continue;
        const cx = originCellX + localX, cz = originCellZ + localZ;
        if (!openZ0) exposedRuns(grid, cx, cz, 0, -1, (a, b) =>
          pushSide(x0 + a, z0, x0 + b, z0, sideTop, sideBottom, sideUv));
        if (!openZ1) exposedRuns(grid, cx, cz, 0, 1, (a, b) =>
          pushSide(x1 - a, z1, x1 - b, z1, sideTop, sideBottom, sideUv));
        if (!openX0) exposedRuns(grid, cx, cz, -1, 0, (a, b) =>
          pushSide(x0, z1 - a, x0, z1 - b, sideTop, sideBottom, sideUv));
        if (!openX1) exposedRuns(grid, cx, cz, 1, 0, (a, b) =>
          pushSide(x1, z0 + a, x1, z0 + b, sideTop, sideBottom, sideUv));
      }
    }

    // 旧路径把顶面+侧面合并回一块网格（保持原来的 draw call 数量）
    // 墙体变体：程序化 UV 相位 / 图集镜像 + 低频明度调制。
    // 只改顶点缓冲，不新增材质/网格，draw call 与合批方式完全不变。
    // worldScaledUv 取决于当前走材质包路径（世界坐标铺 UV）还是旧图集路径。
    decorateWallBuffers(topPositions, topColors, topUvs, forestSkin !== null, null); // 顶面：显式声明不是侧壁，V 不夹取
    decorateWallBuffers(sidePositions, sideColors, sideUvs, forestSkin !== null, SIDE_V_BAND);
    const faces = { positions: sidePositions, colors: sideColors, uvs: sideUvs, indices: sideIndices };
    if (useForest) sculptForest(topPositions, faces, {
      x: this.runtime.cellToWorldX(originCellX) - half, z: this.runtime.cellToWorldZ(originCellZ) - half,
      span, solid: solidIn,
    }, lipPositions);
    else if (surface) {
      crestUv(topPositions, topUvs, surface, topColors);
      sculptCliff(topPositions, faces, surface, undefined, {
        x: this.runtime.cellToWorldX(originCellX) - half, z: this.runtime.cellToWorldZ(originCellZ) - half,
        span, solid: solidIn,
        shoulder: boundary?.neighbors.includes("forest") ? (x, z) => boundary.shoulder(x, z) : undefined,
      });
    }
    else shapeRidge(topPositions, faces, BLOCK_HEIGHT, lipPositions, biomeId === "forest");
    if (surface) boundary?.join({ positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices },
      originCellX, originCellZ, span, false, faces);
    const region = surface && this.biomeSkin.for(this.scene, surface);
    let topMesh: Mesh | null;
    let sideMesh: Mesh | null;
    if (forestSkin) {
      const crest = { positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices };
      topMesh = this.commitMesh("terrain.blocktop." + key, topPositions, topColors, topUvs, topIndices,
        existing?.top ?? null, useForest ? forestSkin.mossTop : region?.crest ?? forestSkin.wallTop, false,
        undefined, boundary?.paint("crest", crest, forestSkin, this.biomeSkin));
      sideMesh = this.commitMesh("terrain.blockside." + key, faces.positions, faces.colors, faces.uvs, faces.indices,
        existing?.side ?? null, useForest ? forestSkin.mossSide : region?.wall ?? forestSkin.wallSide, false,
        undefined, boundary?.paint("wall", faces, forestSkin, this.biomeSkin));
    } else {
      const merged = mergeGeometry(
        { positions: topPositions, colors: topColors, uvs: topUvs, indices: topIndices },
        { positions: sidePositions, colors: sideColors, uvs: sideUvs, indices: sideIndices },
      );
      topMesh = this.commitMesh("terrain.block." + key, merged.positions, merged.colors, merged.uvs,
        merged.indices, existing?.top ?? null, this.terrainMaterial, false);
      existing?.side?.dispose();
      sideMesh = null;
    }

    if (boundary?.neighbors.length && useForest) {
      for (let p = 0, k = 3; p < lipPositions.length; p += 3, k += 4) {
        lipColors[k] *= boundary.weight(lipPositions[p], lipPositions[p + 2], "forest");
      }
    }
    const lipMesh = this.commitMesh(
      "terrain.lip." + key,
      lipPositions,
      lipColors,
      lipUvs,
      lipIndices,
      existing?.lip ?? null,
      forestSkin ? forestSkin.grassLip : this.fringeMaterial,
      true,
    );

    // ---- 地面 ----
    const groundId = useForest ? "ground.forest" : groundIdForBiome(biomeId);
    // 无画布时退回中性岩纹，保留顶点色、层理和路径。
    const groundMaterial = forestSkin ? (surface ? region?.ground ?? forestSkin.wallTop : forestSkin.groundBase) : this.groundMaterial(groundId);
    const tint = groundTintForBiome(biomeId);

    const minX = this.runtime.cellToWorldX(originCellX) - half;
    const minZ = this.runtime.cellToWorldZ(originCellZ) - half;
    const worldSpan = span;
    const steps = span * GROUND_SUBDIV;
    const step = worldSpan / steps;
    const groundPositions: number[] = [];
    const groundIndices: number[] = [];
    const groundUvs: number[] = [];
    const groundColors: number[] = [];

    /**
     * 地面顶点色：三件事相乘
     * 1. 世界坐标低频噪声 → 在两种群系色之间插值（打散贴图重复，做出明暗色块）
     * 2. 到实心格的距离 → 墙角环境遮蔽（让墙边自然变暗，墙才有落地感）
     * 3. 靠墙的土色 → 被踩出来的土痕
     */
    const wooded = useForest || !!boundary?.neighbors.includes("forest");
    const routes = !!this.runtime.world.layout?.corridors?.length;
    const route = wooded || routes ? woodlandRoute(this.runtime) : () => 0;
    // 只在原路线上铺泥石。考虑四个格心，尽头在墙脚前收笔，整格实心区域内不出现路面。
    const wear = (wx: number, wz: number): number => {
      const trace = route(wx, wz);
      if (!trace || reserved?.(wx, wz)) return 0;
      const x = wx - minX, z = wz - minZ;
      const i = Math.floor(x), j = Math.floor(z);
      if (solidIn(i, j) || solidIn(Math.ceil(x) - 1, j) || solidIn(i, Math.ceil(z) - 1)
        || solidIn(Math.ceil(x) - 1, Math.ceil(z) - 1)) return 0;
      return trace;
    };
    const groundColorAt = (wx: number, wz: number, localCellX: number, localCellZ: number): Color3 => {
      const occlusion = groundShade(localCellX, localCellZ, solidIn);
      if (useForest && trees) return gladeColor(wx, wz, occlusion, trees.at(localCellX, localCellZ), wear(wx, wz));

      // 三层频率叠加：大色块（约 25 单位）+ 中斑块（约 6 单位）+ 细碎颗粒
      const big = fbm2(wx * 0.04, wz * 0.04, 3);
      const mid = fbm2(wx * 0.17, wz * 0.17, 17);
      const fine = fbm2(wx * 0.45, wz * 0.45, 29);
      const light = useForest ? canopyLight(wx, wz) : fbm2(wx * 0.14, wz * 0.14, 131);
      const mix = clamp01(big * 0.25 + mid * 0.24 + fine * 0.10 + light * 0.60 - 0.10);
      let r = tint.dark[0] + (tint.warm[0] - tint.dark[0]) * mix;
      let g = tint.dark[1] + (tint.warm[1] - tint.dark[1]) * mix;
      let b = tint.dark[2] + (tint.warm[2] - tint.dark[2]) * mix;
      const mottle = (0.81 + fine * 0.23 + mid * 0.14) * (0.79 + light * 0.40);
      if (tint.soil) {
        const soilMix = clamp01((occlusion - 0.35) / 1.5) * 0.5;
        r += (tint.soil[0] - r) * soilMix;
        g += (tint.soil[1] - g) * soilMix;
        b += (tint.soil[2] - b) * soilMix;
      }
      return new Color3(r * mottle * (1 - occlusion), g * mottle * (1 - occlusion * 0.88),
        b * mottle * (1 - occlusion * 0.62));
    };

    const sameFloor = !!groundMaterial && !!existing?.ground && !existing.ground.isDisposed() &&
      existing.ground.material === groundMaterial && sameBase && sameValues(existing.casters, casters);
    let groundMesh: Mesh | null;
    if (sameFloor) {
      groundMesh = existing!.ground;
    } else {
      if (groundMaterial) {
        const floor = surface ? new SurfaceFloor(surface, (steps + 1) ** 2) : undefined;
        for (let iz = 0; iz <= steps; iz += 1) {
          for (let ix = 0; ix <= steps; ix += 1) {
            const wx = minX + ix * step;
            const wz = minZ + iz * step;
            groundPositions.push(wx, GROUND_Y, wz);
            if (floor) {
              const cast = trees?.at(ix * step, iz * step) ?? 0;
              const shade = Math.max(groundShade(ix * step, iz * step, solidIn), .37 * cast);
              floor.append(wx, wz, shade, groundColors, groundUvs, reserved?.(wx, wz), boundary?.strength(wx, wz), wear(wx, wz));
              continue;
            }
            // 材质包路径用世界坐标 UV：区块边界两侧采样的是同一段连续纹理，天然无接缝
            if (useForest) {
              meadowUv(wx, wz, groundUvs);
            }
            else groundUvs.push(wx * GROUND_TILING, wz * GROUND_TILING);
            const color = groundColorAt(wx, wz, ix * step, iz * step);
            groundColors.push(color.r, color.g, color.b, 1);
          }
        }
        for (let iz = 0; iz < steps; iz += 1) {
          for (let ix = 0; ix < steps; ix += 1) {
            const a = iz * (steps + 1) + ix;
            const b = a + 1;
            const c = a + steps + 1;
            const d = c + 1;
            groundIndices.push(a, c, d, a, d, b);
          }
        }
        floor?.inlay(groundPositions, groundColors, groundUvs, groundIndices);
        if (surface || boundary?.neighbors.length) {
          trailFragments({ positions: groundPositions, colors: groundColors, uvs: groundUvs, indices: groundIndices },
            surface, minX, minZ, span, solidIn, reserved,
            boundary?.neighbors.length ? (x, z) => boundary.fragment(x, z) : undefined);
        }
        if (wooded) {
          inlayTrail({ positions: groundPositions, colors: groundColors, uvs: groundUvs, indices: groundIndices },
            minX, minZ, span, solidIn, reserved,
            (x, z) => wear(x, z) * Math.min(1, (boundary?.weight(x, z, "forest") ?? 1) * 1.8));
        }
      } else {
        const floor = dominantMaterial === 0
          ? new Color3(0.08, 0.09, 0.1)
          : Color3.FromHexString(this.runtime.colorOf(dominantMaterial)).scale(0.42);
        groundPositions.push(minX, GROUND_Y, minZ, minX, GROUND_Y, minZ + worldSpan, minX + worldSpan, GROUND_Y, minZ + worldSpan, minX + worldSpan, GROUND_Y, minZ);
        groundUvs.push(0, 0, 0, 1, 1, 1, 1, 0);
        for (let index = 0; index < 4; index += 1) groundColors.push(floor.r, floor.g, floor.b, 1);
        groundIndices.push(0, 1, 2, 0, 2, 3);
      }
      const floorMesh = { positions: groundPositions, colors: groundColors, uvs: groundUvs, indices: groundIndices };
      const wash = forestSkin && boundary?.paint("ground", floorMesh, forestSkin, this.biomeSkin, (x, z) => ({
        shade: groundShade(x - minX, z - minZ, solidIn),
        cast: trees?.at(x - minX, z - minZ) ?? 0,
        path: wear(x, z),
      }));
      groundMesh = this.commitMesh(
        "terrain.ground." + key,
        groundPositions,
        groundColors,
        groundUvs,
        groundIndices,
        existing?.ground ?? null,
        groundMaterial ?? this.terrainMaterial,
        false,
        undefined, wash ?? undefined,
      );

      // ---- 过渡覆盖层 /（旧路径）地面斑块层 ----
    }

    let overlayA: Mesh | null = null;
    let overlayB: Mesh | null = null;
    if (sameBase && !existing.overlayA?.isDisposed() && !existing.overlayB?.isDisposed()) {
      overlayA = existing.overlayA;
      overlayB = existing.overlayB;
    } else if (surface && (!forestSkin?.overlayDirt.diffuseTexture || !boundary?.neighbors.length)) {
      // 石脉和裂隙已合批进地板，不另叠森林落叶或旧图集斑块。
      existing?.overlayA?.dispose();
      existing?.overlayB?.dispose();
      overlayA = overlayB = null;
    } else if (forestSkin) {
      overlayA = this.buildOverlay(key, "dirt", existing?.overlayA ?? null,
        (px, pz, occ) => dirtCoverage(px, pz, occ),
        forestSkin.overlayDirt, DIRT_Y, TILE_UNITS.dirtOverlay, span, originCellX, originCellZ, solidIn, occlusionAt, wear, boundary);
      if (wooded) overlayB = this.buildOverlay(key, "litter", existing?.overlayB ?? null,
        (px, pz) => detailCoverage(px, pz),
        forestSkin.overlayLitter, LITTER_Y, TILE_UNITS.litterOverlay, span, originCellX, originCellZ, solidIn, occlusionAt, wear, boundary);
      else existing?.overlayB?.dispose();
    } else {
      overlayA = this.buildLegacyPatch(key, existing?.overlayA ?? null, biomeId, span, originCellX, originCellZ);
      existing?.overlayB?.dispose();
      overlayB = null;
    }

    this.chunkMeshes.set(key, {
      occupied: solidPad, refined, casters,
      top: topMesh,
      side: sideMesh,
      ground: groundMesh,
      overlayA,
      overlayB,
      lip: lipMesh,
      revision: chunk.revision,
      rim: grid.micro.layout ? new RimSamples(grid, originCellX, originCellZ, span) : undefined,
    });
    this.hooks.onChunkRebuilt?.(chunkX, chunkZ, sameBase && sameValues(existing.refined, refined));
    // 恢复旧存档、重新驻留、换肤时原有微块未必再次标脏。
    this.forChunkBlocks(chunkX, chunkZ, (mx, mz) => {
      if (!this.microMeshes.has(mx + "," + mz) && grid.micro.blockAt(mx, mz)) this.markMicroBlock(mx, mz);
    });
  }

  /**
   * 构建一层过渡覆盖层（Art-0.3）。
   *
   * 为什么是"逐格四边形 + 遮罩"而不是 Art-0.2 的软边圆盘：
   * 圆盘再怎么抖动半径本质还是"圆"，铺多了会被一眼看穿；材质包给的
   * blend_nesw_* 是同材质之间无缝、异材质之间淡出的 autotile 遮罩，
   * 拼起来就是有机边界。
   *
   * **顶点 alpha 必须按角点从连续场里采样**：早期版本每格取一个常量强度，
   * 相邻格之间就有一道 alpha 台阶，几百道台阶连起来就是一格一格的暗线
   * （用户说的"棋盘格"）。现在四个角点各自采样同一张连续场，相邻格共享角点值。
   */
  private buildOverlay(
    key: string,
    layer: "dirt" | "litter",
    previous: Mesh | null,
    coverage: (pointX: number, pointZ: number, occlusion: (px: number, pz: number) => number) => number,
    material: StandardMaterial,
    y: number,
    tileUnits: number,
    span: number,
    originCellX: number,
    originCellZ: number,
    solidIn: (localX: number, localZ: number) => boolean,
    occlusionAt: (localX: number, localZ: number) => number,
    wear = trailAt,
    boundary?: Boundary,
  ): Mesh | null {
    const maskLibrary = this.forestLibrary;
    if (!maskLibrary) return previous;

    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const uvs2: number[] = [];
    const indices: number[] = [];
    const half = 0.5;
    const tileUv = 1 / tileUnits;

    // 采样场：加边两格，双线性采样。场里一个值代表"该格中心"。
    const pad = 2;
    const stride = span + pad * 2;
    const occField = new Float32Array(stride * stride);
    const openField = new Float32Array(stride * stride);
    const fieldIndex = (localX: number, localZ: number): number =>
      (localZ + pad) * stride + (localX + pad);
    for (let localZ = -pad; localZ < span + pad; localZ += 1) {
      for (let localX = -pad; localX < span + pad; localX += 1) {
        // 外扩区同样读取真实邻居，两个区块在共边得到相同的覆盖率。
        const open = !solidIn(localX, localZ);
        const index = fieldIndex(localX, localZ);
        openField[index] = open ? 1 : 0;
        occField[index] = open ? occlusionAt(localX, localZ) : 0;
      }
    }
    const sampleField = (field: Float32Array, px: number, pz: number): number => {
      // 值在格中心 → 采样点先移半格，角点（整数坐标）正好是两个格中心的平均
      const fx = px - half;
      const fz = pz - half;
      const ix = Math.floor(fx);
      const iz = Math.floor(fz);
      const tx = fx - ix;
      const tz = fz - iz;
      const read = (ax: number, az: number): number => {
        if (ax < -pad || az < -pad || ax >= span + pad || az >= span + pad) return 0;
        return field[fieldIndex(ax, az)];
      };
      const v00 = read(ix, iz);
      const v10 = read(ix + 1, iz);
      const v01 = read(ix, iz + 1);
      const v11 = read(ix + 1, iz + 1);
      const a = v00 + (v10 - v00) * tx;
      const b = v01 + (v11 - v01) * tx;
      return a + (b - a) * tz;
    };
    // 噪声使用整图坐标，但遮蔽场以区块为原点。角点只算一次，复用到相邻四边形。
    const sampleOcc = (qx: number, qz: number): number =>
      sampleField(occField, qx - originCellX, qz - originCellZ);
    const cornerStride = span + 1;
    const cover = new Float32Array(cornerStride * cornerStride);
    const tone = new Float32Array(cover.length);
    const minX = this.runtime.cellToWorldX(originCellX) - half;
    const minZ = this.runtime.cellToWorldZ(originCellZ) - half;
    for (let z = 0; z <= span; z++) {
      for (let x = 0; x <= span; x++) {
        const index = z * cornerStride + x;
        const wx = minX + x, wz = minZ + z;
        const path = wear(wx, wz);
        const { wood, sediment } = boundary?.cover(wx, wz) ?? { wood: 1, sediment: 0 };
        const amount = wood ? clamp01(coverage(originCellX + x, originCellZ + z, sampleOcc)) * wood : 0;
        // 林径穿过崖脚也要保留墙根裸土的额外反差，不能用步道最高值淹没接触带。
        const track = layer === "dirt" && path > 0
          ? path * Math.sqrt(wood) * (.94 + .14 * clamp01(sampleField(occField, x, z) / 1.6)) : 0;
        const bank = layer === "dirt" && sediment > 0
          ? sediment * .35 * clamp01((valueNoise(.39 * wx - .17 * wz, wz * .48, 2789) - .29) * 2.1)
          : 0;
        cover[index] = (layer === "dirt" ? Math.max(amount * .8, track, bank) : amount * (.91 - path * .32))
          * sampleField(openField, x, z);
        tone[index] = (0.67 + 0.41 * canopyLight(minX + x, minZ + z)) * (1 - 0.78 * groundShade(x, z, solidIn));
      }
    }
    const coverAt = (px: number, pz: number): number => cover[pz * cornerStride + px];

    // 低于这个强度直接不画（否则整片地面都会挂一层极淡的覆盖层）
    const MIN_STRENGTH = 0.05;
    const layerScale = layer === "dirt" ? 0.89 : 0.42;

    for (let localZ = 0; localZ < span; localZ += 1) {
      for (let localX = 0; localX < span; localX += 1) {
        // 四角顺序与顶点推入顺序一致：A=西北 B=东北 C=西南 D=东南
        const aAlpha = coverAt(localX, localZ);
        const bAlpha = coverAt(localX + 1, localZ);
        const cAlpha = coverAt(localX, localZ + 1);
        const dAlpha = coverAt(localX + 1, localZ + 1);
        if (Math.max(aAlpha, bAlpha, cAlpha, dAlpha) < MIN_STRENGTH) continue;
        // 遮罩：只有"整条边都淡到没有覆盖"时那一侧才淡出。
        // 平滑区里四条边都不淡 → 不会被格子切开；真正到边界时才有过渡。
        let code = 0;
        if (Math.max(aAlpha, bAlpha) < MIN_STRENGTH) code |= MASK_N;
        if (Math.max(bAlpha, dAlpha) < MIN_STRENGTH) code |= MASK_E;
        if (Math.max(cAlpha, dAlpha) < MIN_STRENGTH) code |= MASK_S;
        if (Math.max(aAlpha, cAlpha) < MIN_STRENGTH) code |= MASK_W;
        const mask = maskLibrary.maskUv(code);

        const cellX = originCellX + localX;
        const cellZ = originCellZ + localZ;
        // 四角一律用"格子的左/上边界"表达式，而不是中心 ± 0.5：
        // 相邻两格在浮点里 (x-0.5) 和 (x+1-0.5) 可能差最后一位，光栅化后就是一条缝。
        const x0 = this.runtime.cellToWorldX(cellX) - half;
        const z0 = this.runtime.cellToWorldZ(cellZ) - half;
        const x1 = this.runtime.cellToWorldX(cellX + 1) - half;
        const z1 = this.runtime.cellToWorldZ(cellZ + 1) - half;
        const base = positions.length / 3;
        // 顶点顺序必须与地面网格一致（A,B,C,D = min/min, max/min, min/max, max/max），
        // 否则两个三角形绕序相反 → ComputeNormals 得到 (0,-1,0)/(0,0,0) → 半格发黑
        positions.push(x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1);
        // 顶点色：明暗随世界坐标平滑变化（逐格哈希会画出格子）
        const pushCorner = (px: number, pz: number, alpha: number): void => {
          const light = tone[(localZ + pz) * cornerStride + localX + px];
          if (layer === "dirt") colors.push(light * 1.34, light * 1.19, light * 1.03, Math.min(1, alpha * layerScale));
          else colors.push(light * .82, light * 1.07, light * 1.01, Math.min(1, alpha * layerScale));
        };
        pushCorner(0, 0, aAlpha);
        pushCorner(1, 0, bAlpha);
        pushCorner(0, 1, cAlpha);
        pushCorner(1, 1, dAlpha);
        // uv = 遮罩图集（按 code 取格）；z 小 = 北 = 贴图上边缘 → v 取大值
        uvs.push(mask.u0, mask.v1, mask.u1, mask.v1, mask.u0, mask.v0, mask.u1, mask.v0);
        // uv2 = 世界坐标（细节纹理），两层用不同缩放，避免两层细节"对齐"
        const wx0 = x0 * tileUv;
        const wz0 = z0 * tileUv;
        const wx1 = x1 * tileUv;
        const wz1 = z1 * tileUv;
        uvs2.push(wx0, wz0, wx1, wz0, wx0, wz1, wx1, wz1);
        indices.push(base, base + 2, base + 3, base, base + 3, base + 1);
      }
    }

    const mesh = this.commitMesh("terrain.overlay." + layer + "." + key, positions, colors, uvs, indices,
      previous, material, true, uvs2);
    // 透明层默认按区块中心到相机的距离排序，移动相机时会让泥土和草叶互换上下。
    if (mesh) mesh.alphaIndex = layer === "dirt" ? -1 : -2;
    return mesh;
  }

  /** 旧 atlas 路径的斑块层（Art-0.2 的软边圆盘） */
  private buildLegacyPatch(
    key: string,
    previous: Mesh | null,
    biomeId: string | undefined,
    span: number,
    originCellX: number,
    originCellZ: number,
  ): Mesh | null {
    const patchId = patchGroundIdForBiome(biomeId);
    const patchMaterial = this.patchMaterial(patchId);
    if (!patchMaterial) {
      previous?.dispose();
      return null;
    }
    const patchPositions: number[] = [];
    const patchColors: number[] = [];
    const patchUvs: number[] = [];
    const patchIndices: number[] = [];
    const LATTICE = 4;
    const firstLatticeX = Math.ceil(originCellX / LATTICE);
    const lastLatticeX = Math.floor((originCellX + span - 1) / LATTICE);
    const firstLatticeZ = Math.ceil(originCellZ / LATTICE);
    const lastLatticeZ = Math.floor((originCellZ + span - 1) / LATTICE);
    const patchY = LITTER_Y;
    for (let latticeZ = firstLatticeZ; latticeZ <= lastLatticeZ; latticeZ += 1) {
      for (let latticeX = firstLatticeX; latticeX <= lastLatticeX; latticeX += 1) {
        const gate = fbm2(latticeX * 0.22, latticeZ * 0.22, 71);
        if (gate < 0.47) continue;
        if (hash2(latticeX, latticeZ, 73) > 0.72) continue;
        const radius = 1.1 + (gate - 0.47) * 6.5 + hash2(latticeX, latticeZ, 79) * 0.9;
        const cellX = latticeX * LATTICE + (hash2(latticeX, latticeZ, 83) - 0.5) * 2.6;
        const cellZ = latticeZ * LATTICE + (hash2(latticeX, latticeZ, 89) - 0.5) * 2.6;
        const cx = this.runtime.cellToWorldX(cellX);
        const cz = this.runtime.cellToWorldZ(cellZ);
        const base = patchPositions.length / 3;
        patchPositions.push(cx, patchY, cz);
        const alpha = 0.34 + hash2(latticeX, latticeZ, 97) * 0.24;
        patchColors.push(1, 1, 1, alpha);
        patchUvs.push(cx * GROUND_TILING, cz * GROUND_TILING);
        for (let segment = 0; segment <= PATCH_SEGMENTS; segment += 1) {
          const angle = (segment / PATCH_SEGMENTS) * Math.PI * 2;
          const wobble = 0.82 + hash2(latticeX * 31 + segment, latticeZ * 17 - segment, 101) * 0.36;
          const px = cx + Math.cos(angle) * radius * wobble;
          const pz = cz + Math.sin(angle) * radius * wobble * 0.9;
          patchPositions.push(px, patchY, pz);
          patchColors.push(1, 1, 1, 0);
          patchUvs.push(px * GROUND_TILING, pz * GROUND_TILING);
        }
        for (let segment = 0; segment < PATCH_SEGMENTS; segment += 1) {
          patchIndices.push(base, base + 2 + segment, base + 1 + segment);
        }
      }
    }
    return this.commitMesh("terrain.patch." + key, patchPositions, patchColors, patchUvs, patchIndices,
      previous, patchMaterial, true);
  }

  private disposeEntry(entry: ChunkMeshEntry): void {
    entry.top?.dispose();
    entry.side?.dispose();
    entry.ground?.dispose();
    entry.overlayA?.dispose();
    entry.overlayB?.dispose();
    entry.lip?.dispose();
  }

  /**
   * 把顶点数据提交成网格。
   * Babylon 用左手系，ComputeNormals 认定的正面朝向与「右手逆时针」相反：
   * 按右手顺序提交会让顶面法线朝下（实测 (0,-1,0)）→ 地形全黑。统一翻转绕序。
   */
  private commitMesh(
    name: string,
    positions: number[],
    colors: number[],
    uvs: number[],
    indices: number[],
    previous: Mesh | null,
    material: StandardMaterial,
    vertexAlpha: boolean,
    uvs2?: number[],
    wash?: Wash,
  ): Mesh | null {
    if (positions.length === 0) {
      previous?.dispose();
      return null;
    }
    for (let index = 0; index < indices.length; index += 3) {
      const second = indices[index + 1];
      indices[index + 1] = indices[index + 2];
      indices[index + 2] = second;
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.colors = colors;
    data.uvs = uvs;
    if (uvs2) data.uvs2 = uvs2;

    // 每次重建都换一张新 Mesh：顶点数量会随破坏情况变化，
    // 复用旧网格在顶点数变化时容易出现缓冲区错位（画面会花）。
    previous?.dispose();
    const mesh = new Mesh(name, this.scene);
    // 与 main 的旧实现保持一致：地形是多边形汤、包围盒手工给定，
    // 因此保持 false（不强制每帧激活 = 允许视锥剔除）。
    mesh.alwaysSelectAsActiveMesh = false;
    mesh.cullingStrategy = Mesh.CULLINGSTRATEGY_STANDARD;
    data.applyToMesh(mesh);
    if (wash) bindWash(mesh, wash);
    mesh.material = material;
    mesh.isPickable = false;
    // 覆盖层与草带靠顶点 alpha 做柔边：必须显式声明，否则会被当成不透明网格
    if (vertexAlpha) mesh.hasVertexAlpha = true;
    return mesh;
  }

  /**
   * 标记「尚未生成」的区块，让未知区域在画面上是深色而不是空气的黑色。
   * 与逻辑层一致：未知区域不可通行，视觉上也不该看着像空地。
   */
  syncUnknown(centerX: number, centerZ: number, radiusChunks: number): void {
    const center = this.runtime.chunkOf(centerX, centerZ);
    for (let chunkX = center.chunkX - radiusChunks; chunkX <= center.chunkX + radiusChunks; chunkX += 1) {
      for (let chunkZ = center.chunkZ - radiusChunks; chunkZ <= center.chunkZ + radiusChunks; chunkZ += 1) {
        if (!this.runtime.isInsideWorld(chunkX, chunkZ)) continue;
        const key = chunkX + "," + chunkZ;
        // 判据是「逐格数据此刻在内存里」，不是「世界里有记录」：
        // 已逐出的区块虽然存在，但画面上必须是深色未知板而不是黑色空气
        const resident = this.runtime.isResident(chunkX, chunkZ);
        const existing = this.unknownMeshes.get(key);
        if (resident) {
          if (existing) {
            existing.dispose();
            this.unknownMeshes.delete(key);
          }
          continue;
        }
        if (existing) continue;
        const span = this.runtime.world.chunkSizeTiles;
        const mesh = Mesh.CreateGround("unknown." + key, span, span, 1, this.scene);
        mesh.position.set(
          this.runtime.cellToWorldX(chunkX * span + span / 2 - 0.5),
          0.03,
          this.runtime.cellToWorldZ(chunkZ * span + span / 2 - 0.5),
        );
        mesh.material = this.unknownMaterial;
        mesh.isPickable = false;
        this.unknownMeshes.set(key, mesh);
      }
    }
    // 窗口外的未知板必须回收：玩家走远后这些板既看不见又占着 Mesh，
    // 「逐出 + 重新加载」会让走过的每一片区域都留下板，长局会一直涨。
    const minX = center.chunkX - radiusChunks;
    const maxX = center.chunkX + radiusChunks;
    const minZ = center.chunkZ - radiusChunks;
    const maxZ = center.chunkZ + radiusChunks;
    for (const [key, mesh] of this.unknownMeshes) {
      const [chunkX, chunkZ] = key.split(",").map(Number);
      if (chunkX >= minX && chunkX <= maxX && chunkZ >= minZ && chunkZ <= maxZ) continue;
      mesh.dispose();
      this.unknownMeshes.delete(key);
    }
  }

  /** 释放全部区块网格（重开一局会换世界，旧网格必须整体丢掉） */
  dispose(): void {
    for (const entry of this.chunkMeshes.values()) this.disposeEntry(entry);
    this.chunkMeshes.clear();
    this.clearMicroMeshes();
    this.microDetailMaterial?.dispose();
    this.microDetailMaterial = null;
    for (const mesh of this.unknownMeshes.values()) mesh.dispose();
    this.unknownMeshes.clear();
    this.queue.length = 0;
    this.queued.clear();
    this.distant.clear();
    this.forestSkin?.dispose();
    this.forestSkin = null;
    this.biomeSkin.dispose();
    for (const material of this.groundMaterials.values()) material.dispose();
    this.groundMaterials.clear();
    for (const material of this.patchMaterials.values()) material.dispose();
    this.patchMaterials.clear();
    this.terrainMaterial.dispose();
    this.fringeMaterial.dispose();
    this.unknownMaterial.dispose();
  }

  /**
   * 地形渲染层状态：前四个是账目，后四个是**渲染层证据**。
   *
   * 为什么要单独暴露后四个：验收时如果只看「美术库对象是否非空」，
   * 那么 setArt / setForestMaterials 漏调用（地形整层退回纯色）也查不出来。
   * 独立审核用变异实验证明过这一点（ISSUE-20261029-040）。
   *
   * World Micro 0.2 追加三个微块账目（microMeshes / microRebuilds / microPending）：
   * 破坏后是否真的重建了微块网格，只能靠这三个数看，不能靠截图猜。
   */
  get stats(): {
    chunkMeshes: number;
    microMeshes: number;
    unknownMeshes: number;
    rebuilds: number;
    microRebuilds: number;
    pending: number;
    /** 只在数据层驻留、尚在镜头安全范围外的待建块。 */
    distant: number;
    microPending: number;
    /** 图集是否真的绑到了地形材质（setArt 生效） */
    atlasBound: boolean;
    /** 森林材质包是否真的建出皮肤（setForestMaterials 生效） */
    forestSkin: boolean;
    /** 贴着贴图的地形网格数：0 表示整层降级成纯色 */
    texturedMeshes: number;
    /** 真正用了森林材质包皮肤的地形网格数：0 表示材质包没生效（biome 门或注入缺失） */
    forestTexturedMeshes: number;
  } {
    // 一个区块由多块网格组成（顶面/侧面/地面/过渡层/悬边），逐块统计“贴图是否真的挂上”
    let texturedMeshes = 0;
    let forestTexturedMeshes = 0;
    // 材质包皮肤用的是哪几个材质：只有真正挂上它们的网格才算「材质包生效」，
    // 否则 legacy atlas 路径也会给 texturedMeshes 计数，看不出降级（ISSUE-20261029-045）。
    const skinMaterials = this.forestSkin
      ? new Set<unknown>([
          this.forestSkin.groundBase,
          this.forestSkin.wallTop,
          this.forestSkin.wallSide,
          this.forestSkin.mossTop,
          this.forestSkin.mossSide,
          this.forestSkin.overlayDirt,
          this.forestSkin.overlayLitter,
          this.forestSkin.grassLip,
          ...this.biomeSkin.materials(),
        ])
      : null;
    for (const entry of this.chunkMeshes.values()) {
      for (const mesh of [entry.top, entry.side, entry.ground, entry.overlayA, entry.overlayB, entry.lip]) {
        if (!mesh) continue;
        const material = mesh.material;
        if (!material) continue;
        if (skinMaterials?.has(material)) forestTexturedMeshes += 1;
        if (material instanceof StandardMaterial && material.diffuseTexture) texturedMeshes += 1;
      }
    }
    return {
      chunkMeshes: this.chunkMeshes.size,
      microMeshes: this.microMeshes.size,
      unknownMeshes: this.unknownMeshes.size,
      rebuilds: this.rebuilds,
      microRebuilds: this.microRebuilds,
      pending: this.queue.length,
      distant: this.distant.size,
      microPending: this.microQueue.length,
      atlasBound: this.art !== null && this.terrainMaterial.diffuseTexture !== null,
      forestSkin: this.forestSkin !== null,
      texturedMeshes,
      forestTexturedMeshes,
    };
  }
}

/** 把两组顶点数据拼成一组（旧 atlas 路径要把顶面和侧面并回一块网格） */
function mergeGeometry(
  a: { positions: number[]; colors: number[]; uvs: number[]; indices: number[] },
  b: { positions: number[]; colors: number[]; uvs: number[]; indices: number[] },
): { positions: number[]; colors: number[]; uvs: number[]; indices: number[] } {
  if (b.positions.length === 0) return a;
  const offset = a.positions.length / 3;
  const indices = b.indices.map((index) => index + offset);
  return {
    positions: a.positions.concat(b.positions),
    colors: a.colors.concat(b.colors),
    uvs: a.uvs.concat(b.uvs),
    indices: a.indices.concat(indices),
  };
}
