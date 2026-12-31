import { Sprite, SpriteManager, Texture, type Mesh, type Observer, type Scene, type StandardMaterial } from "../render/runtime";
import type { WorldRuntime } from "@spellweft/world-runtime";
import type { ArtLibrary } from "./artAssets";
import type { ForestMaterials } from "./forestMaterials";
import { FOREST_ROCK_PROPS, FOREST_WALL_PROPS, allMaterialProps, intactProp, propThemeFor } from "./propBiomes";
import { createDetailMaterial, TerrainDetails } from "./terrainDetails";
import { bordersRidgeSite } from "./scenicSites";
import { woodlandRoute } from "./forest/route";
import { ecotoneAt } from "./biomes/ecotone";
import { SCENERY_CROPS, sceneryAt, sceneryAtlas, spacedCrown } from "./biomeArt";
import type { SceneryPage } from "./propBiomes";
import { besidePillar, markerClearance } from "./forestLantern";

/** 材质图集道具的并集（唯一来源：propBiomes），启动时为全部图元建 slot */
const FOREST_PROPS = allMaterialProps();
import { fbm2, hash2 } from "./noise";
import { biomeOfChunk, type RegionLike } from "./terrainArt";
import { approachAlpha, clampFadeDt, occludesSegment, OCCLUDED_ALPHA, shouldScanFrame } from "./occlusionFade";

/** 单件环境装饰的世界尺寸上限：主角身高（≈1.6）× 1.15，防止晶簇/巨树压过主角 */
const MAX_PROP_WORLD = 1.85;

/** 把道具世界尺寸夹到视觉规范内；小于下限时按原值保留（小材料本来就要小） */
function clampPropQuad(quad: number): number {
  return quad > MAX_PROP_WORLD ? MAX_PROP_WORLD : quad;
}

/**
 * 图集是带 alpha 的 PNG，但 SpriteManager 默认按不透明纹理处理。
 * 不显式设置 hasAlpha 时，Babylon 会把精灵四周的透明像素当实色参与混合，
 * 在紫色晶簇、草丛这类素材上表现为"矩形底色/裁剪边界"（ISSUE-20261104-042）。
 */
function enableSpriteAlpha(manager: SpriteManager): void {
  const texture = manager.texture;
  if (!texture) return;
  texture.hasAlpha = true;
  // 图集 PNG 走 RGBA 直读，不要按 RGB 亮度推 alpha（会把暗色晶体算成半透明）
  texture.getAlphaFromRGB = false;
}

/** 统一管理岩顶和地面的精灵。区块重建只更新表现，不参与碰撞与寻路。 */
/** 旧 props 图集格子步长兜底值 */
const DEFAULT_CELL = 132;
const CAPACITY = 1600;
/** 遮挡渐隐：判定节流帧数（每 5 帧扫一次）与候选半径（世界单位） */
const FADE_SCAN_EVERY = 5;
/**
 * 遮挡渐隐的候选半径（世界单位）：先用平方距离把远处大件筛掉，再对近处做视线检测。
 *
 * 隐式耦合（改相机时必须同步看这里）：判定基准是「相机 → 玩家」这条视线，
 * 而相机平面恒定在玩家身后 —— cameraRig.ts 的 CAMERA_OFFSETS 水平偏移是
 * tilted 10.2 / third-person 7.6 单位。所以真正要覆盖的范围是「相机到玩家」
 * 这段视线本身，而不是玩家周围的一圈。
 * 26 相对 10.2 的最大偏移留了约 15 单位余量，足以覆盖大件自身半径
 * （MAX_PROP_WORLD 量级）与相机抬升造成的投影误差；
 * 若日后拉远相机、或改成自由视角使偏移变大，必须同比放大 FADE_RANGE，
 * 否则挡在相机后方更远处的物件会被预筛直接跳过、失去渐隐。
 */
const FADE_RANGE = 26;

/** 单区块装饰上限：超了宁可少铺，避免一屏几百个精灵互相遮挡 */
const MAX_PER_CHUNK = 52;
/** 簇内基础密度：只在噪声高的地方乘上去，所以整体比均匀撒点稀疏 */
const CLUSTER_CHANCE = 0.32;
/** 贴墙加成：植物贴着障碍物长最像自然场景（但只用矮的，不挡碰撞判断） */
const WALL_BONUS = 0.12;

/** 旧图集内的道具序号（行优先），与旧 manifest 的 props atlas 顺序一致 */
const LEGACY_PROPS: Record<string, string> = {
  rock: "prop.rock",
  rockSmall: "prop.rockSmall",
  plant: "prop.plant",
  bush: "prop.bush",
  bushLeaf: "prop.bushLeaf",
  bushFlower: "prop.bushFlower",
  flower: "prop.flower",
  mushroom: "prop.mushroom",
  stump: "prop.stump",
};

