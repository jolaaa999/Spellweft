import type { InkBatch } from "../../../../vfx/weave/InkBatch";
import type { GuardCue, GuardKind, GuardPoint } from "../types";

export const FULL = Math.PI * 2;
export const GOLD = 0xffc651;
export const IVORY = 0xffefa4;
export const MINT = 0x62ffcd;
export const TONES: Record<GuardKind, number> = {
  roots: 0x91ef7e, carapace: 0xffac48, spores: 0xf2a8f7,
  ice: 0x76e7ff, bell: 0xf8d176, tide: 0xc683ff,
};

export interface Paint {
  ink: InkBatch;
  cue: GuardCue;
  player: GuardPoint;
  tone: number;
  /** 装饰动画用模拟时间，阶段刻度始终读权威 remaining。 */
  time: number;
  elapsed: number;
  rich: boolean;
  motion: boolean;
}

export function fraction(value: number): number {
  return value > 0 ? Math.min(value, 1) : 0;
}

/** 降低织者近身一侧的装饰亮度，脚下的判定圈不随之变小。 */
export function clearance(player: GuardPoint, x: number, z: number): number {
  const dx = x - player.x, dz = z - player.z;
  return .23 + .77 * fraction((dx * dx + dz * dz - .21) / .72);
}

/** 与战斗朝向一致，零度朝 +Z。连接相邻线段，不在拐角堆叠亮点。 */
export function arc(ink: InkBatch, origin: GuardPoint, radius: number, height: number,
                    start: number, sweep: number, count: number, width: number, tone: number, alpha: number) {
  if (sweep < .004 || count <= 0 || alpha < .01) return;
  let x = origin.x + radius * Math.sin(start), z = origin.z + radius * Math.cos(start);
  let join = -1;
  for (let i = 1; i <= count; i++) {
    const angle = start + sweep * i / count;
    const u = origin.x + radius * Math.sin(angle), v = origin.z + radius * Math.cos(angle);
    const before = ink.quads;
    ink.line(x, height, z, u, height, v, width, width, tone, alpha, tone, alpha, join);
    join = ink.quads > before ? before : -1;
    x = u;
    z = v;
  }
}
