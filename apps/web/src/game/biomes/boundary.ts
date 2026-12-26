import type { WorldRuntime } from "@spellweft/world-runtime";
import { GroundPigment, surfaceFor, type RGB, type Region } from "../biomeSurface";
import { RIM_SIDES } from "../forest/rimSamples";
import { gladeColor } from "../forestFloor";
import { TILE_UNITS, type ForestMaterialSet } from "../forestMaterials";
import { hash2, valueNoise } from "../noise";
import { canopyLight, crownAt, RIDGE_HEIGHT, type Facets } from "../ridgeModel";
import type { RegionLike } from "../terrainArt";
import { wallWarpU, wallWarpV } from "../wallVariation";
import { ecotoneAt, soilAtChunk, type BiomeWeight } from "./ecotone";
import { crestScale } from "./escarpment";
import type { BiomeMaterials } from "./materials";
import type { Layer } from "./paint";
import { hangVines } from "./rimVines";
import type { Wash } from "./wash";

type Point = [number, number, number];
type Soil = Region | "forest";
type GroundLight = (x: number, z: number) => { shade: number; cast: number; path: number };

const phase: Record<Soil, number> = {
  forest: -.94, frontier: .91, mine: -.73, fungal: -.45, ruins: -.15, ice: -.87, abyss: -.64,
};
const moss: RGB = [.72, .97, .68];
const slate: RGB = [.87, .99, 1.04];
const amount = (samples: readonly BiomeWeight[], id: string) => samples.find(w => w.id === id)?.weight ?? 0;
const smooth = (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

export function meadowUv(x: number, z: number, uvs: number[]): void {
  const warp = valueNoise(x * .16, z * .16, 12079) - .5;
  uvs.push((x - z * .24 + warp) / TILE_UNITS.ground, (z + x * .24 + warp * .76) / TILE_UNITS.ground);
}

/** 一次重建只持有九宫格内的已知群系。区域元数据独立于驻留次序。 */
export class Boundary {
  private readonly soils: Soil[] = [];
  private readonly chunkSize: number;
  private readonly west: number;
  private readonly north: number;
  private readonly borders: { x: number; z: number }[] = [];
  private readonly shoulders = new Map<number, Point>();
  readonly neighbors: Soil[] = [];

  constructor(
    readonly own: Soil, private readonly runtime: WorldRuntime,
    private readonly regions: readonly RegionLike[], chunkX: number, chunkZ: number,
  ) {
    this.chunkSize = runtime.world.chunkSizeTiles;
    this.west = runtime.cellToWorldX(chunkX * this.chunkSize) - .5;
    this.north = runtime.cellToWorldZ(chunkZ * this.chunkSize) - .5;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const id = soilAtChunk(runtime, regions, chunkX + dx, chunkZ + dz);
      const soil = id === "forest" ? "forest" : surfaceFor(id)?.id ?? own;
      this.soils.push(soil);
      if (soil === own) continue;
      this.borders.push({ x: dx, z: dz });
      if (!this.neighbors.includes(soil)) this.neighbors.push(soil);
    }
  }

  /** 到不同土层的最近方形分区的距离。斜对角用两轴，避免只碰一点的邻区染透整条长边。 */
  private distance(x: number, z: number): number {
    const i = x - this.west, j = z - this.north, n = this.chunkSize;
    let best = Infinity;
    for (const edge of this.borders) {
      const dx = edge.x === 0 ? 0 : edge.x < 0 ? i : n - i;
      const dz = edge.z === 0 ? 0 : edge.z < 0 ? j : n - j;
      best = Math.min(best, Math.max(dx, dz));
    }
    return best;
  }

  /** 可见树影由树木所在格的群系决定，不能由接收阴影的那一块决定。 */
  source(x: number, z: number): Soil {
    const i = Math.floor((x - this.west) / this.chunkSize), j = Math.floor((z - this.north) / this.chunkSize);
    return this.soils[4 + i + 3 * j] ?? this.own;
  }

  /**
   * 林地岩面和普通岩面有各自的水平漂移与高度。直接在它们之间铺面时，漂移会
   * 交叉，窄到近乎竖直的三角面形成黑线。只在确实相连的两片实心岩石之间，
   * 让裸岩一侧沿林地的外法线内收，留一条有宽度、低坡度的石肩。
   */
  shoulder(wx: number, wz: number): Point | undefined {
    const x = wx - this.west, z = wz - this.north, size = this.chunkSize;
    if (x !== 0 && x !== size && z !== 0 && z !== size) return;
    const { grid } = this.runtime;
    const cx = wx - this.runtime.cellToWorldX(0) + .5, cz = wz - this.runtime.cellToWorldZ(0) + .5;
    const n = grid.micro.layout.microPerCell;
    let vx = 0, vz = 0, contacts = 0;
    const check = (i: number, j: number, dx: number, dz: number) => {
      const forest = this.source(wx + i + .5, wz + j + .5) === "forest";
      if (forest === (this.source(wx + i + .5 + dx, wz + j + .5 + dz) === "forest")) return;
      const a = cx + i, b = cz + j;
      if (!grid.getCellAtCell(a, b).solid || !grid.getCellAtCell(a + dx, b + dz).solid) return;
      for (let k = 0; k < n; k++) {
        const p = a * n + (dx ? n - 1 : k), q = b * n + (dz ? n - 1 : k);
        if (grid.micro.isSolidMicro(p, q) === false || grid.micro.isSolidMicro(p + dx, q + dz) === false) continue;
        vx += forest ? dx : -dx;
        vz += forest ? dz : -dz;
        contacts++;
        return;
      }
    };
    // 交会点从四条接边合成唯一退让方向，斜对的两片林地在中心自然合为一个点。
    check(-1, -1, 1, 0);
    check(-1, 0, 1, 0);
    check(-1, -1, 0, 1);
    check(0, -1, 0, 1);
    if (!contacts) return;
    const forest = crownAt(wx, wz, RIDGE_HEIGHT, true), rock = crownAt(wx, wz, RIDGE_HEIGHT);
    const width = (.154 + .075 * valueNoise(wx * .51, wz * .51, 2861)) / (Math.hypot(vx, vz) || 1);
    const move: Point = [
      forest[0] - rock[0] + width * vx,
      (forest[1] - rock[1]) * (vx || vz ? .87 : 1),
      forest[2] - rock[2] + width * vz,
    ];
    this.shoulders.set(z * (size + 1) + x, move);
    return move;
  }

  weight(x: number, z: number, id: Soil): number {
    if (this.distance(x, z) >= 8) return id === this.own ? 1 : 0;
    const samples = ecotoneAt(this.runtime, this.regions, x, z);
    return samples.length ? amount(samples, id) : Number(id === this.own);
  }

  /** 泥带沿两片植被实际相接的位置生长，四角用各层权重的平方和，不选固定的主层。 */
  cover(x: number, z: number): { wood: number; sediment: number } {
    const samples = this.distance(x, z) < 8 ? ecotoneAt(this.runtime, this.regions, x, z) : undefined;
    if (!samples?.length) return { wood: Number(this.own === "forest"), sediment: 0 };
    let mixed = 1;
    for (const w of samples) mixed -= w.weight * w.weight;
    return { wood: amount(samples, "forest"), sediment: smooth(mixed * 1.86) };
  }

  /** 一小片刻痕完整地属于一种岩土，落点的概率则由混合带决定。 */
  fragment(x: number, z: number) {
    if (this.distance(x, z) >= 8) return surfaceFor(this.own);
    let draw = hash2(x, z, 2819);
    for (const sample of ecotoneAt(this.runtime, this.regions, x, z)) {
      draw -= sample.weight;
      if (draw <= 0) return surfaceFor(sample.id);
    }
    return surfaceFor(this.own);
  }

  /** 本层的刻线要在失去支撑之前自然收笔。绘制地表时不能把半截亮脉留在共边。 */
  strength(x: number, z: number): number {
    const d = this.distance(x, z);
    if (d >= 4.5) return 1;
    return smooth((d - .85) / (1.25 + 2.4 * valueNoise(x * .38, z * .38, 2767)));
  }

  /** 将相邻土层的原始纹理坐标和权重折入同一批次。固有色在 CPU 共采，细齿在片元阶段取色。 */
  paint(layer: Layer, mesh: Facets, skin: ForestMaterialSet, library: BiomeMaterials, light?: GroundLight): Wash | undefined {
    const { positions, colors, uvs } = mesh;
    if (!positions.length || !this.neighbors.length) return;
    const paintStop = positions.length;
    if (layer === "wall") {
      hangVines(mesh, this.own === "forest", (x, z) => {
        if (this.distance(x, z) >= 6) return;
        const soils = ecotoneAt(this.runtime, this.regions, x, z);
        return { wood: amount(soils, "forest"), fungus: amount(soils, "fungal") };
      }, (x, z) => this.distance(x, z) <= .001);
    }
    const forest = { ground: skin.groundBase, crest: skin.mossTop, wall: skin.mossSide };
    const scene = skin.groundBase.getScene();
    const material = (id: Soil) => id === "forest" ? forest[layer] : library.for(scene, surfaceFor(id)!)?.[layer];
    const enabled = !!material(this.own)?.pluginManager?.getPlugin("BorderWash");
    const size = positions.length / 3 * 4;
    const wash: Wash = { maps: [], lanes: [], info: new Float32Array(enabled ? size : 0) };
    const soils = this.neighbors.map(id => {
      const map = enabled ? material(id)?.diffuseTexture : null;
      const lane = map && new Float32Array(size);
      if (map && lane) {
        wash.maps.push(map);
        wash.lanes.push(lane);
      }
      return { id, lane, ink: id === "forest" ? undefined : new GroundPigment(surfaceFor(id)!) };
    });
    const c: number[] = [], uv: number[] = [];
    const ground = layer === "ground";
    const top = layer === "crest";
    let mixed = paintStop < positions.length;
    // 藤叶沿用原有照明和淡出，笔触的固有色单独保留，避免染成矿石或橙砂。
    if (enabled) for (let k = paintStop / 3 * 4; k < size; k += 4) wash.info[k] = -1;
    for (let p = 0, k = 0; p < paintStop; p += 3, k += 4) {
      const x = positions[p], y = positions[p + 1], z = positions[p + 2];
      const d = this.distance(x, z);
      // UV 多算一圈未混色的端点，避免最外层三角形从原图左上角斜拉一条亮线。
      if (d > (ground ? 8.75 : 10) || (ground && y > .021)) continue;
      const samples = ecotoneAt(this.runtime, this.regions, x, z);
      if (!samples.length) continue;
      const wood = amount(samples, "forest");
      const blend = 1 - smooth((d - 1) / (2.1 + 1.57 * valueNoise(x * .36, z * .36, 2749)));
      const own = amount(samples, this.own);
      if (enabled) {
        wash.info[k] = blend;
        wash.info[k + 1] = wood;
        wash.info[k + 2] = amount(samples, "ice");
        wash.info[k + 3] = phase[this.own];
      }
      if (own < 1 || blend) mixed = true;
      const exposure = light?.(x, z);
      const sun = !ground ? canopyLight(x, z) : 0;
      const u = !ground ? wallWarpU(x, z) : 0, v = top ? wallWarpV(x, z) : 0;
      const stoneUv = (id: Soil, dest: number[]) => {
        if (top) {
          const [units, warp] = id === "forest" ? [TILE_UNITS.wallTop, 1] : crestScale(id);
          dest.push(x / units + u * warp, z / units + v * warp);
        } else {
          // 与两种原始外壁保持同一展开相位。直接插值两套相差几十圈的 UV 会在远离原点时严重拉花。
          const along = id === "forest" ? .106 * x + .123 * z + .026 : (x + z) * .164 + u * .39;
          dest.push(along, Math.max(.067, Math.min(.855, y * .68 + .066)));
        }
      };
      const tone = top ? .82 + .33 * sun : (.43 + .58 * smooth(y / .94)) * (.89 + .19 * sun);
      const stone = (id: Soil): RGB => {
        const style = surfaceFor(id);
        return top ? style?.crest ?? moss : style?.side ?? slate;
      };
      let red = colors[k] * own, green = colors[k + 1] * own, blue = colors[k + 2] * own;
      if (!ground) {
        const tint = stone(this.own);
        red = (colors[k] + (tint[0] * tone - colors[k]) * blend) * own;
        green = (colors[k + 1] + (tint[1] * tone - colors[k + 1]) * blend) * own;
        blue = (colors[k + 2] + (tint[2] * tone - colors[k + 2]) * blend) * own;
        uv.length = 0;
        stoneUv(this.own, uv);
        uvs[k / 2] += (uv[0] - uvs[k / 2]) * blend;
        uvs[k / 2 + 1] += (uv[1] - uvs[k / 2 + 1]) * blend;
      }
      for (const soil of soils) {
        const weight = amount(samples, soil.id);
        uv.length = c.length = 0;
        if (exposure) {
          const { shade, cast, path } = exposure;
          if (soil.ink) {
            soil.ink.sample(x, z, Math.max(shade, .37 * cast), c, uv, path);
          } else {
            meadowUv(x, z, uv);
            const tint = gladeColor(x, z, shade, cast, path);
            c.push(tint.r, tint.g, tint.b);
          }
        } else {
          stoneUv(soil.id, uv);
          const tint = stone(soil.id);
          c.push(tint[0] * tone, tint[1] * tone, tint[2] * tone);
        }
        red += c[0] * weight;
        green += c[1] * weight;
        blue += c[2] * weight;
        if (soil.lane) {
          soil.lane[k] = uv[0];
          soil.lane[k + 1] = uv[1];
          soil.lane[k + 2] = weight;
          soil.lane[k + 3] = phase[soil.id];
        }
      }
      colors[k] = red;
      colors[k + 1] = green;
      colors[k + 2] = blue;
    }
    return mixed && wash.maps.length ? wash : undefined;
  }

  /**
   * 林地和裸岩的 crownAt 定义不同。二者都实心时没有任何侧面，单靠并排的顶面会漏光。
   * 仅在共用的实心微段上，以两套原始端点间的小三角补缝。无须挪动树根、岩心和地脚。
   */
  join(top: Facets, originX: number, originZ: number, span: number, micro: boolean, sides: Facets): void {
    const { grid } = this.runtime;
    for (const [dx, dz] of RIM_SIDES) {
      if (this.soils[4 + dx + dz * 3] !== "forest") continue;
      const border = dx ? originX + (dx > 0 ? span : 0) : originZ + (dz > 0 ? span : 0);
      if (border % this.chunkSize !== 0) continue;
      const n = grid.micro.layout.microPerCell;
      const startX = this.runtime.cellToWorldX(dx ? border : originX) - .5;
      const startZ = this.runtime.cellToWorldZ(dz ? border : originZ) - .5;
      const at = (t: number, forest: boolean) => {
        const p = crownAt(startX + Math.abs(dz) * t, startZ + Math.abs(dx) * t, RIDGE_HEIGHT, forest);
        if (forest) return p;
        // 与顶面长边使用完全相同的整格端点插值，即使相邻岩块只有一个微段保留下来。
        const k = Math.floor(t), s = t - k;
        const stride = this.chunkSize + 1, step = dx ? stride : 1;
        const index = (startZ - this.north) * stride + startX - this.west + k * step;
        const a = this.shoulders.get(index), b = this.shoulders.get(index + step);
        for (let i = 0; i < 3; i++) p[i] += (a?.[i] ?? 0) * (1 - s) + (b?.[i] ?? 0) * s;
        return p;
      };
      const present = (x: number, z: number, i: number, j: number) =>
        grid.getCellAtCell(x, z).solid && (grid.micro.isSolidMicro(i, j) ?? true);
      const holds = (i: number, j: number) => present(Math.floor(i / n), Math.floor(j / n), i, j);
      for (let k = 0; k < span; k++) {
        const x = dx ? border - Number(dx > 0) : originX + k;
        const z = dz ? border - Number(dz > 0) : originZ + k;
        if (grid.isMicroRefinedAtCell(x, z) !== micro) continue;
        for (let m = 0; m < n; m++) {
          const i = x * n + (dx ? Number(dx > 0) * (n - 1) : m);
          const j = z * n + (dz ? Number(dz > 0) * (n - 1) : m);
          if (!present(x, z, i, j) || !present(x + dx, z + dz, i + dx, j + dz)) continue;
          const a = k + m / n, b = k + (m + 1) / n;
          stitch(top, at(a, false), at(a, true), at(b, true));
          stitch(top, at(a, false), at(b, true), at(b, false));
          // 两套冠层的共边在洞口结束，侧面也要一直缝到同一只地脚。
          for (const sign of [-1, 1]) {
            const u = i + Math.abs(dz) * sign, v = j + Math.abs(dx) * sign;
            if (holds(u, v) && holds(u + dx, v + dz)) continue;
            const t = sign < 0 ? a : b;
            const foot: Point = [startX + Math.abs(dz) * t, 0, startZ + Math.abs(dx) * t];
            closeSide(sides, foot, at(t, false), at(t, true), !!dz, sign);
          }
        }
      }
    }
  }
}

