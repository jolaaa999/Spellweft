import { Texture, type Scene } from "../render/runtime";

/**
 * 美术资源库：把 public/assets/art 下的 atlas 与 manifest 读进 Babylon。
 *
 * 设计要点：
 * - **一切按稳定素材 ID 引用**（manifest 里的 tile id / atlas key），
 *   渲染层不出现任何像素坐标，重新切片不需要改游戏代码。
 * - **加载失败必须降级**：本模块只会返回 null，绝不抛异常，
 *   调用方（地形/角色/特效）在拿不到资源时退回原来的纯色渲染。
 * - 贴图只在这里创建一次，材质由使用方复用，避免运行期触发着色器编译。
 */

/** 源码里 Vite 的 base 目录，部署到子路径时资源路径也要跟着变 */
const ART_BASE = (import.meta.env.BASE_URL ?? "/") + "assets/art/";

/**
 * 美术资源版本号：作为 query 拼在贴图 URL 上强制刷新浏览器缓存。
 * 图集文件名是固定的（terrain-atlas.png 等），重新切片后 URL 不变，
 * 不加版本号浏览器会一直用旧图，表现为"改了没生效"。
 * 重新切片时这里要和 manifest 的 atlasVersion 一起改。
 */
// 0.2S：换了 spell 图标与 POI 图标，版本号必须跳，否则浏览器命中旧 web (cache) 贴图
const ART_VERSION = "art-ui-0.2s";

export interface AtlasTile {
  col: number;
  row: number;
  cell: number;
  pad: number;
  pitch: number;
  /** 格子里实际有像素的内容尺寸：用来把不同大小的角色换算成统一的世界显示尺寸 */
  contentW?: number;
  contentH?: number;
}

export interface AtlasInfo {
  file: string;
  cell: number;
  pad: number;
  pitch: number;
  /** 供 SpriteManager 使用的等距网格步长（= cell + 2*margin）；按 UV 采样的图集用 pitch */
  gridCell?: number;
  columns: number;
  rows: number;
  width: number;
  height: number;
  tiles: Record<string, AtlasTile>;
}

export interface ArtManifest {
  atlasVersion?: string;
  atlases: Record<string, AtlasInfo>;
  ui: Record<string, string>;
}

/** atlas 内一块贴图的 UV 矩形（v 轴已按 Babylon 的 invertY 处理） */
export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

type WrapMode = "clamp" | "wrap" | "mirror";

function loadTexture(scene: Scene, url: string, wrap: WrapMode = "clamp"): Promise<Texture | null> {
  return new Promise<Texture | null>((resolve) => {
    let texture: Texture | undefined;
    let settled = false;
    const complete = (ok: boolean) => {
      if (settled) return;
      settled = true;
      // 缓存回调也可能同步到达。等构造函数完成，再取纹理或释放失败的条目。
      queueMicrotask(() => {
        if (!ok) texture?.dispose();
        resolve(ok && texture ? texture : null);
      });
    };
    texture = new Texture(
      url, scene,
      false, // 保留 mipmap，斜看地形时不闪烁
      true,  // UV 按 Babylon 默认的 invertY 处理
      Texture.TRILINEAR_SAMPLINGMODE,
      () => complete(true),
      () => complete(false),
    );
    // 地形 atlas 必须 CLAMP：UV 被限制在单格内，平铺会串到隔壁图块
    // 地面必须 WRAP：一张贴图要重复 16 次铺满整个区块，CLAMP 会把它拉成一片纯色
    const mode =
      wrap === "wrap"
        ? Texture.WRAP_ADDRESSMODE
        : wrap === "mirror"
          ? Texture.MIRROR_ADDRESSMODE
          : Texture.CLAMP_ADDRESSMODE;
    texture.wrapU = mode;
    texture.wrapV = mode;
    texture.anisotropicFilteringLevel = 4;
  }).catch(() => null);
}

export class ArtLibrary {
  readonly manifest: ArtManifest;
  private readonly atlasTextures = new Map<string, Texture>();
  private readonly groundTextures = new Map<string, Texture>();

  private constructor(manifest: ArtManifest) {
    this.manifest = manifest;
  }

  /**
   * 加载整个资源库。任何一步失败都返回 null，让游戏退回几何体/纯色表现，
   * 而不是白屏——美术资源属于表现层，不该有「加载不到就玩不了」的权力。
   */
  static async load(scene: Scene): Promise<ArtLibrary | null> {
    let manifest: ArtManifest;
    try {
      const response = await fetch(ART_BASE + "manifest.json", { cache: "no-cache" });
      if (!response.ok) return null;
      manifest = (await response.json()) as ArtManifest;
    } catch {
      return null;
    }
    if (!manifest?.atlases || !manifest.ui) return null;

    const library = new ArtLibrary(manifest);
    // 只有地形 atlas 需要我们自己持有 Texture（按 UV 采样）；其余都是 SpriteManager 的贴图，
    // 交给 SpriteManager 按 URL 自己加载，避免同一张大图在显存里存两份。
    const terrainInfo = manifest.atlases.terrain;
    if (!terrainInfo?.file) return null;
    // 图集与平铺底图互不依赖。一起提交，等所有加载完成后统一处理成功或回退。
    const groundKeys = Object.keys(manifest.ui).filter((key) => key.startsWith("groundfile:"));
    const [terrainTexture] = await Promise.all([
      loadTexture(scene, ART_BASE + terrainInfo.file + library.cacheBust),
      ...groundKeys.map(async (key) => {
        const texture = await loadTexture(scene, ART_BASE + manifest.ui[key] + library.cacheBust, "wrap");
        if (texture) library.groundTextures.set(key.slice("groundfile:".length), texture);
      }),
    ]);
    if (!terrainTexture) {
      library.dispose();
      return null;
    }
    library.atlasTextures.set("terrain",terrainTexture);

    return library;
  }

