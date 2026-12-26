import { describe, expect, it } from "vitest";
import { addRuin } from "../src/game/forest/ruin";
import type { ForestBatch, Point } from "../src/game/forestGrowth";

class MeshSample implements ForestBatch {
  readonly points: Point[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  vertex(x: number, y: number, z: number, hex: number, tone: number, opacity = 1): number {
    this.uvs.push(.125, .125);
    this.colors.push((hex >> 16) * tone / 255, ((hex >> 8) & 255) * tone / 255, (hex & 255) * tone / 255, opacity);
    return this.points.push([x, y, z]) - 1;
  }
}

function model(variant: number, foot: Point = [0, 0, 0], yaw = 0, scale = 1): MeshSample {
  const batch = new MeshSample();
  addRuin(batch, foot, variant, yaw, scale);
  return batch;
}

function area2(a: Point, b: Point, c: Point): number {
  const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
  const x = c[0] - a[0], y = c[1] - a[1], z = c[2] - a[2];
  return Math.hypot(v * z - w * y, w * x - u * z, u * y - v * x);
}

describe("R51 天象遗址", () => {
  it.each([0, 1, 2, 3])("款式 %i 有埋入岩面的窄底座，外沿和高度在净空预算内", variant => {
    const { points, indices } = model(variant);
    const base = points.filter(([, y]) => y <= 0);
    const radius = (p: Point) => Math.hypot(p[0], p[2]);
    expect(base.length).toBeGreaterThan(3);
    expect(Math.max(...base.map(radius))).toBeLessThan(.53);
    expect(Math.min(...points.map(p => p[1]))).toBeGreaterThanOrEqual(-.25);
    expect(Math.max(...points.map(radius))).toBeLessThanOrEqual(1.26);
    const height = Math.max(...points.map(p => p[1]));
    expect(height).toBeGreaterThanOrEqual(1.3);
    expect(height).toBeLessThanOrEqual(2.45);
    expect(points.length).toBeLessThanOrEqual(1500);
    expect(indices.length / 3).toBeLessThanOrEqual(1500);
  });

  it("合批保留已有顶点，静止、不透明、可沿视线淡出，三角形非退化", () => {
    const batch = new MeshSample();
    batch.vertex(-1, 2, 1, 0x888888, 1);
    for (const variant of [0, 1, 2, 3]) {
      const start = batch.points.length, offset = batch.indices.length;
      addRuin(batch, [2, 1, -3], variant, -.26, .94);
      const indices = batch.indices.slice(offset);
      expect(indices.length % 3).toBe(0);
      expect(indices.every(i => Number.isInteger(i) && i >= start && i < batch.points.length)).toBe(true);
      expect(new Set(indices).size).toBe(batch.points.length - start);
      let smallest = Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        smallest = Math.min(smallest,
          area2(batch.points[indices[i]], batch.points[indices[i + 1]], batch.points[indices[i + 2]]));
      }
      expect(smallest).toBeGreaterThan(1e-7);
    }
    expect(batch.uvs.slice(0, 2)).toEqual([.125, .125]);
    expect(batch.uvs.length).toBe(batch.points.length * 2);
    let weathered = 0;
    for (let i = 2; i < batch.uvs.length; i += 2) {
      const u = batch.uvs[i], v = batch.uvs[i + 1];
      if (u > .505 && u < .745 && v > .755 && v < .995) weathered++;
      else expect(u > 0 && u < .11 && v > 0 && v < .25).toBe(true);
    }
    expect(weathered).toBeGreaterThan(.6 * batch.points.length);
    expect(batch.colors.every((v, i) => i % 4 === 3 ? v === 1 : v >= 0 && v <= 1)).toBe(true);
  });

  it("区块重建时位姿和颜色可重现，转动后投影方向与尺度一致", () => {
    const yaw = .33, scale = .83, co = Math.cos(yaw), si = Math.sin(yaw);
    const foot: Point = [-8, 1.12, 32];
    for (const variant of [0, 1, 2, 3]) {
      const local = model(variant), placed = model(variant, foot, yaw, scale);
      expect(JSON.stringify(placed)).toBe(JSON.stringify(model(variant, foot, yaw, scale)));
      expect(placed.colors).not.toEqual(local.colors);
      const error = local.points.map(([x, y, z], i) => {
        const [a, b, c] = placed.points[i];
        return Math.hypot(a - foot[0] - scale * (co * x + si * z), b - foot[1] - scale * y,
          c - foot[2] - scale * (co * z - si * x));
      });
      expect(Math.max(...error)).toBeLessThan(1e-9);
    }
  });

  it("四种剪影分别保留轮心空洞、残拱断口、狭长斜碑和低矮宽盆", () => {
    const [wheel, gate, feather, basin] = [0, 1, 2, 3].map(i => model(i).points);
    expect(wheel.every(([x, y]) => Math.hypot(x, y - 1.34) > .35)).toBe(true);
    expect(wheel.some(([x, y]) => x > .9 && y > 1.3)).toBe(true);
    expect(gate.some(([x, y]) => x < -.6 && y > 1.5)).toBe(true);
    expect(gate.every(([x, y]) => x <= .3 || y < 1.2 || y > 1.32)).toBe(true);
    expect(feather.filter(([, y]) => y > 1).every(([x]) => Math.abs(x) < .75)).toBe(true);
    expect(feather.some(([x, y]) => x > .3 && y > 1.8)).toBe(true);
    expect(basin.some(([, y, z]) => y > .8 && z > .9)).toBe(true);
    expect(basin.every(([, y]) => y < 1.9)).toBe(true);
  });
});