/** 旧图集里每种道具的（兜底）尺寸与格子，manifest 缺失时也能跑 */
const LEGACY_FALLBACK: Record<string, { cell: number; height: number; bulky: boolean }> = {
  rock: { cell: 0, height: 0.55, bulky: true },
  rockSmall: { cell: 1, height: 0.32, bulky: false },
  plant: { cell: 2, height: 0.62, bulky: false },
  bush: { cell: 3, height: 0.9, bulky: true },
  bushLeaf: { cell: 4, height: 0.82, bulky: true },
  bushFlower: { cell: 5, height: 0.78, bulky: true },
  flower: { cell: 6, height: 0.5, bulky: false },
  mushroom: { cell: 7, height: 0.48, bulky: false },
  stump: { cell: 8, height: 0.72, bulky: true },
};

/**
 * 材质包森林道具表：worldHeight 是美术口径（不是碰撞尺寸）。
 * bulky = 视觉上"像障碍物"的大件，只放簇心、不贴墙。
 */

// 旧图集时代的「群系 → 分类」表已迁到 propBiomes.ts 的注册表（单一事实来源）。

/** 贴墙时可用的小物件（大物件会挡住"这里能不能站人"的判断） */
const WALL_PROPS = ["plant", "flower", "mushroom", "rockSmall"];
/** 岩石簇：岩石不跟着野花一起长，单独一片（带倒木，更像林间空地） */
const ROCK_PROPS = ["rock", "rockSmall", "rockSmall"];

/**
 * 一个道具在图集里的摆放参数。
 * 统一成两个比例，就不用在放置时区分"旧图集 / 新图集"：
 * - quadOfHeight：贴图格子边长 / 目标高度（正方形格子的世界边长）
 * - yOfQuad：格子中心到"内容底边"的距离 / 格子边长
 */
interface PropSlot {
  cell: number;
  height: number;
  bulky: boolean;
  quadOfHeight: number;
  yOfQuad: number;
}

/**
 * 道具创建计数（美术自查用）。
 * 只在 URL 带 `?propstats` 时启用，把统计结果挂到 window.__swPropStats，正常游玩零开销。
 */
const propStats: Record<string, number> | null =
  typeof window !== "undefined" && /(?:^|[?&])propstats\b/.test(window.location.search)
    ? ((window as unknown as { __swPropStats?: Record<string, number> }).__swPropStats ??= {})
    : null;

/** 世界原点与出生地点可能相距几个区块。 */
export function inSpawnClearance(
  spawn: { x: number; z: number } | undefined, x: number, z: number, height: number,
): boolean {
  return !!spawn && Math.hypot(x - spawn.x, z - spawn.z) < (height >= 1.6 ? 7 : 2.4);
}

interface PropInstance {
  page?: SceneryPage;
  id: string;
  cell: number;
  width: number;
  height: number;
  x: number;
  y: number;
  z: number;
  lift: number;
  flip: boolean;
  light: number;
  big: boolean;
}

interface PropChunk {
  x: number;
  z: number;
  atlas: SpriteManager | SceneryPage;
  pieces: PropInstance[];
  counted?: boolean;
}

// 5×5 块各 52 件仍小于 CAPACITY。预取区块保留落点，进入显示范围时才占用精灵。
const DRAW_RADIUS = 2;

export class PropScatter {
  private readonly pages = new Map<SceneryPage, SpriteManager>();
  private readonly broken = new Set<SceneryPage>();
  private readonly retry = new Set<string>();
  private readonly layouts = new Map<string, PropChunk>();
  private focalChunk?: { chunkX: number; chunkZ: number };
  private upY = 0.65;
  private upZ = 0.76;
  private readonly spawnAnchor: { x: number; z: number } | undefined;
  private readonly runtime: WorldRuntime;
  private readonly fadeScene: Scene;
  /** 玩家位置（由 GameApp 每帧写入）：遮挡渐隐以「相机→玩家」视线为准，而不是"离相机多近" */
  private readonly focus = { x: 0, z: 0 };
  /** 正在渐隐或回弹的精灵 → 目标不透明度。只装这几个，其余精灵每帧都不碰。 */
  private readonly fadeTargets = new Map<Sprite, number>();
  private fadeFrame = 0;
  /** onBeforeRender 观察者句柄：dispose 时必须摘掉，否则场景继续渲染会对已销毁精灵做渐隐 */
  private fadeObserver: Observer<Scene> | null = null;
  private readonly regions: readonly RegionLike[];
  private readonly byChunk = new Map<string, Sprite[]>();
  private readonly details = new Map<string, Mesh[]>();
  private readonly detailMaterial: StandardMaterial;
  private readonly managers: SpriteManager[] = [];
  private readonly legacySlots = new Map<string, PropSlot>();
  private readonly forestSlots = new Map<string, PropSlot>();
  private readonly forestManager: SpriteManager | null = null;
  private readonly legacyManager: SpriteManager | null = null;
  private live = 0;
  /** 幂等标记：GameApp 重建/热重载可能重复调用 dispose，重复 remove/reset 没有意义 */
  private disposed = false;

