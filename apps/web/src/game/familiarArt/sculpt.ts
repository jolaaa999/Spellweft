import { Mesh, VertexData, type StandardMaterial, type TransformNode } from "../../render/runtime";

const TAU = 2 * Math.PI;
type Ring = readonly [x: number, y: number, z: number, radius: number, color?: number];

/** 星灵用局部坐标建模，面朝 -Z。每个关节下的色块共享一组索引缓冲。 */
export class Sculpt {
  private readonly positions: number[] = [];
  private readonly indices: number[] = [];
  private readonly colors: number[] = [];

  private point(x: number, y: number, z: number, rgb: number, light = 1, alpha = 1): number {
    const n = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.colors.push((rgb >> 16) * light / 255, ((rgb >> 8) & 255) * light / 255, (rgb & 255) * light / 255, alpha);
    return n;
  }

  /** 两条闭合纬线相接，共用边界顶点。 */
  private join(a: number, b: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      this.indices.push(a + i, b + i, a + j, a + j, b + i, b + j);
    }
  }

  private cap(center: number, ring: number, sides: number, flip: boolean): void {
    for (let i = 0; i < sides; i++) {
      const a = ring + i, b = ring + (i + 1) % sides;
      this.indices.push(center, flip ? b : a, flip ? a : b);
    }
  }

  /** 圆润体块，逐顶点烘焙暖高光与冷色反弹，旋转时保留角色固有色。 */
  pearl(x: number, y: number, z: number, rx: number, ry: number, rz: number,
    rgb: number, sides = 10, tilt = 0): void {
    const rings = Math.ceil(sides * 0.58);
    const c = Math.cos(tilt), s = Math.sin(tilt);
    const lower = this.point(x + s * ry, y - c * ry, z, rgb, 0.67);
    for (let j = 1; j < rings; j++) {
      const start = this.positions.length / 3;
      const a = Math.PI * (j / rings - 0.5);
      const h = Math.sin(a), r = Math.cos(a);
      for (let i = 0; i < sides; i++) {
        const b = i * TAU / sides;
        const dx = r * Math.cos(b), dz = r * Math.sin(b);
        const gloss = Math.max(0, h * 0.62 - dx * 0.47 - dz * 0.628);
        const tone = 0.84 + 0.206 * h - 0.112 * dx - 0.138 * dz + 0.154 * gloss ** 21;
        this.point(x + c * dx * rx - s * h * ry, y + s * dx * rx + c * h * ry, z + dz * rz, rgb, tone);
      }
      if (j === 1) this.cap(lower, start, sides, false);
      else this.join(start - sides, start, sides);
    }
    const upper = this.point(x - s * ry, y + c * ry, z, rgb, 1.046);
    this.cap(upper, upper - sides, sides, true);
  }

  /** 沿手绘脊线扫出有厚度的弯尾、角、长耳或羽片，各截面可分色。 */
  sweep(path: readonly Ring[], color: number, depth = 0.7, sides = 9): void {
    for (let k = 0; k < path.length; k++) {
      const prev = path[Math.max(0, k - 1)], next = path[Math.min(k + 1, path.length - 1)];
      const heading = Math.atan2(next[1] - prev[1], next[0] - prev[0]);
      const dx = -Math.sin(heading), dy = Math.cos(heading);
      const [x, y, z, radius, rgb = color] = path[k];
      const start = this.positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = TAU * i / sides, w = Math.cos(a), d = Math.sin(a);
        this.point(x + dx * radius * w, y + dy * radius * w, z + depth * radius * d,
          rgb, 0.86 + 0.16 * dy * w - 0.1 * dx * w - 0.15 * d);
      }
      if (k > 0) this.join(start - sides, start, sides);
      if (k === 0 || k === path.length - 1) {
        const center = this.point(x, y, z, rgb);
        this.cap(center, start, sides, k > 0);
      }
    }
  }

  /** 四角星宝石，星面有棱脊，背面由镶座收口。 */
  star(x: number, y: number, z: number, r: number, color: number): void {
    const center = this.point(x, y, z - r * 0.48, 0xfffbd7);
    for (let i = 0; i < 8; i++) {
      const k = i % 2 ? r * 0.39 : r;
      this.point(x + Math.cos(i * TAU / 8) * k * 0.82, y + Math.sin(i * TAU / 8) * k, z, color, i % 2 ? 0.78 : 1);
      this.indices.push(center, center + 1 + i, center + 1 + (i + 1) % 8);
    }
  }

  /** 轨道光带。内外边界可以分别透明，也用于羽化的投影。 */
  ring(y: number, z: number, inner: number, outer: number, ratio: number, color: number, a: number, b: number): void {
    const start = this.positions.length / 3, sides = 40;
    for (const radius of inner ? [inner, outer] : [outer]) {
      for (let i = 0; i < sides; i++) {
        const t = TAU * i / sides;
        this.point(Math.cos(t) * radius, y + Math.sin(t) * radius * ratio, z,
          color, 1, radius === inner ? a : b);
      }
    }
    if (inner) this.join(start, start + sides, sides);
    else this.cap(this.point(0, y, z, color, 1, a), start, sides, true);
  }

  bake(name: string, parent: TransformNode, material: StandardMaterial, transparent = false): Mesh {
    const mesh = new Mesh("familiar." + name, parent.getScene());
    const data = new VertexData();
    data.positions = this.positions;
    data.colors = this.colors;
    data.indices = this.indices;
    data.applyToMesh(mesh);
    mesh.parent = parent;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = transparent;
    if (transparent) mesh.alphaIndex = 2;
    return mesh;
  }
}
