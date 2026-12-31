import type { Tool, V } from "../sculpt";
import { type Design, bronze, gilt, gold, jewel, metal, mix, star, tau } from "./forms";

function foldedHat(t: Tool, d: Design) {
  // Top, piping, rolled lip and shaded underside share exactly the same seam.
  const brim = [
    [0.43, -0.005, d.fold], [0.57, 0.013, 0x452372], [0.72, 0.006, d.coat],
    [0.872, 0.002, 0x9951d7], [0.926, 0.004, d.fold], [0.956, 0.009, gilt],
    [0.995, 0.005, gold], [1, -0.012, bronze], [0.977, -0.024, d.fold],
    [0.82, -0.031, d.lining], [0.45, -0.032, d.fold],
  ];
  const brimPoint = (a: number, v: number, h: number): V => {
    const x = Math.sin(a), z = Math.cos(a);
    const lift = 0.073 * Math.max(z, 0) + 0.02 * Math.max(-z, 0);
    const wave = 0.057 * Math.sin(2 * a - 0.31) - 0.04 * x + 0.017 * Math.cos(3 * a + 0.3);
    return [0.735 * x * v, 1.443 + h + lift + wave * v ** 2 + 0.014 * (1 - v),
      (0.523 + z * 0.051) * z * v - 0.016];
  };
  t.surface(40, brim.length - 1, (u, v) => {
    const [radius, h] = brim[Math.round(v * (brim.length - 1))];
    return brimPoint(u * tau, radius, h);
  }, (u, v) => {
    const k = Math.round(v * (brim.length - 1)), colour = brim[k][2];
    if (k > 6) return colour;
    const arc = .5 + .5 * Math.cos(5 * tau * u + .2);
    if (k > 4) return mix(0xb16a3d, colour, .42 + .58 * arc);
    return mix(colour, k === 3 ? 0xd493ee : d.trim, arc * (k === 3 ? .51 : .22));
  });
  t.surface(48, 1, (u, v) => {
    const petal = .5 + .5 * Math.cos(8 * tau * u);
    const radius = .812 + .064 * petal + v * (.035 + .012 * petal);
    return brimPoint(u * tau, radius, .015);
  }, (u, v) => mix(0xc07259, gilt, .34 + .28 * v + .27 * Math.cos(tau * u * 8)), metal);

  // Left and right contour rails bend independently at the hat's fold.
  // Each row is [outer x,y, inner x,y, depth centre, depth radius].
  const rails = [
    [-0.414, 1.43, 0.418, 1.429, -0.014, 0.399],
    [-0.386, 1.525, 0.37, 1.524, -0.021, 0.37],
    [-0.336, 1.654, 0.289, 1.66, -0.026, 0.318],
    [-0.314, 1.739, 0.269, 1.709, -0.042, 0.288],
    [-0.246, 1.832, 0.239, 1.75, -0.048, 0.256],
    [-0.17, 1.936, 0.213, 1.79, -0.056, 0.221],
    [-0.072, 2.019, 0.198, 1.817, -0.068, 0.172],
    [0.029, 2.064, 0.211, 1.823, -0.067, 0.148],
    [0.143, 2.052, 0.243, 1.798, -0.06, 0.145],
    [0.252, 2.014, 0.288, 1.772, -0.051, 0.124],
    [0.371, 1.978, 0.339, 1.799, -0.051, 0.098],
    [0.447, 1.922, 0.376, 1.796, -0.046, 0.079],
    [0.497, 1.823, 0.411, 1.775, -0.033, 0.056],
    [0.505, 1.737, 0.448, 1.746, -0.006, 0.037],
    [0.477, 1.681, 0.457, 1.699, 0.019, 0.016],
    [0.429, 1.682, 0.429, 1.683, 0.042, 0.001],
  ];
  t.surface(24, rails.length - 1, (u, v) => {
    const [x0, y0, x1, y1, z, r] = rails[Math.round(v * (rails.length - 1))];
    const a = tau * u;
    const ripple = 1 + .074 * Math.sin(a * 5 + 2 * v) * Math.sin(v * Math.PI);
    const f = 0.5 + Math.sin(a) * 0.5 * ripple;
    return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, z + r * Math.cos(a) * ripple];
  }, (u, v) => {
    // 分开帽檐投影、迎光大褶与翻折后的暗面，远看仍读得出弯曲的帽尖。
    const a = tau * u;
    const tuck = Math.sin(a) * Math.sin(v * Math.PI);
    const ridge = .5 + .5 * Math.sin(5 * a + 2 * v);
    const height = Math.min(1, v * 5);
    const felt = mix(d.fold, d.coat, .16 + .63 * height + .32 * ridge - .59 * tuck);
    const lit = mix(felt, d.velvet, height * (.13 + .46 * ridge ** 2 - .44 * tuck));
    const seam = Math.max(0, Math.cos(6 * a - 3 * v)) ** 5;
    return mix(lit, 0xf2ace7, .31 * height * seam * (1 - Math.max(0, tuck)));
  }, { sharp: .37 });

  const sash = [
    [1.513, 0.401, 0.385, d.fold], [1.524, 0.4, 0.384, gold], [1.535, 0.395, 0.38, gilt],
    [1.54, 0.391, 0.378, d.trim], [1.605, 0.363, 0.347, 0x4844bd],
    [1.613, 0.361, 0.344, gold], [1.624, 0.353, 0.341, gilt], [1.63, 0.345, 0.33, d.fold],
  ];
  t.surface(28, sash.length - 1, (u, v) => {
    const [y, rx, rz] = sash[Math.round(v * (sash.length - 1))];
    return [rx * Math.sin(tau * u) - 0.009, y - 0.021 * Math.sin(tau * u), rz * Math.cos(tau * u) - 0.021];
  }, (_u, v) => sash[Math.round(v * (sash.length - 1))][3], { metal: 0.29 });
  jewel(t, [-0.045, 1.596, 0.356], 0.142, 0.131, d, [-0.33, -0.09, 0.08]);
  star(t, [-.033, 1.74, -.363], .135, .151, gilt, 4, [-.5, Math.PI, -.08]);
  for (const s of [-1, 1]) {
    const a = Math.PI + s * 1.03;
    star(t, brimPoint(a, .733, .029), .059, .084, gilt, 4, [-Math.PI / 2, a, 0]);
  }
}

