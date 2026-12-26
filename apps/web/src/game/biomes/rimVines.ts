import { hash2 } from "../noise";
import { crownAt, RIDGE_HEIGHT, type Facets } from "../ridgeModel";

type P = [number, number, number];
type Pick = (x: number, z: number) => { wood: number; fungus: number } | undefined;

/**
 * 只认已经完成的外露岩壁。森林肩 4、其他岩层肩 5，肩部的两个重合点分开软硬法线。
 * 紧凑回退网格、封口、附着物都没有这种截面，不能拿来挂藤。
 */
export function hangVines(data: Facets, forest: boolean, pick: Pick, joint: (x: number, z: number) => boolean): void {
  const { positions: p } = data;
  const stride = forest ? 8 : 9, shoulder = stride - 4;
  const stop = p.length;
  const step = stride * 3;
  const valid = (at: number) => {
    if (at + step > stop || p[at + 1] !== 0) return false;
    const i = at + shoulder * 3;
    return p[i + 1] > .3 && p[i] === p[i + 3] && p[i + 1] === p[i + 4] && p[i + 2] === p[i + 5];
  };
  for (let a = 0; valid(a); a += step) {
    const x = p[a], z = p[a + 2];
    if (forest && joint(x, z)) {
      // 林地岩肩一般高于顶面。接合口处让石肩回落到接缝的共边，折线沿地脚和冠层对齐。
      const q = crownAt(x, z, RIDGE_HEIGHT, true), cap = a + shoulder * 3;
      const height = p[cap + 1];
      if (p[cap] === q[0] && p[cap + 2] === q[2]) {
        for (let j = a + 3; j <= cap + 3; j += 3) {
          const t = p[j + 1] / height;
          p[j] = x + (q[0] - x) * t;
          p[j + 1] = q[1] * t;
          p[j + 2] = z + (q[2] - z) * t;
        }
        p[cap + 7] -= .78 * (height - q[1]);
      }
    }
    // 只取每格一处仍有相邻截面的肩头。破坏后没有岩肩，藤也一同消失。
    if (!Number.isInteger(x + z - .5) || !valid(a + step) || p.length / 3 > 65420) continue;
    const dx = p[a + step] - x, dz = p[a + step + 2] - z;
    if (Math.abs(dx) + Math.abs(dz) !== .25) continue;
    const seed = hash2(x * 4 + dz, z * 4 - dx, 2833);
    if (seed > .58) continue;
    const soil = pick(x, z);
    if (!soil || seed > Math.min(.58, soil.wood * .68 + soil.fungus * .62)) continue;
    const axisX = Math.sign(dx), axisZ = Math.sign(dz);
    const profile: P[] = [];
    for (let m = 0; m <= shoulder; m++) {
      const i = a + m * 3;
      profile.push([p[i], p[i + 1], p[i + 2]]);
    }
    sprig(data, profile, axisX, axisZ, soil.fungus > soil.wood, seed);
  }
}

/** 向下收尖的木质茎和交错的卷叶贴着岩体生长，叶端向外翘起接住顶光。 */
function sprig(data: Facets, line: P[], dx: number, dz: number, fungal: boolean, seed: number): void {
  const { positions, colors, uvs, indices } = data;
  const top = line.length - 1;
  const phase = seed * 21.3;
  const vertex = (at: P, side: number, y: number, out: number, red: number, green: number, blue: number) => {
    positions.push(at[0] + dx * side + dz * out, at[1] + y, at[2] + dz * side - dx * out);
    uvs.push(.42 + side * .23, .34 + out);
    colors.push(red, green, blue, 1);
    return positions.length / 3 - 1;
  };
  const tip = .29 + .3 * seed;
  const count = 8;
  let last = -1;
  for (let i = 0; i <= count; i++) {
    const t = i / count, f = top * (tip + (1 - tip) * t);
    const row = Math.min(top - 1, Math.floor(f)), bend = f - row;
    const lerp = (c: number) => line[row][c] + (line[row + 1][c] - line[row][c]) * bend;
    const pt: P = [lerp(0), lerp(1), lerp(2)];
    const x = .062 + Math.sin(phase + 6.3 * t) * .047;
    const w = .006 + t * .015, y = t === 1 ? .018 : 0;
    const h = .064 + .024 * Math.sin(phase + 3.1 * t);
    const left = vertex(pt, x - w, y, h, .34, .32, .13);
    vertex(pt, x + w, y, h + .01, .76, .71, .34);
    if (last >= 0) indices.push(last, left, last + 1, last + 1, left, left + 1);
    last = left;
    if (i === 0 || i === count || i % 3 === 0) continue;
    const sign = (i + Math.round(phase)) % 2 ? 1 : -1;
    const size = (.092 + .1 * t) * (.86 + .17 * Math.sin(phase + 1.8 * i));
    const leaf = (u: number, v: number, lift: number, light: number) =>
      vertex(pt, x + u * size * sign, v * size, h + size * lift,
        light * (fungal ? .18 : .62), light * (fungal ? .8 : .96), light * (fungal ? .7 : .24));
    const root = leaf(0, 0, 0, .49);
    leaf(.39, .13, .29, .98);
    leaf(.52, -.26, .53, 1.03);
    leaf(.25, -.58, .34, .62);
    leaf(.93, -.73, .7, .84);
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3], [1, 4, 2], [2, 4, 3]]) {
      indices.push(root + a, root + (sign > 0 ? b : c), root + (sign > 0 ? c : b));
    }
  }
}
