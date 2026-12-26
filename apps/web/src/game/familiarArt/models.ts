import { Sculpt } from "./sculpt";

export type FamiliarId = "dew" | "ember" | "gale" | "astral";
const GOLD = 0xffcc63, WHITE = 0xfff6d9, INK = 0x18122b;
const SIDES = [-1, 1] as const;

export const COATS = {
  dew:    { coat: 0x27ccb9, shade: 0x0e818b, light: 0xbcffed, glow: 0x56ffde },
  ember:  { coat: 0xff792c, shade: 0xa33728, light: 0xffebbd, glow: 0xffb43c },
  gale:   { coat: 0x399af5, shade: 0x2255a8, light: 0xcdf6ff, glow: 0x62f5ff },
  astral: { coat: 0x9562df, shade: 0x532683, light: 0xf1caff, glow: 0xe4a4ff },
} as const;

/** 头部原点在双眼之间，眼睛单独成批，眨眼时只压缩眼睑高度。 */
export function portrait(id: FamiliarId, level: number): { face: Sculpt; eyes: Sculpt } {
  const face = new Sculpt(), eyes = new Sculpt();
  const { coat, shade, light, glow } = COATS[id];
  const bird = id === "gale", fox = id === "ember", dragon = id === "astral";
  face.pearl(0, 0, 0, 0.411, bird ? 0.37 : 0.346, 0.346, coat, 18);
  // 露珠额尖、狐脸颊毛、风羽双翎、龙角和金色颈鳍。
  if (id === "dew") {
    face.sweep([[0, 0.21, 0, 0.236], [0, 0.32, 0, 0.183], [0.03, 0.422, 0, 0.11],
      [0.11, 0.53, 0.02, 0.056], [0.13, 0.61, 0.02, 0.009, light]], coat, 0.95);
    face.pearl(-0.044, 0.372, -0.114, 0.03, 0.065, 0.018, WHITE, 8, -0.41);
    face.pearl(0.2, 0.55, -0.038, 0.047, 0.058, 0.048, glow, 8);
  } else if (bird) {
    face.sweep([[-0.04, 0.28, 0, 0.073], [-0.073, 0.415, 0, 0.104],
      [-0.19, 0.512, 0.02, 0.069, glow], [-0.301, 0.51, 0.07, 0.005, WHITE]], shade);
    face.sweep([[0, 0.3, -0.05, 0.051], [0.076, 0.423, -0.05, 0.073, glow],
      [0.183, 0.489, 0, 0.006, WHITE]], coat);
  }
  for (const s of SIDES) {
    if (fox) {
      face.sweep([[s * 0.21, -0.14, -0.05, 0.134], [s * 0.355, -0.103, -0.05, 0.115],
        [s * 0.49, -0.017, -0.035, 0.007, WHITE]], light);
      face.sweep([[s * 0.102, 0.126, -0.294, 0.024], [s * 0.19, 0.145, -0.28, 0.047],
        [s * 0.265, 0.126, -0.225, 0.004]], WHITE, 0.45);
    }
    if (dragon) {
      face.sweep([[s * 0.238, 0.197, 0.052, 0.099, 0xb77630], [s * 0.29, 0.367, 0.04, 0.072],
        [s * 0.247, 0.467, 0.115, 0.047], [s * 0.286, 0.596, 0.167, 0.007, WHITE]], GOLD);
      face.sweep([[s * 0.30, 0.068, 0.06, 0.105], [s * 0.424, 0.091, 0.14, 0.075],
        [s * 0.548, 0.229, 0.15, 0.013, GOLD]], shade);
    }
    if (bird) {
      face.pearl(s * 0.134, -0.069, -0.205, 0.21, 0.224, 0.136, light, 12, -s * 0.25);
    }
    if (!dragon) face.pearl(s * 0.241, -0.104, -0.247, 0.067, 0.035, 0.026, fox ? 0xff956a : 0xffb2a0, 8);
    const x = s * (bird ? 0.149 : 0.174);
    eyes.pearl(x, 0, -0.317, 0.067, 0.095, 0.047, INK, 12, -s * 0.083);
    eyes.pearl(x, -0.035, -0.356, 0.039, 0.033, 0.01, dragon ? GOLD : shade, 8);
    eyes.pearl(x - 0.018, 0.032, -0.362, 0.025, 0.029, 0.015, 0xffffff, 8);
    eyes.pearl(x + 0.021, -0.045, -0.366, 0.011, 0.013, 0.009, light, 6);
  }
  if (bird) {
    face.pearl(0, -0.065, -0.358, 0.084, 0.051, 0.094, GOLD, 10);
    face.pearl(0, -0.103, -0.351, 0.051, 0.044, 0.058, 0xf88934, 8);
  } else if (dragon) {
    face.pearl(0, -0.143, -0.268, 0.177, 0.126, 0.147, light, 12);
    for (const s of SIDES) face.pearl(0.052 * s, -0.121, -0.409, 0.019, 0.023, 0.008, shade, 7);
  } else {
    for (const s of SIDES) face.pearl(s * 0.061, -0.104, -0.31, 0.092, 0.088, 0.071, light, 10);
    face.pearl(0, -0.069, -0.384, 0.046, 0.031, 0.035, fox ? INK : 0x974366, 9);
  }
  face.star(0, 0.174, -0.307, level >= 2 ? 0.103 : 0.061, level >= 2 ? GOLD : light);
  face.pearl(-0.128, 0.23, -0.219, 0.053, 0.019, 0.015, light, 8, 0.39);
  return { face, eyes };
}

