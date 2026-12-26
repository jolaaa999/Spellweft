import type { Tool, V } from "../sculpt";
import { brass, gold, metal, mix, tau } from "./carving";

/** The pileus, lip, gills and the small raised warts all use the same polar profile. */
export function cap(t: Tool, royal = false) {
  const y = royal ? 1.542 : 1.109;
  const radius = royal ? .944 : .661, height = .436;
  const red = royal ? 0x602eac : 0xd92930, rim = royal ? 0xb87cff : 0xff924a;
  const n = royal ? 36 : 24;
  const top = (a: number, r: number, lift = 0): V => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const w = radius * (.976 + .032 * Math.sin(3 * a + .31) + .018 * Math.cos(7 * a));
    const front = Math.max(0, ca);
    const ruffle = .026 * Math.sin(6 * a) - .019 * Math.cos(3 * a + .6);
    const rise = height * (1 - Math.min(1, r) ** (royal ? 2.07 : 1.31)) ** (royal ? .74 : .86);
    return [sa * r * w + (royal ? .087 : -.054) * (1 - r) ** 2,
      y + rise + (r * ca * .206 + front ** 4 * r * .088) * radius + ruffle * r * r + lift,
      ca * r * w * .862 - .059 - .092 * (1 - r) ** 3 - .062 * front ** 2 * r];
  };
  const surface = (a: number, r: number, lift = 0): V => {
    const [x, h, z] = top(a, 1);
    return [x * r, y + (h - y) * r - .068 + lift, (z + .059) * r - .059];
  };

  t.surface(n, royal ? 11 : 8, (u, v) => top(u * tau, v), (u, v) => {
    const highlight = .45 + .3 * Math.sin(tau * (u * 3 + v * .32)) + .19 * Math.cos(tau * u * 7);
    const warm = mix(red, royal ? 0xb264ec : 0xff5432, highlight * .77);
    return mix(warm, royal ? 0x442063 : 0x9b1932, .44 * v ** 4);
  }, { sharp: .17 });
  t.surface(n, 3, (u, v) => {
    const a = u * tau, [x, h, z] = top(a, 1), k = 1 + .018 * Math.sin(v * Math.PI);
    return [x * k, h - v * .068, (z + .059) * k - .059];
  }, (_, v) => v === 1 ? royal ? 0x583677 : 0xaf3427 : v === 0 ? red : rim);
  t.surface(n * 2, 4, (u, v) => {
    const pleat = Math.cos(tau * u * n);
    return surface(tau * u, .2 + .8 * v, (.025 * pleat - .062) * Math.sin(v * Math.PI));
  }, (u, v) => {
    const bright = .47 + .33 * Math.cos(tau * u * n) + .16 * v;
    return royal ? mix(0x431861, 0xc48bcc, bright) : mix(0x9d4b31, 0xffe7a0, bright);
  }, { sharp: .32, glow: .09 });

  for (let row = 0; row < 2; row++) {
    const count = (royal ? 9 : 8) - 4 * row;
    for (let i = 0; i < count; i++) {
      const a = tau * (i + .48 + row * .18) / count;
      const r = .746 - .386 * row + .056 * Math.cos(i * 4.4);
      const span = (royal ? .123 : .093) * (.92 + .241 * Math.sin(i * 4.3 + row));
      t.surface(royal ? 10 : 7, 2, (u, v) => {
        const angle = tau * u, d = v * span * (1 + .093 * Math.sin(3 * angle + i));
        return top(a + Math.sin(angle) * d / r, r + Math.cos(angle) * d, .009 + (1 - v * v) * .026);
      }, (_, v) => mix(royal ? 0xffbffd : 0xfff9c6, royal ? 0xe495f8 : 0xffc677, v ** 2), { glow: .1 });
    }
  }
  if (royal) return;
  // Brass waxing moon follows the slope of the red cap. Raised ridge and two fine points.
  t.surface(15, 2, (u, v) => {
    const a = .62 + u * 4.96;
    const r = .183 * (1 - .535 * v * Math.sin(u * Math.PI));
    return top(Math.cos(a) * r / .562, .581 - Math.sin(a) * r, v === .5 ? .057 : .024);
  }, (_, v) => v === .5 ? 0xffe767 : v === 1 ? brass : gold, metal);
}
