import { Shape, type InkBatch } from "../weave/InkBatch";
import type { Signature } from "../weave/SpellInk";

type Mark = Signature["shape"];

/** 运动和着色共用材质参数。正值 gravity 下坠，负值对应上升的热流。 */
export interface GrainProfile {
  readonly shape: Shape;
  readonly hot: number;
  readonly cold: number;
  readonly gravity: number;
  readonly drag: number;
  readonly curl: number;
  readonly rebound: number;
  readonly size: number;
  readonly lifetime: number;
}

export const cinder: GrainProfile = {
  shape: Shape.Pearl, hot: 0xffed8a, cold: 0xee3914,
  gravity: -2.2, drag: 3.5, curl: 1.3, rebound: .15, size: .047, lifetime: .71,
};
export const frost: GrainProfile = {
  shape: Shape.Crystal, hot: 0xc5ffff, cold: 0x3686ea,
  gravity: 16, drag: 1.1, curl: .15, rebound: .43, size: .072, lifetime: .79,
};
export const ion: GrainProfile = {
  shape: Shape.Star, hot: 0xfff9b9, cold: 0x965fff,
  gravity: 2, drag: 2.1, curl: .45, rebound: .29, size: .077, lifetime: .34,
};
export const venom: GrainProfile = {
  shape: Shape.Drop, hot: 0xe1fb5c, cold: 0x2da353,
  gravity: 15, drag: 1.3, curl: .5, rebound: 0, size: .052, lifetime: .82,
};
export const vapor: GrainProfile = {
  shape: Shape.Mist, hot: 0x95dc5b, cold: 0x3ea08e,
  gravity: -2.6, drag: 3.3, curl: 1, rebound: 0, size: .16, lifetime: .36,
};
export const glint: GrainProfile = {
  shape: Shape.Crystal, hot: 0xffccff, cold: 0x734cef,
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
  shape: Shape.Flame, hot: 0xffb231, cold: 0xe23826,
  gravity: -3.9, drag: 4.2, curl: 1.17, rebound: .08, size: .096, lifetime: .42,
};
export const coal: GrainProfile = {
  shape: Shape.Crystal, hot: 0xffd456, cold: 0xf05116,
  gravity: -3.45, drag: 2.74, curl: 2.84, rebound: .14, size: .081, lifetime: .9,
};
export const rime: GrainProfile = {
  shape: Shape.Mist, hot: 0x88dcff, cold: 0x3775e7,
  gravity: -.84, drag: 4.4, curl: 1.7, rebound: 0, size: .27, lifetime: .45,
};
export const flake: GrainProfile = {
  shape: Shape.Snow, hot: 0x64f9ff, cold: 0x5090fa,
  gravity: 3.4, drag: 2.5, curl: 2.74, rebound: .12, size: .16, lifetime: .61,
};
export const arc: GrainProfile = {
  shape: Shape.Bolt, hot: 0xe9bcff, cold: 0x7544fd,
  gravity: 1.22, drag: 3.5, curl: .82, rebound: .35, size: .159, lifetime: .25,
};
export const charge: GrainProfile = {
  shape: Shape.Crystal, hot: 0xffe15e, cold: 0xe97dff,
  gravity: 5.1, drag: 2.85, curl: 2.27, rebound: .46, size: .09, lifetime: .49,
};
export const leaf: GrainProfile = {
  shape: Shape.Petal, hot: 0xd4fa49, cold: 0x23b673,
  gravity: 3.45, drag: 2.1, curl: 3.82, rebound: .11, size: .093, lifetime: .78,
};
export const pollen: GrainProfile = {
  shape: Shape.Pearl, hot: 0x8efe9a, cold: 0x18bdb1,
  gravity: -1.73, drag: 2.8, curl: 3.45, rebound: 0, size: .092, lifetime: .76,
};
export const aster: GrainProfile = {
  shape: Shape.Star, hot: 0xff9cfc, cold: 0x7a4af6,
  gravity: -.95, drag: 2.65, curl: 5.32, rebound: .18, size: .132, lifetime: .7,
};
export const moon: GrainProfile = {
  shape: Shape.Crescent, hot: 0xbd99ff, cold: 0x5364ef,
  gravity: .87, drag: 2.8, curl: 4.45, rebound: .22, size: .103, lifetime: .49,
};

