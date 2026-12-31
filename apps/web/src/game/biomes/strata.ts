import { Texture, type DynamicTexture, type Scene } from "../../render/runtime";
import type { Region } from "../biomeSurface";
import type { Layer } from "./paint";

type Glaze = { x: number; y: number; ground: number; crest: number; wall: number; lift: string };
const tiles: Record<Region, Glaze> = {
  mine: { x: 0, y: 0, ground: .59, crest: .7, wall: .44, lift: "#afafb1" },
  ruins: { x: 1, y: 0, ground: .88, crest: .86, wall: .18, lift: "#e1d5c1" },
  fungal: { x: 2, y: 0, ground: .58, crest: .74, wall: .44, lift: "#86ae96" },
  ice: { x: 0, y: 1, ground: .58, crest: .42, wall: .25, lift: "#bed5ee" },
  abyss: { x: 1, y: 1, ground: .5, crest: .62, wall: .48, lift: "#c395c8" },
  frontier: { x: 2, y: 1, ground: .69, crest: .76, wall: .34, lift: "#e7af77" },
};

// 在第一片非森林地表出现时解码一次。这个场景内的逐区切换和地形重建共享原画。
const sources = new WeakMap<Scene, Promise<HTMLImageElement | null>>();
function imageFor(scene: Scene) {
  let source = sources.get(scene);
  if (!source) {
    source = new Promise<HTMLImageElement | null>(resolve => {
      const picture = new Image();
      picture.decoding = "async";
      picture.onload = () => resolve(picture.naturalWidth === 1536 && picture.naturalHeight === 1024 ? picture : null);
      picture.onerror = () => resolve(null);
      picture.src = (import.meta.env.BASE_URL ?? "/") + "assets/art/forest-grove/realms.png";
    });
    sources.set(scene, source);
  }
  return source;
}

/** 复用已经绘制的粗糙度、矿脉、砖缝与菌丝图层。每个区域三张纹理，无新增通道和网格。 */
export function addStrata(scene: Scene, id: Region, layer: Layer, ctx: CanvasRenderingContext2D, map: DynamicTexture): void {
  if (typeof Image === "undefined") return;
  let disposed = false;
  map.onDisposeObservable.addOnce(() => { disposed = true; });
  void imageFor(scene).then(picture => {
    if (!picture || disposed || scene.isDisposed) return;
    const tile = tiles[id];
    const { width, height } = ctx.canvas;
    const wall = layer === "wall";
    // 画面四边各退四像素，与相邻群系分离。立面只截取薄带，避免把地砖压成水平线。
    const x = tile.x * 512 + 4, y = tile.y * 512 + 4 + (wall ? 162 : 0);
    ctx.save();
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.globalAlpha = tile[layer];
      ctx.drawImage(picture, x, y, 504, wall ? 126 : 504, 0, 0, width, height);
      // 低明度原画仍然能读出凿痕，冰面的白色由实景光照控制。
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = id === "fungal" || id === "abyss" ? .102 : id === "ice" ? 0 : .039;
      ctx.fillStyle = tile.lift;
      ctx.fillRect(0, 0, width, height);
    } finally {
      ctx.restore();
    }
    // 顶图和地面使用世界 UV。镜像拼边让任意左右、上下相邻像素完全连续。
    map.wrapU = Texture.MIRROR_ADDRESSMODE;
    if (!wall) map.wrapV = Texture.MIRROR_ADDRESSMODE;
    map.update(false);
  }).catch(() => {
    // 图片缺失或场景已卸载，原来生成的笔触层仍可使用。
  });
}
