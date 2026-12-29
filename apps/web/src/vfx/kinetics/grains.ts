import { Shape, type InkBatch } from "../weave/InkBatch";
import type { Signature } from "../weave/SpellInk";

type Mark = Signature["shape"];

/** 运动和着色共用材质参数。正值 gravity 下坠，负值对应上升的热流。 */
export interface GrainProfile {
  readonly shape: Shape;
  readonly hot: number;
  readonly cold: number;
  /** 离开灼白阶段时先显出材质本色，再冷却到暗色。 */
  readonly middle?: number;
  readonly gravity: number;
  readonly drag: number;
  readonly curl: number;
  readonly rebound: number;
  readonly size: number;
  readonly lifetime: number;
}

export const cinder: GrainProfile = {
  shape: Shape.Speck, hot: 0xfff6b2, middle: 0xff9e17, cold: 0xef3614,
  gravity: -2.2, drag: 3.5, curl: 1.3, rebound: .15, size: .047, lifetime: .71,
};
export const frost: GrainProfile = {
  shape: Shape.Splinter, hot: 0xe0ffff, middle: 0x59e9ff, cold: 0x397ae9,
  gravity: 16, drag: 1.1, curl: .15, rebound: .43, size: .072, lifetime: .79,
};
export const ion: GrainProfile = {
  shape: Shape.Splinter, hot: 0xfff9b9, middle: 0xce9dff, cold: 0x804cfe,
  gravity: 2, drag: 2.1, curl: .45, rebound: .29, size: .077, lifetime: .34,
};
export const venom: GrainProfile = {
  shape: Shape.Splinter, hot: 0xe9ff78, middle: 0x82ee32, cold: 0x21a762,
  gravity: 15, drag: 1.3, curl: .5, rebound: 0, size: .052, lifetime: .82,
};
export const vapor: GrainProfile = {
  shape: Shape.Speck, hot: 0xb7f469, middle: 0x69de89, cold: 0x38ab99,
  gravity: -2.6, drag: 3.3, curl: 1, rebound: 0, size: .052, lifetime: .36,
};
export const glint: GrainProfile = {
  shape: Shape.Speck, hot: 0xffe0ff, middle: 0xee79ff, cold: 0x7750fd,
  gravity: .6, drag: 1.95, curl: 3.9, rebound: .15, size: .055, lifetime: .57,
};
export const stone: GrainProfile = {
  shape: Shape.Crystal, hot: 0xf1c994, cold: 0x624b46,
  gravity: 22, drag: 1.3, curl: .12, rebound: .39, size: .087, lifetime: .79,
};
export const shale: GrainProfile = {
  shape: Shape.Crystal, hot: 0xb9c1cc, cold: 0x4d4c65,
  gravity: 19, drag: .84, curl: .1, rebound: .34, size: .066, lifetime: .75,
};
export const silt: GrainProfile = {
  shape: Shape.Mist, hot: 0xd3b590, cold: 0x806758,
  gravity: -.38, drag: 4, curl: .41, rebound: 0, size: .21, lifetime: .53,
};
export const veil: GrainProfile = {
  shape: Shape.Pearl, hot: 0x89a1bb, cold: 0x666ca8,
  gravity: 0, drag: 3, curl: 0, rebound: 0, size: .04, lifetime: .15,
};

// 甩出的亮屑各有自己的重量。短焰和电弧先熄灭，余烬、碎冰和灵尘仍独立运动。
export const flare: GrainProfile = {
  shape: Shape.Splinter, hot: 0xffdd64, middle: 0xff7b12, cold: 0xe6331e,
  gravity: -3.9, drag: 4.2, curl: 1.17, rebound: .08, size: .096, lifetime: .42,
};
export const coal: GrainProfile = {
  shape: Shape.Speck, hot: 0xffdb60, middle: 0xff8a14, cold: 0xd73917,
  gravity: -3.45, drag: 2.74, curl: 2.84, rebound: .14, size: .081, lifetime: .9,
};
export const rime: GrainProfile = {
  shape: Shape.Speck, hot: 0xb9fbff, middle: 0x4fb0fb, cold: 0x456ed9,
  gravity: -.84, drag: 4.4, curl: 1.7, rebound: 0, size: .043, lifetime: .45,
};
export const flake: GrainProfile = {
  shape: Shape.Speck, hot: 0xa0fcff, middle: 0x4deaff, cold: 0x448efa,
  gravity: 3.4, drag: 2.5, curl: 2.74, rebound: .12, size: .16, lifetime: .61,
};
export const arc: GrainProfile = {
  shape: Shape.Splinter, hot: 0xf9eaff, middle: 0xb086ff, cold: 0x7041fa,
  gravity: 1.22, drag: 3.5, curl: .82, rebound: .35, size: .159, lifetime: .25,
};
export const charge: GrainProfile = {
  shape: Shape.Speck, hot: 0xfff578, middle: 0xffc038, cold: 0xd068ff,
  gravity: 5.1, drag: 2.85, curl: 2.27, rebound: .46, size: .09, lifetime: .49,
};
export const leaf: GrainProfile = {
  shape: Shape.Speck, hot: 0xe3fc66, middle: 0x86ef4c, cold: 0x2eab77,
  gravity: 3.45, drag: 2.1, curl: 3.82, rebound: .11, size: .093, lifetime: .78,
};
export const pollen: GrainProfile = {
  shape: Shape.Speck, hot: 0xc9ffe5, middle: 0x56ef9d, cold: 0x18bdb1,
  gravity: -1.73, drag: 2.8, curl: 3.45, rebound: 0, size: .092, lifetime: .76,
};
export const aster: GrainProfile = {
  shape: Shape.Speck, hot: 0xfed5fc, middle: 0xe976ff, cold: 0x7644fd,
  gravity: -.95, drag: 2.65, curl: 5.32, rebound: .18, size: .132, lifetime: .7,
};
export const moon: GrainProfile = {
  shape: Shape.Splinter, hot: 0xe8c9ff, middle: 0xb088ff, cold: 0x545fee,
  gravity: .87, drag: 2.8, curl: 4.45, rebound: .22, size: .103, lifetime: .49,
};

