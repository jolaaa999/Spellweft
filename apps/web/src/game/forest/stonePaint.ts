import { DynamicTexture, Texture, type Scene } from "../../render/runtime";
import { hash2 } from "../noise";
import { woodlandBrush } from "./brushwork";

type Point = [number, number];
type Brush = CanvasRenderingContext2D;
const tau = 2 * Math.PI;

function fill(g: Brush, polygon: Point[], paint: string, alpha: number): void {
  g.globalAlpha = alpha;
  g.fillStyle = paint;
  g.beginPath();
  for (const p of polygon) g.lineTo(...p);
  g.closePath();
  g.fill();
}

/** 裁到两个种子点的垂直平分线。以当前碎岩为原点，限制每片岩层碰到的相邻碎岩。 */
function cut(shape: Point[], dx: number, dy: number): Point[] {
  const d = (dx * dx + dy * dy) / 2;
  const result: Point[] = [];
  let a = shape[shape.length - 1], start = a[0] * dx + a[1] * dy - d;
  for (const b of shape) {
    const end = b[0] * dx + b[1] * dy - d;
    if ((end > 0) !== (start > 0)) {
      const t = start / (start - end);
      result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    if (end <= 0) result.push(b);
    a = b;
    start = end;
  }
  return result;
}

const roofPalette = ["#637974", "#7e8068", "#697468", "#5a6e6a", "#798369", "#758966"];
const sidePalette = ["#69716c", "#72716a", "#65655d", "#888171", "#5a6864", "#858574"];

/** 缝两侧各保留一道受光沿和一片背光。整张图共享种子，平铺边上的碎岩会在对边补画。 */
function plates(g: Brush, wall: boolean): void {
  const { width, height } = g.canvas;
  const cols = wall ? 11 : 14, rows = wall ? 5 : 16;
  const w = width / cols, h = height / rows;
  const at = (i: number, j: number): Point => {
    const a = (i + cols) % cols, b = (j + rows) % rows;
    return [i + hash2(a, b, 4903) * 0.96, j + hash2(a, b, 4909) * 0.96];
  };
  g.fillStyle = wall ? "#222d2e" : "#415452";
  g.fillRect(0, 0, width, height);
  for (let i = -2; i < cols + 2; i++) for (let j = -1; j < rows + 1; j++) {
    const [x, y] = at(i, j);
    const r = (k: number) => hash2((i + cols) % cols, (j + rows) % rows, 4919 + k);
    let stone: Point[] = [[-2, -2], [2, -2], [2, 2], [-2, 2]];
    for (let a = i - 2; a <= i + 2; a++) for (let b = j - 2; b <= j + 2; b++) {
      if (a === i && b === j) continue;
      const [u, v] = at(a, b);
      stone = cut(stone, u - x, v - y);
    }
    const map = (p: Point, scale: number): Point => {
      const u = x + p[0] * scale, v = y + p[1] * scale;
      return [u * w + Math.sin(v * tau / rows) * w * 0.24,
        v * h + Math.sin(u * tau / cols * 2) * h * 0.34];
    };
    const plate = stone.map(p => map(p, 0.97));
    const face = stone.map((p, index) => map(p, 0.70 + 0.23 * r(index + 2)));
    const center = map([0, 0], 1);
    fill(g, plate, (wall ? sidePalette : roofPalette)[Math.floor(r(0) * 6)], 1);
    for (let k = 0; k < plate.length; k++) {
      const n = (k + 1) % plate.length;
      const a = plate[k], b = plate[n];
      const sun = (wall ? a[1] - center[1] : center[1] - a[1]) * 1.35 - (a[0] - center[0]);
      const shade = sun > 0 ? "#e8e1ab" : "#162533";
      fill(g, [a, b, face[n], face[k]], shade, (wall ? 0.29 : 0.17) + r(k + 23) * 0.12);
      fill(g, [face[k], face[n], center], shade, r(k + 25) * 0.15);
      if (sun > 0) fill(g, [a, b, map(stone[n], 0.92)], "#ebefc9", wall ? 0.43 : 0.15);
    }
    if (r(1) > 0.51) {
      const [sx, sy] = plate[2], [ex, ey] = center;
      const p: Point = [sx * 0.53 + ex * 0.47, sy * 0.67 + ey * 0.33];
      fill(g, [[sx, sy], p, center, [p[0] + 1.9, p[1] - 1.1]], "#182d32", 0.69);
    }
  }
}

/** 石缝里成对生长的根脉，沿崖腰改变粗细和走向，向地面逐渐收尖。 */
function rootlets(g: Brush): void {
  const { width, height } = g.canvas;
  for (let i = 0; i < 8; i++) {
    const x = 65 + i * width / 8;
    const len = (0.23 + hash2(i, 1, 4931) * 0.52) * height;
    const wave = 14 + hash2(i, 2, 4931) * 24;
    for (let strand = 0; strand < 3; strand++) {
      for (let layer = 0; layer < 3; layer++) {
        const color = ["#13221e", "#785138", "#dab86d"][layer];
        const l: Point[] = [], r: Point[] = [];
        for (let j = 0; j <= 9; j++) {
          const k = j / 9, y = height * 0.8 - k * len * (1 - 0.21 * strand);
          const broad = wave * Math.sin(i * 4.11 + k * 5.4 + strand * 0.31) * (1 - k * 0.5);
          const twist = strand * (k * 7.1 + 8.2 * Math.sin(k * 9 + strand));
          const u = x + broad + twist + 5.5 * Math.cos(k * 13 + i + strand);
          const size = (7.3 - strand * 2.45) * (1 - k);
          const radius = size * [1.44, 0.93, 0.27][layer];
          const offset = size * [0.19, 0, -0.49][layer];
          l.push([u + offset - radius, y]);
          r.push([u + offset + radius, y]);
        }
        fill(g, l.concat(r.reverse()), color, [0.72, 0.9, 0.61][layer]);
      }
    }
  }
}

/** 小片绒苔和风化碎屑用顺坡的两种笔触。只有轮廓处亮，内部让出平静的色块。 */
function lichen(g: Brush, wall: boolean): void {
  const { width, height } = g.canvas;
  const seeds = wall ? 68 : 120;
  for (let i = 0; i < seeds; i++) {
    const x = hash2(i, 0, 4951) * width;
    const y = wall ? height * (0.687 + hash2(i, 1, 4951) * 0.179) : hash2(i, 1, 4951) * height;
    const r = 11 + hash2(i, 2, 4951) * 42;
    const stamp = (u: number, v: number) => {
      for (let j = 0; j < 17; j++) {
        const dx = hash2(i, j, 4957) - 0.5;
        const dy = (hash2(i, j, 4967) - 0.5) * 0.71;
        const k = hash2(i, j, 4969);
        const s = (j === 0 ? 0.62 : j < 5 ? 0.41 : 0.08 + k * 0.22) * r;
        const cx = u + dx * r * 1.7, cy = v + dy * r * 1.7;
        g.fillStyle = j < 2 ? "#1a3f31" : j < 5 ? "#42703c" : k < 0.5 ? "#7ea34c" : "#abba5d";
        g.globalAlpha = (j < 5 ? 0.41 : 0.56) * (wall ? 1 : 0.79);
        g.beginPath();
        g.ellipse(cx, cy, s, s * 0.57, dx - 0.21, 0, tau);
        g.fill();
      }
    };
    stamp(x, y);
    const dx = x < r * 1.6 ? width : x > width - r * 1.6 ? -width : 0;
    const dy = y < r * 1.6 ? height : y > height - r * 1.6 ? -height : 0;
    if (dx) stamp(x + dx, y);
    if (!wall && dy) stamp(x, y + dy);
    if (!wall && dx && dy) stamp(x + dx, y + dy);
  }
}

export function paintStone(scene: Scene, wall: boolean): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = wall ? 1024 : 768;
  canvas.height = wall ? 256 : 768;
  const g = canvas.getContext("2d");
  if (!g) return;
  plates(g, wall);
  if (wall) rootlets(g);
  else {
    g.globalAlpha = 0.5;
    g.fillStyle = "#596967";
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  lichen(g, wall);
  if (!wall) woodlandBrush(g);
  const texture = new DynamicTexture(wall ? "forest.cliff" : "forest.lichen", canvas, scene, true,
    Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = wall ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 4;
  texture.update(false);
  return texture;
}