function crystalHood(t: Tool, d: Design) {
  // The hood wraps behind the head and down onto the mantle. At its open
  // edge the peak rises over the brow, and the two cheeks taper well back.
  const sections = [
    [-0.505, 0.002, d.fold], [-0.483, 0.32, d.coat], [-0.423, 0.61, d.coat],
    [-0.309, 0.807, d.coat], [-0.141, 0.943, 0x206289], [0.033, 0.99, d.coat],
    [0.161, 1.008, d.coat], [0.256, 1.016, 0x287ea0],
    [0.281, 1.017, gold], [0.304, 1.011, gilt], [0.315, 0.989, gold],
    [0.306, 0.963, bronze], [0.279, 0.934, d.fold], [0.091, 0.808, d.lining],
    [-0.048, 0.501, d.fold],
  ];
  const hoodPoint = (a: number, z: number, r: number): V => {
    const x = Math.sin(a), y = Math.cos(a);
    const peak = Math.max(0, y) ** 2 * (0.11 - 0.129 * Math.abs(x));
    const low = Math.max(0, -y);
    const fold = Math.sin(5 * a - z * 3) * 0.013 * (1 - Math.abs(y));
    const weight = Math.min(1, Math.max(0, z / 0.31));
    return [(0.566 + fold - 0.119 * y) * r * x,
      1.296 + (0.449 * y + peak + 0.019 * low) * r - (1 - r) * 0.042,
      z + weight * (0.079 * y - 0.108 * low)];
  };
  t.surface(32, sections.length - 1, (u, v) => {
    const [z, r] = sections[Math.round(v * (sections.length - 1))];
    return hoodPoint(tau * u, z, r);
  }, (u, v) => {
    const k = Math.round(v * (sections.length - 1)), colour = sections[k][2];
    if (k >= 8) return colour;
    // 帽兜两面向中心收尖的冰蓝拼接，让俯视时兜顶和后脑也有明暗层次。
    const facet = .5 + .5 * Math.cos(4 * tau * u);
    const ridge = Math.max(0, Math.cos(8 * tau * u + .58 * k));
    const body = mix(d.fold, colour, .24 + .52 * facet + .22 * Math.sin(k));
    const lining = mix(body, d.velvet, .16 + .55 * Math.sin(v * Math.PI) * facet);
    return mix(lining, 0x82e4ef, ridge ** 3 * (.21 + .142 * facet));
  }, { sharp: .42 });
  t.surface(48, 1, (u, v) => hoodPoint(tau * u,
    0.213 + 0.018 * Math.cos(12 * tau * u) + 0.011 * v, 1.026), gold, metal);
  for (const s of [-1, 1]) {
    const levels = [
      [1.563, 0.282, 0.09, bronze], [1.604, 0.301, 0.109, gold], [1.62, 0.31, 0.112, gilt],
      [1.64, 0.318, 0.104, d.gem], [1.736, 0.36, 0.115, d.fire],
      [1.786, 0.372, 0.092, d.gem], [2.013, 0.439, 0.001, d.fire],
    ];
    t.surface(6, levels.length - 1, (u, v) => {
      const [y, x, r] = levels[Math.round(v * (levels.length - 1))];
      return [s * (x + r * Math.sin(tau * u)), y, 0.216 - 0.075 * v + r * Math.cos(tau * u)];
    }, (u, v) => {
      const k = Math.round(v * (levels.length - 1));
      return k < 3 || k === 6 ? levels[k][3] : mix(0x206a94, d.fire, 0.62 + 0.38 * Math.cos(tau * u * 2 + 4 * v));
    }, { sharp: 0.95, glow: 0.15, metal: 0.23 });
  }
  // Contrasting snow-crystal inlay at the high back, visible over the collar.
  star(t, [0, 1.48, -.499], .203, .191, d.fire, 6, [-.345, Math.PI, 0]);
  jewel(t, [0, 1.48, -.527], .078, .096, d, [-.345, Math.PI, 0]);
}