// 星火偏重，先卷向外侧再坠落。雷弧留下的带电碎屑受短促侧向脉冲，较早熄灭。
export const amber: GrainProfile = {
  shape: Shape.Splinter, hot: 0xfffac0, middle: 0xffb61a, cold: 0xf2491b,
  gravity: 10.3, drag: 2.79, curl: 2.61, rebound: .31, size: .094, lifetime: .56,
};
const sun: GrainProfile = {
  shape: Shape.Speck, hot: 0xfff8ce, middle: 0xffcf1e, cold: 0xff8316,
  gravity: 1.63, drag: 3.54, curl: 2.16, rebound: .22, size: .162, lifetime: .43,
};
export const fork: GrainProfile = {
  shape: Shape.Splinter, hot: 0xb9fcff, middle: 0x62cfff, cold: 0x7545f8,
  gravity: .82, drag: 2.91, curl: 1.3, rebound: .31, size: .173, lifetime: .31,
};
const volt: GrainProfile = {
  shape: Shape.Speck, hot: 0xceeeff, middle: 0x87aeff, cold: 0xb756ff,
  gravity: 2.18, drag: 2.35, curl: .56, rebound: .29, size: .091, lifetime: .39,
};

export function electric(p: GrainProfile) {
  return p === ion || p === arc || p === fork || p === volt;
}

/** 用固定配比保证同一发弹留下轻重两类材质。低档先取轮廓清楚的固态亮片。 */
export function wakeProfile(element: string, n: number, lite: boolean, mark?: Mark): GrainProfile {
  if (mark === Shape.Sunburst) return n%3 === 0 ? sun : amber;
  if (mark === Shape.Thunderhead) return n%3 === 0 ? fork : volt;
  switch (element) {
    case "fire": return n % 3 === 0 ? flare : n % 4 === 1 ? cinder : coal;
    case "ice": return n % 4 === 0 ? flake : !lite && n % 4 === 2 ? rime : frost;
    case "lightning": return n % 4 === 0 ? arc : n % 2 === 1 ? charge : ion;
    case "poison": return n % 5 === 0 ? venom : n % 2 === 0 ? pollen : leaf;
    case "nature": case "mend": return n % 2 === 0 ? leaf : pollen;
    default: return n % 4 === 0 ? moon : n % 2 === 1 ? aster : glint;
  }
}

/** 击破时向外飞的锐片和随后仍在飘浮的低速粒子分层选色。 */
export function fallProfile(element: string, n: number, fast: boolean, mark?: Mark): GrainProfile {
  if (mark === Shape.Sunburst) return fast ? amber : sun;
  if (mark === Shape.Thunderhead) return fast ? fork : volt;
  switch (element) {
    case "fire": return fast ? (n % 3 === 0 ? amber : flare) : n % 2 ? coal : cinder;
    case "ice": return fast || n % 2 === 0 ? frost : flake;
    case "lightning": return fast ? (n % 3 === 0 ? arc : volt) : n % 2 ? charge : ion;
    case "poison": return fast ? (n % 3 === 0 ? venom : leaf) : pollen;
    case "nature": case "mend": return fast ? leaf : pollen;
    default: return fast ? (n % 2 ? moon : glint) : aster;
  }
}

export function profileFor(element?: string | null, mark?: Mark): GrainProfile {
  if (mark === Shape.Sunburst) return amber;
  if (mark === Shape.Thunderhead) return fork;
  switch (element) {
    case "fire": return cinder;
    case "ice": return frost;
    case "lightning": return ion;
    case "poison": return venom;
    case "nature": case "mend": return pollen;
    default: return glint;
  }
}