function closeSide(sides: Facets, foot: Point, b: Point, c: Point, alongX: boolean, sign: number): void {
  const k = sides.positions.length / 3;
  if (k + 3 > 65535) return;
  const facing = alongX ? b[1] * (c[2] - foot[2]) - c[1] * (b[2] - foot[2])
    : (b[0] - foot[0]) * c[1] - (c[0] - foot[0]) * b[1];
  for (const p of [foot, b, c]) {
    sides.positions.push(...p);
    sides.uvs.push((p[0] + p[2]) * .164, p[1] ? .72 : .067);
    const shade = p[1] ? .76 : .39;
    sides.colors.push(shade * .91, shade, shade, 1);
  }
  if (facing * sign >= 0) sides.indices.push(k, k + 1, k + 2);
  else sides.indices.push(k, k + 2, k + 1);
}

function stitch(top: Facets, a: Point, b: Point, c: Point): void {
  const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  const k = top.positions.length / 3;
  for (const p of [a, b, c]) {
    top.positions.push(...p);
    top.uvs.push(p[0] * 0.13, p[2] * 0.13);
    top.colors.push(0.66, 0.76, 0.62, 1);
  }
  if (up > 0) top.indices.push(k, k + 1, k + 2);
  else top.indices.push(k, k + 2, k + 1);
}
