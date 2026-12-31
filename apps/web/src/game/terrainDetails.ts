import { usePaintedLight } from "./visual/unlit";
import { Color3, Mesh, StandardMaterial, VertexData, type Scene } from "../render/runtime";
import { addBiomeOrnament } from "./biomeOrnaments";
import { bankLeaves, outcrop } from "./biomes/outcrops";
import { propThemeFor } from "./propBiomes";
import { fbm2, hash2 } from "./noise";
import { firefly, growFern, growTree, hasOldTree, litter, mossRock, overhang, toadstools, woodFloor } from "./forestGrowth";
import { trailAt } from "./forestFloor";
import { crownClipsMarker, lantern, openSides, type MarkerClearance } from "./forestLantern";
import { vergeBlossoms } from "./forest/understory";
import { dressRealm, placeForm } from "./landmarks/realmScenery";
import { finialAt, ledgeAt } from "./scenery/ledge";
import { bankAt } from "./scenery/bank";
import { bordersRidgeSite, ridgeSite } from "./scenicSites";
import { addRuin } from "./forest/ruin";
import { relicAt } from "./forest/sentinels";
import { attachSprays } from "./forestSprays";
import { lightReceiver } from "./visual/folio/lanterns";
import { crownAt, RIDGE_HEIGHT } from "./ridgeModel";

type Point = [number, number, number];
const TAU = Math.PI * 2;

/** 顶点色预烘光，未开启动态阴影。地物为不参与拾取、碰撞或寻路的静态区块批次。 */
export function createDetailMaterial(scene: Scene): StandardMaterial {
  const material = new StandardMaterial("mat.terrain.detail", scene);
  usePaintedLight(material);
  material.emissiveColor = Color3.White();
  material.specularColor = Color3.Black();
  material.backFaceCulling = false;
  attachSprays(material);
  lightReceiver(material);
  return material;
}

class Batch {
  readonly uvs: number[] = [];
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  vertex(x: number, y: number, z: number, hex: number, tone: number, opacity = 1): number {
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.uvs.push(0.125, 0.125);
    this.colors.push((hex >> 16) * tone / 255, ((hex >> 8) & 255) * tone / 255, (hex & 255) * tone / 255, opacity);
    return index;
  }

  mesh(name: string, material: StandardMaterial, alpha: boolean): Mesh | null {
    if (!this.indices.length) return null;
    const data = new VertexData();
    data.positions = this.positions;
    data.indices = this.indices;
    data.colors = this.colors;
    data.uvs = this.uvs;
    const mesh = new Mesh(name, material.getScene());
    data.applyToMesh(mesh);
    mesh.isPickable = false;
    // 32×32 的低矮区块只用外接球会把整片远处林冠送到显卡。
    mesh.cullingStrategy = Mesh.CULLINGSTRATEGY_STANDARD;
    mesh.material = material;
    mesh.hasVertexAlpha = alpha;
    // 透明阴影排在地面覆盖层之后。实心树冠仍按常规深度遮挡。
    if (alpha) mesh.alphaIndex = 1;
    return mesh;
  }
}

/**
 * 一次区块重建至多两个网格，分别存放不透明地物和投影。
 * 明暗按主光预烘，叶枝共享图集，无逐帧回调或物理实体。
 */
export class TerrainDetails {
  private readonly solid = new Batch();
  private readonly shade = new Batch();

  constructor(private readonly reserved?: MarkerClearance) {}

