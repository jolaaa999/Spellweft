import type { InkBatch } from "../../../vfx/weave/InkBatch";
import { RELICS } from "../../relics/catalog";
import type { FinaleFrame } from "../types";

export const TURN = Math.PI * 2;
export const HONEY = 0xffae3e;
export const PEACH = 0xff7437;
export const SKY = 0x88d9e3;
export const PAPER = 0xffedb5;
export const tones = new Map(RELICS.map(item => [item.id, parseInt(item.color.slice(1), 16)]));

export interface Brush {
  ink: InkBatch;
  frame: FinaleFrame;
  detail: 0 | 1 | 2;
}

export const unit = (n: number) => Math.max(0, Math.min(1, n));
export function rise(lo: number, hi: number, value: number) {
  const t = unit((value - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

/** 每个碎片各自按编号取样，暂停重绘、画质切换或跳过中间帧不会改变样式。 */
export function fleck(seed: number, index: number) {
  let x = (seed | 0) ^ Math.imul(index + 1, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 0x100000000;
}