function goggles(t: Tool) {
  t.surface(24, 3, (u, v) => {
    const a = tau * u;
    return [0.384 * Math.sin(a), 1.315 + 0.082 * v + 0.143 * Math.cos(a), -0.014 + 0.36 * Math.cos(a)];
  }, (_u, v) => v === 0 || v === 1 ? bronze : 0x562e28);
  for (const s of [-1, 1]) {
    const x = s * 0.167, y = 1.533, z = 0.257;
    const pivot: V = [x, y, z];
    const rotation: V = [0.945, s * 0.429, 0];
    t.lathe([
      [y - 0.1, 0.132, 0.132, x, z, 0x391e23], [y - 0.03, 0.147, 0.147, x, z, bronze],
      [y - 0.02, 0.153, 0.153, x, z, gold], [y + 0.006, 0.153, 0.153, x, z, bronze],
      [y + 0.025, 0.147, 0.147, x, z, gold], [y + 0.041, 0.141, 0.141, x, z, gilt],
      [y + 0.042, 0.117, 0.117, x, z, 0xb96221],
    ], gold, { ...metal, seg: 18, pivot, rotation });
    t.lathe([
      [y + 0.04, 0.115, 0.115, x, z], [y + 0.059, 0.099, 0.099, x, z],
      [y + 0.075, 0.067, 0.067, x, z], [y + 0.081, 0.026, 0.026, x, z],
    ], (u, v) => {
      const facet = .47 * Math.cos(tau * u + .47) + .32 * v + .31;
      return mix(0x9c3524, 0xffce42, Math.round(facet * 4) / 4);
    }, { sharp: .61, metal: .26, glow: .11, seg: 18, pivot, rotation });
    t.oval([x + 0.032, y + 0.077, z - 0.041], [0.037, 0.009, 0.018], 0xfff9cf,
      { pivot, rotation, seg: 8, rows: 4, glow: 0.27 });
    t.oval([s * 0.338, 1.429, 0.167], [0.042, 0.047, 0.037], gold, { ...metal, seg: 8, rows: 4 });
  }
  t.stem([[-0.071, 1.523, 0.326, 0.024], [0, 1.552, 0.347, 0.027], [0.071, 1.523, 0.326, 0.024]], gold, metal);
}

export function headwear(t: Tool, d: Design) {
  if (d.kind === "ember") foldedHat(t, d);
  else if (d.kind === "frost") crystalHood(t, d);
  else goggles(t);
}