  /** 保持粗格与微块使用同一邻域判据与藤蔓方向。 */
  ridgeAt(x: number, z: number, biome: string, i: number, j: number, solid: (i: number, j: number) => boolean): void {
    const dz = !solid(i, j - 1) ? -1 : !solid(i, j + 1) ? 1 : 0;
    const isolated = dz === -1 && openSides(i, j, solid);
    if (isolated) {
      const site = this.reserved?.siteAt?.(x, z);
      if (site && site.kind !== "spawn" && site.kind !== "extraction") return;
      if (biome === "forest") {
        lantern(this.solid, x, z, this.rockShade(x, z, 0.78, true), hash2(x, z, 3331) * TAU, site);
        return;
      }
      if (site) {
        const cap = finialAt(biome, site.kind === "extraction");
        if (cap) placeForm(this.solid, this.rockShade(x, z, .78), cap, 0, .962, z > site.anchorWorld.z ? 1 : 0);
        return;
      }
    }
    if (this.reserved?.(x, z)) return;
    const dx = dz ? 0 : !solid(i - 1, j) ? -1 : !solid(i + 1, j) ? 1 : 0;
    // 两个相邻的开口会切去一个岩角，只有没有切角的台面承托整座小景。
    const supported = isolated || !dz || (solid(i - 1, j) && solid(i + 1, j));
    this.ridge(x, z, biome, !dx && !dz, dx, dz, supported);
  }

  grovePatch(x: number, z: number, cell: number, height: number, border: boolean): void {
    const scale = Math.min(1.18, .56 + height * .74);
    vergeBlossoms(this.solid, x, z, Math.floor(hash2(x, z, 17117) * 8191), cell, scale, border);
  }

  /** 柔边阴影从根部向右下方延伸。 */
  shadow(x: number, z: number, size: number, opacity = 0.65): void {
    const b = this.shade;
    const center = b.vertex(x, 0.063, z, 0x0d1826, 1, opacity);
    for (let k = 0; k < 8; k++) {
      const a = k * TAU / 8;
      b.vertex(x + size * (Math.cos(a) + 0.16), 0.063, z + size * (Math.sin(a) * 0.68 - 0.11), 0x13202f, 1, 0);
      b.indices.push(center, center + 1 + k, center + 1 + ((k + 1) & 7));
    }
  }