  atlas(key: string): Texture | undefined {
    return this.atlasTextures.get(key);
  }

  /**
   * SpriteManager 专用的"派生加边图集"。
   *
   * 为什么要有这一层：原角色图集每格 196px 且**内容贴边**（实测包围盒 x=2..193、
   * y=5..193），SpriteManager 按格取 UV、纹理又是线性采样，格子边缘必然采到隔壁格的
   * 像素，画面上就是"角色被一个矩形框住、四边被直线切掉"。
   * 派生图集把每格内容居中放进 200px 格子、四周留 2px 全透明（tools/prepare-sprite-atlas.ps1 生成），
   * 采样越界只会采到透明像素，轮廓因此是干净的。
   */
  private static readonly SPRITE_DERIVED: Record<string, { file: string; cell: number }> = {
    characters: { file: "characters/characters-atlas-padded.png", cell: 200 },
  };

  /** 取精灵图集：优先派生加边版，否则退回 manifest 里的原图集 */
  spriteAtlas(key: string): { url: string; cell: number | null } | null {
    const derived = ArtLibrary.SPRITE_DERIVED[key];
    if (derived) return { url: ART_BASE + derived.file + this.cacheBust, cell: derived.cell };
    const info = this.manifest.atlases[key];
    if (!info) return null;
    return { url: ART_BASE + info.file + this.cacheBust, cell: info.gridCell ?? null };
  }

  /** atlas 的 URL：SpriteManager 需要一个 URL 而不是现成的 Texture */
  atlasUrl(key: string): string | null {
    const info = this.manifest.atlases[key];
    return info ? ART_BASE + info.file + this.cacheBust : null;
  }

  /** 统一的缓存破坏后缀，所有美术资源共用，保证图集与 UI 图版本一致 */
  private get cacheBust(): string {
    return "?v=" + (this.manifest.atlasVersion ?? ART_VERSION);
  }

  ground(id: string): Texture | undefined {
    return this.groundTextures.get(id);
  }

  /** 取 atlas 内某个 tile 的 UV；tile 不存在时返回 null，由调用方降级 */
  uv(atlasKey: string, tileId: string): UvRect | null {
    const info = this.manifest.atlases[atlasKey];
    if (!info) return null;
    const tile = info.tiles[tileId];
    if (!tile) return null;
    const inset = 0.5;
    const left = tile.col * tile.pitch + tile.pad + inset;
    const top = tile.row * tile.pitch + tile.pad + inset;
    const right = left + tile.cell - inset * 2;
    const bottom = top + tile.cell - inset * 2;
    return {
      u0: left / info.width,
      u1: right / info.width,
      // Babylon 贴图默认 invertY：像素行 0 对应 v=1
      v0: 1 - bottom / info.height,
      v1: 1 - top / info.height,
    };
  }

  /** UI 图片的运行时 URL（HUD 用 CSS 背景，不走 Babylon 贴图） */
  static uiUrl(name: string): string {
    return ART_BASE + "ui/" + name + ".png?v=" + ART_VERSION;
  }

  /** 技能图标 URL；图标是独立小图，命名规则固定，不需要查 manifest */
  static iconUrl(id: string): string {
    return ART_BASE + "ui/icons/icon-" + id + ".png?v=" + ART_VERSION;
  }

  /**
   * 地图 POI 图标（Art 0.2 图元）。
   *
   * 只有 Art 0.2 真正提供过图元的种类才调用这里；调用方必须先判断种类在白名单里，
   * 否则会打出 404 —— 缺图时应当回落到 CSS 的纯色点，而不是请求一个不存在的文件。
   */
  static poiIconUrl(kind: string): string {
    return ART_BASE + "ui/poi/poi-" + kind + ".png?v=" + ART_VERSION;
  }

  /**
   * 释放本库自己持有的纹理（terrain atlas + 各地面 seamless）。
   *
   * 为什么需要显式释放：这些 Texture 由 ArtLibrary 创建并直接挂在材质上，
   * 引擎 dispose 才回收会白白多占一段时间的显存；SpriteManager 用的图
   * 由各自的 manager 管理，这里不碰，避免双重释放。
   */
  dispose(): void {
    for (const texture of this.atlasTextures.values()) texture.dispose();
    this.atlasTextures.clear();
    for (const texture of this.groundTextures.values()) texture.dispose();
    this.groundTextures.clear();
  }
}
