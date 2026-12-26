export type Point = [number, number, number];
export interface ForestBatch {
  vertex(x: number, y: number, z: number, color: number, tone: number, opacity?: number): number;
  readonly uvs: number[];
  readonly indices: number[];
}

const TAU = Math.PI * 2;

export function bridge(batch: ForestBatch, from: number, to: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    batch.indices.push(from + i, from + j, to + i, to + i, from + j, to + j);
  }
}

/** 图集中的一枝叶片，沿枝条倾斜；宽度方向横切茎，底端与枝条交叠。正 arch 让叶心隆起。 */
export function frond(b: ForestBatch, tile: number, x: number, y: number, z: number, a: number,
  length: number, rise: number, width: number, base: number, tip: number, light = 1, arch = 0): void {
  const dx = Math.cos(a), dz = Math.sin(a);
  const wx = -dz * width * 0.5, wz = dx * width * 0.5;
  const ax = x - dx * length * 0.12, ay = y - rise * 0.12, az = z - dz * length * 0.12;
  const px = x + dx * length, pz = z + dz * length;
  const meadow = tile >= 9 && tile <= 11;
  if (meadow) {
    // 花草图块画有自己的叶色。根部只压一层冷光，避免深色乘上深色后整丛发黑。
    base = tile === 9 ? 0x87bc8a : 0xaacf9c;
    tip = tile === 9 ? 0xcceca7 : 0xfffbe9;
    arch = Math.min(.07, width * .09);
  } else if (tile === 7 || tile === 8) {
    base = tile === 7 ? 0x33745b : 0x397850;
    arch = length * .128;
  }
  const n = b.vertex(ax - wx, ay, az - wz, base, light);
  b.vertex(ax + wx, ay, az + wz, base, light);
  b.vertex(px - wx, y + rise, pz - wz, tip, light);
  b.vertex(px + wx, y + rise, pz + wz, tip, light);
  const u = tile % 4 / 4, v = Math.floor(tile / 4) / 4;
  const i = n * 2;
  b.uvs[i] = b.uvs[i + 4] = u + 0.003;
  b.uvs[i + 2] = b.uvs[i + 6] = u + 0.247;
  b.uvs[i + 1] = b.uvs[i + 3] = v + 0.247;
  b.uvs[i + 5] = b.uvs[i + 7] = v + 0.003;
  if (arch) {
    const center = b.vertex(x + dx * length * .44, y + rise * .44 + arch, z + dz * length * .44,
      blendInk(base, tip, meadow ? .69 : .55), light);
    b.uvs[center * 2] = u + .125;
    b.uvs[center * 2 + 1] = v + .125;
    b.indices.push(n, n + 1, center, n + 1, n + 3, center, n + 3, n + 2, center, n + 2, n, center);
  } else b.indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
}

export function blendInk(a: number, b: number, t: number): number {
  const v = 1 - t;
  const r = (a >>> 16) * v + (b >>> 16) * t;
  const g = (a >> 8 & 255) * v + (b >> 8 & 255) * t;
  return r << 16 | g << 8 | ((a & 255) * v + (b & 255) * t);
}

/**
 * 用垂直于枝条切线的截面扫出顺纹树皮。细枝横生时截面也随之倾斜，
 * 根节从石面下方钻出，叶荫下保留冷色，亮边与冠面同为西北光。
 */
export function branch(b: ForestBatch, points: Point[], radii: number[], sides: number, twist: number,
  part: "root" | "trunk" | "branch" = "branch"): void {
  let prev = 0;
  for (let j = 0; j < points.length; j++) {
    const [x, y, z] = points[j];
    const p = points[Math.max(0, j - 1)], q = points[Math.min(points.length - 1, j + 1)];
    const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
    const length = Math.max(.00001, Math.hypot(dx, dy, dz));
    // 枝条均从下往上生长，绕最短弧把 +Y 旋至切线，避免选定参考轴造成的截面翻转。
    const tx = dx / length, ty = dy / length, tz = dz / length;
    const v = j / (points.length - 1);
    let start = 0;
    for (let i = 0; i < sides; i++) {
      const angle = twist + TAU * i / sides + v * 0.47;
      const u = Math.cos(angle), w = Math.sin(angle);
      const k = (u * tx + w * tz) / Math.max(.00001, 1 + ty);
      const nx = u - k * tx, ny = -u * tx - w * tz, nz = w - k * tz;
      const flute = Math.cos(angle * 3 - twist) * .081 + Math.sin(angle * 2 + twist) * .056;
      const r = radii[j] * (1 + flute);
      const sun = Math.max(0, Math.min(1, .46 - .39 * nx + .58 * ny + .3 * nz));
      const bark = blendInk(0x856064, 0xf2b56e, sun);
      const moss = blendInk(0x3b5044, 0x889352, sun);
      const color = part === "branch" ? bark : j === 0 ? 0x294645 :
        part === "root" && j === 1 ? moss : v < .75 || part === "root" ? blendInk(0x825950, 0xcd8959, sun) : bark;
      const idx = b.vertex(x + nx * r, y + ny * r, z + nz * r,
        color, (.74 + .36 * sun) * (1 + flute * .49));
      b.uvs[idx * 2] = .015 + .218 * Math.abs(i * 2 / sides - 1);
      b.uvs[idx * 2 + 1] = .484 - .219 * v;
      if (!i) start = idx;
    }
    if (j) bridge(b, prev, start, sides);
    prev = start;
  }
}
