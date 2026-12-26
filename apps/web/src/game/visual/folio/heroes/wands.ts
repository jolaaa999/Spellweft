import type { Knot, Tool, V } from "../sculpt";
import { type Design, bronze, gilt, gold, metal, mix, star, tau } from "./forms";
import { grip } from "./limbs";

// A local frame centred in the right palm. Positive height follows the shaft,
// positive depth faces the reader and the headpiece is tipped up towards the sky.
function at(h: number, x = 0, z = 0): V {
  return [grip[0] + 0.341 * h + 0.94 * x - 0.063 * z,
    grip[1] + 0.923 * h - 0.342 * x - 0.179 * z, grip[2] + 0.19 * h + 0.982 * z];
}

function handle(t: Tool, d: Design) {
  const bronzeWood = d.kind === "storm" ? bronze : 0x52283a;
  t.stem([[...at(-0.264), 0.008], [...at(-0.214), 0.046], [...at(-0.186), 0.042],
    [...at(-0.179), 0.05], [...at(-0.151), 0.032], [...at(0.112), 0.032],
    [...at(0.126), 0.048], [...at(0.153), 0.047], [...at(0.166), 0.032]],
  (_u, v) => [d.fire, d.gem, bronze, gold, bronzeWood, bronzeWood, gold, gilt, bronze][Math.round(v * 8)],
  { seg: 10, metal: 0.43, sharp: 0.57 });
}

function orrery(t: Tool, d: Design) {
  t.stem([[...at(0.144), 0.03], [...at(0.228), 0.044], [...at(0.254), 0.075],
    [...at(0.273), 0.073], [...at(0.294), 0.105], [...at(0.313), 0.087]],
  (_u, v) => [gold, bronze, gold, d.coat, gilt, bronze][Math.round(v * 5)], { ...metal, seg: 12 });
  const [x, y, z] = at(0.463);
  t.oval([x, y, z], [0.129, 0.137, 0.128], (u, v) => {
    const curl = 0.47 + 0.39 * Math.sin(tau * (2 * u + 1.43 * v)) + 0.23 * Math.cos(tau * (u - 0.68 * v));
    return mix(0x4020c8, d.fire, curl);
  }, { seg: 18, rows: 12, glow: 0.56, metal: 0.27, sharp: 0.48 });
  t.oval([x + 0.034, y + 0.089, z + 0.081], [0.041, 0.024, 0.033], 0xebffff,
    { seg: 8, rows: 4, glow: 0.79 });
  for (const s of [-1, 1]) {
    const arc: Knot[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = -0.18 + 2.86 * i / 16;
      arc.push([x + s * 0.177 * Math.sin(a), y - 0.154 * Math.cos(a) + s * 0.025 * Math.sin(a),
        z - 0.074 * Math.sin(a) * s + 0.044 * Math.cos(a), 0.028 * (1 - (i / 16) ** 3) + 0.001]);
    }
    t.stem(arc, gold, { ...metal, seg: 7 });
  }
  const orbit: Knot[] = [];
  for (let i = 0; i <= 23; i++) {
    const a = tau * i / 23;
    orbit.push([x + 0.184 * Math.sin(a), y + 0.089 * Math.sin(a) - 0.066 * Math.cos(a),
      z + 0.156 * Math.cos(a), 0.009]);
  }
  t.stem(orbit, gilt, { ...metal, seg: 5 });
  star(t, [x + 0.146, y + 0.111, z + 0.016], 0.063, 0.076, gilt, 4, [-0.57, 0, -0.24]);
  t.mark("tip", [x + 0.02, y + 0.135, z + 0.019]);
}

function snowflake(t: Tool, d: Design) {
  t.stem([[...at(0.145), 0.028], [...at(0.211, 0.031), 0.033], [...at(0.252, 0.026), 0.029],
    [...at(0.305, -0.031), 0.026], [...at(0.341, -0.036), 0.025], [...at(0.396), 0.024],
    [...at(0.431), 0.065]], gold, { ...metal, seg: 9 });
  const centre = at(0.471);
  const point = (a: number, r: number, w = 0, z = 0): V => {
    const vertical = Math.cos(a) * r - Math.sin(a) * w;
    return [centre[0] + Math.sin(a) * r + Math.cos(a) * w, centre[1] + 0.896 * vertical + 0.444 * z,
      centre[2] - 0.444 * vertical + 0.896 * z];
  };
  for (let i = 0; i < 6; i++) {
    const a = tau * i / 6 + 0.17;
    const levels = [[0.022, 0.022], [0.089, 0.052], [0.106, 0.048], [0.187, 0.001]];
    t.surface(5, 3, (u, v) => {
      const [r, width] = levels[Math.round(v * 3)];
      return point(a, r, Math.sin(tau * u) * width, Math.cos(tau * u) * width * 0.83);
    }, (u, v) => mix(0x1376c3, d.fire, v + 0.48 * Math.cos(tau * u * 2)), { glow: 0.33, sharp: 0.99 });
    for (const sign of [-1, 1]) {
      t.stem([[...point(a, 0.066), 0.014], [...point(a, 0.116, 0.068 * sign), 0.008]],
        d.fire, { seg: 5, glow: 0.41 });
    }
  }
  t.oval(centre, [0.067, 0.067, 0.067], 0xf0ffff, { seg: 8, rows: 5, glow: 0.77, sharp: 0.87 });
  t.mark("tip", point(0.17, 0.187));
}

function tuningFork(t: Tool, d: Design) {
  t.stem([[...at(0.143), 0.039], [...at(0.194), 0.047], [...at(0.211), 0.067],
    [...at(0.24), 0.063], [...at(0.278), 0.049], [...at(0.297), 0.055]],
  (_u, v) => [bronze, gold, bronze, gilt, bronze, gold][Math.round(v * 5)], { ...metal, seg: 10 });
  t.stem([[...at(0.391, -0.109), 0.036], [...at(0.321, -0.098), 0.043], [...at(0.292, -0.061), 0.043],
    [...at(0.286), 0.045], [...at(0.292, 0.061), 0.043], [...at(0.321, 0.098), 0.043],
    [...at(0.391, 0.109), 0.036]], gold, { ...metal, seg: 9 });
  for (const s of [-1, 1]) {
    const x = 0.109 * s;
    t.stem([[...at(0.365, x), 0.035], [...at(0.391, x), 0.039], [...at(0.424, x), 0.034],
      [...at(0.548, x), 0.034], [...at(0.575, x), 0.028], [...at(0.581, x), 0.015]],
    (_u, v) => [bronze, gold, d.gem, d.fire, 0xfffcd3, d.fire][Math.round(v * 5)], { seg: 8, glow: 0.4, metal: 0.54 });
  }
  t.stem([[...at(0.343, 0), 0.004], [...at(0.429, 0.029), 0.022], [...at(0.436, -0.027), 0.021],
    [...at(0.53), 0.002]], 0xfff8bf, { seg: 5, glow: 0.92, sharp: 1 });
  t.mark("tip", at(0.572));
}

export function wand(t: Tool, d: Design) {
  handle(t, d);
  if (d.kind === "ember") orrery(t, d);
  else if (d.kind === "frost") snowflake(t, d);
  else tuningFork(t, d);
}