export function torso(id: FamiliarId, level: number): Sculpt {
  const shape = new Sculpt();
  const { coat, light, shade, glow } = COATS[id];
  shape.pearl(0, -0.16, 0.064, 0.308, 0.328, 0.247, coat, 14);
  shape.pearl(0, -0.196, -0.085, 0.22, 0.246, 0.126, light, 12);
  for (const s of SIDES) {
    shape.pearl(s * 0.143, -0.403, -0.026, 0.095, 0.103, 0.127, id === "gale" ? GOLD : shade, 9);
    if (id === "dew" || id === "ember") {
      shape.pearl(s * 0.228, -0.239, -0.129, 0.081, 0.115, 0.072, light, 10, -s * 0.43);
    }
    if (level >= 2) shape.sweep([[s * 0.10, -0.15, -0.14, 0.066], [s * 0.29, -0.198, -0.108, 0.048],
      [s * 0.372, -0.297, -0.002, 0.002, light]], GOLD);
  }
  shape.pearl(0, -0.145, -0.20, 0.086, 0.091, 0.042, GOLD, 10);
  shape.star(0, -0.153, -0.25, 0.074, glow);
  return shape;
}

/** 猫狐使用柔软的双层耳廓，鸟和龙从肩胛生出不同轮廓的翅膀。 */
export function pinion(id: FamiliarId, level: number, s: number): Sculpt {
  const wing = new Sculpt();
  const { coat, light, shade, glow } = COATS[id];
  if (id === "dew" || id === "ember") {
    const h = id === "dew" ? 0.32 : 0.435;
    wing.sweep([[0, -0.067, 0, 0.148], [s * 0.043, 0.054, 0, 0.153],
      [s * 0.10, h * 0.63, 0.013, 0.091], [s * 0.133, h * 0.87, 0.022, 0.054, shade],
      [s * 0.157, h, 0.031, 0.012, level === 3 ? GOLD : shade]], coat, 0.66);
    wing.sweep([[0, 0.019, -0.096, 0.073], [s * 0.052, 0.119, -0.089, 0.083],
      [s * 0.124, h * 0.8, -0.038, 0.006]], id === "dew" ? 0xf8a7bc : light, 0.32);
  } else if (id === "gale") {
    for (let j = 0; j < 5; j++) {
      const t = 0.76 - j * 0.327;
      const w = (0.62 - j * 0.048) * (level === 3 ? 1.13 : 1);
      const dx = s * w * Math.cos(t), dy = w * Math.sin(t);
      wing.sweep([[0, 0, 0, 0.082], [dx * 0.51, dy * 0.37, 0, 0.123],
        [dx * 0.84, dy * 0.74, 0.021, 0.076, j % 2 ? glow : light],
        [dx, dy, 0.09, 0.006, WHITE]], j % 2 ? coat : shade, 0.50);
    }
    wing.pearl(s * 0.128, 0.011, -0.073, 0.194, 0.117, 0.081, glow, 10, 0.21 * s);
  } else {
    // 三枚重叠的翼膜，用金色翼骨勾出龙翼的尖端。
    for (let j = 0; j < 3; j++) {
      const dx = (0.582 - j * 0.095) * s;
      wing.sweep([[0, -0.047, 0, 0.09], [0.24 * s, 0.17 - j * 0.108, 0, 0.155],
        [dx * 0.80, 0.287 - j * 0.196, 0.026, 0.091, coat],
        [dx, 0.26 - j * 0.26, 0.12, 0.003, glow]], shade, 0.44);
    }
    wing.sweep([[0, 0.032, -0.037, 0.047], [s * 0.25, 0.315, -0.037, 0.033],
      [s * 0.405, 0.382, -0.015, 0.022], [s * 0.596, 0.255, 0.096, 0.006]], GOLD);
  }
  if (level === 3) wing.star(s * 0.104, 0.127, -0.144, 0.071, GOLD);
  return wing;
}

export function plume(id: FamiliarId): Sculpt {
  const tail = new Sculpt();
  const { coat, shade, light, glow } = COATS[id];
  if (id === "dew") {
    tail.sweep([[0, 0, 0, 0.072], [-0.172, -0.052, 0.1, 0.083], [-0.347, -0.017, 0.09, 0.07],
      [-0.438, 0.117, 0.07, 0.06], [-0.392, 0.23, 0.04, 0.069, glow]], shade);
    tail.pearl(-0.38, 0.237, 0.039, 0.098, 0.099, 0.09, glow, 10);
  } else if (id === "ember") {
    tail.sweep([[0, 0, 0, 0.081, shade], [-0.203, -0.108, 0.116, 0.145],
      [-0.401, -0.05, 0.146, 0.202], [-0.542, 0.126, 0.154, 0.185],
      [-0.532, 0.267, 0.162, 0.14, WHITE], [-0.593, 0.411, 0.125, 0.074, light],
      [-0.683, 0.518, 0.103, 0.009, WHITE]], coat, 0.91);
  } else if (id === "gale") {
    for (const s of [-1, 0, 1]) tail.sweep([[0, 0, 0, 0.058], [s * 0.094, -0.17, 0.155, 0.094],
      [s * 0.208, s ? -0.35 : -0.469, 0.259, 0.012, glow]], shade);
  } else {
    tail.sweep([[0, 0, 0, 0.125], [-0.161, -0.097, 0.034, 0.107], [-0.282, -0.212, 0.065, 0.076],
      [-0.471, -0.208, 0.038, 0.056], [-0.528, -0.067, 0.01, 0.039, GOLD]], coat);
    tail.star(-0.526, -0.057, -0.038, 0.138, GOLD);
  }
  return tail;
}
