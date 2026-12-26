import { hash2 } from "./noise";

/** 只借用区块合批缓冲。索引由调用方分配，不依赖已写入的顶点数。 */
export interface OrnamentBatch {
  vertex(x: number, y: number, z: number, hex: number, tone: number): number;
  readonly indices: number[];
}

const TAU = Math.PI * 2;

/** 色调预烘到顶点。局部变换只在生成时计算，不保留渲染对象或帧回调。 */
class Ornament {
  private readonly c: number;
  private readonly s: number;
  constructor(
    readonly batch: OrnamentBatch,
    private readonly x: number,
    private readonly y: number,
    private readonly z: number,
    readonly scale: number,
    readonly yaw: number,
  ) {
    this.c = Math.cos(yaw) * scale;
    this.s = Math.sin(yaw) * scale;
  }

  point(x: number, y: number, z: number, color: number, tone = 1): number {
    return this.batch.vertex(this.x + x * this.c - z * this.s, this.y + y * this.scale,
      this.z + x * this.s + z * this.c, color, tone);
  }

  ring(n: number, x: number, y: number, z: number, rx: number, rz: number, color: number,
       phase = 0, slope = 0): number[] {
    const result: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = phase + i * TAU / n;
      const dx = Math.cos(a) * rx;
      const light = .85 - .149 * Math.cos(a + this.yaw + .72);
      result.push(this.point(x + dx, y + dx * slope, z + Math.sin(a) * rz, color, light));
    }
    return result;
  }

  fan(rim: number[], tip: number): void {
    for (let i = 0; i < rim.length; i++) this.batch.indices.push(rim[i], rim[(i + 1) % rim.length], tip);
  }

  band(low: number[], high: number[]): void {
    for (let i = 0; i < low.length; i++) {
      const j = (i + 1) % low.length;
      this.batch.indices.push(low[i], low[j], high[i], high[i], low[j], high[j]);
    }
  }

  /** 眼眶向上仰，使两种镜头都能读到。 */
  inset(x: number, y: number, z: number, w: number, h: number, color: number, n = 6): number[] {
    const rim: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = i * TAU / n;
      const lift = Math.sin(a) * h;
      rim.push(this.point(x + Math.cos(a) * w, y + lift, z + lift * 0.81, color));
    }
    return rim;
  }
}

/** 六棱柱的肩部留一条薄亮边，暗色根部自然过渡到矿床。 */
function quartz(o: Ornament, x: number, z: number, radius: number, height: number, dx: number,
                dz: number, phase: number, ice: boolean): void {
  const foot = o.ring(6, x, 0, z, radius * 0.79, radius * 0.79, ice ? 0x28428d : 0x773643, phase);
  const mid = o.ring(6, x + dx * 0.61, height * 0.61, z + dz * 0.61, radius, radius, ice ? 0x56c8fc : 0xe88137, phase);
  const rim = o.ring(6, x + dx * 0.69, height * 0.69, z + dz * 0.69, radius, radius, ice ? 0xc3faff : 0xffdd75, phase);
  o.band(foot, mid);
  o.band(mid, rim);
  o.fan(rim, o.point(x + dx, height, z + dz, ice ? 0xf2ffff : 0xfff6cc));
}

function crystalBed(o: Ornament, ice: boolean, variant: number): void {
  const root = o.ring(7, 0, -0.055, 0, 0.39, 0.34, ice ? 0x283f78 : 0x3a283b);
  const cap = o.ring(7, 0, 0.105, 0, 0.30, 0.26, ice ? 0xccefff : 0x986046, 0.33, -0.10);
  o.band(root, cap);
  o.fan(cap, o.point(0, 0.16, 0, ice ? 0xfbffff : 0xd79556));
  if (!ice) {
    // 赤铜矿床上的暖色蜜晶，不与地图里的蓝、紫色拾取物混淆。
    quartz(o, 0.01, 0.04, 0.154, 0.92 + variant * 0.14, 0.05, 0.054, variant, false);
    quartz(o, -0.17, 0, 0.121, 0.55 + variant * 0.17, -0.20, 0.034, 0.22, false);
    quartz(o, 0.16, -0.055, 0.106, 0.69 - variant * 0.20, 0.203, -0.09, 0.68, false);
    quartz(o, -0.04, -0.17, 0.094, 0.41, -0.044, -0.15, 0.87, false);
    return;
  }

  // 冰域的六瓣霜花，每片都有折脊，侧刃向上翘。
  quartz(o, 0, 0, 0.128, 0.85 + variant * 0.23, 0.025, 0.01, 0, true);
  for (let i = 0; i < 6; i++) {
    const a = TAU * i / 6;
    const h = i % 2 ? 0.49 : 0.63;
    const tx = Math.cos(a), tz = Math.sin(a);
    const petal = (u: number, v: number, y: number, color: number) => o.point(tx * u - tz * v, y, tz * u + tx * v, color);
    const edge = [
      petal(0.33, 0, h * 0.43, 0x618be8), petal(0.29, -0.106, h * 0.59, 0x94dbff),
      petal(0.23, 0, h * 0.75, 0xf0ffff), petal(0.29, 0.106, h * 0.59, 0x4fa7eb),
    ];
    o.fan(edge, petal(0.058, 0, 0.028, 0x223576));
    o.fan(edge, petal(0.468, 0, h, 0xe5ffff));
  }
}

