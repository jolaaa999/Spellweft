import { usePaintedLight } from "../../game/visual/unlit";
import { Color3, DynamicTexture, Mesh, type Scene, StandardMaterial, Texture, VertexData } from "../../render/runtime";
import type { TerrainService } from "@spellweft/combat-core";
import { hash2 } from "../../game/noise";

type Point = [number, number, number];
type Occupancy = (x: number, z: number) => boolean;
const STEP = 0.25;
const COLS = 4;
const TAU = Math.PI * 2;

/**
 * 试法庭用一张石纹图集。左侧为整段雕花顶面，侧壁沿右侧取样，
 * 最下方保留纯白给金属、宝石和叶片的顶点色。绘制和释放都只跟随场景生命周期。
 */
function paintStone(scene: Scene): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1024;
  const g = canvas.getContext("2d");
  if (!g) return;
  const fill = (color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  const line = (points: number[], stroke: string, width: number) => {
    g.strokeStyle = stroke;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
    g.stroke();
  };
  const fleck = (u: number, v: number, size: number, t: number, color: string) => {
    g.beginPath();
    g.ellipse(u, v, size, 0.48 * size, t, 0, TAU);
    g.fillStyle = color;
    g.fill();
  };
  const slate = g.createLinearGradient(5, 0, 177, 0);
  slate.addColorStop(0, "#566961");
  slate.addColorStop(0.15, "#96a393");
  slate.addColorStop(0.28, "#515f67");
  slate.addColorStop(0.57, "#3d5059");
  slate.addColorStop(0.89, "#77857b");
  slate.addColorStop(1, "#344550");
  g.fillStyle = slate;
  g.fillRect(0, 0, 256, 1024);
  // 裂缝跨过石缝、金边，不按微单元画格线。
  const cracks: number[][] = [];
  for (let k = 0; k < 6; k++) {
    const center = k * 160 + 88;
    const a = k % 2 ? 1 : -1;
    for (const side of [-1, 1]) {
      const x = 88 + side * 57;
      line([x, center - 74, x, center + 74], "#243436", 13);
      line([x, center - 73, x, center + 73], "#b18244", 6);
      line([x - 2, center - 67, x - 2, center + 65], "#ffdf93", 2.9);
      for (const s of [-1, 1]) {
        const z = center + s * 70;
        const motif = [x - side * 3, z, 88 + side * 33, z, 88 + side * 12, center + s * 51, 88, center + s * 65];
        line(motif, "#243338", 11);
        line(motif, "#dcae67", 4.8);
        line([x, z, x - side * 14, z - s * 13, x, z - s * 26], "#f5d38a", 4);
      }
    }
    // 沉降的砌石缝，特意与每 0.25 格的破坏边界错开。
    const seam = [1, center - 81, 54, center - 78, 102, center - 81, 168, center - 79];
    line(seam, "#1d3035", 6);
    line(seam.map((v, i) => i % 2 ? v + 4 : v), "#ccb487", 1.9);
    const crack = [88 + a * 88, center + 17];
    for (let j = 1; j < 7; j++) {
      crack.push(88 + a * (85 - j * 11), center + 15 + j * 4 + hash2(k, j, 3833) * 19);
    }
    cracks.push(crack);
  }
  for (let i = 0; i < 7400; i++) {
    const x = hash2(i, 0, 3847) * 256, y = hash2(i, 1, 3847) * 982;
    const r = hash2(i, 2, 3847);
    const size = i < 325 ? 11 + r * 35 : i < 1800 ? 4 + r * 9 : 0.8 + r * 3.8;
    g.globalAlpha = i < 325 ? 0.08 : i < 1800 ? 0.14 : 0.22;
    fleck(x, y, size, -0.35 + Math.sin(y * 0.08) * 0.37, r > 0.56 ? "#d1c3a2" : "#152937");
  }
  g.globalAlpha = 0.67;
  for (const crack of cracks) {
    line(crack.map((v, i) => i % 2 ? v - 1.8 : v), "#c2b992", 2.4);
    line(crack, "#132834", 3.3);
  }
  // 山墙两侧苔斑。用同一组弯曲边缘限定散点密度，保留中央读图空间。
  for (let i = 0; i < 1760; i++) {
    const y = hash2(i, 0, 3851) * 980;
    const side = i % 2 ? 1 : -1;
    const wet = Math.cos(y * 0.049 + side) + 0.52 * Math.sin(y * 0.127 + side);
    if (wet < -0.43) continue;
    const x = 88 + side * (79 - hash2(i, 1, 3851) * (24 + 17 * wet));
    const r = hash2(i, 2, 3851);
    g.globalAlpha = 0.5 + r * 0.34;
    fleck(x, y, 2.5 + r * 5.2, y, r < 0.36 ? "#183f33" : r < 0.79 ? "#527443" : "#b9c468");
  }
  g.globalAlpha = 1;
  fill("#fff", 0, 983, 256, 41);
  const texture = new DynamicTexture("court.weatheredSlate", canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  texture.update(false);
  return texture;
}

class Surface {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

  vertex(p: Point, color: number, u = 128, v = 1002, alpha = 1): number {
    const i = this.positions.length / 3;
    this.positions.push(...p);
    this.uvs.push(u / 256, v / 1024);
    this.colors.push((color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, alpha);
    return i;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  apply(mesh: Mesh): void {
    const data = new VertexData();
    data.positions = this.positions;
    data.uvs = this.uvs;
    data.colors = this.colors;
    data.indices = this.indices;
    data.applyToMesh(mesh);
    mesh.setEnabled(true);
  }
}

interface Corner {
  cap: Point;
  foot: Point;
  top: number;
  shoulder: Point;
  cut: boolean;
}

/** 金托和有切面的孔雀石，压入石面，只有承托它的中间两列完整时才放置。 */
function jewel(b: Surface, x: number, y: number, z: number, warm: boolean): void {
  const top = b.vertex([x - 0.046, y + 0.16, z + 0.05], warm ? 0xffefad : 0xcffff0);
  const diamond = [[-1, 0], [0, 1], [1, 0], [0, -1]];
  const tones = [0xeaad58, 0xffecad, 0x975128, 0x663a1f];
  for (let i = 0; i < 4; i++) {
    const a = diamond[i], c = diamond[(i + 1) % 4];
    let last = 0;
    for (const [w, h, tone] of [
      [0.24, -0.13, 0x1f3535], [0.24, 0.002, 0x2b3d40],
      [0.205, 0.048, tones[i]], [0.144, 0.06, 0xffdf8b], [0.129, 0.046, 0x342719],
    ]) {
      const k = b.vertex([x + w * a[0], y + h, z + w * a[1] * 1.48], tone);
      b.vertex([x + w * c[0], y + h, z + w * c[1] * 1.48], tone);
      if (h > 0) b.quad(last, last + 1, k + 1, k);
      last = k;
    }
    const gem = warm ? [0xf9b548, 0xffce6d, 0xb85d27, 0xbf8027] : [0x69e1d0, 0x3ebfb2, 0x19686d, 0x0d5961];
    const k = b.vertex([x + 0.129 * a[0], y + 0.048, z + 0.19 * a[1]], gem[i]);
    b.vertex([x + 0.129 * c[0], y + 0.048, z + 0.19 * c[1]], gem[i]);
    b.triangle(top, k, k + 1);
  }
}

/** 柔影沿裸露的边界铺开，缺口跟随实际受损轮廓，不留横跨整个缺口的暗条。 */
function contact(b: Surface, a: Point, c: Point, dx: number, dz: number): void {
  const extent = dz < 0 ? 0.49 : dx > 0 ? 0.37 : 0.25;
  const make = (p: Point, d: number, alpha: number) =>
    b.vertex([p[0] + dx * d, 0.024, p[2] + dz * d], 0x071722, 128, 1002, alpha);
  const left = make(a, extent * 0.38, 0.34), right = make(c, extent * 0.38, 0.34);
  b.quad(make(a, 0, 0.8), make(c, 0, 0.8), right, left);
  b.quad(left, right, make(c, extent, 0), make(a, extent, 0));
}

function rim(b: Surface, shade: Surface, a: Corner, c: Corner, dx: number, dz: number, phase: number): void {
  const cut = a.cut || c.cut;
  const u = 8 + (phase % 24) * 40, v = u + 40;
  const bottom = 0x465567;
  const stone = dz < 0 ? 0xb2babb : 0x778f9c;
  const left = b.vertex(a.shoulder, stone, 245, u), right = b.vertex(c.shoulder, stone, 245, v);
  b.quad(b.vertex(a.foot, bottom, 185, u), b.vertex(c.foot, bottom, 185, v), right, left);
  const ledge = (p: Point, h: number): Point => [p[0] + dx * 0.003, p[1] + h, p[2] + dz * 0.003];
  if (!cut) {
    b.quad(b.vertex(ledge(a.shoulder, -0.075), 0x654828), b.vertex(ledge(c.shoulder, -0.075), 0x644025),
      b.vertex(ledge(c.shoulder, 0), 0xd6a860), b.vertex(ledge(a.shoulder, 0), 0xfad487));
  }
  const cool = cut ? 0x56676a : 0x46574c;
  const lit = cut ? 0xb2b19d : dx < 0 ? 0xc2c179 : 0x94a06b;
  b.quad(b.vertex(a.shoulder, cool), b.vertex(c.shoulder, cool), b.vertex(c.cap, lit), b.vertex(a.cap, lit));
  contact(shade, a.foot, c.foot, dx, dz);
}

/** 从占用格周围的四分区计算倒角，让相邻石面共用同一条棱。 */
function build(sceneMesh: Mesh, shadeMesh: Mesh, occupied: Occupancy, x: number, minZ: number, rows: number): void {
  const rock = new Surface(), shade = new Surface();
  const corners: Corner[] = [];
  const width = COLS + 1;
  const corner = (i: number, j: number): Corner => {
    const key = j * width + i;
    if (corners[key]) return corners[key];
    const sw = Number(occupied(i - 1, j - 1)), se = Number(occupied(i, j - 1));
    const nw = Number(occupied(i - 1, j)), ne = Number(occupied(i, j));
    const n = sw + se + nw + ne;
    const boundary = Number(i === 0 || i === COLS) + Number(j === 0 || j === rows);
    const cut = n < (4 >> boundary);
    const r = hash2(i, j, 3853);
    const inset = (n === 1 || n === 2) ? (0.042 + r * (cut ? 0.063 : 0.032)) / n : 0;
    const px = x + i * STEP, pz = minZ + j * STEP;
    const h = 0.795 - 0.055 * Math.cos(j * Math.PI / 2) + (j <= 3 || j >= rows - 3 ? 0.094 : 0)
      + 0.025 * r - (cut ? 0.08 + 0.15 * r : 0);
    const cap: Point = [px + (se + ne - sw - nw) * inset, h, pz + (nw + ne - sw - se) * inset];
    const data: Corner = {
      cap, cut, foot: [px, 0, pz],
      shoulder: [px, h - 0.097 - r * 0.064, pz],
      top: rock.vertex(cap, cut ? 0xa6a6ac : 0xffffff, 8 + i * 40, 8 + j * 40),
    };
    corners[key] = data;
    // 墙脚转角用一段扇面把两条接触影合起来。
    if (n === 1) {
      const sx = sw || nw ? 1 : -1, sz = sw || se ? 1 : -1;
      const center = shade.vertex([px, 0.024, pz], 0x071722, 128, 1002, 0.7);
      for (let k = 0; k <= 5; k++) {
        const a = k * Math.PI / 10;
        const t = shade.vertex([px + Math.cos(a) * (sx > 0 ? 0.37 : -0.25), 0.024,
          pz + Math.sin(a) * (sz > 0 ? 0.25 : -0.49)], 0x071722, 128, 1002, 0);
        if (k) shade.triangle(center, t - 1, t);
      }
    }
    return data;
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < COLS; i++) {
      if (!occupied(i, j)) continue;
      const a = corner(i, j), b = corner(i + 1, j), c = corner(i + 1, j + 1), d = corner(i, j + 1);
      rock.quad(a.top, b.top, c.top, d.top);
      if (!occupied(i, j - 1)) rim(rock, shade, a, b, 0, -1, i + j);
      if (!occupied(i + 1, j)) rim(rock, shade, b, c, 1, 0, j);
      if (!occupied(i, j + 1)) rim(rock, shade, c, d, 0, 1, i + j);
      if (!occupied(i - 1, j)) rim(rock, shade, d, a, -1, 0, j);
    }
  }
  for (let j = 0; j + 4 <= rows; j += 4) {
    let supported = true;
    for (let k = j; k < j + 4; k++) {
      if (!occupied(1, k) || !occupied(2, k)) supported = false;
    }
    if (supported) {
      const y = corner(2, j + 2).cap[1];
      jewel(rock, x + 0.5, y, minZ + (j + 2) * STEP, j === 0 || j + 4 === rows);
    }
  }
  rock.apply(sceneMesh);
  shade.apply(shadeMesh);
}

/** 只读战斗地形。网格和材质在换阵、连续命中与重置间共用。 */
export class TrialWall {
  private readonly mesh: Mesh;
  private readonly shadow: Mesh;
  private readonly material: StandardMaterial;
  private readonly shadowMaterial: StandardMaterial;
  private readonly texture?: DynamicTexture;
  private mask = new Uint8Array(0);
  private lastX = NaN;
  private lastZ = NaN;
  private disposed = false;

  constructor(scene: Scene) {
    this.mesh = new Mesh("court.rock", scene);
    this.shadow = new Mesh("court.rock.foot", scene);
    this.material = new StandardMaterial("court.slate", scene);
    this.shadowMaterial = new StandardMaterial("court.slate.foot", scene);
    for (const material of [this.material, this.shadowMaterial]) {
      usePaintedLight(material);
      material.emissiveColor = Color3.White();
      material.specularColor = Color3.Black();
      material.backFaceCulling = false;
    }
    this.texture = paintStone(scene);
    if (this.texture) this.material.diffuseTexture = this.texture;
    this.mesh.material = this.material;
    this.shadow.material = this.shadowMaterial;
    this.shadowMaterial.disableDepthWrite = true;
    this.shadow.hasVertexAlpha = true;
    this.shadow.alphaIndex = -1;
    this.shadow.isPickable = this.mesh.isPickable = false;
    this.show(false);
  }

  private show(enabled: boolean): void {
    this.mesh.setEnabled(enabled);
    this.shadow.setEnabled(enabled);
  }

  sync(mode: string, terrain: Pick<TerrainService, "solidityAt">, x: number, minZ: number, maxZ: number): void {
    if (this.disposed) return;
    if (mode !== "wall" || maxZ <= minZ) {
      this.show(false);
      return;
    }
    const rows = Math.floor((maxZ - minZ) / STEP);
    let dirty = x !== this.lastX || minZ !== this.lastZ;
    if (this.mask.length !== rows * COLS) {
      this.mask = new Uint8Array(rows * COLS);
      dirty = true;
    }
    let count = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < COLS; i++) {
        const key = j * COLS + i;
        const v = Number(terrain.solidityAt(x + (i + 0.5) * STEP, minZ + (j + 0.5) * STEP) === "solid");
        if (v !== this.mask[key]) dirty = true;
        this.mask[key] = v;
        count += v;
      }
    }
    this.lastX = x;
    this.lastZ = minZ;
    this.show(count > 0);
    if (count && dirty) {
      const occupied: Occupancy = (i, j) => i >= 0 && i < COLS && j >= 0 && j < rows && this.mask[j * COLS + i] === 1;
      build(this.mesh, this.shadow, occupied, x, minZ, rows);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.dispose();
    this.shadow.dispose();
    this.material.dispose();
    this.shadowMaterial.dispose();
    this.texture?.dispose();
  }
}
