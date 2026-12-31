import { SpriteManager, Texture, type Scene, type Sprite } from "../../../render/runtime";
import { ENEMY_HEIGHTS, packedSheet, type WoodlandSheet } from "../assets/woodlandActors";

/** 动作与四向回退共享同一套原画边界和缩放采样。调用方只为实际出场人物建页。 */
export function actorAtlas(
  scene: Scene, name: string, sheet: WoodlandSheet, url: string,
  capacity: number, onFailure?: (page: SpriteManager) => void,
): SpriteManager | null {
  const page = new SpriteManager(name, "", capacity, 1, scene, .002,
    Texture.BILINEAR_SAMPLINGMODE, true, packedSheet(sheet));
  try {
    page.isPickable = false;
    page.texture = new Texture(url, scene, false, false, Texture.TRILINEAR_SAMPLINGMODE,
      undefined, () => onFailure?.(page));
    page.texture.hasAlpha = true;
    return page;
  } catch (error) {
    // SpriteManager 在构造时已经注册进场景，纹理创建失败也要摘掉。
    page.dispose();
    console.warn("[art] 角色页加载失败", sheet, error);
    return null;
  }
}

/** Babylon 仅绘制纹理就绪且在该批次容量内的精灵。缺页和异步排队期间都要保留后备。 */
export function actorPageReady(page?: SpriteManager, sprite?: Sprite): boolean {
  if (!page?.texture || page.texture.loadingError || !page.texture.isReady()) return false;
  if (!sprite || page.sprites.length <= page.capacity) return true;
  // 只查真正提交给 GPU 的前 capacity 项，海量同种敌人也不会扫描整张列表。
  return page.sprites.lastIndexOf(sprite, page.capacity - 1) !== -1;
}

/** 不再有活体或退场动作时，给同一群系的下一批敌人保留短暂复用窗口。 */
export class EnemyPageResidency {
  private readonly idleSince = new WeakMap<SpriteManager, number>();

  sweep<Key extends string>(pages: Map<Key, SpriteManager>, now: number): void {
    for (const [key, page] of pages) {
      if (!Object.hasOwn(ENEMY_HEIGHTS, key)) continue;
      if (page.sprites.length) {
        this.idleSince.delete(page);
        continue;
      }
      const since = this.idleSince.get(page);
      if (since === undefined) this.idleSince.set(page, now);
      else if (now - since >= 15) {
        pages.delete(key);
        page.dispose();
      }
    }
  }
}
