import type { Tool } from "../sculpt";
import { mix, tau } from "./carving";

/**
 * A continuous pointed cowl runs from the drooping tip at the nape, over the crown, around
 * the stitched lip and back into the shadow of the face. The aperture rises at the centre.
 */
export function cowl(t: Tool, cy: number, outer: number, edge: number, lining: number) {
  const hoops = [
    [-.439, .131, .007, .012], [-.343, .142, .149, .153], [-.235, .061, .303, .289],
    [-.113, .015, .38, .33], [.052, .015, .423, .354], [.199, -.003, .416, .341],
    [.272, -.016, .395, .315], [.284, -.018, .377, .291], [.251, -.018, .352, .278],
    [.107, -.021, .29, .24], [.089, -.019, .003, .004],
  ];
  t.surface(20, 10, (u, v) => {
    const [z, y, w, h] = hoops[Math.round(v * 10)];
    const a = u * tau, x = Math.sin(a), r = Math.cos(a);
    const crease = .986 + .033 * Math.cos(5 * a + v) - .021 * Math.cos(3 * a);
    const peak = .31 * Math.max(0, r) ** 10 * h;
    return [w * x * crease + .083 * (1 - v) ** 7, cy + y + h * r * crease + peak,
      z - .079 * x * x * v + .041 * r * v];
  }, (u, v) => {
    if (v >= .8) return lining;
    if (v >= .6) return v === .6 ? edge : mix(outer, edge, .4);
    return mix(outer, lining, .29 + .15 * Math.sin(u * tau * 4 + 4 * v) + .13 * Math.cos(u * tau * 3));
  });
}