  /**
   * 开发态统计（Art 0.3R.1 定位「道具不可见」）：只做计数，不写日志、不进正式 UI。
   * 只读查询挂在 window.__spellweft.propStats()。
   */
  private readonly stats = {
    chunksByBiome: {} as Record<string, number>,
    /** 群系无法解析而跳过的区块数 */
    skippedUnknownBiome: 0,
    /** 进入池选择前的候选格位数 */
    candidates: 0,
    /** 池里挑不到 slot（素材缺失/白名单与图集不一致）的次数 */
    missSlot: 0,
    /** 被 bulky/nearWall 过滤掉的次数 */
    filtered: 0,
    /** 每个道具 ID 被选中次数 */
    picked: {} as Record<string, number>,
    /** 每个道具 ID 实际创建出的 Sprite 数 */
    sprites: {} as Record<string, number>,
    /** 图集里查不到的图元 ID（素材/清单缺项） */
    missingTile: [] as string[],
    /** 少量实例位置样本（DEV 用来做相机投影，确认"真的在视野里"） */
    samples: [] as { id: string; x: number; y: number; z: number }[],
    /** 已创建实例的序号（用来做均匀抽样，而不是只抽最早 600 个） */
    sampleTick: 0,
  };

  /** DEV-only：只读统计快照 */
  debugStats(): Record<string, unknown> {
    return {
      chunksByBiome: { ...this.stats.chunksByBiome },
      skippedUnknownBiome: this.stats.skippedUnknownBiome,
      candidates: this.stats.candidates,
      missSlot: this.stats.missSlot,
      filtered: this.stats.filtered,
      picked: { ...this.stats.picked },
      sprites: { ...this.stats.sprites },
      missingTile: [...this.stats.missingTile],
      samples: this.stats.samples.slice(0, 2500),
      materialSlots: this.forestSlots.size,
      scenery: [...this.pages.keys()],
      unavailable: [...this.broken],
      visibleChunks: this.byChunk.size,
      plannedChunks: this.layouts.size,
      legacySlots: this.legacySlots.size,
      live: this.live,
      hasMaterialManager: this.forestManager !== null,
    };
  }

  constructor(
    scene: Scene,
    runtime: WorldRuntime,
    library: ArtLibrary | null,
    materials: ForestMaterials | null,
  ) {
    this.runtime = runtime;
    this.spawnAnchor = runtime.locations?.spawn?.()?.anchorWorld;
    this.fadeScene = scene;
    this.detailMaterial = createDetailMaterial(scene);
    // Visual Reboot 0.1R：大件遮挡主角时渐隐（只改视觉 alpha，不动碰撞与世界逻辑）
    this.fadeObserver = scene.onBeforeRenderObservable.add(() => this.applyOcclusionFade());
    this.regions = (runtime.world.regions ?? []) as unknown as readonly RegionLike[];

    // ---- 旧 props 图集（非森林群系继续用；也是材质包缺失时的降级路径） ----
    const legacyUrl = library?.atlasUrl("props") ?? null;
    if (legacyUrl) {
      const cell = library?.manifest.atlases.props?.gridCell ?? DEFAULT_CELL;
      const manager = new SpriteManager("sm.props", legacyUrl, CAPACITY, cell, scene);
      enableSpriteAlpha(manager);
      manager.isPickable = false;
      this.managers.push(manager);
      this.legacyManager = manager;
      for (const [name, tileId] of Object.entries(LEGACY_PROPS)) {
        const fallback = LEGACY_FALLBACK[name];
        const tile = library?.manifest.atlases.props?.tiles[tileId];
        const contentW = tile?.contentW ?? cell;
        this.legacySlots.set(name, {
          // 旧 atlas 的格子按行优先排，序号在 LEGACY_FALLBACK 里写死（和旧 PROP_CELLS 一致）
          cell: fallback.cell,
          height: fallback.height,
          bulky: fallback.bulky,
          quadOfHeight: cell / Math.max(1, contentW),
          yOfQuad: 0.5,
        });
      }
    }

    // ---- 材质包装饰图集（森林专用） ----
    if (materials) {
      const cell = materials.propsCell;
      const manager = new SpriteManager("sm.props.forest", materials.propsUrl, CAPACITY, cell, scene);
      enableSpriteAlpha(manager);
      manager.isPickable = false;
      this.managers.push(manager);
      this.forestManager = manager;
      for (const [id, spec] of Object.entries(FOREST_PROPS)) {
        const info = materials.propById(id);
        if (!info) {
          // 清单里有这个 ID 但没有格子信息 = 素材与配置不一致，必须留痕
          this.stats.missingTile.push(id);
          continue;
        }
        // 内容区高度决定"每世界单位多少像素"；格子是正方形，边长反过来推
        this.forestSlots.set(id, {
          cell: info.cell,
          height: spec.height,
          bulky: spec.bulky,
          quadOfHeight: cell / info.contentH,
          // 内容底边对齐在格子底部（只留 bottomMargin），精灵原点在格子中心
          yOfQuad: (cell * 0.5 - materials.propsBottomMargin) / cell,
        });
      }
    }
  }

