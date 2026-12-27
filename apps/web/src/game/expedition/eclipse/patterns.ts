import type { ExpeditionBiome as Biome, ExpeditionPoint as Point } from "../types";

interface Frame extends Point { angle: number }
export interface Bar extends Frame { kind: "bar"; length: number; width: number }
export interface Fan extends Frame { kind: "fan"; inner: number; outer: number; sweep: number }
export type Part = Bar | Fan;

interface Pattern {
  name: string;
  hint: string;
  windup: number;
  /** 整枚青印都在危险区之外。低阶也用这个位置确认至少有一条退路。 */
  refuge: Point;
  parts: readonly Part[];
}

const PI = Math.PI;
export const SEAL_RADIUS = .73;
export const TURN = PI / 8;

// 地面用 +X 作零度，正向转往 +Z。长度、宽度均为半轴，与 InkBatch.stamp 一致。
function bar(x: number, z: number, length: number, width: number, angle = 0): Bar {
  return { kind: "bar", x, z, length, width, angle };
}
function fan(x: number, z: number, inner: number, outer: number, angle = 0, sweep = PI * 2): Fan {
  return { kind: "fan", x, z, angle, sweep, inner, outer };
}

// 起招时脚底在局部坐标 (0,0)。同时覆盖的枝条、矿柱、冰棱也只判一次。
export const PATTERNS: Record<Biome, readonly [Pattern, Pattern]> = {
  forest: [
    {
      name: "棘根分岔", hint: "退到根后", windup: 1.8, refuge: { x: -2.3, z: 0 },
      parts: [-.72, 0, .72].map(a => bar(3.3 * Math.cos(a) - .9, 3.3 * Math.sin(a), 3.3, .47, a)),
    }, {
      name: "回钩荆篱", hint: "走进篱口", windup: 1.64, refuge: { x: 2.2, z: 0 },
      parts: [bar(0, 0, 2.36, .51, PI / 2), bar(2.65, 1.9, 2.65, .46), bar(2.65, -1.9, 2.65, .46)],
    },
  ],
  mine: [
    {
      name: "矿脉断层", hint: "横移进缝", windup: 1.58, refuge: { x: 0, z: 1.7 },
      parts: [bar(3.5, 0, 6.6, .69), bar(2.1, 3.4, 5.3, .56), bar(2.1, -3.4, 5.3, .56)],
    }, {
      name: "错层落锤", hint: "走方格间隙", windup: 1.88, refuge: { x: 0, z: 2.15 },
      parts: [bar(0, 0, 1.14, 1.06), bar(2.8, 2, 1.14, 1.06), bar(2.8, -2, 1.14, 1.06),
        bar(-2.8, 2, 1.14, 1.06), bar(-2.8, -2, 1.14, 1.06)],
    },
  ],
  fungal: [
    {
      name: "连生孢囊", hint: "绕开三簇", windup: 1.72, refuge: { x: -2.45, z: 0 },
      parts: [fan(0, 0, 0, 1.52), fan(2.25, 1.52, 0, 1.34), fan(2.25, -1.52, 0, 1.34)],
    }, {
      name: "轮生菌盖", hint: "躲进花心", windup: 2, refuge: { x: 2.4, z: 0 },
      parts: Array.from({ length: 5 }, (_, i) => {
        const a = 2 * PI * i / 5;
        return fan(2.4 - 2.4 * Math.cos(a), 2.4 * Math.sin(a), 0, 1.46);
      }),
    },
  ],
  ice: [
    {
      name: "镜湖开裂", hint: "走进夹角", windup: 1.56, refuge: { x: 2.3, z: 0 },
      parts: [bar(0, 0, 5.3, .53, PI / 4), bar(0, 0, 5.3, .53, -PI / 4)],
    }, {
      name: "六棱霜刺", hint: "躲进棱间", windup: 1.85, refuge: { x: 0, z: 3 },
      parts: [0, PI / 3, -PI / 3].map(a => bar(0, 0, 5.6, .46, a)),
    },
  ],
  ruins: [
    {
      name: "古钟震波", hint: "退入内圈", windup: 1.94, refuge: { x: 2.2, z: 0 },
      parts: [fan(2.2, 0, 1.26, 3.15)],
    }, {
      name: "重钟共鸣", hint: "避开双环", windup: 2.12, refuge: { x: 2.2, z: 0 },
      parts: [fan(2.2, 0, 1.37, 2.87), fan(2.2, 0, 4.42, 5.45)],
    },
  ],
  abyss: [
    {
      name: "裂隙回潮", hint: "穿过缺口", windup: 1.83, refuge: { x: -2.65, z: 0 },
      parts: [fan(-1.12, 0, 0, 4.8, 0, PI * 1.48)],
    }, {
      name: "双月潮汐", hint: "走潮间隙", windup: 1.7, refuge: { x: 0, z: 2.48 },
      parts: [fan(0, 0, 0, 5.2, 0, PI * .64), fan(0, 0, 0, 5.2, PI, PI * .64)],
    },
  ],
};

export function offset(origin: Point, angle: number, along: number, across: number): Point {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: origin.x + c * along - s * across, z: origin.z + s * along + c * across };
}

/** 一次变换供绘制、落地和存档校验共用。前摇后不跟随玩家转向。 */
export function project(origin: Point, turn: number, shape: Pattern) {
  const angle = TURN * turn;
  const parts = shape.parts.map(part => ({
    ...part, ...offset(origin, angle, part.x, part.z), angle: part.angle + angle,
  }));
  return { parts, seal: offset(origin, angle, shape.refuge.x, shape.refuge.z) };
}

/** 与踏盘同用脚底中心。实体战斗半径不向外扩张地面的警戒边。 */
export function contains(part: Part, p: Point): boolean {
  const x = p.x - part.x, z = p.z - part.z;
  const c = Math.cos(part.angle), s = Math.sin(part.angle);
  const along = x * c + z * s;
  if (part.kind === "bar") {
    return Math.abs(along) <= part.length + 1e-9 && Math.abs(z * c - x * s) <= part.width + 1e-9;
  }
  const radius = Math.hypot(x, z);
  return radius >= part.inner - 1e-9 && radius <= part.outer + 1e-9 &&
    along >= radius * Math.cos(part.sweep / 2) - 1e-9;
}

export function onSeal(p: Point, seal: Point) {
  return (p.x - seal.x) ** 2 + (p.z - seal.z) ** 2 <= SEAL_RADIUS ** 2 + 1e-9;
}
