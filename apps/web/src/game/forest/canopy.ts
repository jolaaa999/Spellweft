import { fbm2, hash2, valueNoise } from "../noise";
import { blendInk, branch, bridge, frond, type ForestBatch, type Point } from "./canopyGeometry";

const TAU = Math.PI * 2;

const palettes = {
  oak:     [0x15343f, 0x205653, 0x388252, 0x71ae4e, 0xb7d260, 0xf8df87],
  linden:  [0x223b45, 0x345f53, 0x5c914c, 0x94b54e, 0xccda70, 0xf9e69d],
  cedar:   [0x102f40, 0x194c50, 0x236959, 0x439662, 0x85c56f, 0xdde484],
  willow:  [0x183644, 0x205552, 0x31815f, 0x68b269, 0xadd472, 0xe9e98a],
  copper:  [0x2e233b, 0x703749, 0xb24c37, 0xef722f, 0xffbc4a, 0xffe581],
} as const;
type Palette = typeof palettes[keyof typeof palettes];
type Habit = "oak" | "willow" | "cedar" | "aspen";

/** 树形、季节都依坐标连续分布。小片林子有主色，又有异种新木穿插。 */
export function groveAt(x: number, z: number): { habit: Habit; palette: Palette } {
  const species = hash2(x, z, 2621);
  const wet = fbm2(x * .105, z * .105, 2647);
  const warmth = valueNoise(x * .083, z * .083, 5159);
  const habit = species < .26 ? "cedar" : species < .46 ? "aspen" :
    species > .68 && wet > .4 ? "willow" : "oak";
  const copper = warmth + (hash2(x, z, 5167) - .5) * .16 > .713;
  const palette = habit === "cedar" ? palettes.cedar :
    copper ? palettes.copper :
    habit === "willow" ? palettes.willow :
    wet > .59 || habit === "aspen" ? palettes.linden : palettes.oak;
  return { habit, palette };
}

/** 各片外围梢叶从已成形的枝冠内发出。大枝顺生长方向，内侧用更短、朝向不同的叶组。 */
function boughs(b: ForestBatch, site: Point, r: number, h: number, phase: number, outward: number,
  colors: Palette, light: number, cedar: boolean, vine: boolean, tipLift: number): void {
  const [cx, cy, cz] = site;
  const tile = cedar ? 6 : 5;
  const count = cedar ? 5 : 4;
  for (let i = 0; i < count; i++) {
    const a = i === 0 ? outward : outward + i * TAU / count + .33 * Math.sin(i * 5.1 + phase);
    const dx = Math.cos(a), dz = Math.sin(a);
    const sun = .5 + .5 * (.67 * dz - .74 * dx);
    const swing = Math.cos(i * 3.79 + phase);
    const reach = i === 0 ? 1.315 : 1.115 + .103 * swing;
    const y = cy + h * (.245 + .107 * Math.sin(i * 4.13 + phase));
    const fall = h * (cedar ? -.55 : -.4) - .145 * r * swing;
    const fresh = blendInk(colors[2], colors[4], .31 + .58 * sun);
    frond(b, tile, cx + dx * r * .36, y, cz + dz * r * .36, a,
      (reach - .36) * r, fall, r * (1.02 + .075 * swing), colors[1], fresh,
      light * (.97 + .14 * sun), i === 0 ? .18 * h : 0);
    if (vine && i % 2 === 0) {
      frond(b, 12, cx + dx * r * .68, cy + .17 * h, cz + dz * r * .68,
        a, .27 * r, -r * (.91 + sun * .44), r * .67, colors[1], colors[3], light * (.89 + .24 * sun));
    }
  }
  const tips = tipLift ? 5 : 4;
  for (let i = 0; i < tips; i++) {
    const a = phase + .85 + i * TAU / tips + .28 * Math.sin(phase * 2 + i);
    const dx = Math.cos(a), dz = Math.sin(a);
    const sun = .5 + .5 * (.67 * dz - .74 * dx);
    const leading = i === 0 && tipLift > 0;
    const lift = Math.sin(phase * 2.1 + i * 3.81);
    const baseY = cy + h * (.493 + .057 * lift);
    const rise = leading ? cy + .72 * h + tipLift - baseY : h * (.11 + .18 * lift);
    const tone = blendInk(colors[3], colors[5], .15 + sun * (leading ? .84 : .65));
    frond(b, tile, cx + dx * .093 * r, baseY, cz + dz * .093 * r, a,
      r * (leading ? .62 : .944 + .116 * lift), rise, r * (leading ? .84 : .96 - .089 * lift),
      colors[2], tone, light * (.96 + .12 * sun), i ? 0 : h * .136);
  }
}

