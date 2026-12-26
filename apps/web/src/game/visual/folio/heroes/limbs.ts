import type { Tool, V } from "../sculpt";
import { type Design, bronze, fur, gilt, gold, jewel, metal, mix, tau } from "./forms";

export const hipY = 0.559;
export const ankleY = 0.133;
export const kneeY = 0.346;
export const hipWidth = 0.137;
export const grip: V = [0.557, 0.801, 0.289];

export interface Leg { side: number; thigh: number; shin: number; boot: number }
export interface Arm { shoulder: number; elbow: number; wrist: number }

function shoe(t: Tool, d: Design, side: number) {
  const x = side * hipWidth;
  const bright = d.kind === "ember";
  // Broad toe box from the same cross sections as the heel. The welt runs
  // all the way round the sole, including the small lifted toe.
  const leather = mix(d.boots, 0xffaf79, 0.16);
  const profile = [
    [0, 0.101, 0.146, 0.047, 0x2c1927], [0.016, 0.107, 0.154, 0.05, 0x352230],
    [0.029, 0.108, 0.156, 0.05, bright ? gold : bronze], [0.039, 0.105, 0.159, 0.051, bright ? gilt : 0x965834],
    [0.063, 0.107, 0.159, 0.051, d.boots], [0.101, 0.103, 0.152, 0.051, leather],
    [0.124, 0.095, 0.127, 0.042, d.boots], [0.142, 0.083, 0.086, 0.004, d.boots],
    [0.171, 0.084, 0.077, -0.003, d.boots],
  ];
  t.surface(14, profile.length - 1, (u, v) => {
    const [y, rx, rz, z] = profile[Math.round(v * (profile.length - 1))];
    const a = tau * u, front = Math.cos(a);
    return [x + rx * Math.sin(a) * (1 + 0.085 * front), y + 0.011 * Math.max(0, front) ** 4, z + rz * front];
  }, (_u, v) => profile[Math.round(v * (profile.length - 1))][4]);
  t.surface(14, 1, (u, v) => [x + 0.101 * v * Math.sin(tau * u) * (1 + 0.085 * Math.cos(tau * u)),
    0.011 * v * Math.max(0, Math.cos(tau * u)) ** 4, 0.047 + 0.146 * v * Math.cos(tau * u)], 0x2c1927);
}

export function buildLeg(t: Tool, d: Design, side: number): Leg {
  const x = side * hipWidth;
  const thigh = t.joint([x, hipY, 0]), shin = t.joint([x, kneeY, 0]), boot = t.joint([x, ankleY, 0]);
  const frost = d.kind === "frost", ember = d.kind === "ember";
  const trousers = frost ? 0x30314f : 0x40243a;
  const wool = ember ? 0xffe3ef : trousers;
  t.use(thigh).lathe([
    [0.297, 0.062, 0.057, x, 0], [0.345, 0.077, 0.073, x, 0],
    [0.389, 0.086, 0.083, x, 0, ember ? gold : trousers], [0.404, 0.088, 0.086, x, 0, ember ? gold : trousers],
    [0.487, 0.109, 0.101, x, 0, ember ? d.skin : trousers], [0.581, 0.105, 0.098, x, 0, ember ? d.skin : trousers],
  ], wool, { seg: 10 });
  t.use(shin).lathe([
    [0.09, 0.072, 0.076, x, 0, d.boots], [0.158, 0.087, 0.082, x, 0, d.boots],
    [0.186, 0.085, 0.082, x, 0, d.boots], [0.19, 0.112, 0.101, x, 0, bronze],
    [0.203, 0.116, 0.105, x, 0, gold], [0.216, 0.11, 0.098, x, 0, ember ? d.coat : d.boots],
    [0.254, 0.098, 0.092, x, 0, frost ? fur : d.boots], [0.267, 0.097, 0.092, x, 0, frost ? fur : d.boots],
    [0.276, 0.081, 0.078, x, 0], [0.323, 0.086, 0.08, x, 0], [0.371, 0.076, 0.072, x, 0],
  ], wool, { seg: 10 });
  if (ember) jewel(t, [x, 0.221, 0.103], 0.048, 0.058, d);
  else {
    t.stem([[x - 0.066, 0.247, 0.064, 0.013], [x, 0.229, 0.103, 0.013], [x + 0.079, 0.21, 0.063, 0.013]],
      bronze, { ...metal, seg: 5 });
  }
  t.use(boot);
  shoe(t, d, side);
  t.mark(side > 0 ? "rightSole" : "leftSole", [x, 0, .047]);
  return { side, thigh, shin, boot };
}