  /** 页只随首次可见的区块载入。网络故障退回现有材质包，分帧回补已摆放的区块。 */
  private pageFor(page: SceneryPage): SpriteManager {
    const prior = this.pages.get(page);
    if (prior) return prior;
    const manager = new SpriteManager(
      "sm.props." + page, "", CAPACITY, 1, this.fadeScene, 0.002, Texture.BILINEAR_SAMPLINGMODE,
      true, sceneryAtlas(page),
    );
    manager.texture = new Texture("/assets/art/props/" + page + ".png", this.fadeScene, false, false,
      Texture.TRILINEAR_SAMPLINGMODE, undefined, () => {
        if (this.disposed) return;
        this.broken.add(page);
        for (const [key, layout] of this.layouts) if (layout.atlas === page || layout.pieces.some(p => p.page === page)) this.retry.add(key);
      });
    enableSpriteAlpha(manager);
    manager.isPickable = false;
    this.managers.push(manager);
    this.pages.set(page, manager);
    return manager;
  }

  private inView(chunk: PropChunk): boolean {
    const center = this.focalChunk;
    return !center || (Math.abs(chunk.x - center.chunkX) <= DRAW_RADIUS && Math.abs(chunk.z - center.chunkZ) <= DRAW_RADIUS);
  }

  private draw(key: string, layout: PropChunk): void {
    if (!this.inView(layout) || this.byChunk.has(key) || this.live + layout.pieces.length > CAPACITY) return;
    const { atlas } = layout;
    if (typeof atlas === "string" && this.broken.has(atlas)) return;
    const primary = typeof atlas === "string" ? this.pageFor(atlas) : atlas;
    const visible = layout.pieces.map(piece => {
      const manager = piece.page && piece.page !== atlas ? this.pageFor(piece.page) : primary;
      const sprite = new Sprite("prop", manager);
      sprite.width = piece.width;
      sprite.height = piece.height;
      sprite.cellIndex = piece.cell;
      if (typeof atlas === "string") sprite.cellRef = "site" + piece.cell;
      sprite.invertU = piece.flip;
      (sprite as Sprite & { __big?: boolean }).__big = piece.big;
      sprite.position.set(piece.x, piece.y + this.upY * piece.lift, piece.z + this.upZ * piece.lift);
      const { light } = piece;
      if (typeof atlas === "string") sprite.color.set(light, light * 0.98, light * 0.96 + 0.04, 1);
      else sprite.color.set(light * 0.94, light, 0.87 + 0.1 * light, 1);
      return sprite;
    });
    this.byChunk.set(key, visible);
    this.live += visible.length;
    // 与历史调试口径一致，只统计首次实际绘制的落点，远处预取和来回跨块不重复计数。
    if (layout.counted) return;
    layout.counted = true;
    for (const p of layout.pieces) {
      if (propStats) propStats[p.id] = (propStats[p.id] ?? 0) + 1;
      this.stats.sprites[p.id] = (this.stats.sprites[p.id] ?? 0) + 1;
      if (++this.stats.sampleTick % 2 === 0 && this.stats.samples.length < 2500) {
        this.stats.samples.push({ id: p.id, x: p.x, y: p.y + p.lift * this.upY, z: p.z + p.lift * this.upZ });
      }
    }
  }