/** 三圈有起伏的闭合冠面承载大部分体积。左上光固定在世界方向，不随每株的转角旋转。 */
function crown(b: ForestBatch, site: Point, radius: number, height: number, phase: number, outward: number,
  colors: Palette, tile: 1 | 2 | 3, light: number, tipLift = 0, vine = false): void {
  const [cx, cy, cz] = site;
  const cedar = tile === 3;
  const sides = cedar ? 8 : 9;
  const lean = Math.cos(phase * 3.8) * .213;
  const sway = Math.sin(phase * 2.1) * .222;
  const aspect = .91 + .074 * Math.sin(phase * 3.2);
  const vertex = (x: number, y: number, z: number, ink: number, tone: number, uv = .31) => {
    const i = b.vertex(cx + radius * .758 * x, cy + height * y, cz + radius * .758 * z, ink, tone * light);
    b.uvs[i * 2] = (tile + .5 + uv * x) / 4;
    b.uvs[i * 2 + 1] = (.5 - uv * z) / 4;
    return i;
  };
  const bottom = vertex(0, -.398, 0, colors[0], .98);
  const peak = vertex(lean, .72, sway, blendInk(colors[3], colors[4], .72), 1.04);
  for (let ring = 0; ring < 3; ring++) {
    for (let j = 0; j < sides; j++) {
      const angle = phase + j * TAU / sides + ring * .142;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const facing = .5 + .5 * (.67 * dz - .74 * dx);
      const lobe = Math.cos(3 * angle + phase) * .137 + Math.sin(5 * angle - phase) * .093;
      const drop = .116 * Math.sin(angle * 3 + phase * 3) - .46 * lobe;
      const offset = ring === 2 ? .73 : 0;
      const r = (1 + lobe) * (ring === 0 ? .69 : ring === 1 ? 1 : cedar ? .51 : .73);
      const y = ring === 0 ? -.206 + drop * .4 : ring === 1 ? .059 + drop : .469 + drop * .87;
      const shade = ring === 0 ? blendInk(colors[0], colors[1], .19 + .75 * facing)
        : ring === 1 ? blendInk(colors[1], colors[3], .12 + .66 * facing)
        : blendInk(colors[2], colors[4], .22 + .75 * facing);
      // 下缘在图块上多留一截，避免垂面把一个亮点拉成贯穿半个树冠的竖条。
      vertex(dx * r + lean * offset, y, dz * r * aspect + sway * offset,
        shade, .91 + .26 * facing + .27 * lobe, ring === 0 ? .212 : ring === 1 ? .354 : .297);
    }
  }
  const low = peak + 1, rim = low + sides, upper = rim + sides;
  bridge(b, low, rim, sides);
  bridge(b, rim, upper, sides);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    b.indices.push(low + i, bottom, low + next, upper + i, upper + next, peak);
  }
  boughs(b, site, radius, height, phase, outward, colors, light, cedar, vine, tipLift);
}

/** 林下少数老枝留下一对蜂蜜色的果实。接在枝杈下，没有漂移的发光标记。 */
function fruit(b: ForestBatch, anchor: Point, scale: number): void {
  const [x, y, z] = anchor;
  for (const sign of [-1, 1]) {
    const start = b.vertex(x, y, z, 0x596442, .88);
    const r = scale * (sign < 0 ? .066 : .079);
    const cx = x + sign * r, cy = y - (.21 + .044 * sign) * scale, cz = z - .084 * scale;
    for (let i = 0; i < 4; i++) {
      const t = .28 + i * .5 * Math.PI;
      b.vertex(cx + Math.cos(t) * r, cy, cz + Math.sin(t) * r, i === 2 ? 0xffdb6d : 0xec963d, .97);
    }
    const end = b.vertex(cx, cy - 1.26 * r, cz, 0xa44e2d, .93);
    for (let i = 0; i < 4; i++) {
      const m = start + 1 + i, n = start + 1 + (i + 1) % 4;
      b.indices.push(start, n, m, end, m, n);
    }
    for (let i = start; i <= end; i++) b.uvs[2 * i] = .083;
  }
}

