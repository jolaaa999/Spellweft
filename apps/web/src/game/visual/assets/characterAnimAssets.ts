import { actionSheet, sheetFile, withWoodlandActors, type WoodlandSheet } from "./woodlandActors";

/**
 * 角色动画资源库：读取 public/assets/art/characters/anim 下的图集与清单。
 *
 * 设计原则沿用 ArtLibrary：
 * - 一切按**稳定素材 ID**（角色名 / 动作名）引用，运行期不出现像素坐标；
 * - 加载失败返回 null，调用方退回旧版静态精灵层，绝不白屏；
 * - 同一份图集只加载一次，SpriteManager 各自持有引用，不重复下载。
 */

export type AnimViewName = "front" | "side" | "back";

/** 图集里一个「动作 × 视角」的定位：行号 + 帧数（列号从 0 开始） */
export interface AnimViewClip {
  row: number;
  /** 独立帧序号。缺省时使用等距格索引。 */
  cells?: number[];
  frames: number;
}

export interface AnimClipDef {
  /** 每帧毫秒 */
  frameMs: number;
  loop: boolean;
  views: Record<string, AnimViewClip>;
}

export interface CharacterAnimDef {
  file: string;
  sheet?: WoodlandSheet;
  /** 角色在世界里的基准身高（世界单位） */
  height: number;
  width: number;
  heightPx: number;
  clips: Record<string, AnimClipDef>;
}

export interface CharacterAnimManifest {
  version: string;
  /** 图集格宽高（px） */
  cell: number;
  /** 角色实际占格高的比例：用它在"格子世界尺寸"和"角色身高"之间换算 */
  contentHeight: number;
  /** 角色脚底在格子里的位置（从格子顶部算的比例，0.95 = 距底 5%） */
  baseline: number;
  /** 图集列数：cellIndex = row * columns + frame */
  columns: number;
  characters: Record<string, CharacterAnimDef>;
}

/** 资源路径前缀：跟着 Vite 的 base 走，部署到子路径时不会 404 */
const ART_BASE = (import.meta.env.BASE_URL ?? "/") + "assets/art/characters/anim/";
const MANIFEST_FILE = "character-anim.json";

export function playerAtlasUrl(sheet: WoodlandSheet): string {
  return ART_BASE + sheetFile(sheet);
}

export class CharacterAnimLibrary {
  readonly manifest: CharacterAnimManifest;
  private readonly version: string;

  private constructor(manifest: CharacterAnimManifest, private readonly backup?: CharacterAnimDef) {
    this.manifest = manifest;
    this.version = manifest.version ?? "0";
  }

  /**
   * 加载清单。失败返回 null —— 角色美术属于表现层，
   * 不该有"加载不到就玩不了"的权力。
   */
  static async load(): Promise<CharacterAnimLibrary | null> {
    try {
      const response = await fetch(ART_BASE + MANIFEST_FILE, { cache: "no-cache" });
      if (!response.ok) return null;
      const manifest = (await response.json()) as CharacterAnimManifest;
      if (!manifest?.characters || !manifest.cell || !manifest.columns) return null;
      return new CharacterAnimLibrary(withWoodlandActors(manifest), manifest.characters.wizard);
    } catch {
      return null;
    }
  }

  character(name: string): CharacterAnimDef | undefined {
    return name === "legacyWizard" ? this.backup : this.manifest.characters[name];
  }

  /** 图集 URL。版本号拼在 query 上：图集文件名固定，不加会读到浏览器旧缓存 */
  atlasUrl(name: string, action = false): string | null {
    const def = this.character(name);
    if (!def) return null;
    const alt = action ? actionSheet(def.sheet) : undefined;
    const file = alt ? sheetFile(alt) : def.file;
    return ART_BASE + file + "?v=" + this.version;
  }

  /** 把「动作 + 视角」换成 SpriteManager 的 cellIndex */
  cellIndex(name: string, state: string, view: AnimViewName, frame: number): number | null {
    const def = this.character(name);
    const clip = def?.clips[state];
    const slot = clip?.views[view] ?? clip?.views.front;
    if (!clip || !slot) return null;
    const clamped = Math.max(0, Math.min(frame, slot.frames - 1));
    return slot.cells?.[clamped] ?? slot.row * this.manifest.columns + clamped;
  }
}