  /** 跨过区块边界只切换精灵，不重建地形、阴影或区块采样。 */
  private hide(key: string): void {
    const sprites = this.byChunk.get(key);
    if (!sprites) return;
    for (const sprite of sprites) {
      this.fadeTargets.delete(sprite);
      sprite.dispose();
    }
    this.live -= sprites.length;
    this.byChunk.delete(key);
  }

  private retarget(): void {
    const up = this.fadeScene.activeCamera?.getViewMatrix?.().m;
    if (!up || (Math.abs(this.upY - up[5]) < 1e-5 && Math.abs(this.upZ - up[9]) < 1e-5)) return;
    this.upY = up[5];
    this.upZ = up[9];
    for (const [key, sprites] of this.byChunk) {
      const layout = this.layouts.get(key);
      if (!layout || typeof layout.atlas !== "string") continue;
      for (let i = 0; i < sprites.length; i++) {
        const p = layout.pieces[i];
        sprites[i].position.set(p.x, p.y + this.upY * p.lift, p.z + this.upZ * p.lift);
      }
    }
  }

  /**
   * 区块被逐出时释放它的装饰。
   *
   * SpriteManager 是**全场景共享**的（每个区块一个 manager 会让贴图与批次翻倍），
   * 所以这里只 dispose 该区块自己的 Sprite，绝不碰 manager。
   */
  releaseChunk(chunkX: number, chunkZ: number): void {
    const key = chunkX + "," + chunkZ;
    for (const mesh of this.details.get(key) ?? []) mesh.dispose();
    this.details.delete(key);
    this.layouts.delete(key);
    this.retry.delete(key);
    this.hide(key);
  }