// 星火偏重，先卷向外侧再坠落。雷弧留下的带电碎屑受短促侧向脉冲，较早熄灭。
export const amber: GrainProfile = {
  shape: Shape.Crystal, hot: 0xffec8f, cold: 0xf24e38,
  gravity: 10.3, drag: 2.79, curl: 2.61, rebound: .31, size: .094, lifetime: .56,
};
const sun: GrainProfile = {
  shape: Shape.Star, hot: 0xfffbc5, cold: 0xffaf18,
  gravity: 1.63, drag: 3.54, curl: 2.16, rebound: .22, size: .162, lifetime: .43,
};
export const fork: GrainProfile = {
  shape: Shape.Fork, hot: 0x8df6ff, cold: 0x7d44ef,
  gravity: .82, drag: 2.91, curl: 1.3, rebound: .31, size: .173, lifetime: .31,
};
const volt: GrainProfile = {
  shape: Shape.Crystal, hot: 0xbcdcff, cold: 0xb358fe,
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

  /** 每颗一片主体。仅余量足够时追加窄尾或柔光，两者互斥。 */
  draw(b: InkBatch, clarity: number, trail: boolean): void {
    const { profile: p, x, y, z, vx, vy, vz, age, life, size, angle } = this;
    const t = age / life;
    const mist = p === vapor || p === silt || p === rime;
    const charged = electric(p);
    const fire = p === flare || p === cinder || p === coal;
    const star = p === aster || p === ion || p === sun;
    const shard = p.shape === Shape.Crystal;
    const flicker = b.reduced ? 1 : charged ? .79 + .21 * Math.cos(age * 91 + angle)
      : fire || star || p === pollen ? .87 + .13 * Math.cos(age * 23 + angle) : 1;
    const fade = Math.min(1, (1 - t) * 2.9);
    // 死亡首片只在最初几十毫秒穿透亮度衰减，禁止随本帧死亡数量叠加。
    const core = this.order < 0 && !b.reduced ? Math.max(0, 1 - age / .14) : 0;
    const alpha = (clarity + (1 - clarity) * core) * flicker * fade
      * (p === rime ? .51 : mist ? .6 : p === veil ? .31 : .95);
    if (alpha < .008) return;
    const color = temper(p.hot, p.cold, fire || p === charge ? t * (1.48 - .48 * t) : t * (2 - t));
    const scale = p === ion ? 2.18 : p === cinder || p === glint ? 1.54 : p === frost || p === venom ? 1.29 : 1;
    // 只放大有色实粒。雾、地形碎石、未加载边界反馈沿用原尺寸。
    // clarity 同时含当前粒子密度和离开尾流的衰减，满屏时先收回细屑。
    const magic = !mist && p !== stone && p !== shale && p !== veil;
    const spread = magic ? 1 + (.31 + .073 * (b.stage ?? 0)) * clarity : 1;
    // 碎冰翻面有厚薄变化，撞地后逆向翻转。强亮片拉长但不增大片数或光晕。
    const facet = p === frost && !b.reduced ? .54 + .46 * Math.abs(Math.cos(angle)) : 1;
    const radius = size * scale * spread * (mist ? 1 + t : 1 - .37 * t);
    const projected = vy * b.upY + vz * b.upZ;
    const speed = Math.sqrt(vx * vx + projected * projected);
    const hot = fire || charged || p === charge || p === amber;
    const along = p === venom || hot;
    const rotation = along ? Math.atan2(projected, vx) : angle;
    const aspect = mist ? 1.26 : p === flake || p === aster ? 1 : p === frost ? 1.74
      : along ? Math.min(1.99 + core * .64, 1.16 + speed * .098 + core * .42) : 1.31;
    const width = p === leaf ? .31 + .41 * Math.abs(Math.sin(angle * 1.36))
      : p === flare || p === arc || p === fork ? .66 : shard ? .58 : 1;
    if (trail && !mist && b.quads + 1 < b.capacity) {
      // 每颗最多一片附加几何。疾飞先画窄尾，慢速余烬用柔和色晕衬起亮芯。
      if (age > .006 && speed > 2.4 && (hot || p === frost || p === glint || p === aster)) {
        const tail = Math.min(age, (hot ? .066 + .014 * core : .045) * spread,
          (this.bounce ? .28 : .94) / speed);
        b.line(x, y, z, x - vx * tail, Math.max(.07, y - vy * tail), z - vz * tail,
          Math.min(.042 * spread, radius * .48), .002, color, alpha * .8, p.cold, 0);
      } else if (fire || star || p === pollen || p === glint) {
        const glow = radius * (star ? 1.69 : 2.21);
        // 独立星屑只带细芒，避免在其他弹体的命中中心叠出第二个大光晕。
        if (p === glint || star) b.stamp(Shape.Flare, x,y,z,glow,glow*.81,angle,p.hot,alpha*.53,false,t);
        else b.stamp(Shape.Glow, x, y, z, glow, glow, angle, p.cold, alpha * .46);
      }
    }
    b.stamp(p.shape, x, y, z, radius * aspect, radius * width * facet, rotation, color, alpha);
  }
}
