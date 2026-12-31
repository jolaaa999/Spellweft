import { usePaintedLight } from "./visual/unlit";
import { softenSeal } from "./passage/weathering";
import { lightReceiver } from "./visual/folio/lanterns";
import { Color3, MeshBuilder, StandardMaterial, Texture, VertexBuffer, type Mesh, type Scene } from "../render/runtime";
import { findInteractable, type LocationProgress, type RuntimeLocation, type WorldRuntime } from "@spellweft/world-runtime";
import type { Condition } from "./landmarks/metalwork";
import { buildRelief, groundContacts, mounts, reliefVisibility, type Mount } from "./landmarks/mounts";

/**
 * 地点种类。用 RuntimeLocation 的字段类型而不是从 worldgen-core 直接导入：
 * web 层只依赖 world-runtime，多引一个包会把依赖方向搞乱。
 */
type SpecialLocationKind = RuntimeLocation["kind"];

/**
 * 地点标记层（Integration-0.3 的可见接入）。
 *
 * 标记与地点玩法分离。印章半径只用于显示，触及反馈复用探索层判定。
 *
 * 三条硬约束：
 * 1. 游戏中仅为常驻且已发现的地点建网格。
 * 2. 网格是纯表现，不写地形、不参与碰撞（地形唯一权威仍然是 WorldGrid）。
 * 3. 每个地点只建一次（按 locationId 记账），区块重载不会重复创建。
 */

interface KindStyle {
  page: "waystones" | "treasures";
  quadrant: 0 | 1 | 2 | 3;
  label: string;
  /** 环半径（世界单位）；数字越大越"重要"，方便远处一眼分辨 */
  radius: number;
}

const KIND_STYLE: Record<SpecialLocationKind, KindStyle> = {
  spawn: { page: "waystones", quadrant: 0, label: "出生区", radius: 3.2 },
  boss_lair: { page: "waystones", quadrant: 2, label: "Boss 巢穴", radius: 4.4 },
  extraction: { page: "waystones", quadrant: 1, label: "撤离点", radius: 3.6 },
  arcane_ruin: { page: "waystones", quadrant: 3, label: "奥术遗迹", radius: 3.0 },
  hidden_vault: { page: "treasures", quadrant: 0, label: "隐藏宝库", radius: 2.6 },
  ore_vein: { page: "treasures", quadrant: 1, label: "矿脉", radius: 2.2 },
  elite_nest: { page: "treasures", quadrant: 2, label: "精英巢穴", radius: 2.8 },
};

/** 标记贴地高度：略高于地面底板（y=0），又低于实体模型，避免被地形 z-fighting 吃掉 */
const MARKER_Y = 0.06;

export interface NearbyLocation {
  location: RuntimeLocation;
  /** 世界单位距离 */
  distance: number;
  label: string;
}

export interface LandmarkFrame {
  readonly progress: Pick<LocationProgress, "isDiscovered" | "isCleared" | "hasClaimed">;
  readonly player: { readonly x: number; readonly z: number };
  readonly bossDefeated: boolean;
  readonly encounterId?: string;
  readonly inEncounter?: (locationId: string) => boolean;
}

interface Marker {
  seal: Mesh;
  relief?: Mesh;
  seats: Mount[];
  revision?: number;
  state?: Condition;
}

function condition(location: RuntimeLocation, frame: LandmarkFrame): Condition {
  const { kind, locationId: id } = location;
  if (kind === "boss_lair") return frame.bossDefeated ? "spent" : "intact";
  if (frame.progress.isCleared(id)) return "spent";
  // 巢穴交互只会惊动守卫。法杖等其他奖励有独立领取键，不能代替清剿确认。
  if (frame.inEncounter?.(id) || frame.encounterId === id
    || (kind === "elite_nest" && frame.progress.hasClaimed(id, "nest.wake"))) {
    return "guarded";
  }
  return "intact";
}

function disposeMarker(marker: Marker): void {
  marker.relief?.dispose();
  marker.seal.dispose();
}

export class LocationMarkers {
  private readonly scene: Scene;
  private readonly materialCache = new Map<KindStyle["page"], StandardMaterial>();
  /** locationId → 已经建出来的网格（区块重载不会重复建） */
  private readonly built = new Map<string, Marker>();
  private reliefMaterial?: StandardMaterial;
  private readonly styles = KIND_STYLE;
  private world: WorldRuntime;