  /** 重建某个区块的装饰（由地形层的区块重建回调驱动） */
  syncChunk(chunkX: number, chunkZ: number): void {
    const key = chunkX + "," + chunkZ;
    this.releaseChunk(chunkX, chunkZ);
    const chunk = this.runtime.grid.getChunk(chunkX, chunkZ);
    if (!chunk) return;

    const biomeId = biomeOfChunk(this.regions, chunkX, chunkZ, this.runtime);
    // 独立景物页按群系延迟加载，失败回到原有材质包或旧图集
    // 群系 → 图集/道具集合 全部由 propBiomes 的注册表决定（美术只改那张表，不碰世界生成）
    const biomeTheme = propThemeFor(biomeId);
    this.stats.chunksByBiome[String(biomeId)] = (this.stats.chunksByBiome[String(biomeId)] ?? 0) + 1;
    // 群系未知的区块直接跳过：不猜、不混用另一套图集（否则材质群系里会冒出 legacy 小石子）
    if (!biomeId) {
      this.stats.skippedUnknownBiome += 1;
      return;
    }
    const useForest = biomeTheme.atlas === "material" && this.forestManager !== null;
    const manager = useForest ? this.forestManager : this.legacyManager;
    const slots = useForest ? this.forestSlots : this.legacySlots;
    const scenery = biomeTheme.scenery && !this.broken.has(biomeTheme.scenery.page) ? biomeTheme.scenery : undefined;
    const atlas = scenery?.page ?? manager;
    if (!atlas || (!scenery && slots.size === 0)) return;
    // 群系白名单：矿洞晶簇写不进森林，遗迹石柱也不会撒到矿洞
    const themeProps: readonly string[] = useForest
      // 树木由岩顶模型统一表现，图集只保留低矮的林下植物。
      ? Object.keys(biomeTheme.props).filter((id) => this.forestSlots.has(id) && !id.startsWith("env.tree_"))
      : biomeTheme.legacyCategories;
    const wallProps: readonly string[] = useForest ? (biomeTheme.wallProps ?? FOREST_WALL_PROPS) : WALL_PROPS;
    const rockProps: readonly string[] = useForest ? (biomeTheme.rockProps ?? FOREST_ROCK_PROPS) : ROCK_PROPS;

    const span = chunk.size;
    const originCellX = chunkX * span;
    const originCellZ = chunkZ * span;
    const grid = this.runtime.grid;
    const solidAt = (cellX: number, cellZ: number): boolean => grid.getCellAtCell(cellX, cellZ).material !== 0;
    const pieces: PropInstance[] = [];
    const reserved = markerClearance(this.runtime, biomeId, originCellX, originCellZ, span);
    const details = new TerrainDetails(reserved);
    const wear = biomeId === "forest" ? woodlandRoute(this.runtime) : undefined;
    const paint = (place: "crown" | "verge" | "trail", wx: number, wz: number, i: number, j: number) => {
      if (!scenery || pieces.length >= MAX_PER_CHUNK) return false;
      if (wear && (place === "crown" || wear(wx, wz) > (place === "trail" ? .18 : .5))) return false;
      // 植物沿同一片地表的权重零星越过边缘。跨区只改变陈设，不查询远块或改碰撞。
      if (hash2(i, j, 4091) > .29) return false;
      let palette = scenery;
      if (this.runtime.world.chunkSizeTiles > 0 && (i - originCellX < 8 || j - originCellZ < 8 ||
        i - originCellX >= span - 8 || j - originCellZ >= span - 8)) {
        const edge = ecotoneAt(this.runtime, this.regions, wx, wz);
        if (edge.length > 1) {
          let needle = hash2(i, j, 3893);
          for (const entry of edge) {
            needle -= entry.weight;
            if (needle > 0) continue;
            const local = propThemeFor(entry.id).scenery;
            if (local && !this.broken.has(local.page)) palette = local;
            break;
          }
        }
      }
      const piece = sceneryAt(palette, i, j, place);
      if (!piece || inSpawnClearance(this.spawnAnchor, wx, wz, piece.height)) return false;
      if (place === "crown" && !spacedCrown(palette, piece, i, j)) return false;
      if (!wear && place === "crown" && bordersRidgeSite(biomeId, wx, wz)) return false;
      const [, , sourceWidth, sourceHeight] = SCENERY_CROPS[palette.page][piece.cell];
      const variation = (0.82 + hash2(i, j, 59) * 0.33) * (place === "trail" ? (wear ? .83 : .68) : 1);
      const ratio = sourceWidth / sourceHeight;
      const extent = Math.max(1, ratio);
      const height = clampPropQuad(piece.height * variation * extent) / extent;
      const width = height * ratio;
      // 岩顶沿实际三角面放接触阴影。空地小物留微小抖动，绝不侵占法阵中心。
      const elevated = place === "crown";
      const [x, y, z] = elevated ? details.rockShade(wx, wz, 0.87)
        : [wx + (hash2(i, j, 13) - 0.5) * 0.29, 0.047, wz + (hash2(i, j, 17) - 0.5) * 0.29];
      if (!elevated) details.shadow(x, z, 0.105 + width * (wear ? .72 : .47), wear ? .61 : .81);
      if (palette.page === "botanical") details.grovePatch(x, z, piece.cell, height, place === "verge");
      const light = (elevated ? 0.84 : wear ? .84 : .72) + hash2(i, j, 107) * 0.15;
      pieces.push({
        id: piece.id, page: palette.page, cell: piece.cell, width, height, x, y, z, light, lift: height * (0.5 - 4 / sourceHeight),
        flip: hash2(i, j, 11) > 0.5, big: elevated || height >= 0.96,
      });
      this.stats.candidates++;
      this.stats.picked[piece.id] = (this.stats.picked[piece.id] ?? 0) + 1;
      return true;
    };

    for (let localZ = 0; localZ < span; localZ += 1) {
      for (let localX = 0; localX < span; localX += 1) {
        const cellX = originCellX + localX;
        const cellZ = originCellZ + localZ;
        const wx = this.runtime.cellToWorldX(cellX);
        const wz = this.runtime.cellToWorldZ(cellZ);
        if (chunk.getMaterial(localX, localZ) !== 0) {
          // 细化后由 WorldTerrainView 在实心微单元统计时接手岩顶装饰，避免重复绘制。
          // 空地的小草与图集道具依旧归这里，微块本身不画地板。
          if (!grid.isMicroRefinedAtCell(cellX, cellZ)) {
            if (scenery && !reserved?.(wx, wz) && paint("crown", wx, wz, cellX, cellZ)) continue;
            details.ridgeAt(wx, wz, biomeId, cellX, cellZ, solidAt);
          }
          continue;
        }

        if (reserved?.(wx, wz)) continue;
        const east = solidAt(cellX + 1,cellZ), west = solidAt(cellX - 1,cellZ);
        const north = solidAt(cellX,cellZ + 1), south = solidAt(cellX,cellZ - 1);
        const nearWall = east || west || north || south;
        if (biomeId === "forest" && nearWall && besidePillar(cellX, cellZ, solidAt)) continue;
        if (scenery && paint(nearWall ? "verge" : "trail", wx, wz, cellX, cellZ)) continue;
        details.clearing(wx, wz, biomeId, nearWall, wear,
          Number(east) - Number(west), Number(north) - Number(south));
        if (scenery || pieces.length >= MAX_PER_CHUNK) continue;

        // 成簇：噪声高的地方才长东西，簇心密、边缘稀
        const cluster = fbm2(cellX * 0.13, cellZ * 0.13, 41);
        const density = Math.max(0, Math.min(1, (cluster - 0.52) * 5));
        if (density <= 0.01) continue;
        const chance = CLUSTER_CHANCE * density + (nearWall ? WALL_BONUS : 0);
        if (hash2(cellX, cellZ, 3) > chance) continue;

        // 区域主题：6×6 格一片，同一片里长同一种东西（花海 / 蘑菇圈 / 灌木丛）
        const zoneHash = hash2(Math.floor(cellX / 6), Math.floor(cellZ / 6), 43);
        const rockField = fbm2(cellX * 0.075, cellZ * 0.075, 47);
        const pool = nearWall ? wallProps : rockField > 0.66 ? rockProps : themeProps;
        if (!pool.length) continue;
        this.stats.candidates += 1;
        // 小范围内只保留三成同款，避免整片重复的树根或石头排列成直线。
        const pick = hash2(cellX, cellZ, 83) < 0.30 ? zoneHash : hash2(cellX, cellZ, 53);
        // 旧图集不是逐格切好的独立图元。材质包不可用时只采用边缘完整的碎石格。
        const pickName = useForest ? intactProp(pool[Math.floor(pick * pool.length)], biomeTheme) : "rock";
        this.stats.picked[pickName] = (this.stats.picked[pickName] ?? 0) + 1;
        const slot = slots.get(pickName);
        if (!slot) {
          this.stats.missSlot += 1;
          continue;
        }
        // 大件只长在簇心，避开实际出生点和墙根。
        if (slot.bulky && (density < 0.45 || nearWall || inSpawnClearance(this.spawnAnchor, wx, wz, slot.height))) {
          this.stats.filtered += 1;
          continue;
        }
        const sizeScale = 0.82 + hash2(cellX, cellZ, 59) * 0.36;
        // 正方形格子里内容按比例铺开，所以宽高用同一个世界尺寸
        // 视觉尺寸规范（Visual Reboot 0.1 / ISSUE-20261104-043）：
        // 银白发主角约 1.6 世界单位高，任何单件环境装饰都不该比主角更高更大，
        // 否则近景晶簇/巨树会糊满屏幕并遮住主角。这里按"主角身高"给出硬上限，
        // 只影响表现层尺寸，不影响碰撞、破坏规则与摆放合法性。
        const quad = clampPropQuad(slot.height * sizeScale * slot.quadOfHeight);
        const jitter = 0.42;
        const offsetX = (hash2(cellX, cellZ, 13) - 0.5) * jitter;
        const offsetZ = (hash2(cellX, cellZ, 17) - 0.5) * jitter;
        // billboard 朝向俯视相机，脚点相对中心向镜头偏移。将中心略推向远处，
        // 保持两种镜头下的接地点靠近同一个地面坐标。
        const foot = quad * slot.yOfQuad;
        pieces.push({
          id: pickName, width: quad, height: quad, cell: slot.cell, big: slot.height >= 1.6,
          flip: hash2(cellX, cellZ, 11) > 0.5, lift: 0,
          x: wx + offsetX, y: 0.055 + foot * 0.89, z: wz + offsetZ + foot * 0.47,
          light: 0.76 + hash2(cellX, cellZ, 107) * 0.19,
        });
        details.shadow(wx + offsetX, wz + offsetZ, 0.1 + Math.min(slot.height, quad) * 0.46);
      }
    }
    this.details.set(key, details.build(key, this.detailMaterial));
    if (!pieces.length) return;
    const layout = { x: chunkX, z: chunkZ, atlas, pieces };
    this.layouts.set(key, layout);
    this.draw(key, layout);
  }

