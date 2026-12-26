import { describe, expect, it } from "vitest";
import { groveAt } from "../src/game/forest/canopy";
import { branch } from "../src/game/forest/canopyGeometry";
import { paintFoliage } from "../src/game/forest/canopyPaint";
import { growTree, hasOldTree, type ForestBatch, type Point } from "../src/game/forestGrowth";
import { hash2 } from "../src/game/noise";

class Tree implements ForestBatch {
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  readonly positions: Point[] = [];
  readonly intensity: number[] = [];

  vertex(x: number, y: number, z: number, c: number, tone: number) {
    const i = this.positions.length;
    this.positions.push([x, y, z]);
    this.uvs.push(.125, .125);
    this.intensity.push(tone * (.2126 * (c >> 16) + .7152 * ((c >> 8) & 255) + .0722 * (c & 255)));
    return i;
  }

  tile(i: number) {
    return Math.floor(this.uvs[2 * i] * 4) + 4 * Math.floor(this.uvs[2 * i + 1] * 4);
  }
}

function draw(x: number, z: number, size = hash2(x, z, 997), angle = hash2(x, z, 1009) * Math.PI * 2) {
  const tree = new Tree();
  growTree(tree, [0, 0, 0], x, z, size, angle);
  return tree;
}

function trees() {
  const stand = [];
  for (let z = -32.5; z < 32; z++) for (let x = -32.5; x < 32; x++) {
    if (hasOldTree(x, z)) stand.push({ x, z, ...groveAt(x, z) });
  }
  return stand;
}

