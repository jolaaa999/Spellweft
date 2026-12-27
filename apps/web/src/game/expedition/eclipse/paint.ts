import { Shape, type InkBatch } from "../../../vfx/weave/InkBatch";
import type { ExpeditionPoint as Point } from "../types";
import { offset, onSeal, SEAL_RADIUS, type Bar, type Fan, type Part } from "./patterns";
import type { Pulse } from "./state";

export interface Paint {
  ink: InkBatch;
  pulse: Pulse;
  player: Point;
  /** 预警或余波在本阶段的进度。 */
  t: number;
  rich: boolean;
  motion: boolean;
}

const PI = Math.PI, FULL = 2 * PI;
const GROUND = .145;
const SOOT = 0x260b22, RED = 0xff3629, WARM = 0xff9454, LIT = 0xffd99a, MINT = 0x4dffcb;

/** 用平铺的 Thread 描出直边，宽度不会随上、下方位而改变。 */
function stroke(ink: InkBatch, a: Point, b: Point, w: number, tint: number, alpha: number) {
  const x = b.x - a.x, z = b.z - a.z;
  ink.stamp(Shape.Thread, a.x + x * .5, GROUND, a.z + z * .5, Math.hypot(x, z) * .5, w,
    Math.atan2(z, x), tint, alpha, true);
}

function edge(p: Paint, a: Point, b: Point) {
  stroke(p.ink, a, b, .197, SOOT, .98);
  stroke(p.ink, a, b, .102, RED, .94);
  const tip = { x: a.x + (b.x - a.x) * p.t, z: a.z + (b.z - a.z) * p.t };
  stroke(p.ink, a, tip, .049, WARM, .89);
}

/** 第一帧就是完整的判定边。金色刻度沿着朱边闭合，不移动内外径或扇区端点。 */
function rim(p: Paint, part: Fan, radius: number) {
  const start = part.angle - part.sweep / 2;
  const count = Math.ceil(part.sweep * (p.rich ? 3.7 + .95 * radius : 2.6 + .78 * radius));
  const { ink } = p;
  for (const dark of [true, false]) {
    let x = part.x + Math.cos(start) * radius, z = part.z + Math.sin(start) * radius;
    let joint = -1;
    const w = dark ? .157 : .081;
    for (let i = 1; i <= count; i++) {
      const a = start + part.sweep * i / count;
      const u = part.x + Math.cos(a) * radius, v = part.z + Math.sin(a) * radius;
      const tint = dark ? SOOT : i <= p.t * count ? WARM : RED;
      const next = ink.quads;
      ink.line(x, GROUND, z, u, GROUND, v, w, w, tint, .94, tint, .94, joint);
      joint = next;
      x = u;
      z = v;
    }
  }
}

function timber(p: Paint, part: Bar) {
  const { ink, rich, pulse } = p;
  const mine = pulse.biome === "mine", ice = pulse.biome === "ice";
  const n = Math.ceil(part.length * (rich ? 2.1 : 1.1));
  const at = (along: number, across: number) => offset(part, part.angle, along, across * part.width);
  const end = 2 * p.t * part.length - part.length;
  stroke(ink, at(-part.length, 0), at(end, 0), .069, LIT, .64);
  for (let i = 0; i < n; ++i) {
    const x = (2 * (i + .5) / n - 1) * part.length;
    const tint = x <= end ? LIT : WARM;
    const point = at(x, 0);
    if (mine) {
      // 锤面留着矿车枕木与两排铆钉，短方格和长轨共用同一块部件。
      stroke(ink, at(x, -.92), at(x, .92), .078, tint, .68);
      for (const sign of [-1, 1]) {
        const stud = at(x, sign * .62);
        ink.stamp(Shape.Crystal, stud.x, GROUND, stud.z, .117, .117, part.angle + PI / 4, WARM, .81, true);
      }
    } else if (ice) {
      // 每一道冰裂有两侧镜像的霜枝，朝离开交点的方向开叉。
      const step = Math.sign(x || 1) * .29;
      for (const sign of [-1, 1]) {
        stroke(ink, point, at(x + step, sign * .86), .06, tint, .68);
        if (rich) stroke(ink, at(x + step * .51, sign * .45), at(x + step * .43, sign * .73), .04, LIT, .62);
      }
      ink.stamp(Shape.Crystal, point.x, GROUND, point.z, .19, .051, part.angle, LIT, .71, true);
    } else {
      // 交错的短刺由两笔围成，叶柄留在根内。
      const side = i % 2 ? 1 : -1;
      const tip = at(x + .28, side * .84);
      stroke(ink, at(x - .22, 0), tip, .094, tint, .76);
      stroke(ink, at(x + .13, 0), tip, .049, WARM, .75);
      ink.stamp(Shape.Petal, point.x, GROUND, point.z, .27, .086, part.angle - side * .49, tint, .77, true);
    }
  }
}

export function drawBar(p: Paint, part: Bar) {
  const { x, z, angle, length, width } = part;
  const a = offset(part, angle, -length, -width), b = offset(part, angle, length, -width);
  const c = offset(part, angle, length, width), d = offset(part, angle, -length, width);
  p.ink.stamp(Shape.Thread, x, GROUND, z, length, width, angle, 0xdf2541, .27 + .14 * p.t, true);
  timber(p, part);
  edge(p, a, b);
  edge(p, b, c);
  edge(p, c, d);
  edge(p, d, a);
}

