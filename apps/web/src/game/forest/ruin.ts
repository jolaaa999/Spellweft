import type { ForestBatch, Point } from "../forestGrowth";

// 阴面保留蓝灰环境光，断口和向阳面取浅暖色。铜件只做旧金属，不使用自发光或透明层。
type Ink = readonly [number, number];
const stone: Ink = [0x384959, 0xdacba6];
const cut: Ink = [0x495666, 0xf8e6b4];
const slate: Ink = [0x223343, 0x899888];
const bronze: Ink = [0x453837, 0xe3a953];
const gold: Ink = [0x825632, 0xf8d37c];
const patina: Ink = [0x173639, 0x819d73];
const glass: Ink = [0x1a4244, 0x6fb8a0];
const moss: Ink = [0x243f42, 0x8cae41];
const leaf: Ink = [0x3e6840, 0xc8d94f];

type Face = (ink: Ink, ...points: Point[]) => void;

/** 带削角的层石。上缘可倾斜、错位，断柱的残顶和底座共用同一种砌法。 */
function block(face: Face, ink: Ink, [x, y, z]: Point, w: number, d: number, h: number,
  lean = 0, slope = 0): void {
  const c = Math.min(w, d) * .45;
  const bottom: Point[] = [
    [x - w + c, y, z - d], [x + w - c, y, z - d], [x + w, y, z - d + c], [x + w, y, z + d - c],
    [x + w - 1.4 * c, y, z + d], [x - w + c, y, z + d], [x - w, y, z + d - c], [x - w, y, z - d + c],
  ];
  const top: Point[] = bottom.map(([u, , v]) => [u + lean, y + h + slope * (u - x) / w, v]);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    face(ink, bottom[i], top[i], top[j], bottom[j]);
  }
  face(ink, ...bottom);
  face(ink, ...top.reverse());
}

/** 带端面的矩形截面环段。倾角使上缘向远侧退，俯视能见到内壁。 */
function arc(face: Face, ink: Ink, [x, y, z]: Point, tilt: number, radius: number, width: number,
  depth: number, from: number, to: number, segments: number): void {
  const co = Math.cos(tilt), si = Math.sin(tilt);
  function section(a: number): Point[] {
    function corner(r: number, t: number): Point {
      const h = r * Math.sin(a);
      return [x + r * Math.cos(a), y + h * co + t * si, z + h * si - t * co];
    }
    return [corner(radius - width, depth), corner(radius + width, depth),
      corner(radius + width, -depth), corner(radius - width, -depth)];
  }
  let p = section(from);
  face(ink, ...p);
  for (let k = 1; k <= segments; k++) {
    const q = section(from + (to - from) * k / segments);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face(ink, p[i], q[i], q[j], p[j]);
    }
    p = q;
  }
  face(ink, ...p.reverse());
}

/** 苔垫包住石唇，垂藤两侧交错生出有折脊的叶片。 */
function ivy(face: Face, [x, y, z]: Point, size: number, count: number): void {
  const at = (u: number, v: number, w: number): Point => [x + size * u, y + size * v, z + size * w];
  for (const [u, v, r] of [[-.48, .08, .53], [.48, 0, .42], [0, .16, .7]]) {
    const tip = at(u - r * .2, v + r * .65, .15), root = at(u, -.47, .17);
    const rim = [at(u - r, v, .11), at(u, v - .12, .18 - r), at(u + r, v, .05), at(u, v, .17 + r)];
    for (let j = 0; j < 4; j++) {
      const next = rim[(j + 1) % 4];
      face(moss, rim[j], tip, next);
      face(moss, rim[j], next, root);
    }
  }
  let u = 0, v = .08;
  for (let i = 0; i < count; i++) {
    const side = i % 2 ? 1 : -1, w = u + .16 * Math.sin(2 * i + .5);
    const length = .85 - .35 * (i / count);
    const a = at(u, v, -.22), b = at(u + side * length, v - .37, -.52);
    const c = at(u + .35 * side, v - .13, -.57);
    face(moss, a, at(w, v - .48, -.22), at(w + .1, v - .48, -.22), at(u + .1, v, -.22));
    const d = at(u + side * .24, v - .6, -.41);
    face(leaf, a, side < 0 ? c : b, side < 0 ? b : c);
    face(moss, a, side < 0 ? d : b, side < 0 ? b : d);
    u = w;
    v -= .48;
  }
}