  /** 世界重建（重开一局）时整体清空 */
  reset(): void {
    for (const sprites of this.byChunk.values()) {
      for (const sprite of sprites) sprite.dispose();
    }
    this.byChunk.clear();
    this.layouts.clear();
    this.retry.clear();
    this.focalChunk = undefined;
    for (const meshes of this.details.values()) for (const mesh of meshes) mesh.dispose();
    this.details.clear();
    // 渐隐表持有 Sprite 强引用：只 dispose 精灵而不清表，重开一局会残留已销毁精灵
    // 和它们的目标 alpha（对照 releaseChunk 的同样处理）。
    this.fadeTargets.clear();
    this.live = 0;
  }

  /**
   * 相机–玩家可见性驱动的遮挡渐隐。
   *
   * 只在「大型物件挡在相机与玩家之间」时降低不透明度：玩家身后的树、远处的树都不动，
   * 不做全场半透明。
   *
   * 目标不透明度是 OCCLUDED_ALPHA（0.28，留一点轮廓，避免物件"凭空消失"），
   * 且每帧都通过 approachAlpha 逐帧逼近，绝不会一帧跳到目标值。
   * 只改 sprite 自身的 color.a：position / 碰撞 / 世界状态一概不动，
   * 因此破坏与碰撞逻辑完全不受影响。
   *
   * 性能：
   * - 遮挡判定每 FADE_SCAN_EVERY 帧才做一次（分帧节流），且先用平方距离把远处物件筛掉，
   *   不对全部精灵做几何检测；
   * - 每帧只对「正在渐隐/回弹」的少量精灵做透明度插值，其余精灵一次也不碰；
   * - 改的是精灵自身 alpha，材质与 draw call 不变。
   * - 距离预筛只跳过「遮挡检测」，不跳过「回弹」：离开范围的物件照样恢复正常不透明度。
   * 不影响碰撞与可交互判定：那两条链路读世界数据 / interactableAt，与精灵无关。
   */
  private applyOcclusionFade(): void {
    const key = this.retry.values().next().value;
    if (key !== undefined) {
      this.retry.delete(key);
      const layout = this.layouts.get(key);
      if (layout) this.syncChunk(layout.x, layout.z);
    }
    this.retarget();
    const cam = this.fadeScene?.activeCamera;
    if (!cam) return;
    // 大 dt（首帧/切标签页回来）必须截断：截断逻辑抽在 occlusionFade.clampFadeDt 里，便于单测
    const dt = clampFadeDt(this.fadeScene.getEngine().getDeltaTime() / 1000);
    const cx = cam.position.x;
    const cz = cam.position.z;
    const px = this.focus.x;
    const pz = this.focus.z;

    this.fadeFrame += 1;
    if (shouldScanFrame(this.fadeFrame, FADE_SCAN_EVERY)) {
      const rangeSq = FADE_RANGE * FADE_RANGE;
      for (const sprites of this.byChunk.values()) {
        for (const sp of sprites) {
          if (!(sp as unknown as { __big?: boolean }).__big) continue;
          const dx = sp.position.x - px;
          const dz = sp.position.z - pz;
          if (dx * dx + dz * dz > rangeSq) {
            // 远处大件不可能遮住玩家，可以跳过昂贵的遮挡检测；
            // 但「解除渐隐」不能跟着一起跳过：玩家走开之后，已渐隐的物件必须回弹，
            // 否则它会永久停在 OCCLUDED_ALPHA（幽灵半透明树），直到走回范围内或区块卸载。
            if (this.fadeTargets.has(sp)) this.fadeTargets.set(sp, 1);
            continue;
          }
          const radius = Math.max(sp.width, sp.height) * 0.35;
          if (occludesSegment(cx, cz, px, pz, sp.position.x, sp.position.z, radius)) {
            this.fadeTargets.set(sp, OCCLUDED_ALPHA);
          } else if (this.fadeTargets.has(sp)) {
            this.fadeTargets.set(sp, 1);
          }
        }
      }
    }

    // 每帧只插值「正在渐变」的少数精灵；回弹到 1 之后就从表里摘掉。
    for (const [sp, target] of this.fadeTargets) {
      const next = approachAlpha(sp.color.a, target, dt);
      sp.color.a = next;
      if (next === target && target >= 1) this.fadeTargets.delete(sp);
    }
  }