/** 从首次点亮过渡到余烬、阴影或表面反光。 */
function temper(a: number, b: number, t: number): number {
  const s = 1 - t;
  const red = (a >>> 16) * s + (b >>> 16) * t;
  const green = ((a >>> 8) & 255) * s + ((b >>> 8) & 255) * t;
  return (red << 16) | (green << 8) | ((a & 255) * s + (b & 255) * t);
}

/** 一个实例只保存一粒的运动状态。池内交换引用，清场和重开不重新分配。 */
export class Grain {
  /** -1 是新击杀首片，随后按直击、击杀和飞行排序，复用时重置。 */
  order = 0;
  /** 主碎片所属的击破批次，与可能因池压紧而变化的索引无关。 */
  wave = 0;
  /** 满载后仅在旧槽之间临时链接，复用固定粒子池。 */
  nextVictim?: Grain;
  wakeId = 0;
  profile = cinder;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  age = 0;
  life = 0;
  size = 0;
  angle = 0;
  spin = 0;
  bounce = 0;

  /** 一颗一片。仅快速飞行且余量足够时，额外保留一枚与主体分离的暗屑。 */
  draw(b: InkBatch, clarity: number, trail: boolean): void {
    const { profile: p, x, y, z, vx, vy, vz, age, life, size, angle } = this;
    const t = age / life;
    const fade = Math.min(1, (1 - t) * 2.9);
    if (p.middle === undefined) {
      // 地形碎石、土尘和未加载边界的回光仍采用原来的几何和明暗。
      const alpha = clarity * fade * (p === silt ? .6 : p === veil ? .31 : .95);
      if (alpha < .008) return;
      const radius = size * (p === silt ? 1 + t : 1 - .37 * t);
      b.stamp(p.shape, x, y, z, radius * (p === silt ? 1.26 : 1.31),
        radius * (p.shape === Shape.Crystal ? .58 : 1), angle,
        temper(p.hot, p.cold, t * (2 - t)), alpha);
      return;
    }

    const frostChip = p === frost;
    const charged = electric(p);
    const flame = p === cinder || p === flare || p === coal || p === amber || p === sun;
    const mist = p === vapor || p === rime;
    // 按年龄分色，尾流出生时已离开弹芯，提前进入有色阶段。
    // 不采样墙钟或随机数，暂停时旧粒子的形状与颜色固定。
    const wake = this.order === 2;
    const cool = Math.min(1, t * (flame ? 1.21 : charged ? 1.08 : 1) + (wake ? .13 : 0));
    const color = cool < .29
      ? temper(p.hot, p.middle, cool / .29)
      : temper(p.middle, p.cold, (cool - .29) / .71);
    const core = this.order < 0 && !b.reduced ? Math.max(0, 1 - age / .14) : 0;
    const flicker = b.reduced ? 1 : charged ? .91 + .09 * Math.cos(67 * age + angle)
      : flame ? .93 + .07 * Math.cos(25 * age + angle) : 1;
    const alpha = (clarity + (1 - clarity) * core) * fade * flicker * (mist ? .61 : .99);
    if (alpha < .008) return;

    // 半径以世界单位表示。压缩不同旧材质的尺寸差，常规视角下大多为数个像素。
    const width = Math.min(.069, .019 + size * .39) * (wake ? .85 : 1) *
      (1 - .38 * t) * (1 + .17 * core) * (1 + .028 * (b.stage ?? 0));
    const projected = vy * b.upY + vz * b.upZ;
    const speed = Math.sqrt(vx * vx + projected * projected);
    const streak = speed > (charged ? 1.55 : 2.35) && !this.bounce;
    const shard = frostChip || (streak && (p.shape === Shape.Splinter || core > 0));

    // 只有高速部分在移动方向的后方带一粒火星。反弹或碰壁后立即切断残影，避免穿墙。
    if (trail && !b.reduced && !mist && streak && age >= .012 && t < .65 && b.quads + 1 < b.capacity) {
      const lag = Math.min(age, charged ? .036 : .052, .54 / speed);
      const radius = width * .72;
      b.stamp(Shape.Speck, x - vx * lag, Math.max(.078, y - vy * lag), z - vz * lag,
        radius, radius, 0, temper(color, p.cold, .64), alpha * .74, false, t);
    }

    if (shard) {
      // 冰晶翻转时变薄，反弹后保留旋转。其余火星沿投影速度拉成短碎丝。
      const tilt = Math.atan2(projected, vx);
      const rotation = frostChip && !b.reduced ? (this.bounce ? angle : tilt + .26 * Math.sin(angle)) : tilt;
      const facet = frostChip && !b.reduced ? .69 + .31 * Math.abs(Math.cos(angle)) : 1;
      const length = width * (frostChip ? 1.95 : 1.25) +
        Math.min(.24, speed * (charged ? .018 : .013)) * (b.reduced ? .6 : 1);
      b.stamp(Shape.Splinter, x, y, z, length, width * facet, rotation, color, alpha, false, t);
    } else {
      b.stamp(Shape.Speck, x, y, z, width, width, 0, color, alpha, false, t);
    }
  }
}
