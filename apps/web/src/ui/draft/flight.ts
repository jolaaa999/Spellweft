// Coordinates in the 576 × 256 plate. The shortest version cuts away the
// outermost 35 units at the top and bottom. Keep all turning points inside.
type Point = readonly [number, number];
const point = (x: number, y: number) => (Math.round(x * 10) / 10) + " " + (Math.round(y * 10) / 10);
const tau = 2 * Math.PI;

function curve(steps: number, at: (t: number) => Point): string {
  let path = "";
  for (let i = 0; i <= steps; i++) path += (i ? "L" : "M") + point(...at(i / steps));
  return path;
}

export const fragments = [
  "rotate(0) scale(1.17 1.03)", "rotate(31) scale(.821 .89)", "rotate(149) scale(.821 .89)",
  "rotate(180) scale(1.17 1.03)", "rotate(211) scale(.821 .89)", "rotate(329) scale(.821 .89)",
];

export const gates = [123, 209, 295, 381].map((x, i) => ({
  x, transform: "translate(" + x + " 128) scale(" + (.8 + i * .1) + ")",
}));

// Four locations, the original impact and three subsequent jumps.
export const hits = [[83, 150], [213, 78], [342, 178], [480, 107]] as const;
export const links = hits.slice(1).map(([x, y], i) => {
  const [sx, sy] = hits[i];
  const dx = x - sx, dy = y - sy;
  const shape = [0, 7, -13, -7, -25, 19, 5, 14, -5, 0];
  return curve(9, t => {
    const k = Math.round(t * 9);
    const turn = shape[k] * (i % 2 ? -1 : 1);
    const along = t + (k === 4 ? .064 : k === 5 ? -.083 : 0);
    return [sx + dx * along - turn * dy / dx, sy + dy * along + turn];
  });
});

// Split into half turns for alternate near/far occlusion. Both ribbons live on
// the same axis and broaden as they wind away from the point of release.
export const coils = Array.from({ length: 10 }, (_, i) => {
  const turn = Math.floor(i / 2), side = i % 2;
  const offset = side * Math.PI;
  const from = Math.max(0, turn * .5 - .25), to = turn * .5 + .25;
  const shape = (t: number, edge: number): Point => {
    const u = from + (to - from) * t;
    const a = tau * u + offset;
    const y = 146 - 10 * u + (23 + u * 10) * Math.sin(a);
    const depth = Math.cos(a);
    return [68 + 167 * u + 11 * depth, y + edge * (6.2 + 4.7 * depth)];
  };
  const strip = curve(18, t => shape(t, -1)) + curve(18, t => shape(1 - t, 1)).replace(/^M/, "L") + "Z";
  return { strip, rim: curve(18, t => shape(t, -.56)), side, near: (turn + side) % 2 === 0 };
}).sort((a, b) => Number(a.near) - Number(b.near));

// Vary the angular velocity of the innermost current. The dim second bank
// of lines is a companion to the broader illuminated spiral.
export const currents = Array.from({ length: 4 }, (_, i) => {
  const at = (t: number, width: number): Point => {
    const a = i * tau / 4 + 4.5 * t + .67 * t * t;
    const r = 55 + 184 * t ** 1.51 + width * Math.sin(Math.PI * t);
    return [r * Math.cos(a), .315 * r * Math.sin(a)];
  };
  return {
    blade: curve(42, t => at(t, 1)) + curve(42, t => at(1 - t, 29)).replace(/^M/, "L") + "Z",
    edge: curve(42, t => at(t, 7)),
    wake: curve(42, t => at(t, 39)),
  };
});
