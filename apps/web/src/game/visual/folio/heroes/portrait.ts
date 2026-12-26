import type { Knot, Tool, V } from "../sculpt";
import { type Design, gold, metal, mix, sweep, tau } from "./forms";

export const headY = 1.263;
export const eyeY = 1.232;
const halfHeight = 0.29;
const forehead = 0.027;

function breadth(y: number) {
  const v = (y - headY) / halfHeight;
  // Broad cheeks taper gradually towards a slightly tucked chin.
  const r = Math.sqrt(Math.max(0, 1 - v * v));
  return { rx: 0.348 * r * (1 - 0.06 * v), rz: 0.317 * r, cz: forehead + 0.019 * v };
}

function skinDepth(x: number, y: number) {
  const { rx, rz, cz } = breadth(y);
  return cz + rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2));
}

function face(t: Tool, d: Design) {
  t.surface(32, 20, (u, v) => {
    const y = headY - halfHeight * Math.cos(Math.PI * v);
    const { rx, rz, cz } = breadth(y);
    return [rx * Math.sin(u * tau), y, cz + rz * Math.cos(u * tau)];
  }, (u, v) => {
    const blush = ((Math.abs(Math.sin(tau * u)) - 0.69) / 0.27) ** 2 + ((v - 0.385) * 11) ** 2;
    const rosy = mix(d.skin, d.cheek, 0.76 * Math.exp(-blush));
    const shade = 0.24 * Math.max(0, 0.9 - Math.cos(tau * u)) + 0.42 * Math.max(0, v - 0.48);
    return mix(rosy, d.brow, shade + 0.25 * Math.max(0, 0.26 - v));
  });
  const nose = mix(d.skin, d.cheek, 0.45);
  t.oval([0, 1.184, skinDepth(0, 1.184)], [0.016, 0.012, 0.013], nose, { seg: 7, rows: 4 });
  for (const side of [-1, 1]) {
    t.oval([0.328 * side, 1.197, 0.001], [0.055, 0.071, 0.044], mix(d.skin, d.cheek, 0.41));
    const browSlope = d.kind === "frost" ? 0.034 : 0.019;
    t.surface(7, 1, (u, v) => {
      const x = (0.067 + 0.143 * u) * side;
      const y = 1.315 + u * browSlope + Math.sin(Math.PI * u) * (0.014 + v * 0.017);
      return [x, y, skinDepth(x, y) + 0.006];
    }, d.brow);
  }
  const smirk = d.kind === "frost", grin = d.kind === "storm";
  t.surface(10, 4, (u, v) => {
    const x = (u - 0.5) * (grin ? 0.137 : 0.106);
    const curve = Math.sin(Math.PI * u);
    const height = smirk ? 0.011 : grin ? 0.056 : 0.04;
    const y = 1.14 + (smirk ? 0.014 * u - 0.011 * curve : 0.006 * curve) - height * v * curve;
    return [x, y, skinDepth(x, y) + 0.006];
  }, (_u, v) => {
    if (smirk || !v) return 0x67323a;
    if (v === 0.25 && grin) return 0xfff4dc;
    return v < 0.7 ? 0x902f39 : 0xff9883;
  });
}

function eye(t: Tool, d: Design, side: number) {
  const ink = 0x231428;
  const wide = d.kind === "frost" ? 0.069 : 0.079;
  const slope = d.kind === "frost" ? 0.021 : 0.009;
  const cx = side * 0.139;
  const facePoint = (a: number, b: number, raise = 0): V => {
    const x = cx + a * 0.074 * side, y = eyeY + b * wide + a * slope;
    return [x, y, skinDepth(x, y) + 0.009 + (1 - a * a - b * b) * 0.02 + raise];
  };
  // Iris, limbus and sclera share a single convex patch. The pie slice of
  // bright lower iris and the upper eyelid shadow remain visible at distance.
  const radii = [0.001, 0.32, 0.39, 0.65, 0.73, 0.79, 0.84, 0.97, 1.015];
  t.surface(18, radii.length - 1, (u, v) => {
    const r = radii[Math.round(v * (radii.length - 1))], a = Math.sin(tau * u), b = Math.cos(tau * u);
    return facePoint(r * a * (0.83 + 0.17 * v), r * b * (b < 0 ? 1 - 0.1 * v : 1));
  }, (u, v) => {
    const k = Math.round(v * (radii.length - 1));
    const down = 0.5 - 0.5 * Math.cos(tau * u);
    if (k === 8 || k === 5 || k < 2) return ink;
    if (k > 5) return mix(0xcbaebc, 0xfff8ed, 1.35 * down);
    const light = mix(d.iris, 0xffebbc, k === 3 ? 0.38 : 0);
    return mix(ink, light, Math.pow(down, 1.33) * 1.12);
  }, { glow: 0.09 });
  t.surface(12, 2, (u, v) => {
    const a = -0.98 + 2.27 * u;
    const arc = Math.sin(Math.PI * Math.min(1, u * 1.12));
    const b = 0.014 + 0.95 * arc ** 0.59 + v * (0.08 + 0.16 * arc) + 0.28 * u ** 6;
    return facePoint(a, b, 0.009 + 0.022 * u ** 5);
  }, ink);
  for (const [a, b, r] of [[0.28 * side, 0.38, 0.016], [-0.24 * side, -0.42, 0.007]]) {
    t.oval(facePoint(a, b, 0.002), [r, r, r * 0.68], 0xfffcf2, { seg: 7, rows: 4, glow: 0.48 });
  }
}