/** 矿工留下的提灯。玻璃夹在铜边与背板之间，提梁锈蚀处能看到旧铜的青色。 */
function pitLamp(o: Ornament, variant: number): void {
  const shift = variant * .16 - .04;
  const foot = o.ring(7, 0, -.055, 0, .406, .287, 0x222534, variant);
  const slate = o.ring(7, -.019, .113, .025, .348, .226, 0x656878, variant + .18, -.15);
  o.band(foot, slate);
  o.fan(slate, o.point(-.035, .146, .03, 0x84847e));
  let lower = o.ring(6, shift, .107, 0, .194, .168, 0x472d31, .41);
  for (const [y, r, color] of [
    [.191, .212, 0xc37a3e], [.239, .144, 0x6c4634], [.32, .137, 0xec872d],
    [.482, .132, 0xffd66e], [.535, .216, 0x72402b], [.587, .194, 0xe1a652],
    [.671, .096, 0x477879],
  ]) {
    const upper = o.ring(6, shift, y, 0, r, r * .87, color, .41);
    o.band(lower, upper);
    lower = upper;
  }
  o.fan(lower, o.point(shift, .716, 0, 0x8e9b79));
  let last = -1;
  for (let i = 0; i <= 6; i++) {
    const t = i * Math.PI / 6;
    const dx = Math.cos(t), dy = Math.sin(t);
    const k = o.point(shift + .148 * dx, .57 + .33 * dy, -.015, i < 4 ? 0xbc8c56 : 0x79523e);
    o.point(shift + .12 * dx, .57 + .288 * dy, -.015, 0x4c4140);
    if (last >= 0) o.batch.indices.push(last, k, last + 1, last + 1, k, k + 1);
    last = k;
  }
  for (const side of [-1, 1]) {
    const x = shift + .113 * side;
    const k = o.point(x - .015, .192, -.082, 0x483332);
    o.point(x + .015, .192, -.082, 0x8e613b);
    o.point(x - .015, .529, -.089, 0x643b2e);
    o.point(x + .015, .529, -.089, 0xe4aa5f);
    o.batch.indices.push(k, k + 1, k + 2, k + 1, k + 2, k + 3);
  }
}

/** 一高一低的霜铃从背风雪壳下抽枝，花头朝下，内侧花蕊略暖。 */
function snowbells(o: Ornament, variant: number): void {
  const foot = o.ring(7, 0, -.054, 0, .403, .347, 0x366498);
  const snow = o.ring(7, 0, .09, 0, .345, .292, 0xaad5e7, .2, -.1);
  o.band(foot, snow);
  o.fan(snow, o.point(.033, .16, 0, 0xe0f6fb));
  for (const side of [-1, 1]) {
    const h = (side === 1 ? .843 : .598) + .112 * variant;
    const x = .226 * side, z = .083 * side;
    const lower = o.ring(4, .046 * side, .072, 0, .042, .041, 0x2a6179);
    const bend = o.ring(4, .101 * side, h - .032, z, .032, .029, 0x72b6bc);
    const tip = o.ring(4, x, h - .092, z, .042, .046, 0x9dd2c4);
    o.band(lower, bend);
    o.band(bend, tip);
    const head = o.ring(6, x, h - .174, z, .106, .106, 0xdceffd);
    const lip = o.ring(6, x, h - .298, z, .148, .142, 0x82c5ef, .22, .16 * side);
    o.fan(head, o.point(x, h - .067, z, 0xc1e9f5));
    o.band(head, lip);
    o.fan(lip, o.point(x, h - .339, z, 0xffdf8d));
    const a = o.point(0, .086, 0, 0x387d96);
    o.point(-.139, .215, .153 * side, 0x548bad);
    o.point(.082, .266, .172 * side, 0xb2edef);
    o.point(.055, .383, .314 * side, 0x92d5cf);
    o.batch.indices.push(a, a + 1, a + 2, a + 1, a + 2, a + 3);
  }
}