function sundial(face: Face): void {
  block(face, stone, [0, .19, 0], .68, .41, .18);
  block(face, bronze, [0, .36, -.03], .41, .33, .09);
  block(face, slate, [0, .43, -.03], .35, .27, .285);
  const hub: Point = [0, 1.34, .13];
  arc(face, stone, hub, .29, .9, .16, .16, 1.41, 5.76, 14);
  arc(face, cut, hub, .29, .9, .15, .15, 5.74, 6.56, 3);
  arc(face, bronze, hub, .29, .85, .044, .185, 1.53, 5.72, 14);
  arc(face, gold, hub, .29, .97, .07, .189, 1.62, 1.75, 1);
  // 变形的黄铜内环在底缘插进石轮，开口朝向主轮缺损的一侧。
  arc(face, bronze, hub, .52, .71, .055, .058, 2.06, 6.99, 14);
  arc(face, glass, hub, .52, .71, .082, .087, 6.83, 7.02, 1);
  ivy(face, [-.65, 2.03, .13], .31, 4);
  ivy(face, [.58, .57, -.21], .29, 2);
}

function gate(face: Face): void {
  block(face, stone, [0, .19, 0], .87, .39, .18);
  block(face, cut, [-.14, .36, .02], .87, .34, .14);
  block(face, slate, [-.65, .47, .04], .26, .26, .2);
  block(face, stone, [-.65, .65, .04], .21, .22, .74, -.04);
  block(face, bronze, [-.69, 1.32, .04], .23, .24, .11);
  block(face, cut, [-.69, 1.41, .04], .29, .31, .16);
  block(face, stone, [.52, .46, .02], .22, .24, .47, .06, -.12);
  block(face, slate, [.55, .83, .02], .24, .25, .13, .03, -.1);
  const crown: Point = [0, 1.52, .04];
  arc(face, stone, crown, .13, .68, .19, .22, .86, 3.15, 8);
  arc(face, bronze, crown, .13, .58, .036, .24, .98, 3.14, 8);
  arc(face, cut, crown, .13, .67, .225, .26, 1.42, 1.82, 2);
  arc(face, glass, crown, .13, .68, .08, .28, 1.53, 1.71, 1);
  ivy(face, [.39, 2.14, -.09], .26, 6);
  ivy(face, [-.8, 1.59, -.24], .26, 3);
  ivy(face, [.49, 1, -.22], .29, 3);
}

function feather(face: Face): void {
  block(face, cut, [0, .19, 0], .6, .43, .17);
  block(face, slate, [-.18, .35, 0], .36, .33, .23);
  block(face, bronze, [-.17, .54, 0], .37, .34, .09);
  block(face, stone, [-.17, .61, 0], .32, .27, 1.33, .48, -.14);
  // 羽脊与石柱连成一体。向背面伸出的羽根在斜视下也有可读的台阶轮廓。
  for (const sign of [-1, 1]) {
    const facet: Face = sign > 0 ? face : (ink, ...points) => face(ink, ...points.reverse());
    for (let i = 0; i < 3; i++) {
      const x = -.16 + .13 * i, y = .79 + .36 * i, w = (.53 - .084 * i) * sign;
      const base: Point = [x, y, -.29], crest: Point = [x + .27 * sign, y + .3, -.39];
      const tip: Point = [x + w + .14, y + .53, .09];
      const foot: Point = [x + .25 * sign, y + .05, .066];
      const barb: Point = [x + .1, y + .24, -.28];
      facet(cut, base, barb, crest);
      facet(stone, barb, tip, crest);
      facet(bronze, base, crest, foot);
      facet(slate, crest, tip, foot);
      facet(stone, foot, tip, barb);
      facet(slate, base, foot, barb);
    }
  }
  block(face, bronze, [-.145, .68, -.27], .05, .05, 1.16, .42);
  block(face, glass, [.246, 1.74, -.277], .085, .075, .11, .034);
  ivy(face, [.16, 1.99, -.13], .29, 5);
  ivy(face, [-.4, .61, -.26], .29, 2);
}