function lock(t: Tool, d: Design, points: Knot[], outward?: V, silver = false) {
  const root = silver ? 0xb6a4b6 : d.roots, tone = silver ? 0xffecda : d.hair;
  const shine = silver ? 0xfff8f2 : d.shine;
  sweep(t, points, (u, v) => {
    const exposed = Math.cos(tau * u);
    const rim = 0.38 + 0.51 * exposed + 0.25 * Math.sin(v * Math.PI);
    const sheen = 0.82 * Math.exp(-(((v - 0.54) * 5) ** 2)) * Math.max(0, exposed);
    return mix(mix(root, tone, rim), shine, sheen);
  }, outward, 0.68);
}

function bob(t: Tool, d: Design) {
  // Stagger the overlapping nape curls, then sweep each side away from the cheeks.
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.412, sx = Math.sin(a), cz = -Math.cos(a), s = i < 0 ? -1 : 1;
    const low = 0.932 + 0.043 * Math.sin(i * 2.8 + 1) + 0.026 * Math.abs(i);
    lock(t, d, [
      [0.28 * sx, 1.42, 0.28 * cz, 0.082],
      [0.349 * sx, 1.25, 0.35 * cz, 0.123],
      [0.383 * sx, 1.12, 0.39 * cz, 0.102],
      [0.354 * sx + s * 0.035, low + 0.035, 0.427 * cz, 0.054],
      [0.371 * sx - s * 0.029, low, 0.435 * cz, 0],
    ], [sx, 0, cz]);
  }
  for (const s of [-1, 1]) {
    lock(t, d, [
      [0.31 * s, 1.428, 0.067, 0.092],
      [0.369 * s, 1.242, 0.019, 0.125],
      [0.43 * s, 1.146, 0.034, 0.075],
      [0.513 * s, 1.18, 0.077, 0],
    ], [s, 0, 0.41]);
    lock(t, d, [
      [0.254 * s, 1.424, 0.153, 0.085],
      [0.336 * s, 1.259, 0.189, 0.1],
      [0.302 * s, 1.14, 0.22, 0.069],
      [0.238 * s, 1.059, 0.212, 0.048],
      [0.268 * s, 0.996, 0.199, 0],
    ], [s * 0.68, 0, 1]);
    lock(t, d, [
      [0.294 * s, 1.37, 0.129, 0.057],
      [0.361 * s, 1.25, 0.149, 0.092],
      [0.43 * s, 1.239, 0.175, 0.049],
      [0.467 * s, 1.291, 0.19, 0],
    ]);
    lock(t, d, [
      [0.065 * s, 1.537, 0.19, 0.119],
      [0.178 * s, 1.429, 0.275, 0.121],
      [0.251 * s, 1.322, 0.27, 0.072],
      [0.337 * s, 1.319, 0.237, 0.042],
      [0.374 * s, 1.371, 0.232, 0],
    ]);
  }
  lock(t, d, [
    [0.04, 1.52, 0.185, 0.091], [0.032, 1.434, 0.306, 0.137],
    [-0.019, 1.339, 0.35, 0.079], [0.02, 1.278, 0.373, 0.025], [0.073, 1.27, 0.375, 0],
  ]);
}

function forelock(t: Tool, d: Design) {
  for (const s of [-1, 1]) {
    lock(t, d, [
      [s * 0.2, 1.461, 0.12, 0.087], [s * 0.304, 1.34, 0.173, 0.104],
      [s * 0.314, 1.221, 0.175, 0.06], [s * 0.241, 1.158, 0.208, 0],
    ]);
    lock(t, d, [
      [s * 0.05, 1.56, 0.155, 0.094], [s * 0.158, 1.45, 0.252, 0.114],
      [s * 0.265, 1.338, 0.258, 0.066], [s * 0.362, 1.323, 0.233, 0.037],
      [s * 0.41, 1.367, 0.216, 0],
    ]);
    lock(t, d, [
      [s * 0.048, 1.61, 0.097, 0.116], [s * 0.182, 1.516, 0.21, 0.13],
      [s * 0.301, 1.454, 0.223, 0.064], [s * 0.374, 1.479, 0.186, 0],
    ]);
  }
  lock(t, d, [
    [-0.096, 1.542, 0.177, 0.064], [-0.019, 1.482, 0.32, 0.075],
    [0.057, 1.383, 0.334, 0.063], [0.021, 1.281, 0.366, 0],
  ], [0, 0, 1], true);
}