function conifer(b: ForestBatch, base: Point, foot: Point, s: number, a: number, palette: Palette): void {
  const [x, y, z] = base;
  const pitch = s * Math.sin(a) * .39, roll = s * Math.cos(a) * .21;
  const at = (h: number): Point => [x + pitch * h / 3, y + h * s, z + roll * h / 3];
  branch(b, [base, at(1.24), at(2.64)], [.195 * s, .129 * s, .03 * s], 6, a);
  for (let i = 0; i < 4; i++) {
    const spread = 1.15 - i * .201 + Math.sin(a * 3 + i) * .064;
    const center = at(.48 + i * .58);
    const phase = a + i * 2.3;
    if (i < 3) {
      const reach = spread * s * .64;
      const seat: Point = [center[0] + Math.cos(phase) * reach, center[1] - .12 * s, center[2] + Math.sin(phase) * reach];
      branch(b, [at(.28 + i * .58), seat], [.08 * s, .037 * s], 4, phase);
    }
    crown(b, center, spread * s, (1.07 - i * .032) * s, phase,
      Math.atan2(center[2] - foot[2], center[0] - foot[0]), palette, 3, .9 + i * .071, i === 3 ? .34 * s : 0);
  }
}

/** 弯干分枝。各分枝末端都嵌在自己的冠体里，只有宽伞木有悬垂枝。 */
export function growTree(b: ForestBatch, foot: Point, x: number, z: number, size: number, a: number): void {
  const { habit, palette } = groveAt(x, z);
  const willow = habit === "willow", slim = habit === "aspen";
  const s = .8 + size * .39;
  const [px, py, pz] = foot;
  const breadth = slim ? .84 : willow ? 1.04 : .97;
  const tall = slim ? 1.17 : willow ? .88 : 1;
  const at = (angle: number, d: number, height: number): Point =>
    [px + s * Math.cos(angle) * d, py + s * tall * height, pz + s * Math.sin(angle) * d];
  const knee = at(a, .137, habit === "cedar" ? .49 : .385);
  const fork = slim ? at(a + 2.57, .242, 1.14) : at(a + 2.05, .224, 1.21);
  const tip = slim ? at(a + 4.06, .308, 2.02) : at(a + 3.13, willow ? .27 : .36, 2.08);
  const base: Point = [px, py - .39, pz];
  const stout = s * (slim ? .82 : willow ? 1.1 : 1);
  branch(b, habit === "cedar" ? [base, knee] : [base, knee, fork, tip],
    [.419 * stout, .221 * stout, .148 * stout, .067 * stout], 8, a, "trunk");

  for (let i = 0; i < 5; i++) {
    const t = a + i * 2.4;
    const reach = .562 + Math.sin(t * 3.6) * .115;
    branch(b, [at(t + .26, reach, -.43 / (s * tall)), at(t, reach * .72, .008), knee],
      [.038 * stout, .114 * stout, .083 * stout], 4, t, "root");
  }
  // 窄杨第一层枝条比较高。阴面的小蕨叶从根颈两侧钻出，与苔藓衔接。
  if (slim) {
    const bearing = -.5 * Math.PI + Math.sin(a * 2) * .64;
    for (let i = -1; i <= 1; i++) {
      const t = bearing + i * .83;
      frond(b, i ? 7 : 8, ...at(t, .265, -.024), t,
        (.36 + .06 * Math.sin(t)) * s, (i ? .23 : .34) * s, s * .45,
        0x174346, i === -1 ? 0x97cb6e : 0x6ba978);
    }
  }
  if (habit === "cedar") {
    conifer(b, knee, foot, s, a, palette);
    return;
  }

  const arms = slim ? 2 : 3;
  for (let i = 0; i < arms; i++) {
    const t = a + i * (slim ? 2.57 + .17 * Math.sin(a) : 2.195);
    const reach = breadth * (.81 + .2 * Math.sin(a + i));
    const lift = (slim ? 1.11 + .35 * i : 1.37 + .223 * i) + .09 * Math.cos(t * 3);
    const elbow = at(t + .27, reach * .68, lift - .27);
    const end = at(t, reach, lift);
    branch(b, [i === 0 ? knee : fork, elbow, end], [.132 * stout, .088 * stout, .05 * stout], 5, t);
    if (i < 2) {
      const offshoot = at(t - .34, reach * .95, lift + .031);
      branch(b, [elbow, offshoot], [.064 * stout, .026 * stout], 4, t + .59);
    }
    if (!i && hash2(x, z, 7129) < .27) fruit(b, elbow, s);
    const r = (.82 + .075 * Math.cos(t * 5)) * s * breadth;
    crown(b, end, r, s * (slim ? 1 : willow ? .59 : .84), t, t, palette, 1,
      .85 + i * .071 + Math.sin(t) * .05, 0, willow);
  }
  crown(b, tip, s * (slim ? .81 : willow ? 1.1 : 1), s * (slim ? 1.19 : willow ? .74 : 1.04),
    a + .91, a + (slim ? 4.06 : 3.13), palette, 2, 1.075, .34 * s);
}
