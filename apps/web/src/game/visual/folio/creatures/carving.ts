import type { Finish, Paint, Tool, V } from "../sculpt";

export const sides = [-1, 1] as const;
export const tau = Math.PI * 2;
export const gold = 0xffbd58, brass = 0xa76033, bone = 0xffe4b6;
export const metal = { sharp: .62, metal: .55 } as const;
export const small = { seg: 7, rows: 4 } as const;

export function ease(x: number) {
  const s = Math.max(0, Math.min(1, x));
  return s * s * (3 - 2 * s);
}

/** Blend daylight pigment at build time. All gradients survive rotation and changes of biome. */
export function mix(a: number, b: number, t: number) {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round((a >>> 16) * (1 - k) + (b >>> 16) * k);
  const g = Math.round(((a >>> 8) & 255) * (1 - k) + ((b >>> 8) & 255) * k);
  const l = Math.round((a & 255) * (1 - k) + (b & 255) * k);
  return (r << 16) | (g << 8) | l;
}

/** A folded ribbon, measured from its centre line to its two edges. The spine catches the key light. */
export type Fold = readonly [x: number, y: number, z: number, dx: number, dy: number, dz: number];
export function fold(t: Tool, line: readonly Fold[], ridge: V, colour: Paint, opt?: Finish) {
  t.surface(2, line.length - 1, (u, v) => {
    const [x, y, z, dx, dy, dz] = line[Math.round(v * (line.length - 1))];
    const w = 2 * u - 1, h = 1 - Math.abs(w);
    return [x + dx * w + ridge[0] * h, y + dy * w + ridge[1] * h, z + dz * w + ridge[2] * h];
  }, colour, opt);
}

/** Pointed cabochon or embroidered star in the local XY plane. */
export function jewel(t: Tool, [x, y, z]: V, w: number, h: number, depth: number,
  colour: number, points = 0, opt: Finish = metal) {
  const n = points ? points * 2 : 4;
  t.surface(n, 3, (u, v) => {
    const r = (v === 0 ? 0 : v < .5 ? .78 : v < 1 ? 1 : .94) * (points && Math.round(u * n) % 2 ? .47 : 1);
    const height = v === 0 ? 1 : v < .5 ? .55 : v < 1 ? .045 : -.69;
    return [x + w * r * Math.sin(u * tau), y + h * r * Math.cos(u * tau), z + depth * height];
  }, (u, v) => mix(colour, v > .5 ? 0x511e39 : 0xfff5cc, v > .5 ? .56 * v : .18 + .15 * Math.cos(tau * u)), opt);
}

/** A tall, uneven, six-faced prism. Bands follow the cut, from a blue heart to the hot tip. */
export function prism(t: Tool, [x, y, z]: V, [dx, dy, dz]: V, radius: number,
  colours: readonly [number, number, number], n = 6) {
  const length = Math.hypot(dx, dy, dz);
  const span = Math.hypot(dx, dy);
  const bx = dy / span, by = -dx / span;
  const cx = -by * dz / length, cy = bx * dz / length, cz = -span / length;
  t.surface(n, 4, (u, v) => {
    const a = u * tau + .23, c = Math.cos(a), s = Math.sin(a);
    const k = v === 0 ? 0 : v === .25 ? .19 + .05 * s : v === .5 ? .61 + .09 * c
      : v === .75 ? .77 + .08 * s : 1;
    const r = radius * (v === 0 || v === 1 ? 0 : v === .25 ? 1 : v === .5 ? .94 : .73);
    return [x + k * dx + r * (c * bx + s * cx), y + k * dy + r * (c * by + s * cy), z + k * dz + r * s * cz];
  }, (u, v) => {
    const cut = Math.round(u * n) % n;
    const base = v < .5 ? mix(colours[0], colours[1], v * 2) : mix(colours[1], colours[2], (v - .5) * 2);
    return mix(base, cut % 2 ? 0x35135c : 0xffefff, v === 1 ? 0 : cut === 0 ? .48 : .19);
  }, { sharp: .91, metal: .31, glow: .21 });
}

/** Tapered almond. The near-white centre is intentionally much smaller than the coloured rim. */
export function eye(t: Tool, c: V, w: number, h: number, roll: number, hue: number, tilt = -.29) {
  const [x, y, z] = c;
  const point = (u: number, v: number): V => {
    const a = u * tau, r = v < 1 ? v / .75 : .43;
    const depth = v < 1 ? .42 * h * (1 - r * r) : -Math.max(w, h) * .97;
    return [x + Math.sin(a) * r * w, y + Math.cos(a) * r * h * (1 - .28 * Math.sin(a) ** 2), z + depth];
  };
  t.surface(10, 4, point, (_, v) => v === 1 ? mix(hue, 0x21162e, .76) : mix(0xfffdeb, hue, v / .75),
    { pivot: c, rotation: [tilt, x * 2.15, roll], glow: .87, sharp: .23 });
}

/** Short blink independent of frame rate. Hold eyes shut through the last part of a fall. */
export function lid(time: number, hurt: number, fall: number) {
  const blink = ease((Math.sin(2.32 * time + .65 * Math.sin(1.71 * time)) - .987) / .012);
  return 1 - .94 * Math.max(blink, hurt, ease((fall - .12) * 3));
}

/** Shoulder to hem, wrapping from one side round the back. Contrasting rolled selvedge. */
export function mantle(t: Tool, top: number, length: number, width: number, base: number, edge: number,
  points: number, opt?: Finish) {
  t.surface(points * 4, 5, (u, v) => {
    const a = (u - .5) * 3.65, pleat = Math.cos(u * points * tau);
    const l = v < .8 ? v * 1.36 : v === .8 ? .94 : 1;
    const r = width * (.58 + .42 * l - .072 * pleat * l);
    return [r * Math.sin(a), top - length * l * (.86 - .115 * pleat - .11 * Math.abs(u - .5)),
      -r * Math.cos(a) * .76 - .055 - .13 * l * l];
  }, (u, v) => v === 1 ? edge : mix(base, 0x190f30, .12 + .16 * Math.cos(u * points * tau) + .21 * (1 - v)), opt);
}
