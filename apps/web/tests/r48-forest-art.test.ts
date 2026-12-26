import { describe, expect, it } from "vitest";
import { inlayTrail } from "../src/game/forest/oldRoad";
import { outcropAt, sculptForest } from "../src/game/forest/stoneEdge";
import { trailAt } from "../src/game/forestFloor";
import { crownAt, RIDGE_HEIGHT, type Facets } from "../src/game/ridgeModel";

function empty(): Facets {
  return { positions: [], colors: [], uvs: [], indices: [] };
}

function side(data: Facets, x: number, z: number, u: number, v: number): void {
  const k = data.positions.length / 3;
  data.positions.push(x, 0, z, u, 0, v, u, RIDGE_HEIGHT, v, x, RIDGE_HEIGHT, z);
  data.uvs.push(0.5, 0.18, 0.5, 0.18, 0.5, 0.71, 0.5, 0.71);
  for (let i = 0; i < 4; i++) data.colors.push(1, 1, 1, 1);
  data.indices.push(k, k + 2, k + 1, k, k + 3, k + 2);
}

function bounded(data: Facets): void {
  const n = data.positions.length / 3;
  expect(n).toBeLessThan(65536);
  expect(data.uvs.length).toBe(2 * n);
  expect(data.colors.length).toBe(4 * n);
  expect(data.indices.length % 3).toBe(0);
  expect(data.indices.every(i => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
  expect(data.positions.every(Number.isFinite)).toBe(true);
  expect(data.colors.every((v, i) => Number.isFinite(v) && (i % 4 !== 3 || v === 1))).toBe(true);
  expect(data.uvs.every(Number.isFinite)).toBe(true);
}

describe("R48 森林岩性与林下石径", () => {
  it("三个岩层剖面由世界位置确定，地脚不变，凸角退让且灯座不动", () => {
    const rock = new Set<number>();
    for (let k = -63; k < 64; k++) rock.add(outcropAt(k, 9).cleft);
    expect(rock.size).toBe(3);
    const solid = (i: number, j: number) => j === 1 && (i === 1 || i === 2 || i === 6);
    const cap = [1, 1, 1, 6, 1, 1];
    const faces = empty();
    side(faces, 1, 1, 2, 1);
    side(faces, 1, 2, 1, 1);
    sculptForest(cap, faces, { x: 0, z: 0, span: 16, solid });
    bounded(faces);
    expect(cap[0]).toBeGreaterThan(1.16);
    expect(cap[2]).toBeGreaterThan(1.16);
    expect(cap.slice(3)).toEqual(crownAt(6, 1, RIDGE_HEIGHT, true));
    expect(faces.positions.slice(0, 3)).toEqual([1, 0, 1]);
    expect(faces.positions.filter((_, i) => i % 3 === 1 && faces.positions[i] === 0)).toHaveLength(10);
    expect(faces.uvs.every((v, i) => i % 2 === 0 || (v >= 0.06 && v <= 0.86))).toBe(true);
    const column = (index: number) => faces.positions.slice(index * 24, index * 24 + 18);
    expect(column(0)).toEqual(column(9)); // 转角两面共用接缝上的 6 个顶点
  });

  it("破坏残格与整格之间不补大面，四个子段仍连到同一个岩顶折点", () => {
    const solid = (i: number, j: number) => j === 3 && (i === 1 || i === 2);
    const a = empty(), b = empty();
    side(a, 1, 3, 2, 3);
    for (let k = 0; k < 4; k++) side(b, 1 + k / 4, 3, 1.25 + k / 4, 3);
    sculptForest([], a, { x: 0, z: 0, span: 32, solid });
    sculptForest([], b, { x: 0, z: 0, span: 16, solid, intact: () => true });
    for (let i = 0; i < 4; i++) {
      expect(b.positions.slice(i * 48, i * 48 + 48)).toEqual(a.positions.slice(i * 24, i * 24 + 48));
    }
    const p = empty();
    side(p, 1, 3, 1.25, 3);
    const top = [1, 1, 3];
    sculptForest(top, p, { x: 0, z: 0, span: 16, solid, intact: () => false });
    expect(top).toEqual(crownAt(1, 3, RIDGE_HEIGHT, true));
    const contact = p.positions.slice(7 * 3, 7 * 3 + 3);
    expect(Math.hypot(contact[0] - top[0], contact[2] - top[2])).toBeLessThan(0.18);
  });

  it("极端破坏下不超过单批次 16 位索引容量", () => {
    const data = empty();
    const solid = (i: number, j: number) => (i + j) % 2 === 0;
    for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) {
      if (!solid(i, j)) continue;
      const x = i / 4, z = j / 4;
      side(data, x, z, x + 0.25, z);
      side(data, x + 0.25, z, x + 0.25, z + 0.25);
      side(data, x + 0.25, z + 0.25, x, z + 0.25);
      side(data, x, z + 0.25, x, z);
    }
    sculptForest([], data, { x: 0, z: 0, span: 16, solid });
    bounded(data);
    expect(data.indices.length).toBeGreaterThan(8192 * 6);
  });

  it("碎石只在可通行旧道里，角点须在净空和技能层外，三角面向上", () => {
    const marks = (x: number, z: number) => x * x + z * z < 25;
    const rock = (i: number, j: number) => i >= 25 || j === 3;
    const plate = (start: number, width: number) => {
      const b = empty();
      inlayTrail(b, start, start, width, rock, marks);
      return b;
    };
    const data = plate(-16, 32);
    bounded(data);
    expect(data).toEqual(plate(-16, 32));
    const p = data.positions;
    expect(p.length / 3).toBeGreaterThan(60);
    expect(p.length / 3).toBeLessThan(2850);
    for (let i = 0; i < p.length; i += 3) {
      const x = Math.floor(p[i]), z = Math.floor(p[i + 2]);
      expect(rock(x + 16, z + 16) || marks(x + 0.5, z + 0.5)).toBe(false);
      expect(trailAt(x + 0.5, z + 0.5)).toBeGreaterThanOrEqual(0.6);
      expect(p[i + 1]).toBeGreaterThan(0.05);
      expect(p[i + 1]).toBeLessThan(0.063);
    }
    for (let i = 0; i < data.indices.length; i += 3) {
      const [a, b, c] = data.indices.slice(i, i + 3).map(index => 3 * index);
      const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
      expect(up).toBeGreaterThan(0);
    }
  });
});