function basin(face: Face): void {
  block(face, stone, [0, .2, 0], .36, .34, .35);
  block(face, patina, [0, .41, 0], .43, .42, .14);
  // 外檐的花瓣下压到铜座上，崩掉的一角露出锈铜和内层轮齿。
  const polar = (a: number, r: number, h: number): Point => [r * Math.cos(a), h, r * Math.sin(a)];
  function section(i: number): Point[] {
    const a = Math.PI * i / 8, notch = i === 13 ? .29 : i === 12 ? .13 : 0;
    const p = (r: number, h: number): Point => polar(a, r, h);
    const lip = .96 + (i % 2 ? .048 : -.017) - notch * .64;
    return [p(.41, .48), p(.7, .71 - .28 * notch), p(.71, .78 - .28 * notch),
      p(lip, .87 - notch), p(lip, .97 - notch), p(.8 - notch * .45, 1.02 - notch),
      p(.73 - notch * .5, .97 - notch), p(.54 - notch * .3, .79 - notch * .47), p(.43, .76)];
  }
  const materials = [slate, bronze, patina, bronze, stone, bronze, patina, slate];
  const floor: Point[] = [];
  let p = section(0);
  for (let i = 1; i <= 16; i++) {
    const q = section(i);
    for (let j = 0; j < materials.length; j++) {
      const ink = j === 5 && i % 3 === 1 ? gold : materials[j];
      face(ink, p[j], p[j + 1], q[j + 1], q[j]);
    }
    const a = (i - .5) * Math.PI / 8;
    if (i < 12 || i > 14) {
      // 内斗刻度从外层嵌进凹面，长短相间。
      face(i % 2 ? bronze : gold, polar(a + .046, .72, .969), polar(a - .046, .72, .969),
        polar(a, i % 2 ? .56 : .46, i % 2 ? .84 : .8));
    }
    floor.push(p[8]);
    p = q;
  }
  face(slate, ...floor.reverse());
  // 残存的黄道弧在顶部断开，中心晷针斜指缺口，避免长弧读作提手。
  const hub: Point = [0, .85, .12];
  arc(face, patina, hub, .47, .83, .09, .075, 1.56, 3.23, 7);
  arc(face, bronze, hub, .47, .87, .033, .092, 1.56, 3.21, 7);
  arc(face, bronze, hub, .47, .82, .074, .075, -.14, .55, 3);
  const tip: Point = [.3, 1.52, .12], front: Point = [0, .73, -.22];
  const left: Point = [-.2, .73, .08], right: Point = [.21, .73, .1];
  face(bronze, front, left, tip);
  face(patina, front, tip, right);
  face(slate, left, right, tip);
  ivy(face, [-.71, .99, -.42], .33, 4);
  ivy(face, [.7, .94, .42], .31, 2);
}

const shapes = [sundial, gate, feather, basin];

/** 与林木合批。石质和锈层使用静态 14 号地衣纹理，金边保留直射高光。 */
export function addRuin(batch: ForestBatch, foot: Point, variant: number, yaw: number, scale: number): void {
  const co = Math.cos(yaw), si = Math.sin(yaw);
  const lx = -.56 * co - .36 * si, lz = -.56 * si + .36 * co;
  const face: Face = (ink, ...points) => {
    const [dark, pale] = ink;
    const [a, b, c] = points;
    const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
    const x = c[0] - a[0], y = c[1] - a[1], z = c[2] - a[2];
    const nx = v * z - w * y, ny = w * x - u * z, nz = u * y - v * x;
    const light = (nx * lx + ny * .78 + nz * lz) / Math.hypot(nx, ny, nz);
    const t = Math.min(1, Math.max(0, .42 + .62 * light));
    const channel = (shift: number) => Math.round(((dark >> shift) & 255) * (1 - t) + ((pale >> shift) & 255) * t);
    const color = channel(16) << 16 | channel(8) << 8 | channel(0);
    const weathered = ink !== gold && ink !== glass && ink !== leaf;
    const horizontal = Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz));
    const alongZ = !horizontal && Math.abs(nx) > Math.abs(nz);
    let start = 0;
    for (let i = 0; i < points.length; i++) {
      const [px, py, pz] = points[i];
      const n = batch.vertex(foot[0] + scale * (px * co + pz * si), foot[1] + scale * py,
        foot[2] + scale * (pz * co - px * si), color, .48 + .52 * Math.min(1, Math.max(0, py)));
      batch.uvs[n * 2] = weathered ? .625 + .085 * (alongZ ? pz : px) : .095;
      if (weathered) batch.uvs[n * 2 + 1] = .875 - .08 * (horizontal ? pz : py - 1.1);
      if (i === 0) start = n;
      if (i > 1) batch.indices.push(start, n - 1, n);
    }
  };
  block(face, slate, [0, -.23, 0], .42, .35, .46);
  // 湿暗的苔边贴进岩面，叶尖向石脚外探。
  ivy(face, [.27, .19, -.33], .26, 1);
  ivy(face, [-.32, .2, .24], .29, 1);
  shapes[variant](face);
}
