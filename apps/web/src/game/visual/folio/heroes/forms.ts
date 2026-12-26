import type { Finish, Knot, Paint, Tool, V } from "../sculpt";

export interface Design {
  kind: "ember" | "frost" | "storm";
  coat: number; velvet: number; fold: number; lining: number; trim: number;
  skin: number; cheek: number; brow: number; roots: number; hair: number; shine: number;
  gem: number; fire: number; iris: number; boots: number; glove: number;
}

const ember: Design = {
  kind: "ember",
  coat: 0x743bb9, velvet: 0xad65e5, fold: 0x38215f, lining: 0x512268, trim: 0x514ed1,
  skin: 0xffdab7, cheek: 0xfd927c, brow: 0x512646, roots: 0x9880b1, hair: 0xe7d9f8, shine: 0xfffaf7,
  gem: 0x5842ec, fire: 0x8cfbff, iris: 0xc469f0, boots: 0x482549, glove: 0x63357e,
};
const frost: Design = {
  kind: "frost",
  coat: 0x176792, velvet: 0x3a99b9, fold: 0x152b50, lining: 0x202f5d, trim: 0xc92440,
  skin: 0xffc99c, cheek: 0xf58a68, brow: 0x2b1b32, roots: 0x161327, hair: 0x39304e, shine: 0x79618a,
  gem: 0x31c6de, fire: 0xdcffff, iris: 0x24dbc8, boots: 0x5c3930, glove: 0x432c33,
};
const storm: Design = {
  kind: "storm",
  coat: 0x81305f, velvet: 0xc65682, fold: 0x391d3b, lining: 0x56233f, trim: 0xffb41e,
  skin: 0xc37650, cheek: 0xd85339, brow: 0x311728, roots: 0x251621, hair: 0x492734, shine: 0x915451,
  gem: 0xf08812, fire: 0xfff69a, iris: 0xffab23, boots: 0x502b27, glove: 0x482733,
};

export function designFor(id: string): Design {
  if (id === "character.frostbell") return frost;
  if (id === "character.stormcaller") return storm;
  return ember;
}

export const tau = Math.PI * 2;
export const gold = 0xf4b84e;
export const gilt = 0xffdf82;
export const bronze = 0x9f511f;
export const metal: Finish = { sharp: 0.54, metal: 0.68 };
export const fur = 0xffead6;

export function mix(a: number, b: number, value: number): number {
  const v = Math.min(1, Math.max(0, value));
  const component = (k: number) => Math.round(((a >> k) & 255) * (1 - v) + ((b >> k) & 255) * v);
  return (component(16) << 16) | (component(8) << 8) | component(0);
}

/** A continuous curve of variable-width sections, including the radius. */
function spline(points: readonly Knot[], v: number): Knot {
  const n = points.length - 1;
  const s = v * n;
  const i = Math.min(n - 1, Math.floor(s));
  const f = s - i;
  const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(n, i + 2)];
  function value(k: number): number {
    const m = (c[k] - a[k]) * 0.5, h = (d[k] - b[k]) * 0.5, delta = c[k] - b[k];
    return b[k] + f * (m + f * (3 * delta - 2 * m - h + f * (m + h - 2 * delta)));
  }
  return [value(0), value(1), value(2), Math.max(0.0002, value(3))];
}

function normal(a: V, b: V): V {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  const length = Math.hypot(x, y, z);
  return length > 1e-6 ? [x / length, y / length, z / length] : [1, 0, 0];
}

/** Flatten the section towards the scalp. This lets a lock turn up at the tip
 * without being a round tube or requiring a view-dependent card. */
export function sweep(
  t: Tool, points: readonly Knot[], paint: Paint, outward: V = [0, 0, 1],
  depth = 0.65, finish: Finish = {},
): void {
  const rows = finish.rows ?? (points.length - 1) * 2;
  const sections = Array.from({ length: rows + 1 }, (_, i) => {
    const v = i / rows;
    const a = spline(points, Math.max(0, v - 0.001));
    const b = spline(points, Math.min(1, v + 0.001));
    const tangent: V = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const across = normal(outward, tangent);
    return { centre: spline(points, v), across, out: normal(tangent, across) };
  });
  t.surface(finish.seg ?? 8, rows, (u, v) => {
    const { centre: [x, y, z, r], across, out } = sections[Math.round(v * rows)];
    const a = r * Math.sin(tau * u), b = depth * r * Math.cos(tau * u);
    return [x + a * across[0] + b * out[0], y + a * across[1] + b * out[1], z + a * across[2] + b * out[2]];
  }, paint, finish);
}

/** Gilt compass setting. The bevel and the light/dark quarters of the stone
 * have separate colour stops, including a reflected light at the lower tip. */
export function jewel(t: Tool, c: V, w: number, h: number, d: Design, rotation?: V): void {
  const [x, y, z] = c;
  const ring = [0.82, 1, 0.91, 0.73, 0.69, 0.54, 0.001];
  const height = [-0.45, -0.06, 0.09, 0.17, 0.08, 0.21, 0.46];
  t.surface(4, ring.length - 1, (u, v) => {
    const k = Math.round(v * (ring.length - 1));
    return [x + w * ring[k] * Math.sin(tau * u), y + h * ring[k] * Math.cos(tau * u), z + w * height[k]];
  }, (u, v) => {
    const k = Math.round(v * (ring.length - 1));
    if (k < 4) return [bronze, gold, gilt, gold][k];
    if (k === 6) return mix(d.gem, d.fire, 0.65);
    return [d.fire, d.gem, mix(d.gem, d.fire, 0.49), mix(d.gem, d.fold, 0.35)][Math.round(4 * u) % 4];
  }, { sharp: 0.96, metal: 0.42, glow: 0.08, pivot: c, rotation });
}

/** Four or six pointed raised embroidery on a fabric patch. */
export function star(t: Tool, c: V, w: number, h: number, colour = gilt, rays = 4, rotation?: V): void {
  t.surface(rays * 2, 1, (u, v) => {
    const radius = v ? 0.001 : Math.round(u * 2 * rays) % 2 ? 0.34 : 1;
    return [c[0] + w * Math.sin(tau * u) * radius, c[1] + h * Math.cos(tau * u) * radius, c[2] + v * w * 0.22];
  }, (u, v) => v ? gilt : mix(colour, bronze, 0.25 + 0.22 * Math.cos(u * tau)), { ...metal, pivot: c, rotation });
}