  constructor(scene: Scene, world: WorldRuntime) {
    this.scene = scene;
    this.world = world;
  }

  /** 换世界（重开一局）时整体重建：旧网格必须丢掉，否则会残留上一张地图的地点 */
  setWorld(world: WorldRuntime): void {
    this.dispose();
    this.world = world;
  }

  /** 无探索账本的预览只绘制印章。游戏传入当帧进度，读档后不持有上一局的引用。 */
  sync(frame?: LandmarkFrame): void {
    const locations = this.world.locations.all();
    const focus = frame && findInteractable(locations, frame.player.x, frame.player.z)?.location;
    for (const location of locations) {
      const { locationId: id, chunk: { chunkX, chunkZ } } = location;
      const existing = this.built.get(id);
      // 判据必须是「此刻数据在内存里」，不是「世界里有记录」：
      // isBaked 把已逐出的区块也算进来，于是 releaseChunk 刚销毁的标记会在同一帧被重建，
      // 逐出等于没发生——标记会一直浮在一块没有地形的区块上。
      if ((frame && !frame.progress.isDiscovered(id)) || !this.world.isResident(chunkX, chunkZ)) {
        if (existing) {
          disposeMarker(existing);
          this.built.delete(id);
        }
        continue;
      }
      const marker = existing ?? this.build(location);
      if (!frame) continue;
      const state = condition(location, frame);
      const revision = this.world.grid.getChunk(chunkX, chunkZ)?.revision;
      let redraw = marker.state !== state;
      if (!marker.state || revision !== marker.revision) {
        const seats = mounts(this.world, location);
        const moved = seats.length !== marker.seats.length ||
          seats.some((point, i) => point.some((n, k) => n !== marker.seats[i][k]));
        if (moved) groundContacts(marker.seal, location.kind, seats);
        redraw ||= moved;
        marker.seats = seats;
        marker.revision = revision;
      }
      if (redraw) {
        marker.relief?.dispose();
        marker.relief = marker.seats.length ? buildRelief(location, marker.seats, state, this.metal()) : undefined;
        marker.state = state;
      }
      marker.seal.visibility = state === "spent" ? .42 : state === "guarded" ? .76 :
        focus === location || location.safe || location.kind === "boss_lair" ? 1 : .82;
      if (marker.relief) {
        marker.relief.visibility = reliefVisibility(marker.seats,
          frame.player.x - location.anchorWorld.x, frame.player.z - location.anchorWorld.z);
      }
    }
  }

  /**
   * 释放某个区块里的地点标记（该区块被逐出时调用）。
   *
   * 与「重复生成」的边界：这里只负责把网格从场景里拿掉并忘掉它，
   * 下次区块重新驻留时 sync() 会重新建一次——同一个 locationId 永远不会同时存在两份网格，
   * 因为它们的唯一登记表就是 built。
   */
  releaseChunk(chunkX: number, chunkZ: number): number {
    let released = 0;
    for (const location of this.world.locations.all()) {
      if (location.chunk.chunkX !== chunkX || location.chunk.chunkZ !== chunkZ) continue;
      const marker = this.built.get(location.locationId);
      if (!marker) continue;
      disposeMarker(marker);
      this.built.delete(location.locationId);
      released += 1;
    }
    return released;
  }

  /** 已建出的标记数 / 地点总数（调试与验收都读它） */
  get stats(): { built: number; total: number } {
    return { built: this.built.size, total: this.world.locations.size };
  }

  /**
   * 已建标记中「所属区块此刻并不常驻」的条目。
   *
   * 正常情况下必须恒为空：区块被逐出时 releaseChunk 会销毁它的标记，
   * 而 sync() 只给常驻区块补建。这条断言比「数一数 built」更能钉住逐出路径——
   * 之前 sync 用 isBaked 判断，逐出后标记会在同一帧被重建，built 数量看起来很健康。
   */
  residentViolations(): { locationId: string; chunkX: number; chunkZ: number }[] {
    const out: { locationId: string; chunkX: number; chunkZ: number }[] = [];
    for (const location of this.world.locations.all()) {
      if (!this.built.has(location.locationId)) continue;
      if (this.world.isResident(location.chunk.chunkX, location.chunk.chunkZ)) continue;
      out.push({ locationId: location.locationId, chunkX: location.chunk.chunkX, chunkZ: location.chunk.chunkZ });
    }
    return out;
  }

