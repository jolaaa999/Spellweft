import { describe, expect, it } from "vitest";
import { addBiomeOrnament, type OrnamentBatch } from "../src/game/biomeOrnaments";

class Batch implements OrnamentBatch {
  readonly vertices: number[][] = [];
  readonly indices: number[] = [];
  vertex(x: number, y: number, z: number, color: number, tone: number): number {
    return this.vertices.push([x, y, z, color, tone]) - 1;
  }
}

const kinds = ["mine", "fungal", "ice", "ruins", "abyss"];

function build(biome: string, seed: number): Batch {
  const b = new Batch();
  addBiomeOrnament(b, biome, 0, 0, 0, 1, seed);
  return b;
}

function areaSquared(a: number[], b: number[], c: number[]) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  return (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2;
}

describe("群系标志物合批", () => {
  it.each(kinds)("%s 形态可复现，换种子有变化，分数种子不会被截断", biome => {
    const a = build(biome, 0.13);
    expect(a).toEqual(build(biome, 0.13));
    expect(a.vertices).not.toEqual(build(biome, 0.79).vertices);
    expect(a.vertices).not.toEqual(build(biome, 8131).vertices);
  });

  it.each(kinds)("%s 三角面预算、顶点范围、色阶与占地", biome => {
    const sample = build(biome, 57);
    console.info(biome, sample.indices.length / 3, "triangles", sample.vertices.length, "vertices");
    expect(new Set(sample.vertices.map(p => p[3])).size).toBeGreaterThan(5);
    for (const seed of [0, 0.0443, 0.44, 0.81, 1, 44, 882, 2 ** 31 - 1]) {
      const { indices, vertices } = build(biome, seed);
      expect(indices.length % 3).toBe(0);
      expect(indices.length / 3).toBeLessThan(160);
      expect(indices.length).toBeGreaterThan(0);
      expect(indices.every(i => Number.isInteger(i) && i >= 0 && i < vertices.length)).toBe(true);
      expect(vertices.every(v => v.every(Number.isFinite))).toBe(true);
      expect(vertices.every(([x, y, z, color, tone]) => Math.hypot(x, z) < 0.5 && y >= -0.06 && y <= 1.1
        && tone > 0 && tone <= 1 && Number.isInteger(color) && color >= 0 && color <= 0xffffff)).toBe(true);
      expect(vertices.some(p => p[1] < 0)).toBe(true);
      expect(vertices.some(p => p[1] > 0.65)).toBe(true);
      let min = Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        min = Math.min(min, areaSquared(vertices[indices[i]], vertices[indices[i + 1]], vertices[indices[i + 2]]));
      }
      expect(min).toBeGreaterThan(1e-12);
    }
  });

  it("重建时前序地物数量不会影响后续地物，缩放位移以接触点为原点", () => {
    const merged = new Batch();
    merged.vertex(101, 0, 22, 0xffeedd, 1);
    for (const biome of kinds) {
      const v = merged.vertices.length;
      const i = merged.indices.length;
      const isolated = build(biome, 0.315);
      addBiomeOrnament(merged, biome, -8.2, 1.05, 7.3, 0.75, 0.315);
      expect(merged.indices.slice(i).map(index => index - v)).toEqual(isolated.indices);
      expect(merged.vertices.slice(v).every(([x, y, z, color, tone], j) => {
        const p = isolated.vertices[j];
        return Math.abs(x + 8.2 - 0.75 * p[0]) < 1e-9 && Math.abs(y - 1.05 - 0.75 * p[1]) < 1e-9 &&
          Math.abs(z - 7.3 - 0.75 * p[2]) < 1e-9 && color === p[3] && tone === p[4];
      })).toBe(true);
    }
  });

  it("已有地物的森林、边界和无效缩放不追加数据", () => {
    const batch = new Batch();
    for (const biome of ["forest", "frontier", "unknown"]) addBiomeOrnament(batch, biome, 0, 1, 2, 1, 0.2);
    for (const scale of [0, -1, Infinity, NaN]) addBiomeOrnament(batch, "ice", 0, 1, 2, scale, 0);
    expect(batch.vertices).toEqual([]);
    expect(batch.indices).toEqual([]);
  });
});