/** 褶菌沿风化的木桩分层叠出，伞缘下留一道青绿色反光。 */
function shelfColony(o: Ornament, variant: number): void {
  const root = o.ring(6, 0, -.053, 0, .268, .246, 0x1c3d3b, variant);
  const bark = o.ring(6, .025, .344, .053, .201, .159, 0x5f454d, variant + .11);
  const crown = o.ring(6, .061, .729 + variant * .098, .07, .131, .114, 0x7ba072, .2, .33);
  o.band(root, bark);
  o.band(bark, crown);
  o.fan(crown, o.point(.06, .776 + variant * .107, .08, 0xbed787));
  for (let i = 0; i < 3; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (.147 + i * .023), z = -.08 + i * .037;
    const h = .211 + i * .205 + variant * .039, size = .211 - i * .017;
    const gill = o.ring(7, x, h, z, size * .87, size * .78, 0x67c6a5, 0, side * .12);
    const rim = o.ring(7, x, h + .056, z, size, size * .88, i === 1 ? 0xffc074 : 0xf59289, .17, side * .12);
    o.fan(gill, o.point(x * .77, h - .069, z, 0x604367));
    o.band(gill, rim);
    o.fan(rim, o.point(x * .83, h + .142, z, i === 1 ? 0xbc5a43 : 0x9a4072));
  }
}

/** 蓝紫色裂隙珊瑚。外侧两枝向内合抱，深色底部露出偏红的裂缝。 */
function riftCoral(o: Ornament, variant: number): void {
  const base = o.ring(7, 0, -.053, 0, .342, .301, 0x19182c, variant);
  const side = o.ring(7, -.012, .126, .027, .291, .233, 0x573561, variant + .09, .17);
  o.band(base, side);
  o.fan(side, o.point(-.026, .171, .009, 0xad467b));
  for (let i = -1; i <= 1; i++) {
    const lean = i || -.13;
    const h = i === 0 ? .692 : i < 0 ? .91 + .12 * variant : .836;
    const z = i === 0 ? -.105 : .034;
    const root = o.ring(5, .108 * lean, .078, z, .113, .084, 0x382349, .36);
    const knee = o.ring(5, .302 * lean, h * .447, z + .03, .089, .093, 0x714088, .2);
    const lip = o.ring(5, .276 * lean, h * .701, z, .071, .084, i ? 0xc064a4 : 0x51becc, .43);
    const crown = o.ring(5, .19 * lean, h * .845, z, .067, .072, i ? 0x9954a3 : 0x7385d7);
    o.band(root, knee);
    o.band(knee, lip);
    o.band(lip, crown);
    o.fan(crown, o.point(.141 * lean, h, z - .031, i ? 0xf1a9bb : 0x99efeb));
  }
}

/** 一深一浅两顶菌伞。菌褶收向柄心，伞缘渐亮，伞顶斑点沿伞面成环。 */
function mushroom(o: Ornament, x: number, z: number, size: number, tint: number, lean: number): void {
  const n = size > 0.8 ? 9 : 6;
  const center = x + lean * size;
  const ring = (y: number, r: number, color: number, tilt = 0) =>
    o.ring(n, center, y * size, z, r * size, r * size, color, 0, tilt);
  o.band(o.ring(n, x, -0.05, z, 0.124 * size, 0.111 * size, 0x59445c), ring(0.57, 0.078, 0xffecb4));
  const underside = ring(0.46, 0.313, 0xe49786, lean);
  const edge = ring(0.51, 0.329, 0xffedb0, lean);
  const shoulder = ring(0.722, 0.218, tint, lean);
  o.fan(underside, o.point(center, 0.565 * size, z, 0x613965));
  o.band(underside, edge);
  o.band(edge, shoulder);
  o.fan(shoulder, o.point(center, 0.791 * size, z, 0xffaaa2));
  for (let i = 0; i < n; i += 3) {
    const a = i * TAU / n;
    const px = center + Math.cos(a) * 0.13 * size;
    const pz = z + Math.sin(a) * 0.13 * size;
    const py = 0.742 * size + (px - center) * lean;
    const radius = size * (i ? 0.058 : 0.085);
    o.fan(o.ring(5, px, py - 0.018 * size, pz, radius, radius, 0xffdeab),
      o.point(px, py + 0.052 * size, pz, 0xffffdb));
  }
}