function ringlets(t: Tool, d: Design) {
  for (const s of [-1, 1]) {
    // Gather the lower locks into the brass tie, leaving a narrow central part.
    for (let row = 0; row < 3; row++) {
      const x = 0.073 + 0.092 * row;
      lock(t, d, [
        [s * x, 1.06 + row * 0.024, -0.236 + 0.027 * row, 0.035],
        [s * 0.78 * x, 1.211 + 0.048 * row, -0.343 + 0.032 * row, 0.092],
        [s * 0.74 * x, 1.343 + 0.034 * row, -0.356 + 0.031 * row, 0.088],
        [s * (0.188 + 0.05 * row), 1.497, -0.287 + 0.032 * row, 0.078],
        [s * 0.357, 1.557, -0.103, 0],
      ], [s * 0.42, 0, -1]);
    }
    // Large, swept-up coils. Two rhythms run across each bun, with an
    // off-centre crown and pinched bottom where the brass ties go.
    t.surface(28, 15, (u, v) => {
      const a = tau * u + 1.37 * v;
      const ridge = Math.sin(7 * tau * u + 0.92 * Math.sin(9 * v));
      const bulb = Math.sin(v * Math.PI) ** 0.73;
      const r = bulb * (0.242 + 0.019 * ridge + 0.014 * Math.sin(3 * a + v * 8));
      return [s * (0.449 + 0.078 * v + r * Math.sin(a)), 1.653 - 0.281 * Math.cos(v * Math.PI)
        + 0.027 * Math.sin(3 * a) * bulb, -0.076 + 0.94 * r * Math.cos(a)];
    }, (u, v) => {
      const high = Math.sin(7 * tau * u + 0.92 * Math.sin(9 * v));
      return mix(mix(d.roots, d.hair, 0.71 + 0.35 * high), d.shine, 0.53 * Math.max(0, high) * Math.sin(v * Math.PI));
    });
    const tie: V = [s * 0.338, 1.505, -0.089];
    t.lathe([[1.455, 0.161, 0.162, tie[0], tie[2]], [1.475, 0.17, 0.175, tie[0], tie[2], gold],
      [1.54, 0.17, 0.175, tie[0], tie[2], gold], [1.555, 0.163, 0.163, tie[0], tie[2]]],
    0x9b542e, { ...metal, seg: 14, pivot: tie, rotation: [0, 0, -s * 1.11] });
    lock(t, d, [
      [s * 0.51, 1.67, 0.03, 0.068], [s * 0.623, 1.613, 0.081, 0.061],
      [s * 0.608, 1.48, 0.081, 0.046], [s * 0.523, 1.455, 0.094, 0.028],
      [s * 0.496, 1.508, 0.113, 0],
    ]);
    lock(t, d, [
      [s * 0.27, 1.439, 0.068, 0.107], [s * 0.318, 1.282, 0.182, 0.084],
      [s * 0.28, 1.187, 0.212, 0.056], [s * 0.345, 1.129, 0.2, 0.034],
      [s * 0.357, 1.071, 0.227, 0],
    ]);
    lock(t, d, [
      [s * 0.013, 1.522, 0.214, 0.092], [s * 0.176, 1.408, 0.26, 0.088],
      [s * 0.372, 1.359, 0.178, 0.071], [s * 0.442, 1.222, 0.119, 0.052],
      [s * 0.406, 1.167, 0.111, 0],
    ]);
    const hoop: Knot[] = Array.from({ length: 13 }, (_, i) => [
      s * (0.361 + 0.048 * Math.sin(tau * i / 12)), 1.09 + 0.064 * Math.cos(tau * i / 12), 0.105, 0.012,
    ]);
    t.stem(hoop, gold, { ...metal, seg: 5 });
  }
  lock(t, d, [[0.075, 1.461, 0.268, 0.045], [0.034, 1.402, 0.306, 0.049],
    [0.069, 1.337, 0.333, 0.033], [0.016, 1.294, 0.349, 0]]);
}

export function portrait(t: Tool, d: Design, head: number, eyes: number) {
  t.use(head);
  face(t, d);
  t.lathe([
    [1.012, 0.151, 0.135, 0, -0.153], [1.083, 0.306, 0.241, 0, -0.114],
    [1.227, 0.371, 0.311, 0, -0.089], [1.373, 0.386, 0.328, 0, -0.058],
    [1.506, 0.343, 0.333, 0, -0.031], [1.591, 0.241, 0.258, 0, -0.045],
    [1.633, 0.072, 0.096, 0, -0.052],
  ], (u, v) => mix(d.roots, d.hair, 0.35 + 0.66 * v + 0.12 * Math.sin(tau * 8 * u + 2 * v)), { seg: 22 });
  if (d.kind === "ember") bob(t, d);
  else if (d.kind === "frost") forelock(t, d);
  else ringlets(t, d);
  t.use(eyes);
  eye(t, d, -1);
  eye(t, d, 1);
}