function mushroom(p: Paint, part: Fan) {
  const { ink, rich } = p;
  const count = rich ? 11 : 7;
  const r = part.outer;
  ink.stamp(Shape.Glow, part.x, GROUND, part.z, r, r, 0, RED, .33, true);
  for (let i = 0; i < count; ++i) {
    const angle = part.angle + i * FULL / count;
    const tip = offset(part, angle, r * .91, 0);
    stroke(ink, offset(part, angle, .29, 0), tip, .08, RED, .51);
    if (i % 2) {
      const spore = offset(part, angle, r * (.53 + .18 * (i % 3)), 0);
      ink.stamp(Shape.Pearl, spore.x, GROUND, spore.z, .127, .113, angle, WARM, .76, true);
    }
  }
  const bud = .23 + p.t * .24;
  ink.stamp(Shape.Crescent, part.x, GROUND, part.z, bud, bud, part.angle, LIT, .86, true);
}

function chimes(p: Paint, part: Fan) {
  const count = p.rich ? 24 : 12;
  for (let i = 0; i < count; ++i) {
    const a = part.angle + FULL * i / count;
    const inner = offset(part, a, part.inner + .12, 0);
    const outer = offset(part, a, part.outer - .13, 0);
    const long = i % (count / 6) === 0;
    stroke(p.ink, inner, outer, long ? .122 : .06, long ? WARM : RED, .62);
    if (long) {
      const clapper = offset(part, a, (part.inner + part.outer) * .5, 0);
      p.ink.stamp(Shape.Crystal, clapper.x, GROUND, clapper.z, .243, .121, a, LIT, .83, true);
    }
  }
}

function surge(p: Paint, part: Fan) {
  const count = Math.ceil(part.sweep * (p.rich ? 3.8 : 2.6));
  const r = part.outer;
  for (let i = 0; i < count; ++i) {
    const a = part.angle + part.sweep * ((i + .5) / count - .5);
    const tide = .72 + .09 * Math.sin(i * 2.6 + (p.motion ? p.t * 4 : 0));
    const curl = offset(part, a, r * tide, 0);
    stroke(p.ink, offset(part, a, .27, 0), offset(part, a, r * .96, 0), .16, RED, .39);
    p.ink.stamp(Shape.Kite, curl.x, GROUND, curl.z, .2, .25, a + PI, WARM, .81, true);
  }
}

export function drawFan(p: Paint, part: Fan) {
  if (p.pulse.biome === "fungal") mushroom(p, part);
  else if (p.pulse.biome === "ruins") chimes(p, part);
  else surge(p, part);
  rim(p, part, part.outer);
  if (part.inner > 0) rim(p, part, part.inner);
  if (part.sweep < FULL) {
    for (const sign of [-1, 1]) {
      const angle = part.angle + sign * part.sweep / 2;
      edge(p, offset(part, angle, part.inner, 0), offset(part, angle, part.outer, 0));
    }
  }
}

/** 四个朝内的箭头与青印是首段独有的反制标记。守住时箭头合到圈内。 */
export function drawSeal(p: Paint, at: Point) {
  const { ink } = p;
  const held = onSeal(p.player, at);
  const r = SEAL_RADIUS;
  ink.stamp(Shape.Circle, at.x, GROUND, at.z, r, r, 0, MINT, 1, true);
  // Fuse 的计时环心线在半径的 .83 处，与真实青印边缘对齐。
  ink.stamp(Shape.Fuse, at.x, GROUND, at.z, r / .83, r / .83, 0, MINT, .84, true, p.t);
  if (p.rich) ink.stamp(Shape.Glow, at.x, GROUND, at.z, r, r, 0, MINT, held ? .47 : .23, true);
  for (let i = 0; i < 4; ++i) {
    const a = i * PI / 2;
    const tip = offset(at, a, held ? .25 : .41, 0);
    for (const sign of [-1, 1]) {
      const tail = offset(at, a, held ? .49 : .62, sign * .22);
      stroke(ink, tail, tip, .135, SOOT, .85);
      stroke(ink, tail, tip, .069, held ? LIT : MINT, .95);
    }
  }
}

const flakes = {
  forest: Shape.Petal, mine: Shape.Crystal, fungal: Shape.Pearl,
  ice: Shape.Crystal, ruins: Shape.Crystal, abyss: Shape.Kite,
};

/** 余波沿实际分枝和环带散开，不在远离命中点的旧脚印上另造一次爆炸。 */
export function aftermath(p: Paint, seal: Point, parts: readonly Part[]) {
  const { ink, pulse, rich, motion, t } = p;
  const clear = pulse.phase === "broken";
  const color = clear ? MINT : pulse.phase === "hit" ? RED : pulse.phase === "blocked" ? LIT : WARM;
  const drift = motion ? t * (2 - t) : .26;
  const flake = (from: Point, angle: number) => {
    const to = offset(from, angle, .17 + drift * .29, .07);
    stroke(ink, from, to, .081, color, .76 * (1 - t));
    if (rich) ink.stamp(clear ? Shape.Crystal : flakes[pulse.biome], to.x, GROUND, to.z,
      .146, .079, angle, color, .87 * (1 - t), true);
  };
  if (clear) {
    for (let i = 0; i < 8; ++i) flake(offset(seal, i * PI / 4, SEAL_RADIUS, 0), i * PI / 4);
    return;
  }
  for (const part of parts) {
    const n = (rich ? 6 : 3) * (pulse.biome === "ruins" ? 2 : 1);
    for (let i = 0; i < n; ++i) {
      const u = (i + .5) / n - .5;
      if (part.kind === "bar") {
        flake(offset(part, part.angle, u * 2 * part.length, 0), part.angle + (i % 2 ? PI / 2 : -PI / 2));
      } else {
        const angle = part.angle + u * part.sweep;
        flake(offset(part, angle, (part.inner + part.outer) * .5, 0), angle);
      }
    }
  }
}