/** 藤锈盖住断面，石基还留着一截嵌铜。斜切高度与倾向由原有变体决定。 */
function weatheredStele(o: Ornament, variant: number): void {
  const lean = (variant - 0.48) * 0.26;
  const phase = Math.PI / 4;
  const foot = o.ring(4, 0, -0.041, 0, 0.428, 0.348, 0x283335, phase);
  const base = o.ring(4, 0, 0.135, 0, 0.389, 0.34, 0x797165, phase);
  const sill = o.ring(4, 0, 0.181, 0, 0.294, 0.244, 0xbca07b, phase);
  const lower = o.ring(4, lean * 0.24, 0.32, 0, 0.28, 0.225, 0x776959, phase);
  const band = o.ring(4, lean * 0.27, 0.36, 0, 0.28, 0.225, 0xc78e55, phase);
  const slope = lean < 0 ? 0.57 : -0.72;
  const h = 0.69 + 0.13 * variant;
  const top = o.ring(4, lean, h, 0.027, 0.24, 0.2, 0xb3ac91, phase, slope);
  const crust = o.ring(4, lean, h + 0.047, 0.027, 0.214, 0.172, 0x679480, phase, slope);
  o.band(foot, base);
  o.band(base, sill);
  o.band(sill, lower);
  o.band(lower, band);
  o.band(band, top);
  o.band(top, crust);
  o.fan(crust, o.point(lean, h + 0.07, 0.027, 0x9ab28f));
  const copper = o.inset(lean * .63, .469, -.169, .119, .122, 0xc4905c, 4);
  const inlay = o.inset(lean * .63, .469, -.18, .074, .083, 0x3c6364, 4);
  o.band(copper, inlay);
  o.fan(inlay, o.point(lean * .63, .486, -.211, 0x78bbb2));
}

/** 石鸮守印。眼眶和胸口的符石朝向相机，石座用斜切角把光接到身上。 */
function stoneOwl(o: Ornament, variant: number): void {
  const floor = o.ring(6, 0, -0.055, 0, 0.398, 0.35, 0x283849, 0.12);
  const ledge = o.ring(6, 0, 0.128, 0, 0.397, 0.35, 0x7f7b73, 0.12);
  const seat = o.ring(6, 0, 0.178, 0, 0.344, 0.298, 0xc2b791, 0.12);
  o.band(floor, ledge);
  o.band(ledge, seat);
  o.fan(seat, o.point(0, 0.178, 0, 0x807e77));

  const base = o.ring(8, 0, 0.156, 0, 0.183, 0.149, 0x3a3c50);
  const breast = o.ring(8, 0, 0.437, 0, 0.303, 0.263, 0x7a8182);
  const brow = o.ring(8, 0, 0.743, 0.035, 0.241, 0.211, 0xc2bdab);
  o.band(base, breast);
  o.band(breast, brow);
  o.fan(brow, o.point(0, 0.841, 0.05, 0xe3d8af));
  const jade = variant > 0.5 ? 0x91f6de : 0x68dcfc;

  for (const side of [-1, 1]) {
    // 耳羽和折翼保留实心厚度，侧视同样可见。
    const ear = o.ring(4, side * 0.173, 0.67, 0.028, 0.125, 0.135, 0x646274, 0.19);
    o.fan(ear, o.point(side * 0.26, 0.941, 0.065, 0xf5ce7f));
    const wing = o.ring(4, side * 0.28, 0.403, 0.023, 0.13, 0.146, 0x5f807e);
    o.fan(wing, o.point(side * 0.22, 0.628, -0.046, 0xc5b48b));
    o.fan(wing, o.point(side * 0.254, 0.176, 0.129, 0x243455));

    const x = side * 0.136;
    const bezel = o.inset(x, 0.63, -0.216, 0.147, 0.112, 0xbf8a43);
    const eye = o.inset(x, 0.637, -0.224, 0.113, 0.081, 0xffeb9a);
    o.band(bezel, eye);
    o.fan(eye, o.point(x, 0.657, -0.256, 0x182331));
    o.fan(o.inset(x, 0.658, -0.267, 0.045, 0.037, 0x113443, 4),
      o.point(x + 0.012, 0.67, -0.28, jade));
  }
  o.fan(o.inset(0, 0.513, -0.26, 0.067, 0.061, 0xd5863d, 4), o.point(0, 0.501, -0.362, 0xffec94));
  o.fan(o.inset(0, 0.366, -0.261, 0.068, 0.076, jade, 4), o.point(0, 0.367, -0.298, 0xf1ffce));
}