  /** 按 kind 统计已建标记（验收时要能证明七类都建得出来） */
  builtByKind(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const location of this.world.locations.all()) {
      if (!this.built.has(location.locationId)) continue;
      counts[location.kind] = (counts[location.kind] ?? 0) + 1;
    }
    return counts;
  }

  /** 距给定世界坐标最近的地点（HUD 显示用）；不含未建标记的地点，避免"提示一个看不见的地方" */
  nearest(x: number, z: number, maxDistance = 60): NearbyLocation | null {
    let best: NearbyLocation | null = null;
    for (const location of this.world.locations.all()) {
      if (!this.built.has(location.locationId)) continue;
      const distance = Math.hypot(location.anchorWorld.x - x, location.anchorWorld.z - z);
      if (distance > maxDistance) continue;
      if (best === null || distance < best.distance) {
        best = { location, distance, label: this.styles[location.kind].label };
      }
    }
    return best;
  }

  dispose(): void {
    for (const marker of this.built.values()) disposeMarker(marker);
    this.built.clear();
    // 七种地点按页共用两张纹理，区块逐出只移除网格，换局才彻底释放。
    for (const material of this.materialCache.values()) material.dispose(false, true);
    this.materialCache.clear();
    this.reliefMaterial?.dispose();
    this.reliefMaterial = undefined;
  }

  private metal(): StandardMaterial {
    if (this.reliefMaterial) return this.reliefMaterial;
    const material = new StandardMaterial("mat.loc.relief", this.scene);
    usePaintedLight(material);
    material.emissiveColor = Color3.White();
    material.specularColor = Color3.Black();
    material.backFaceCulling = false;
    material.freeze();
    this.reliefMaterial = material;
    return material;
  }

  private build(location: RuntimeLocation): Marker {
    const style = this.styles[location.kind];
    const x = location.anchorWorld.x;
    const z = location.anchorWorld.z;

    // 石板占格宽约 96%，将外缘和地表植被的避让半径对齐。
    const size = style.radius * 2 / 0.96;
    const seal = MeshBuilder.CreateGround("loc.seal." + location.locationId, { width: size, height: size }, this.scene);
    seal.position.set(x, MARKER_Y, z);
    // 四个顶点分别取左上、右上、左下、右下。边缘内收防止远处取到相邻纹章。
    const left = (style.quadrant % 2) * .5 + .003;
    const top = 1 - Math.floor(style.quadrant / 2) * .5 - .003;
    const right = left + .494, bottom = top - .494;
    seal.setVerticesData(VertexBuffer.UVKind, [left, top, right, top, left, bottom, right, bottom]);
    seal.material = this.sealMaterial(style.page);
    // 先画地面与泥路（-2/-1），再画石印，最后由近地草叶和粒子覆盖。
    seal.alphaIndex = 0;
    seal.isPickable = false;
    seal.freezeWorldMatrix();
    const marker = { seal, seats: [] };
    this.built.set(location.locationId, marker);
    return marker;
  }

  private sealMaterial(page: KindStyle["page"]): StandardMaterial {
    const cached = this.materialCache.get(page);
    if (cached) return cached;
    const material = new StandardMaterial("mat.loc.seal." + page, this.scene);
    const texture = new Texture(import.meta.env.BASE_URL + "assets/art/materials/forest-" + page + ".png",
      this.scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.hasAlpha = true;
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    material.emissiveColor = Color3.White();
    usePaintedLight(material);
    material.disableDepthWrite = true;
    material.alpha = .975;
    softenSeal(material);
    lightReceiver(material);
    material.freeze();
    this.materialCache.set(page, material);
    return material;
  }
}

/** 地点类型的中文名（HUD / 调试钩子共用，避免两处各写一份） */
export function locationKindLabel(kind: SpecialLocationKind): string {
  return KIND_STYLE[kind].label;
}

/** 地面装饰避让和纹章绘制共用半径，不参与互动判定。 */
export function locationRadius(kind: RuntimeLocation["kind"]): number {
  return KIND_STYLE[kind].radius;
}