describe("林冠轮廓与受光", () => {
  it("同一地点重建一致，控制单株预算，四种树形有不同的轮廓", () => {
    const sites = trees();
    const heights = new Map<string, number>(), widths = new Map<string, number>();
    let vertices = 0, triangles = 0;
    for (const { x, z, habit } of sites) {
      const tree = draw(x, z);
      vertices += tree.positions.length;
      triangles += tree.indices.length / 3;
      // 最宽的垂柳会额外长出悬枝。峰值和整片林地摊到每株上的成本分别约束。
      expect(tree.positions.length).toBeLessThan(520);
      expect(tree.indices.length / 3).toBeLessThan(540);
      expect(tree.positions.every(([u, y, v]) => Math.hypot(u, v) < 2.8 && y < 4.8 && y > -.6)).toBe(true);
      if (heights.has(habit)) continue;
      const sample = draw(x, z, .5, 0);
      heights.set(habit, Math.max(...sample.positions.map(p => p[1])));
      widths.set(habit, Math.max(...sample.positions.map(p => Math.hypot(p[0], p[2]))));
      expect(draw(x, z)).toEqual(tree);
    }
    expect(vertices / sites.length).toBeLessThan(480);
    expect(triangles / sites.length).toBeLessThan(500);
    expect(heights.size).toBe(4);
    expect(heights.get("cedar")!).toBeGreaterThan(heights.get("oak")! + .4);
    expect(heights.get("aspen")!).toBeGreaterThan(heights.get("oak")! + .3);
    expect(heights.get("oak")!).toBeGreaterThan(heights.get("willow")! + .3);
    expect(widths.get("willow")!).toBeGreaterThan(widths.get("aspen")! + .16);
    expect(new Set(sites.map(s => s.palette)).size).toBe(5);
  });

  it("冠体中每条边都由相反绕序的两个三角面共用，透明梢叶不承担主体", () => {
    for (const { x, z } of trees().slice(0, 32)) {
      const tree = draw(x, z);
      const edges = new Map<number, number>();
      const winding = new Map<number, number>();
      const scale = tree.positions.length;
      let fronds = 0;
      for (let i = 0; i < tree.indices.length; i += 3) {
        const a = tree.indices[i], b = tree.indices[i + 1], c = tree.indices[i + 2];
        const tile = tree.tile(a);
        if (tile === 5 || tile === 6 || tile === 12) fronds++;
        if (tile < 1 || tile > 3) continue;
        if (tile !== tree.tile(b) || tile !== tree.tile(c)) throw Error("冠面跨图格");
        for (const [u, v] of [[a, b], [b, c], [c, a]]) {
          const edge = Math.min(u, v) * scale + Math.max(u, v);
          edges.set(edge, (edges.get(edge) ?? 0) + 1);
          winding.set(edge, (winding.get(edge) ?? 0) + Math.sign(v - u));
        }
      }
      // 每面三条边、每边共享两次。比较冠体与梢叶，不把树干或根的面数算进来。
      expect(fronds).toBeGreaterThan(0);
      expect(edges.size * 2 / 3).toBeGreaterThan(fronds);
      expect(new Set(edges.values())).toEqual(new Set([2]));
      expect(new Set(winding.values())).toEqual(new Set([0]));
    }
  });

  it("老枝外伸，嫩梢高于冠心，根系扎进岩面以下", () => {
    for (const { x, z } of trees()) {
      const tree = draw(x, z);
      let crownTop = 0, crownRadius = 0, shootTop = 0, spread = 0, buried = 0;
      tree.positions.forEach(([u, y, v], i) => {
        const tile = tree.tile(i), r = Math.hypot(u, v);
        if (tile >= 1 && tile <= 3) {
          crownTop = Math.max(crownTop, y);
          crownRadius = Math.max(crownRadius, r);
        } else if ((tile === 5 || tile === 6) && tree.uvs[i * 2 + 1] < .3) {
          shootTop = Math.max(shootTop, y);
          spread = Math.max(spread, r);
        } else if (tile === 4 && y < -.35 && r > .27) {
          buried++;
        }
      });
      expect(spread).toBeGreaterThan(crownRadius + .16);
      expect(shootTop).toBeGreaterThan(crownTop + .23);
      expect(buried).toBeGreaterThanOrEqual(16);
    }
  });

  it("窄杨的主冠偏离根颈，伴生小蕨仍在一格内", () => {
    const aspens = trees().filter(s => s.habit === "aspen");
    expect(aspens.length).toBeGreaterThan(0);
    for (const { x, z } of aspens) {
      const tree = draw(x, z);
      const leader = tree.positions.filter((_, i) => tree.tile(i) === 2);
      const [u, , v] = leader.reduce((low, point) => point[1] < low[1] ? point : low);
      expect(Math.hypot(u, v)).toBeGreaterThan(.23);
      const fern = tree.positions.filter((_, i) => tree.tile(i) === 7 || tree.tile(i) === 8);
      expect(fern.length).toBeGreaterThanOrEqual(8);
      expect(fern.every(([u, y, v]) => Math.hypot(u, v) < .9 && y < .45)).toBe(true);
    }
  });

  it("相同入射光下根部的深苔比裸枝更暗", () => {
    const root = new Tree(), limb = new Tree();
    const points: Point[] = [[.62, -.43, .12], [.43, .008, 0], [.14, .38, 0]];
    branch(root, points, [.04, .12, .08], 4, 0, "root");
    branch(limb, points, [.04, .12, .08], 4, 0);
    expect(root.positions).toEqual(limb.positions);
    for (let i = 4; i < 8; i++) expect(root.intensity[i]).toBeLessThan(limb.intensity[i] * .84);
  });

  it("冠体西北迎光面比东南背光面更亮，主光不随树木朝向旋转", () => {
    for (const { x, z } of trees().slice(0, 16)) {
      for (const angle of [0, 1.3, 3, 4.9]) {
        const tree = draw(x, z, .5, angle);
        let light = 0, sun = 0, dark = 0, shade = 0;
        for (let i = 0; i < tree.positions.length; i++) {
          const tile = tree.tile(i);
          if (tile < 1 || tile > 3) continue;
          const west = .5 - (tree.uvs[2 * i] * 4 - tile), north = .5 - tree.uvs[2 * i + 1] * 4;
          if (west + north > .19) { light += tree.intensity[i]; sun++; }
          if (west + north < -.19) { dark += tree.intensity[i]; shade++; }
        }
        expect(light / sun).toBeGreaterThan(dark / shade * 1.16);
      }
    }
  });

  it("横生枝杈的截面垂直于局部切向，切换观察角不会只剩一条线", () => {
    const tree = new Tree();
    const points: Point[] = [[0, 0, 0], [1.3, .21, -.29], [1.61, .96, .09]];
    branch(tree, points, [.21, .13, .05], 6, 1.14);
    expect(tree.positions).toHaveLength(18);
    for (let i = 0; i < tree.positions.length; i++) {
      const j = Math.floor(i / 6);
      const p = points[Math.max(j - 1, 0)], q = points[Math.min(j + 1, 2)];
      const v = tree.positions[i].map((n, axis) => n - points[j][axis]);
      expect(Math.hypot(...v)).toBeGreaterThan(.04);
      expect(v.reduce((sum, n, axis) => sum + n * (q[axis] - p[axis]), 0)).toBeCloseTo(0, 8);
    }
  });

  it("三张冠面都有不透明底色与独立笔触，缩远时不露空洞", () => {
    const layouts = new Set<string>();
    for (const tile of [1, 2, 3]) {
      const fills: number[][] = [], brush: number[][] = [];
      const context = {
        fillRect(...v: number[]) { fills.push(v); },
        quadraticCurveTo(...v: number[]) { brush.push(v); },
        rotate(a: number) { brush.push([a]); },
        scale(x: number, y: number) { brush.push([x, y]); },
        save() {}, restore() {}, translate() {}, beginPath() {}, lineTo() {}, moveTo() {}, closePath() {}, fill() {},
      };
      paintFoliage(context as unknown as CanvasRenderingContext2D, tile, 256);
      expect(fills).toContainEqual([0, 0, 256, 256]);
      expect(brush.length).toBeGreaterThan(100);
      layouts.add(JSON.stringify(brush.slice(0, 30)));
    }
    expect(layouts.size).toBe(3);
  });
});