function glove(t: Tool, d: Design, right: boolean, centre: V) {
  const [x, y, z] = centre;
  const fingers = d.kind === "ember" ? d.skin : mix(d.glove, 0xe79265, 0.12);
  if (right) {
    t.oval([x - 0.028, y, z - 0.013], [0.076, 0.077, 0.062], d.glove);
    for (let i = -1; i <= 1; i++) {
      const h = y + i * 0.034, dx = i * 0.011;
      t.stem([[x + dx - 0.017, h, z - 0.044, 0.024], [x + dx + 0.037, h, z - 0.029, 0.025],
        [x + dx + 0.056, h, z + 0.022, 0.021], [x + dx + 0.02, h, z + 0.051, 0.016]],
      fingers, { seg: 6 });
    }
    t.stem([[x - 0.079, y + 0.033, z + 0.008, 0.029], [x - 0.044, y + 0.066, z + 0.036, 0.031],
      [x + 0.008, y + 0.051, z + 0.053, 0.022], [x + 0.019, y + 0.038, z + 0.054, 0.012]], fingers, { seg: 6 });
  } else {
    t.oval(centre, [0.071, 0.047, 0.072], d.glove, { rotation: [-0.32, -0.22, 0.11] });
    for (let i = -1; i <= 1; i++) {
      const h = y + 0.011 * i, dx = 0.034 * i;
      t.stem([[x + dx, h, z + 0.025, 0.022], [x + dx * 1.39 - 0.02, h + 0.008, z + 0.083, 0.021],
        [x + dx * 1.56 - 0.042, h + 0.033, z + 0.128 - 0.017 * Math.abs(i), 0.014],
        [x + dx * 1.57 - 0.044, h + 0.041, z + 0.132 - 0.017 * Math.abs(i), 0.007]], fingers, { seg: 6 });
    }
    t.stem([[x + 0.035, y, z + 0.009, 0.027], [x + 0.073, y + 0.024, z + 0.053, 0.023],
      [x + 0.071, y + 0.056, z + 0.078, 0.014]], fingers, { seg: 6 });
  }
}

export function buildArm(t: Tool, d: Design, side: number, chest: number): Arm {
  const right = side > 0, ember = d.kind === "ember";
  const shoulderAt: V = [0.21 * side, 0.899, 0];
  const elbowAt: V = right ? [0.362, 0.733, 0.064] : [-0.354, 0.719, 0.022];
  const palm: V = right ? grip : [-0.48, 0.691, 0.218];
  const shoulder = t.joint(shoulderAt, chest), elbow = t.joint(elbowAt, shoulder), wrist = t.joint(palm, elbow);
  t.use(shoulder).stem([[...shoulderAt, 0.086], [0.271 * side, 0.855, 0.014, 0.124],
    [0.315 * side, 0.782, 0.024, 0.103], [...elbowAt, 0.098]],
  (u, v) => mix(d.coat, d.fold, 0.36 + 0.21 * Math.sin(tau * u) + 0.29 * v), { seg: 12 });
  const point = (v: number): V => [elbowAt[0] + (palm[0] - elbowAt[0]) * v,
    elbowAt[1] + (palm[1] - elbowAt[1]) * v, elbowAt[2] + (palm[2] - elbowAt[2]) * v];
  const bell = ember ? 0.141 : 0.109;
  t.use(elbow).stem([[...point(-0.11), 0.094], [...point(0.09), 0.116], [...point(0.33), 0.102],
    [...point(0.51), bell - 0.009], [...point(0.551), bell], [...point(0.646), bell + 0.003],
    [...point(0.665), bell - 0.01], [...point(0.672), 0.062]],
  (_u, v) => [d.fold, d.coat, d.coat, d.velvet, gold, gilt, bronze, d.fold][Math.round(v * 7)], { seg: 12 });
  t.stem([[...point(0.55), 0.072], [...point(0.707), 0.068], [...point(0.74), 0.075],
    [...point(0.785), 0.071], [...point(0.908), 0.058], [...palm, 0.046]],
  (_u, v) => [d.glove, d.glove, d.kind === "frost" ? fur : gold, d.kind === "frost" ? fur : bronze, d.glove, d.glove][Math.round(v * 5)],
  { seg: 9 });
  t.use(wrist);
  glove(t, d, right, palm);
  return { shoulder, elbow, wrist };
}