  /** 贴在岩顶真实三角面上的接触阴影。扇面中心和两个对角共线，不穿插到石面下。 */
  rockShade(x: number, z: number, opacity: number, forest = false): Point {
    const b = this.shade;
    const corners = [[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]]
      .map(([dx, dz]) => crownAt(x + dx, z + dz, RIDGE_HEIGHT, forest));
    const mid = (a: Point, c: Point): Point => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2];
    const foot = mid(corners[0], corners[2]);
    const center = b.vertex(foot[0], foot[1] + 0.012, foot[2], 0x071a23, 1, opacity);
    for (let k = 0; k < 4; k++) {
      const p = corners[k];
      const q = mid(p, corners[(k + 1) % 4]);
      b.vertex(p[0], p[1] + 0.012, p[2], 0x0c1b28, 1, 0);
      b.vertex(q[0], q[1] + 0.012, q[2], 0x0c1b28, 1, 0);
      const n = center + k * 2;
      b.indices.push(center, n + 1, n + 2, center, n + 2, center + ((k + 1) % 4) * 2 + 1);
    }
    return foot;
  }

  /** 裸岩沿、较低的林下植物和林心乔木按同一地形采样，避免树根飘在斜面上。 */
  private woodland(x: number, z: number, interior: boolean, edgeX: number, edgeZ: number): void {
    const roll = hash2(x, z, 991), size = hash2(x, z, 997), angle = hash2(x, z, 1009) * TAU;
    if (interior && hasOldTree(x, z) && !crownClipsMarker(this.reserved, x, z)) {
      growTree(this.solid, this.rockShade(x, z, 0.94, true), x, z, size, angle);
      return;
    }
    const fragment = interior && !crownClipsMarker(this.reserved, x, z) ? relicAt(x, z) : null;
    if (fragment) {
      addRuin(this.solid, this.rockShade(x, z, .93, true), fragment.variant, fragment.yaw, fragment.scale);
      return;
    }
    if (!interior) {
      const damp = fbm2(x * 0.32, z * 0.32, 3301);
      if (roll > 0.11 + damp * 0.98) return;
      const foot = this.rockShade(x, z, 0.74, true);
      if (damp < 0.49 || size < 0.18) {
        const r = 0.32 + size * 0.42;
        mossRock(this.solid, [foot[0] + edgeX * 0.108, foot[1] - 0.033, foot[2] + edgeZ * 0.108], r, angle, true);
        if (r > 0.6) mossRock(this.solid, [foot[0] - edgeZ * 0.45, foot[1] - 0.07, foot[2] + edgeX * 0.45], r * 0.57, angle + 2);
      } else {
        overhang(this.solid, foot, edgeX, edgeZ, size, angle);
      }
    } else if (roll < 0.134) {
      const foot = this.rockShade(x, z, 0.77, true);
      mossRock(this.solid, foot, 0.32 + 0.46 * size, angle);
      if (size > 0.4) growFern(this.solid, foot[0] - 0.3, foot[1] + 0.08, foot[2], 0.65, angle);
    } else if (roll < 0.29 + 0.21 * fbm2(x * 0.26, z * 0.26, 3307)) {
      const foot = this.rockShade(x, z, 0.56, true);
      growFern(this.solid, ...foot, 0.46 + size * 0.61, angle);
    }
  }

  /**
   * 粗格与细化后的完整格共用世界坐标和选种规则。调用方确保树根所在格有完整支撑。
   * 树冠和大地标只长在距通行面至少一格的位置。墙沿的造型更矮，并朝向开口。
   */
  ridge(x: number, z: number, biome: string, interior: boolean, edgeX = 0, edgeZ = 0, supported = true): void {
    const ledge = supported ? ledgeAt(biome, x, z, edgeX, edgeZ) : undefined;
    if (biome === "forest") {
      if (ledge && !crownClipsMarker(this.reserved, x, z)) {
        placeForm(this.solid, this.rockShade(x, z, .74, true), ledge.build, ledge.yaw, ledge.scale);
        return;
      }
      this.woodland(x, z, interior, edgeX, edgeZ);
      return;
    }
    const monument = interior && !crownClipsMarker(this.reserved, x, z) ? ridgeSite(biome, x, z) : null;
    if (monument) {
      const foot = this.rockShade(x, z, .91);
      dressRealm(this.solid, foot, biome, monument.variant, monument.yaw, monument.scale);
      return;
    }
    const roll = hash2(x, z, 991);
    const size = hash2(x, z, 997);
    // 同方向的石带错落成组。大地标周围留出完整轮廓，微格只在有完整支撑时经过此分支。
    if ((!ledge && roll > .195) || crownClipsMarker(this.reserved, x, z) || bordersRidgeSite(biome, x, z)) return;
    const height = propThemeFor(biome).ornamentHeight;
    const frequency = biome === "ruins" ? .008 : .022;
    if (height && roll < frequency * (interior ? 1 : 0.58)) {
      const [cx, cy, cz] = this.rockShade(x, z, 0.79);
      const scale = height * (interior ? 0.64 + size * 0.26 : 0.38 + size * 0.16);
      addBiomeOrnament(this.solid, biome, cx, cy, cz, scale, hash2(x, z, 1217));
      return;
    }
    if (ledge) {
      placeForm(this.solid, this.rockShade(x, z, .72), ledge.build, ledge.yaw, ledge.scale);
      return;
    }
    const bed = fbm2(x * .196 - z * .043, z * .21 + x * .06, 2939);
    if (roll < (interior ? .039 : .061) + .134 * bed * bed) {
      const [cx, cy, cz] = this.rockShade(x, z, .57);
      const r = .237 + .194 * size;
      outcrop(this.solid, biome, cx - edgeX * .067, cy - .012, cz - edgeZ * .067, r, true);
    }
  }

  clearing(x: number, z: number, biome: string, nearWall: boolean, wear = trailAt, wallX = 0, wallZ = 0): void {
    const chance = hash2(x, z, 1021);
    if (this.reserved?.(x, z)) return;
    // 复用原来的墙根落点，留出稀有地物和萤火的概率区间。路面、营地边缘都不扩展小簇。
    if (nearWall && chance > .14 && chance < .327) {
      const bank = bankAt(biome, x, z, wallX, wallZ);
      if (bank && !this.reserved?.(bank.x, bank.z)
          && ((biome !== "forest" && wear === trailAt) || wear(bank.x, bank.z) < .49)) {
        placeForm(this.solid, [bank.x, .047, bank.z], bank.build, bank.yaw, bank.scale);
        this.shadow(bank.x, bank.z, .456 * bank.scale, .43);
        return;
      }
    }
    if (biome === "forest") {
      const clump = fbm2(x * 0.23, z * 0.23, 2741);
      const px = x + (hash2(x, z, 1031) - 0.5) * 0.84;
      const pz = z + (hash2(x, z, 1033) - 0.5) * 0.84;
      const angle = hash2(x, z, 1039) * TAU;
      const size = hash2(x, z, 1049);
      const path = wear(px, pz);
      if (chance < (nearWall ? 0.14 : 0.022)) litter(this.solid, px, pz, size, angle);
      if (chance < (nearWall ? 0.071 : 0.018) && path < 0.62) {
        firefly(this.shade, px, 0.32 + size * 0.55, pz, 0.09 + size * 0.071);
      }
      const density = nearWall ? 0.21 + clump * 0.99 : 0.003 + Math.max(0, clump - 0.52) * 1.18;
      if (path > .63 || chance > density * (1 - .96 * path)) return;
      const scale = (nearWall ? 0.55 : 0.33) + size * 0.42;
      if (nearWall && size < 0.39) mossRock(this.solid, [px, 0.043, pz], 0.16 + size * 1.16, angle);
      if (nearWall && size > 0.82 && chance < 0.37) {
        toadstools(this.solid, px, pz, angle);
      } else if (chance < (nearWall ? 0.23 : 0.053)) {
        growFern(this.solid, px, 0.052, pz, scale, angle);
      } else {
        if (size > .55 && clump > .52) {
          const bloom = clump > .728 ? 2 : clump > .62 ? 1 : clump > .554 ? 0 : 5;
          woodFloor(this.solid, px, pz + .074, scale * .68, angle, true);
          vergeBlossoms(this.solid, px, pz, Math.floor(size * 8191), bloom, .79 + clump * .22, nearWall);
        } else woodFloor(this.solid, px, pz, scale, angle, clump > .61);
      }
      this.shadow(px, pz, scale * 0.66, 0.47);
      return;
    }
    if (chance > (nearWall ? .37 : .18)) return;
    const px = x + (hash2(x, z, 1031) - 0.5) * 0.74;
    const pz = z + (hash2(x, z, 1033) - 0.5) * 0.74;
    const angle = hash2(x, z, 1039) * TAU;
    const r = .13 + .15 * hash2(x, z, 1049);
    if (this.reserved?.(px, pz) || (wear !== trailAt && wear(px, pz) > .63)) return;
    const height = propThemeFor(biome).ornamentHeight;
    const frequency = biome === "ruins" ? 0.012 : 0.024;
    if (height && chance < frequency * (nearWall ? 1 : 0.34)) {
      const scale = height * (0.42 + hash2(x, z, 1259) * (nearWall ? 0.29 : 0.18));
      this.shadow(px, pz, scale * 0.65, 0.77);
      addBiomeOrnament(this.solid, biome, px, 0.049, pz, scale, hash2(x, z, 1277));
      return;
    }
    const bank = fbm2(px * .29, pz * .26, 2971);
    const leaf = biome === "frontier" || biome === "fungal" || (biome === "abyss" && bank > .6);
    const density = leaf ? (nearWall ? .35 : .14) : (nearWall ? .193 : .074);
    if (chance > density * (.34 + bank * bank * 1.28)) return;
    if (leaf) {
      const h = r * (nearWall ? 1.28 : .93);
      bankLeaves(this.solid, biome, px, .037, pz, h, angle, nearWall ? 5 : 3);
      this.shadow(px, pz, h * .84, .31);
    } else {
      const radius = r * (nearWall ? .81 : .63);
      outcrop(this.solid, biome, px, .029, pz, radius, false);
      this.shadow(px, pz, radius * 1.21, .36);
    }
  }

  build(key: string, material: StandardMaterial): Mesh[] {
    return [
      this.solid.mesh("terrain.understory." + key, material, false),
      this.shade.mesh("terrain.propShade." + key, material, true),
    ].filter((mesh): mesh is Mesh => mesh !== null);
  }
}