/** 固着在裂隙中的星灯螅。卷须从底足卷向外侧，头部像倒悬的灯笼。 */
function voidBloom(o: Ornament, variant: number): void {
  const aqua = variant > 0.5 ? 0x74ffda : 0x6fe9fb;
  const root = o.ring(7, 0, -0.05, 0, 0.195, 0.188, 0x231933);
  const neck = o.ring(7, 0, 0.385, 0, 0.084, 0.089, 0x683e99);
  o.band(root, neck);
  for (let i = 0; i < 7; i++) {
    const a = TAU * i / 7 + variant;
    const tx = Math.cos(a), tz = Math.sin(a);
    const node = (d: number, w: number, h: number, hex: number) => o.point(tx * d - tz * w, h, tz * d + tx * w, hex);
    const high = i % 2 ? 0.199 : 0.299;
    const center = node(0.121, 0, 0.077, 0x422761);
    const knee = [
      node(0.32, -0.072, 0.094, 0x583080), node(0.281, 0.015, 0.169, 0xd57cfa),
      node(0.302, 0.092, 0.093, 0x784cc6), node(0.322, 0.009, 0.021, 0x32194c),
    ];
    o.fan(knee, center);
    o.fan(knee, node(0.424, 0.119, high, aqua));
  }

  const bottom = o.ring(8, 0, 0.316, 0, 0.176, 0.163, 0x342053);
  const bell = o.ring(8, 0, 0.529, 0, 0.303, 0.269, 0x852ca4);
  const lip = o.ring(8, 0, 0.593, 0, 0.306, 0.265, 0xff8def);
  const dome = o.ring(8, 0.034, 0.745, 0.009, 0.201, 0.168, 0x964ceb);
  o.fan(bottom, o.point(0, 0.239, 0, 0x54297b));
  o.band(bottom, bell);
  o.band(bell, lip);
  o.band(lip, dome);
  o.fan(dome, o.point(0.063, 0.84, 0, 0xe7b6ff));
  for (const side of [-1, 1]) {
    o.fan(o.inset(side * 0.089, 0.488, -0.26, 0.034, 0.05, aqua, 4),
      o.point(side * 0.089, 0.49, -0.289, 0xf4fffe));
    const fin = o.ring(3, side * 0.157, 0.708, 0.03, 0.081, 0.075, 0xf974bd);
    o.fan(fin, o.point(side * 0.285, 0.963, 0.042, aqua));
  }
}

/**
 * 原点为地表接触点；比例 1 时占地半径 < 0.5，底缘嵌入地表 0.055。
 * 种子只用于形态差异，同一位置重建时不依赖区块访问顺序或其他地物。
 * 未覆盖的群系由调用者继续走原有植被路径。
 */
export function addBiomeOrnament(
  mesh: OrnamentBatch, biome: string, x: number, y: number, z: number, scale: number, seed: number,
): void {
  if (!(scale > 0) || !Number.isFinite(scale)) return;
  const variant = hash2(seed, 0, 1061);
  const angle = hash2(seed, 0, 1063) - 0.5;
  // 相机在 -Z 一侧，保留石鸮与星灯螅正面的辨识度。霜花可绕轴自由旋转。
  const yaw = angle * (biome === "ice" ? TAU : biome === "mine" ? 1.88 : 0.61);
  const o = new Ornament(mesh, x, y, z, scale, yaw);
  switch (biome) {
    case "mine":
      if (variant < .38) pitLamp(o, variant);
      else crystalBed(o, false, variant);
      break;
    case "ice":
      if (variant < .43) snowbells(o, variant);
      else crystalBed(o, true, variant);
      break;
    case "fungal":
      if (variant < .39) {
        shelfColony(o, variant);
        break;
      }
      mushroom(o, -0.068, 0.061, 0.89 + variant * 0.13, variant > .68 ? 0xca3763 : 0x994dc1, -0.064);
      mushroom(o, 0.216, -0.172, 0.52, 0xe85d47, 0.085);
      break;
    case "ruins":
      if (variant > .79) stoneOwl(o, variant);
      else weatheredStele(o, variant);
      break;
    case "abyss":
      if (variant < .54) riftCoral(o, variant);
      else voidBloom(o, variant);
      break;
  }
}
