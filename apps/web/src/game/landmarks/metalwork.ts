import type { ForestBatch, Point } from "../forestGrowth";

export type Condition = "intact" | "guarded" | "spent";
export type Sink = Pick<ForestBatch, "vertex" | "indices">;
export const TAU = Math.PI * 2;

/** 本地 +X 指向印章外侧。按面独立着色，铜边、切面和釉色不跨棱插值。 */
export class Relief {
  constructor(private readonly batch: Sink, private readonly origin: Point, private readonly scaleX = 1) {}

  private emit(p: Point, color: number, tone: number): number {
    return this.batch.vertex(this.origin[0] + this.scaleX * p[0], this.origin[1] + p[1], this.origin[2] + p[2], color, tone);
  }

  tri(a: Point, b: Point, c: Point, base: number, tip = base, tone = 1): void {
    const i = this.emit(a, base, tone);
    this.emit(b, base, tone);
    this.emit(c, tip, tone);
    this.batch.indices.push(i, i + 1, i + 2);
  }

  quad(a: Point, b: Point, c: Point, d: Point, base: number, tip = base, tone = 1): void {
    const i = this.emit(a, base, tone);
    this.emit(b, base, tone);
    this.emit(c, tip, tone);
    this.emit(d, tip, tone);
    this.batch.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** 车削截面以 [高度、半径、此层颜色] 定义，可同时表达凹槽、金属包边和内壁。 */
  lathe(profile: [number, number, number][], depth = 1, sides = 8): void {
    const at = (i: number, y: number, r: number): Point =>
      [Math.cos((i + .5) * TAU / sides) * r, y, Math.sin((i + .5) * TAU / sides) * r * depth];
    for (let j = 1; j < profile.length; j++) {
      const [y0, r0, base] = profile[j - 1], [y1, r1, tip] = profile[j];
      for (let i = 0; i < sides; i++) {
        const a = at(i, y0, r0), b = at(i + 1, y0, r0);
        const tone = .84 + .21 * Math.cos((i + 1) * TAU / sides + .9) + (i % 2 ? .04 : -.04);
        if (r1 === 0) this.tri(a, b, [0, y1, 0], base, tip, tone);
        else this.quad(a, b, at(i + 1, y1, r1), at(i, y1, r1), base, tip, tone);
      }
    }
  }

  /** 可沿曲线收尖的四棱截面。迎光脊高亮，侧面从铜锈色过渡到磨亮的切边。 */
  taper(path: [number, number, number, number][], low: number, high: number): void {
    const rings = path.map(([x, y, z, r], i): Point[] => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const dx = Math.sin(angle) * r, dy = -Math.cos(angle) * r;
      return [[x + dx, y + dy, z], [x, y, z - r], [x - dx, y - dy, z], [x, y, z + r]];
    });
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i];
      for (let j = 0; j < 4; j++) {
        const k = (j + 1) % 4, tone = [1.09, .76, .48, .83][j];
        const base = i === 1 ? low : high;
        if (path[i][3] === 0) this.tri(a[j], a[k], b[j], base, high, tone);
        else this.quad(a[j], a[k], b[k], b[j], base, high, tone);
      }
    }
    if (path[path.length - 1][3] > 0) {
      const [a, b, c, d] = rings[rings.length - 1];
      this.quad(a, b, c, d, 0x291d2a, 0x90624b);
    }
  }

  /** 四棱双锥。腰带的明暗面互补，低镜头下仍可见内部切面。 */
  jewel(x: number, y: number, z: number, r: number, h: number, body: number, flash: number, lean = 0): void {
    const rim: Point[] = [[x - r, y, z], [x, y, z - r * .78], [x + r, y, z], [x, y, z + r * .78]];
    for (let i = 0; i < 4; i++) {
      const a = rim[i], b = rim[(i + 1) % 4];
      this.tri(a, b, [x - lean, y - h, z], body, 0x141c33, i === 1 ? 1.25 : .78);
      this.tri(a, b, [x + lean, y + h, z], body, flash, [1.13, .8, .56, .95][i]);
    }
  }
}