  /** 由 GameApp 每帧写入玩家位置：渐隐判定只关心玩家在哪，不关心相机在哪。 */
  setFocus(x: number, z: number): void {
    this.focus.x = x;
    this.focus.z = z;
    const next = this.runtime.chunkOf?.(x, z);
    if (!next || (this.focalChunk?.chunkX === next.chunkX && this.focalChunk.chunkZ === next.chunkZ)) return;
    this.focalChunk = next;
    for (const [key, layout] of this.layouts) if (!this.inView(layout)) this.hide(key);
    for (const [key, layout] of this.layouts) this.draw(key, layout);
  }

  get count(): number {
    return this.live;
  }

  dispose(): void {
    // 幂等：第二次调用直接返回。重复执行会再摘一次已摘掉的观察者、再 reset 一次
    // （对已 dispose 的精灵再 dispose），并在 GameApp 重建路径上放大成本。
    if (this.disposed) return;
    this.disposed = true;
    // 先摘观察者再清精灵：否则 GameApp 在 dispose 之后继续渲染时，
    // 残留回调会对着已销毁的精灵做渐隐（访问失效的 Sprite）。
    if (this.fadeObserver) {
      this.fadeScene.onBeforeRenderObservable.remove(this.fadeObserver);
      this.fadeObserver = null;
    }
    this.reset();
    this.detailMaterial.dispose();
    for (const manager of this.managers) manager.dispose();
    this.pages.clear();
  }
}
