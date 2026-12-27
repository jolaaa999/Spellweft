import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import type { RelicKey } from "./catalog";

export const BRASS = 0xffc15f;
export const LIGHT = 0xfff4ce;
const ENAMEL = 0x102744;
const PI = Math.PI;
const SIDES = [-1, 1];

/** 伴随浮印和蓄势时共用的微型剪影。沿相机上轴刻画，倾斜视角下仍能看清钟摆与鹿角。 */
export function crest(ink: InkBatch, id: RelicKey, tone: number, x: number, y: number, z: number,
    size: number, alpha: number, t: number, rich: boolean) {
  const sy = ink.upY * size, sz = ink.upZ * size;
  const chip = (k: Shape, u: number, v: number, w: number, h: number, a: number, color: number, opacity = 1) =>
    ink.stamp(k, x + size * u, y + sy * v, z + sz * v, w * size, h * size, a, color, alpha * opacity);
  const pen = (u: number, v: number, a: number, b: number, color: number, weight = .087) =>
    ink.line(x + size*u, y + sy*v, z + sz*v, x + size*a, y + sy*b, z + sz*b,
      weight * size, weight * size * .68, color, alpha);
  if (rich) chip(Shape.Glow, 0, 0, 1.89, 1.87, 0, tone, .62);
  chip(Shape.Crystal, 0, 0, .72, .94, 0, ENAMEL, .94);

  switch (id) {
    case "forest":
      for (const side of SIDES) {
        pen(0, -.45, side * .82, .29, BRASS, .14);
        pen(side * .82, .25, side, .88, LIGHT);
        pen(side * .5, -.04, side * .44, .61, BRASS);
        if (rich) chip(Shape.Petal, side * .93, .91, .35, .18, side * .61, tone);
      }
      chip(Shape.Seed, 0, .02, .77, .36, PI / 2, tone);
      break;
    case "mine":
      chip(Shape.Crystal, 0, 0, .62, 1.12, 0, BRASS);
      chip(Shape.Crystal, 0, -.1, .36, .79, 0, tone);
      for (let i = -1; i <= 1; i++) {
        const r = .85 - .14 * i, v = .32 * i;
        pen(-r, v - .13, r, v + .22, i ? BRASS : LIGHT, .138);
        if (rich) chip(Shape.Star, r * Math.sin(t * 4 + i * 1.2), v, .21, .34, .3, LIGHT);
      }
      break;
    case "fungal": {
      const flap = .93 + .11 * Math.cos(t * 6);
      for (const side of SIDES) {
        chip(Shape.Petal, side * .68 * flap, .28, .82 * flap, .47, side * .62, tone);
        chip(Shape.Petal, side * .47 * flap, -.4, .53, .35, -side * .78, BRASS);
        if (rich) chip(Shape.Pearl, side * .86 * flap, .47, .26, .24, 0, LIGHT);
      }
      chip(Shape.Crystal, 0, 0, .16, .73, 0, LIGHT);
      break;
    }
    case "ice":
      for (const side of SIDES) {
        chip(Shape.Needle, .69 * side, .12, .86, .45, PI / 2 - side * .86, tone);
        chip(Shape.Crystal, .6 * side, -.27, .51, .14, side * .48, LIGHT);
      }
      chip(Shape.Crystal, 0, .06, .38, 1.06, 0, tone);
      if (rich) chip(Shape.Snow, 0, .27, .51, .51, .17, LIGHT);
      break;
    case "ruins": {
      const swing = .49 * Math.sin(3.3 * t);
      chip(Shape.Crescent, 0, .15, .89, .85, PI, BRASS);
      pen(-.77, -.25, .77, -.25, LIGHT, .126);
      pen(0, .38, swing, -.69, tone);
      chip(Shape.Pearl, swing, -.69, .37, .37, 0, tone);
      if (rich) chip(Shape.Crystal, 0, 1, .23, .39, 0, BRASS);
      break;
    }
    case "abyss":
      chip(Shape.Crescent, 0, .05, 1.05, 1.05, .75 + .37 * t, tone);
      chip(Shape.Crescent, 0, .05, .63, .63, PI - .75 * t, BRASS);
      if (rich) chip(Shape.Star, .83 * Math.cos(t), .83 * Math.sin(t), .31, .46, .6, LIGHT);
      break;
  }
  chip(Shape.Pearl, 0, .035, .28, .29, 0, LIGHT);
}
