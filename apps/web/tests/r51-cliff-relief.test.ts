import { describe, expect, it } from "vitest";
import { sculptForest, type CapSupport } from "../src/game/forest/stoneEdge";
import { crownAt, RIDGE_HEIGHT, type Facets } from "../src/game/ridgeModel";

const edge = (x: number, z: number, dx: number, dz: number, phase = 0.5) => {
  const a = x + dx, b = z + dz;
  return {
    positions: [x, 0, z, a, 0, b, a, RIDGE_HEIGHT, b, x, RIDGE_HEIGHT, z],
    uvs: [phase, 0.18, phase, 0.18, phase, 0.71, phase, 0.71],
    colors: Array<number>(16).fill(1),
    indices: [0, 2, 1, 0, 3, 2],
  };
};

const shore: CapSupport = { x: -8, z: -8, span: 16, solid: (_, j) => j >= 8 };
const chip: CapSupport = { ...shore, intact: () => false };

function shoreFaces(count = 16): Facets {
  const out: Facets = { positions: [], colors: [], uvs: [], indices: [] };
  for (let i = 0; i < count; i++) {
    const side = edge(i % 16 - 8, 0, 1, 0);
    out.positions.push(...side.positions);
    out.uvs.push(...side.uvs);
    out.colors.push(...side.colors);
    out.indices.push(...side.indices.map(v => v + i * 4));
  }
  return out;
}

describe("R51 森林岩脊的实心边界与受光", () => {
  it("开凿成四分之一格直角，两边从地脚到岩唇的六层顶点都闭合", () => {
    for (const [x, z] of [[0.5, 0], [-1, 0.25], [1.25, 1.5], [-2.75, 0.5]]) {
      const a = edge(x - 0.25, z, 0.25, 0), b = edge(x, z, 0, 0.25);
      sculptForest([], a, chip);
      sculptForest([], b, chip);
      const gap = Math.max(...b.positions.slice(0, 18).map((v, i) => Math.abs(v - a.positions[24 + i])));
      expect(gap).toBeLessThan(1e-7);
      expect(a.positions.slice(24, 27)).toEqual([x, 0, z]);
    }
  });

  it("整面与邻块细分面接续同一层理和岩纹，纹理不因输入格相位而跳变", () => {
    const a = edge(-1, 0, 1, 0, 0.31), b = edge(0, 0, 0.25, 0, 0.78);
    const bank = { x: -8, z: 0, span: 8, solid: (_: number, j: number) => j >= 0 };
    sculptForest([], a, bank);
    sculptForest([], b, { ...bank, x: 0, intact: () => true });
    expect(a.positions.slice(96, 120)).toEqual(b.positions.slice(0, 24));
    expect(a.uvs.slice(64, 76)).toEqual(b.uvs.slice(0, 12));
  });

  it("直墙连续起伏，额外浮雕高度受限", () => {
    const faces = shoreFaces();
    sculptForest([], faces, shore);
    const relief: number[] = [];
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) {
      const peak = faces.positions[(i * 5 + j) * 24 + 13];
      relief.push(peak - crownAt(i - 8 + j / 4, 0, RIDGE_HEIGHT, true)[1]);
    }
    expect(Math.max(...relief) - Math.min(...relief)).toBeGreaterThan(0.18);
    expect(Math.max(...relief)).toBeLessThan(0.4);
  });

  it("朝向左上日光的岩肩比背面明亮", () => {
    const front = edge(0, 0, 1, 0), back = edge(1, 0, -1, 0);
    sculptForest([], front, shore);
    sculptForest([], back, { ...shore, solid: (_, j) => j < 8 });
    expect(back.colors[2 * 32 + 12]).toBeGreaterThan(front.colors[2 * 32 + 12]);
  });

  it("不抬高独立灯座，也不在上面生根", () => {
    for (let x = -7; x <= 6; x++) {
      const pillar = edge(x, 1, 1, 0);
      const cap = [x, 1, 1];
      sculptForest(cap, pillar, { ...shore, solid: (i, j) => i === x + 8 && j === 9 });
      expect(cap).toEqual(crownAt(x, 1, RIDGE_HEIGHT, true));
      expect(pillar.positions[13]).toBeCloseTo(cap[1] + 0.016);
      expect(pillar.positions).toHaveLength(5 * 24);
    }
  });

  it("浅根附着完整岸壁，开凿后不在破口留悬空网格，批次重建稳定", () => {
    const a = shoreFaces(), b = shoreFaces(), c = shoreFaces();
    sculptForest([], a, shore);
    sculptForest([], b, shore);
    sculptForest([], c, chip);
    expect(a).toEqual(b);
    const stripVertices = 16 * 5 * 8;
    expect(a.positions.length / 3).toBeGreaterThan(stripVertices);
    expect(a.positions.length / 3).toBeLessThan(stripVertices * 1.25);
    const roots: number[] = [];
    for (let i = stripVertices * 4; i < a.colors.length; i += 4) {
      if (a.colors[i] > 1.4 * a.colors[i + 2]) roots.push(a.colors[i]);
    }
    expect(roots.length).toBeGreaterThan(0);
    expect(Math.max(...roots)).toBeLessThan(0.85);
    expect(c.positions.length / 3).toBe(stripVertices);
    expect(a.positions.slice(stripVertices * 3).every((v, i) => i % 3 !== 1 || v > 0)).toBe(true);
  });

  it("台岩只朝完整空地探出，不能封住邻格局部破口", () => {
    const toes = (support: CapSupport) => {
      const data = shoreFaces();
      sculptForest([], data, support);
      const reach: number[] = [];
      for (let i = 16 * 5 * 24; i < data.positions.length; i += 3) {
        if (data.positions[i + 1] === 0.025) reach.push(-data.positions[i + 2]);
      }
      return reach;
    };
    const points = toes(shore);
    expect(points.length).toBeGreaterThan(0);
    expect(Math.max(...points)).toBeLessThanOrEqual(0.21);
    expect(toes({ ...shore, solid: () => true })).toHaveLength(0);
    expect(toes(chip)).toHaveLength(0);
  });

  it("细化保护阈值两侧均保留 16 位索引和侧壁贴图带", () => {
    for (const count of [1300, 1301, 3600]) {
      const data = shoreFaces(count);
      sculptForest([], data, shore);
      const n = data.positions.length / 3;
      expect(n).toBeLessThan(65536);
      expect(data.indices.every(i => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
      expect(data.positions.every(Number.isFinite)).toBe(true);
      expect(data.colors.length).toBe(4 * n);
      expect(data.uvs.length).toBe(2 * n);
      expect(data.uvs.every((v, i) => i % 2 === 0 || (v >= 0.06 && v <= 0.86))).toBe(true);
    }
  });
});
