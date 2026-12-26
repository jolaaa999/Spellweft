import { describe, expect, it } from "vitest";
import {
  decorateWallBuffers,
  WALL_TONE_PARAMS,
  wallHashUnit,
  wallMirrorState,
  wallToneAt,
  wallValueNoise,
  wallWarpU,
  wallWarpV,
} from "../src/game/wallVariation.ts";

/**
 * 墙体纹理变体的硬约束。
 *
 * 这里钉住四件事：
 * 1. 可复现：同一世界坐标永远得到同一变体（不吃随机数、不吃加载顺序）；
 * 2. 不越界：图集路径的镜像不许把 UV 推出图块矩形（否则会采到邻格像素）；
 * 3. 连续：材质包路径的扭曲只依赖顶点世界坐标，共享顶点相位一致，不会出现接缝；
 * 4. 不破坏 alpha：顶点色只调制 rgb，第 4 个分量（透明度）必须原样保留。
 */

/** 造一组"一条墙面上的一格"的四边形缓冲：4 顶点，位置与颜色/UV 一一对应 */
function makeQuad(x0: number, z0: number, x1: number, z1: number, u: readonly number[]) {
  // 顶点顺序与 worldScene 的 pushTop/pushSide 一致：(x0,z0) (x0,z1) (x1,z1) (x1,z0)
  const positions = [x0, 1, z0, x0, 1, z1, x1, 1, z1, x1, 1, z0];
  const colors = [1.0, 0.9, 0.8, 1.0, 1.0, 0.9, 0.8, 1.0, 1.0, 0.9, 0.8, 1.0, 1.0, 0.9, 0.8, 1.0];
  const uvs = [...u];
  return { positions, colors, uvs };
}

describe("墙体变体：可复现", () => {
  it("同一世界坐标重复调用结果一致", () => {
    for (const [x, z] of [[0, 0], [3.5, -7.25], [-12.75, 40.5]] as const) {
      expect(wallToneAt(x, z)).toBe(wallToneAt(x, z));
      expect(wallWarpU(x, z)).toBe(wallWarpU(x, z));
      expect(wallWarpV(x, z)).toBe(wallWarpV(x, z));
      expect(wallMirrorState(x, z, 1)).toBe(wallMirrorState(x, z, 1));
    }
  });

  it("与调用顺序无关（没有隐藏递增状态）", () => {
    const first = wallToneAt(5, 5);
    wallToneAt(100, -100);
    wallValueNoise(0.3, 0.7, 41);
    expect(wallToneAt(5, 5)).toBe(first);
  });

  it("反向坐标也稳定（不出现 -0 / 负数取整漂移）", () => {
    expect(wallToneAt(-0.5, -0.5)).toBeCloseTo(wallToneAt(-0.5, -0.5), 12);
    expect(Number.isFinite(wallMirrorState(-0.5, 0.5, 1))).toBe(true);
  });
});

describe("墙体变体：幅度与连续性", () => {
  it("明度调制在 0.9..1.1 之间，不会把墙压黑或过曝", () => {
    for (let i = 0; i < 400; i += 1) {
      const tone = wallToneAt((i % 20) * 1.7 - 16, Math.floor(i / 20) * 1.9 - 18);
      expect(tone).toBeGreaterThan(0.88);
      expect(tone).toBeLessThan(1.12);
    }
  });

  /**
   * ISSUE-101：旧断言只取 200 个步长为 3 的样点、且只比 (x,z)-(x+1,z) 一个方向，
   * 实测最大差 0.022782，而真实最坏值 0.029782 —— 低估 23.5%，根本守不住门禁。
   * 现在改成「±x/±z 四邻居 + 0.5 世界单位步长」的密集采样，范围 ±60。
   *
   * 真实最坏值由独立复算得到（不 import 实现里的期望值）：
   *   最坏点 (17,0) → (18,0)：明度 1.007110849 / 0.977329207，差 0.029781641。
   * 相邻格差的下限由「±9% 明度调制」这组参数决定：
   *   明度 = 1 + (coarse-0.5)*0.13 + (fine-0.5)*0.05，相邻 1 单位的差值受频率与幅度共同约束。
   */
  it("相邻格明度差不超过已复算的真实最坏值（四邻居 + 0.5 步长密集采样）", () => {
    /** 金色最坏值：曲线形状一旦变化，下面的 toBeCloseTo 立刻红 */
    const TRUE_WORST_NEIGHBOR_DIFF = 0.029781641;
    let worst = -1;
    let worstWhere = "";
    let worstA = Number.NaN;
    let worstB = Number.NaN;
    for (let x = -60; x <= 60 + 1e-9; x += 0.5) {
      for (let z = -60; z <= 60 + 1e-9; z += 0.5) {
        const here = wallToneAt(x, z);
        const neighbors: Array<[string, number, number]> = [
          ["+x", x + 1, z],
          ["-x", x - 1, z],
          ["+z", x, z + 1],
          ["-z", x, z - 1],
        ];
        for (const [dir, nx, nz] of neighbors) {
          const there = wallToneAt(nx, nz);
          const diff = Math.abs(here - there);
          if (diff > worst) {
            worst = diff;
            worstWhere = `(${x}, ${z}) ${dir}`;
            worstA = here;
            worstB = there;
          }
        }
      }
    }
    // 失败时打印最坏点坐标与两格取值，便于直接定位是哪段噪声参数变陡了
    const detail = `最坏相邻格差 ${worst} 出现在 ${worstWhere}，两格明度 = ${worstA} / ${worstB}`;
    expect(worst, detail).toBeLessThanOrEqual(TRUE_WORST_NEIGHBOR_DIFF + 1e-6);
    // 同时把真实最坏值本身钉成契约，避免"阈值放宽"式假绿
    expect(worst, detail).toBeCloseTo(TRUE_WORST_NEIGHBOR_DIFF, 6);
    // 极小值兜底：曲线若被改平，差值会塌到 0，这里也必须红
    expect(worst, detail).toBeGreaterThan(0.02);
  });

  it("明度调制确实在变化（常量实现必须被判红）", () => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 400; i += 1) {
      const tone = wallToneAt((i % 20) * 2.9 - 29, Math.floor(i / 20) * 3.1 - 31);
      if (tone < min) min = tone;
      if (tone > max) max = tone;
    }
    // 若变体退化成常量（例如 return 1），极差会是 0，这里直接判红
    expect(max - min).toBeGreaterThan(0.05);
    expect(Math.abs(max - 1)).toBeGreaterThan(0.005);
  });

  it("UV 相位漂移确实非零（否则等于没做域扭曲）", () => {
    let peak = 0;
    for (let i = 0; i < 400; i += 1) {
      const x = (i % 20) * 2.3 - 20;
      const z = Math.floor(i / 20) * 2.7 - 20;
      peak = Math.max(peak, Math.abs(wallWarpU(x, z)));
    }
    expect(peak).toBeGreaterThan(0.05);
  });

  it("UV 扭曲幅度有界（不会把贴图拉成漩涡）", () => {
    for (let i = 0; i < 400; i += 1) {
      const x = (i % 20) * 2.3 - 20;
      const z = Math.floor(i / 20) * 2.7 - 20;
      expect(Math.abs(wallWarpU(x, z))).toBeLessThanOrEqual(0.35);
      expect(Math.abs(wallWarpV(x, z))).toBeLessThanOrEqual(0.25);
    }
  });

  it("镜像状态只落在 0..3", () => {
    for (let i = 0; i < 300; i += 1) {
      const state = wallMirrorState((i % 10) * 4, Math.floor(i / 10) * 4, 1);
      expect(state).toBeGreaterThanOrEqual(0);
      expect(state).toBeLessThanOrEqual(3);
      expect(Number.isInteger(state)).toBe(true);
    }
  });

  it("同一 2×2 格块内镜像状态一致（避免逐格翻转的琐碎花纹）", () => {
    const base = wallMirrorState(0.5, 0.5, 1);
    expect(wallMirrorState(1.5, 0.5, 1)).toBe(base);
    expect(wallMirrorState(0.5, 1.5, 1)).toBe(base);
    expect(wallMirrorState(1.5, 1.5, 1)).toBe(base);
  });
});

/**
 * ISSUE-101：这一组用**写死的金色样本**（golden values）验证确定性规则，
 * 不从 wallVariation 里 import 期望值再自比 —— 幅度、频率、盐值、块尺寸任一被改，这里必须红。
 * 样本值由独立复算得到（幅值口径见 wallVariation.ts 的 ±9% 调制注释）。
 */
describe("墙体变体：独立固定样本（金色值，不复用实现自比）", () => {
  it("相邻格纹理选择：同一 2×2 块内镜像状态一致，且与金色值相符", () => {
    // 2×2 块 (0,0) 覆盖世界 [0,2)×[0,2)：四角必须同状态
    for (const [x, z] of [[0.5, 0.5], [1.5, 0.5], [0.5, 1.5], [1.5, 1.5]] as const) {
      expect(wallMirrorState(x, z, 1), `(${x}, ${z}) 应与块内一致`).toBe(0);
    }
    // 相邻块必须换状态（金色值，不是用实现算出来的）
    expect(wallMirrorState(17, 0, 1)).toBe(2);
    expect(wallMirrorState(18, 0, 1)).toBe(3);
    expect(wallMirrorState(-0.5, -0.5, 1)).toBe(1);
    // 负坐标不能退化成同一块（floor 而非 trunc）
    expect(wallMirrorState(-0.5, -0.5, 1)).not.toBe(wallMirrorState(0.5, 0.5, 1));
  });

  it("确定性哈希：同坐标同结果、不同坐标不同结果、值域 [0,1)", () => {
    expect(wallHashUnit(0, 0, 17)).toBeCloseTo(0.25849219691, 11);
    expect(wallHashUnit(0, 0, 17)).toBe(wallHashUnit(0, 0, 17));
    expect(wallHashUnit(0, 0, 19)).toBeCloseTo(0.297637353651, 11);
    expect(wallHashUnit(1, 0, 17)).toBeCloseTo(0.830280239228, 12);
    // 不同坐标 / 不同 salt 必须是不同结果
    expect(wallHashUnit(0, 0, 17)).not.toBe(wallHashUnit(1, 0, 17));
    expect(wallHashUnit(0, 0, 17)).not.toBe(wallHashUnit(0, 0, 19));
    // 同一整数格内恒定（小数部分被截断），跨格不同
    expect(wallHashUnit(2.9, 3.4, 17)).toBe(wallHashUnit(2, 3, 17));
    expect(wallHashUnit(2.9, 3.4, 17)).not.toBe(wallHashUnit(3, 3, 17));
    for (let i = 0; i < 100; i += 1) {
      const value = wallHashUnit(i, -i, 41);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("墙体变体数量：镜像状态恰好覆盖 4 种朝向（不是 2 种，也不是 8 种）", () => {
    const seen = new Set<number>();
    for (let bx = -40; bx < 40; bx += 2) {
      for (let bz = -40; bz < 40; bz += 2) seen.add(wallMirrorState(bx + 0.5, bz + 0.5, 1));
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });

  it("明度差异幅度：单点落在 0.91..1.09（±9% 参数决定），实测极值为金色值", () => {
    // 幅度 = ±(0.13/2 + 0.05/2) = ±0.09 ⇒ 理论区间 [0.91, 1.09]
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = -100; x <= 100 + 1e-9; x += 0.25) {
      for (let z = -100; z <= 100 + 1e-9; z += 0.25) {
        const tone = wallToneAt(x, z);
        if (tone < lo) lo = tone;
        if (tone > hi) hi = tone;
      }
    }
    expect(lo).toBeGreaterThanOrEqual(0.91);
    expect(hi).toBeLessThanOrEqual(1.09);
    // 金色极值（±100 范围、0.25 步长）：幅度或频率一改就会偏离
    expect(lo).toBeCloseTo(0.917937757, 6);
    expect(hi).toBeCloseTo(1.079735691, 6);
    // 极差必须接近理论满幅：退化成常量/半幅时这里直接红
    expect(hi - lo).toBeGreaterThan(0.15);
  });
});


describe("墙体变体：烘焙顶点缓冲", () => {
  it("材质包路径：UV 被确定性平移，颜色明度被调制，alpha 原样保留", () => {
    const quad = makeQuad(2, 3, 3, 4, [2, 0, 2, 1, 3, 1, 3, 0]);
    const before = { colors: [...quad.colors], uvs: [...quad.uvs] };
    decorateWallBuffers(quad.positions, quad.colors, quad.uvs, true);

    expect(quad.uvs[0]).toBeCloseTo(before.uvs[0] + wallWarpU(2, 3), 10);
    expect(quad.uvs[1]).toBeCloseTo(before.uvs[1] + wallWarpV(2, 3), 10);
    const changed = quad.colors.filter((c, idx) => idx % 4 !== 3 && Math.abs(c - 1.0) > 1e-6);
    expect(changed.length).toBeGreaterThan(0); // 常量明度会让这里变红
    for (let v = 0; v < 4; v += 1) {
      expect(quad.colors[v * 4 + 3]).toBe(1);
      expect(quad.colors[v * 4]).toBeCloseTo(before.colors[v * 4] * wallToneAt(quad.positions[v * 3], quad.positions[v * 3 + 2]), 10);
    }
  });

  it("材质包路径：相邻两格共享顶点的相位一致（无接缝）", () => {
    const left = makeQuad(0, 0, 1, 1, [0, 0, 0, 1, 1, 1, 1, 0]);
    const right = makeQuad(1, 0, 2, 1, [1, 0, 1, 1, 2, 1, 2, 0]);
    decorateWallBuffers(left.positions, left.colors, left.uvs, true);
    decorateWallBuffers(right.positions, right.colors, right.uvs, true);
    // left 的第 4 个顶点与 right 的第 1 个顶点是同一个世界点 (1,0)：
    // 平移量只依赖世界坐标，所以两个四边形在共享顶点上必须得到完全相同的 UV，
    // 否则整面墙会在每格边界处出现错位接缝。
    expect(left.uvs[6]).toBeCloseTo(1 + wallWarpU(1, 0), 10);
    expect(right.uvs[0]).toBeCloseTo(1 + wallWarpU(1, 0), 10);
    expect(left.uvs[6]).toBeCloseTo(right.uvs[0], 10);
    expect(left.uvs[7]).toBeCloseTo(right.uvs[1], 10);
  });

  it("图集路径：UV 只做矩形内镜像，绝不越出原图块范围", () => {
    for (let i = 0; i < 60; i += 1) {
      const x = (i % 8) * 2;
      const z = Math.floor(i / 8) * 2;
      const quad = makeQuad(x, z, x + 1, z + 1, [0.25, 0.125, 0.25, 0.375, 0.5, 0.375, 0.5, 0.125]);
      decorateWallBuffers(quad.positions, quad.colors, quad.uvs, false, null, 1);
      for (let k = 0; k < 8; k += 2) {
        expect(quad.uvs[k]).toBeGreaterThanOrEqual(0.25 - 1e-9);
        expect(quad.uvs[k]).toBeLessThanOrEqual(0.5 + 1e-9);
        expect(quad.uvs[k + 1]).toBeGreaterThanOrEqual(0.125 - 1e-9);
        expect(quad.uvs[k + 1]).toBeLessThanOrEqual(0.375 + 1e-9);
      }
    }
  });

  it("图集路径：确实产生了镜像变体（不是空操作）", () => {
    let mirrored = 0;
    for (let i = 0; i < 200; i += 1) {
      const x = i * 2;
      const quad = makeQuad(x, 0, x + 1, 1, [0, 0, 0, 1, 1, 1, 1, 0]);
      decorateWallBuffers(quad.positions, quad.colors, quad.uvs, false, null, 1);
      if (quad.uvs[0] !== 0 || quad.uvs[1] !== 0) mirrored += 1;
    }
    expect(mirrored).toBeGreaterThan(100);
    expect(mirrored).toBeLessThan(200);
  });

  it("空缓冲不抛错", () => {
    expect(() => decorateWallBuffers([], [], [], true)).not.toThrow();
    expect(() => decorateWallBuffers([], [], [], false)).not.toThrow();
  });
});

/**
 * 侧壁 V 裁切带的回归（对应 Review 的 P2-2）。
 *
 * 侧壁贴图整张带黑边，worldScene 抬 UV 时只采 [SIDE_V_BOTTOM, SIDE_V_TOP] = [0.06, 0.86]
 * 这条带（见 forestMaterials.ts:252-253）。纵向扭曲把 V 推出带外时，wrap=repeat 会回卷到
 * 黑边区，墙根就出现成片暗带。这里钉住两条：侧壁 V 永远留在带内；顶面的世界坐标 UV 不被误夹。
 */
describe("墙体变体：侧壁 V 不越出裁切带（P2-2）", () => {
  /** 与 forestMaterials.ts 的 SIDE_V_BOTTOM / SIDE_V_TOP 保持一致（下一条用例会核对） */
  const V_BOTTOM = 0.06;
  const V_TOP = 0.86;
  /** 与 worldScene 的 sideTileUv = 1 / TILE_UNITS.wallSide 一致 */
  const SIDE_TILE_UV = 1 / 2.4;

  /**
   * 按 worldScene.pushSide 造一段侧壁缓冲：每格 4 顶点，V 只取带两端。
   * alongZ=true 复刻"沿 Z 延伸的墙"那一支（U 取 z 坐标），两条分支都要覆盖。
   */
  function pushSideQuad(
    positions: number[],
    colors: number[],
    uvs: number[],
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    alongZ: boolean,
  ): void {
    positions.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 1, z0);
    for (let i = 0; i < 4; i += 1) colors.push(1, 1, 1, 1);
    const a0 = (alongZ ? z0 : x0) * SIDE_TILE_UV;
    const a1 = (alongZ ? z1 : x1) * SIDE_TILE_UV;
    uvs.push(a0, V_BOTTOM, a1, V_BOTTOM, a1, V_TOP, a0, V_TOP);
  }

  it("裁切带常量与 forestMaterials 的导出值一致（防止两处漂移）", async () => {
    // 只读源码文本，不真的 import：forestMaterials 会连带拉进 @babylonjs/core，
    // 在 node 环境下既慢又没必要——这里要钉的只是那两个数字。
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../src/game/forestMaterials.ts", import.meta.url), "utf8");
    const readConst = (name: string): number => {
      const matched = new RegExp(name + "\\s*=\\s*([0-9.]+)").exec(source);
      expect(matched).not.toBeNull();
      return Number(matched?.[1]);
    };
    expect(readConst("SIDE_V_BOTTOM")).toBeCloseTo(V_BOTTOM, 10);
    expect(readConst("SIDE_V_TOP")).toBeCloseTo(V_TOP, 10);
  });

  it("4 万侧壁顶点：扭曲后 v 全部落在 [0.06, 0.86]，且上下两种越界都被夹回", () => {
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    for (let row = 0; row < 100; row += 1) {
      for (let col = 0; col < 100; col += 1) {
        const x0 = col * 2.4 + row * 0.37; // 错开一点，避免所有格落在同一相位
        const z0 = row * 2.4;
        // 一半沿 X、一半沿 Z，两条 pushSide 分支都覆盖
        const alongZ = row % 2 === 1;
        pushSideQuad(positions, colors, uvs, x0, z0, alongZ ? x0 : x0 + 2.4, alongZ ? z0 + 2.4 : z0, alongZ);
      }
    }
    expect(uvs.length / 2).toBe(40000);

    // 先算出"不夹取会怎样"：必须真的存在被推出的顶点，否则这条用例是空跑
    let escapedLow = 0;
    let escapedHigh = 0;
    let unwarpedU = 0;
    for (let v = 0; v < uvs.length / 2; v += 1) {
      const x = positions[v * 3];
      const z = positions[v * 3 + 2];
      const rawV = uvs[v * 2 + 1] + wallWarpV(x, z);
      if (rawV < V_BOTTOM) escapedLow += 1;
      if (rawV > V_TOP) escapedHigh += 1;
      if (Math.abs(wallWarpU(x, z)) > 1e-6) unwarpedU += 1;
    }
    // 底边贴在 0.06、顶边贴在 0.86，任何反向偏移都会越界，所以两类越界都必须存在
    expect(escapedLow).toBeGreaterThan(0);
    expect(escapedHigh).toBeGreaterThan(0);
    expect(unwarpedU).toBe(40000); // U 扭曲仍然生效，没被顺手关掉

    const before = [...uvs];
    decorateWallBuffers(positions, colors, uvs, true, [V_BOTTOM, V_TOP], 1);

    let outOfBand = 0;
    let minV = Infinity;
    let maxV = -Infinity;
    let uWarped = 0;
    for (let v = 0; v < uvs.length / 2; v += 1) {
      const value = uvs[v * 2 + 1];
      if (value < V_BOTTOM - 1e-9 || value > V_TOP + 1e-9) outOfBand += 1;
      minV = Math.min(minV, value);
      maxV = Math.max(maxV, value);
      // U 仍然是"原值 + 完整扭曲"：纵向夹取不许顺手把横向扭曲也吃掉
      const x = positions[v * 3];
      const z = positions[v * 3 + 2];
      if (!(Math.abs(uvs[v * 2] - (before[v * 2] + wallWarpU(x, z))) < 1e-9)) uWarped += 1;
    }
    expect(outOfBand).toBe(0);
    expect(minV).toBeGreaterThanOrEqual(V_BOTTOM - 1e-9);
    expect(maxV).toBeLessThanOrEqual(V_TOP + 1e-9);
    expect(uWarped).toBe(0); // 全部 40000 个顶点的 U 都按世界坐标扭曲了
  });

  it("顶面的世界坐标 UV 不被夹进裁切带（夹了会把整面顶铺塌）", () => {
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const TOP_TILE_UV = 1 / 8.5; // worldScene 的 topTileUv
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const x0 = col * 2.4;
        const z0 = row * 2.4;
        const x1 = x0 + 2.4;
        const z1 = z0 + 2.4;
        positions.push(x0, 1, z0, x0, 1, z1, x1, 1, z1, x1, 1, z0);
        for (let i = 0; i < 4; i += 1) colors.push(1, 1, 1, 1);
        // 世界坐标铺 UV：V 跨度覆盖多个瓦片，必然超出裁切带
        uvs.push(x0 * TOP_TILE_UV, z0 * TOP_TILE_UV, x0 * TOP_TILE_UV, z1 * TOP_TILE_UV,
          x1 * TOP_TILE_UV, z1 * TOP_TILE_UV, x1 * TOP_TILE_UV, z0 * TOP_TILE_UV);
      }
    }
    const before = [...uvs];
    decorateWallBuffers(positions, colors, uvs, true, null, 1);

    let outsideBand = 0;
    for (let v = 0; v < uvs.length / 2; v += 1) {
      const x = positions[v * 3];
      const z = positions[v * 3 + 2];
      // 顶面必须是"原值 + 完整扭曲"，一个点都不许被夹
      expect(uvs[v * 2 + 1]).toBeCloseTo(before[v * 2 + 1] + wallWarpV(x, z), 10);
      if (uvs[v * 2 + 1] < V_BOTTOM || uvs[v * 2 + 1] > V_TOP) outsideBand += 1;
    }
    expect(outsideBand).toBeGreaterThan(0); // 顶面本来就该越出这条带（wrap=repeat 正常）
  });
  it("薄顶面：整批 V 恰好落在裁切带内时也不许被夹（旧启发式会误判，TMP-03）", () => {
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const TOP_TILE_UV = 1 / 8.5; // worldScene 的 topTileUv
    // 只取世界坐标 z ∈ [0.56, 7.21]：V = z / 8.5 ∈ [0.066, 0.848]，整批都落在 [0.06, 0.86] 内。
    // 这正是旧启发式「整批 V 在带内 ⇒ 侧壁」误判薄顶面的场景（复审实测 z≈6 一带出现过）。
    // 7 行 × 64 列：列方向多取一些世界 x，保证低频扭曲在带边上正负都出现过
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 64; col += 1) {
        const x0 = col * 0.37;
        const z0 = 0.56 + row * 0.95;
        const x1 = x0 + 1.2;
        const z1 = z0 + 0.95;
        positions.push(x0, 1, z0, x0, 1, z1, x1, 1, z1, x1, 1, z0);
        for (let i = 0; i < 4; i += 1) colors.push(1, 1, 1, 1);
        uvs.push(x0 * TOP_TILE_UV, z0 * TOP_TILE_UV, x0 * TOP_TILE_UV, z1 * TOP_TILE_UV,
          x1 * TOP_TILE_UV, z1 * TOP_TILE_UV, x1 * TOP_TILE_UV, z0 * TOP_TILE_UV);
      }
    }
    const verts = uvs.length / 2;
    for (let v = 0; v < verts; v += 1) {
      // 前置条件：整批 V 都在带内，旧启发式一定会把它认成"侧壁"
      expect(uvs[v * 2 + 1]).toBeGreaterThanOrEqual(V_BOTTOM);
      expect(uvs[v * 2 + 1]).toBeLessThanOrEqual(V_TOP);
    }

    const before = [...uvs];
    // 顶面显式传 null：不许夹取
    decorateWallBuffers(positions, colors, uvs, true, null, 1);

    let wouldEscape = 0;
    for (let v = 0; v < verts; v += 1) {
      const x = positions[v * 3];
      const z = positions[v * 3 + 2];
      const rawV = before[v * 2 + 1] + wallWarpV(x, z);
      if (rawV < V_BOTTOM || rawV > V_TOP) wouldEscape += 1;
      expect(uvs[v * 2 + 1]).toBeCloseTo(rawV, 10);
    }
    // 确实有顶点被推出带外，证明"没夹取"不是空跑
    expect(wouldEscape).toBeGreaterThan(0);
  });

});

/**
 * R3-F1：worldScene 里 4 个 decorateWallBuffers 调用点的第 5 参接线。
 *
 * 复审探针把 `worldScene.ts` 顶面调用点的第 5 参从 null 改成 SIDE_V_BAND，146 例全绿——
 * 说明"顶面不夹 V / 侧壁夹 V"这条接线此前没有任何测试守着（算法本身测过了，接线没人管）。
 * worldScene 依赖整包 @babylonjs/core 与真实素材，单测里不实例化它，这里只读源码文本做
 * 结构性断言：按括号配对切出每个调用的实参，再按第 1 参的缓冲名前缀（top / side）配对第 5 参。
 */
describe("worldScene 的 decorateWallBuffers 调用点接线（R3-F1）", () => {
  /**
   * 去掉块注释与行注释，避免注释/示例文字被当成真调用。
   * 块注释按字符替换成空串但保留换行，这样报错里的行号仍是真实文件行号。
   */
  function stripComments(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ""))
      .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  }

  /** 按顶层逗号切实参（忽略括号/方括号/花括号内部与字符串里的逗号） */
  function splitTopLevel(body: string): string[] {
    const args: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let current = "";
    for (const ch of body) {
      if (quote) {
        current += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        current += ch;
        continue;
      }
      if ("([{".includes(ch)) depth += 1;
      if (")]}".includes(ch)) depth -= 1;
      if (ch === "," && depth === 0) {
        args.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    if (current.trim().length > 0) args.push(current.trim());
    return args;
  }

  /** 扫出所有 `name(...)` 调用，返回实参列表与所在行号 */
  function extractCalls(source: string, name: string): { args: string[]; line: number }[] {
    const calls: { args: string[]; line: number }[] = [];
    const pattern = new RegExp(`\\b${name}\\s*\\(`, "g");
    let matched: RegExpExecArray | null = pattern.exec(source);
    while (matched !== null) {
      const bodyStart = matched.index + matched[0].length;
      let depth = 1;
      let index = bodyStart;
      while (index < source.length && depth > 0) {
        const ch = source[index];
        if (ch === "(") depth += 1;
        if (ch === ")") depth -= 1;
        index += 1;
      }
      const body = source.slice(bodyStart, index - 1);
      const line = source.slice(0, matched.index).split("\n").length;
      calls.push({ args: splitTopLevel(body), line });
      matched = pattern.exec(source);
    }
    return calls;
  }

  it("4 个调用点：顶面第 5 参传 null，侧壁第 5 参传 SIDE_V_BAND", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = stripComments(
      await readFile(new URL("../src/game/worldScene.ts", import.meta.url), "utf8"),
    );

    // 裁切带常量必须还是那条带：SIDE_V_BAND = [SIDE_V_BOTTOM, SIDE_V_TOP]
    expect(source).toMatch(/const\s+SIDE_V_BAND[^=]*=\s*\[\s*SIDE_V_BOTTOM\s*,\s*SIDE_V_TOP\s*\]/);

    const calls = extractCalls(source, "decorateWallBuffers");
    // 墙上目前有「顶面 / 侧壁」两套缓冲、两处构建路径（初次构建 + 重建），共 4 个调用点。
    // 新增墙体网格时必须同步更新这条期望，逼着写者确认新调用点也显式声明了第 5 参。
    expect(calls.length).toBe(4);

    const classified = calls.map((call) => {
      expect(call.args.length).toBeGreaterThanOrEqual(5);
      const buffers = call.args.slice(0, 3);
      const isSide = buffers[0].startsWith("side");
      const isTop = buffers[0].startsWith("top");
      // 第 1~3 参必须是同一套缓冲（top*/side*），否则第 5 参和缓冲对象就对不上号了
      expect(isTop || isSide, `第 ${call.line} 行第 1 参不是 top*/side* 缓冲：${buffers[0]}`).toBe(true);
      const stem = isSide ? "side" : "top";
      for (const buffer of buffers) {
        expect(buffer.startsWith(stem), `第 ${call.line} 行缓冲名不同套：${buffer}`).toBe(true);
      }
      return { line: call.line, stem, band: call.args[4] };
    });

    const tops = classified.filter((call) => call.stem === "top");
    const sides = classified.filter((call) => call.stem === "side");
    expect(tops.length).toBe(2);
    expect(sides.length).toBe(2);

    for (const call of tops) {
      // 顶面的 V 不夹取：必须是显式 null，不能顺手传 SIDE_V_BAND
      expect(call.band, `顶面调用点（第 ${call.line} 行）第 5 参应为 null`).toBe("null");
    }
    for (const call of sides) {
      // 侧壁必须夹到裁切带：必须是模块常量本身，不许就地写死一段区间
      expect(call.band, `侧壁调用点（第 ${call.line} 行）第 5 参应为 SIDE_V_BAND`).toBe("SIDE_V_BAND");
    }
  });
});

/* ==========================================================================
 * ISSUE-101（第 41 轮）：墙体门禁加固
 *
 * 上一轮的教训：相邻格差的红线曾经写成拍脑袋的 0.03，后来又退化成"只钉金色值"，
 * 结果是 main 上根本没有相邻格差红线。这里按独立 Reviewer（b087ba8a）给的口径重做：
 *
 *   ① 硬红线用**解析上界** 1.5*(A1*F1 + A2*F2)：由「振幅 × 频率 × 1.5」算出来，
 *      与采样域、采样密度无关，main 参数下 = 0.036075，红线 <= 0.0361。
 *   ② 回归断言固定一个**可复现的采样域**：±60、整数格、格距 1、四邻居，<= 0.0337
 *      （实测真实最坏值 0.029781641 @ (17,0)->(18,0)，见下面的金色钉）。
 *   ③ 对角方向只做**软指标**（宽松上界 0.045），不进硬门禁：对角一步的欧氏长度是 √2，
 *      解析上界对「单位步长」才成立，且对角不受棋盘格纹理约束。
 *
 * 为什么解析上界成立：value noise 用 smoothStep 插值，单层噪声对输入坐标的 Lipschitz
 * 常数是 1.5（smoothStep 在 t=0.5 处斜率 1.5，相邻格值差 <= 1）。于是走 1 个世界单位时
 *   |Δcoarse| <= 1.5 * F1，|Δfine| <= 1.5 * F2
 *   |Δtone|   <= A1*1.5*F1 + A2*1.5*F2 = 1.5*(A1*F1 + A2*F2)
 * 这是**必要条件型的硬上界**：参数被调大，它一定先红，且不依赖"这次刚好采到了最坏点"。
 * ========================================================================== */

/** 生产源码路径：只读文本，用于解析真实振幅/频率（与既有 forestMaterials 断言同一套做法）。 */

type ToneParams = {
  ampCoarse: number;
  freqCoarse: number;
  ampFine: number;
  freqFine: number;
};

/**
 * 读取墙体明度调制参数（供解析上界与固定域断言使用）。
 *
 * 第 41 轮修正（独立 Tester 结论）：**不再用正则解析源码文本**。原做法在等价重构
 * （把 `0.13` 提取成常量、改函数名、拆函数、换指数写法）下会误红，属于「耦合源码形态」
 * 而非「守住语义」。现在直接 import 生产侧导出的 `WALL_TONE_PARAMS`；
 * 参数一旦被改动，下面的「参数漂移闸门」断言会要求同步修改，改动因此必须被显式审阅。
 */
async function readToneParams(): Promise<ToneParams> {
  return {
    ampCoarse: WALL_TONE_PARAMS.coarseAmplitude,
    freqCoarse: WALL_TONE_PARAMS.coarseFrequency,
    ampFine: WALL_TONE_PARAMS.fineAmplitude,
    freqFine: WALL_TONE_PARAMS.fineFrequency,
  };
}

/** main 基线参数（口径来源：wallVariation.ts 的 ±9% 明度调制注释）。参数变更时必须同步本表。 */
const TONE_BASELINE: ToneParams = { ampCoarse: 0.13, freqCoarse: 0.085, ampFine: 0.05, freqFine: 0.26 };
/** 解析上界红线：1.5*(0.13*0.085 + 0.05*0.26) = 0.036075，留 0.025/1000 余量到 0.0361。 */
const ANALYTIC_BOUND_LIMIT = 0.0361;
/** 固定采样域（±60 / 整数格 / 格距 1 / 四邻居）下的实测真实最坏值，独立复算得到。 */
const FIXED_DOMAIN_WORST_GOLDEN = 0.029781641;
const FIXED_DOMAIN_WORST_LIMIT = 0.0337;
/** 对角软指标上界（宽松哨兵，不进硬门禁）。 */
/**
 * 对角软指标上界（宽松哨兵，不进硬门禁）。
 *
 * 为什么是 0.052 而不是 0.045：对角一步的欧氏长度是 √2，理论上界应为
 * `√2 * 1.5*(A1*F1+A2*F2) ≈ √2 * 0.036075 ≈ 0.0510`。原值 0.045 低于理论上界，
 * 会让「合法参数」也可能被软指标判红；上调到 0.052 仅为留 2% 余量，
 * 仍然只作观测哨兵（第 41 轮 Tester 指出的问题，见 ISSUE-101）。
 * ⚠️ 诚实说明：0.052 已略高于理论上界 0.0510，因此**只要硬门禁是绿的，这条软指标必然也是绿的**，
 * 它没有独立区分力，价值仅在于「把对角实测值打印出来供人看」；真正的护栏是轴向固定域断言与解析上界。
 */
const DIAGONAL_SOFT_LIMIT = 0.052;

const NEIGHBOR_4 = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const DIAGONAL_4 = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

type NeighborScan = { worst: number; here: number; there: number; where: string };

/**
 * 在「±radius / 步长 step」的方格域上，按给定方向集合找最大相邻格明度差。
 * 返回最坏点坐标与两侧取值，失败时直接打进断言 message。
 */
function measureMaxNeighborDiff(
  radius: number,
  dirs: ReadonlyArray<readonly [number, number]>,
  step: number,
): NeighborScan {
  let worst = -1;
  let here = Number.NaN;
  let there = Number.NaN;
  let where = "";
  for (let x = -radius; x <= radius + 1e-9; x += step) {
    for (let z = -radius; z <= radius + 1e-9; z += step) {
      const toneHere = wallToneAt(x, z);
      for (const [dx, dz] of dirs) {
        const toneThere = wallToneAt(x + dx, z + dz);
        const diff = Math.abs(toneHere - toneThere);
        if (diff > worst) {
          worst = diff;
          here = toneHere;
          there = toneThere;
          where = `(${x}, ${z}) -> (${x + dx}, ${z + dz})`;
        }
      }
    }
  }
  return { worst, here, there, where };
}

describe("ISSUE-101 墙体门禁加固：解析上界 + 固定域回归 + 对角软指标", () => {
  it("① 解析上界 1.5*(A1*F1+A2*F2) <= 0.0361（参数与频率取自生产源码，不是采样测量值）", async () => {
    const params = await readToneParams();
    const perUnit = params.ampCoarse * params.freqCoarse + params.ampFine * params.freqFine;
    const bound = 1.5 * perUnit;

    // 硬红线先判：这条与采样域、采样密度无关，任何"这次没采到最坏点"都糊弄不过去
    const detail = `解析上界 = 1.5*(A1*F1 + A2*F2) = 1.5*(${params.ampCoarse}*${params.freqCoarse} + ${params.ampFine}*${params.freqFine}) = ${bound}，红线 ${ANALYTIC_BOUND_LIMIT}`;
    expect(bound, detail).toBeLessThanOrEqual(ANALYTIC_BOUND_LIMIT);

    // 顺带把算式本身钉住，避免有人靠"改动解析式"蒙混
    expect(perUnit, detail).toBeCloseTo(0.02405, 12);
    expect(bound, detail).toBeCloseTo(0.036075, 12);

    // 参数漂移闸门：生产参数与 main 基线不一致时，必须显式更新口径（含本文件的金色值），
    // 而不是让上界断言悄悄跟着变
    expect(params, "wallVariation.ts 的明度调制参数已偏离 main 基线，请同步更新本文件口径与金色值").toEqual(TONE_BASELINE);
  });

  it("② 解析上界确实是上界：>= 同一参数在域 ±60 下的实测最大相邻格差", async () => {
    const params = await readToneParams();
    const bound = 1.5 * (params.ampCoarse * params.freqCoarse + params.ampFine * params.freqFine);
    const scan = measureMaxNeighborDiff(60, NEIGHBOR_4, 1);
    const detail = `解析上界 ${bound} 必须 >= 实测最大相邻格差 ${scan.worst}（最坏点 ${scan.where}，两侧 ${scan.here} / ${scan.there}）`;
    // 关系断言：证明上界是"算出来的上界"，不是随手填的一个大数
    expect(bound, detail).toBeGreaterThanOrEqual(scan.worst);
    // 反向也要有约束：上界不能宽到没意义（实测至少吃到上界的 3/4）
    expect(scan.worst / bound, detail).toBeGreaterThan(0.75);
  });

  it("③ 固定域回归：±60 / 整数格 / 格距 1 / 四邻居，最大差 <= 0.0337", () => {
    const scan = measureMaxNeighborDiff(60, NEIGHBOR_4, 1);
    const detail = `最坏相邻格差 ${scan.worst} 出现在 ${scan.where}，两侧明度 = ${scan.here} / ${scan.there}`;
    // 硬门禁：留出 13% 余量覆盖采样域漂移（±200 约 0.030123，±600 约 0.03195）
    expect(scan.worst, detail).toBeLessThanOrEqual(FIXED_DOMAIN_WORST_LIMIT);
    // 同时把真实最坏值本身钉成契约，避免"阈值放宽"式假绿
    expect(scan.worst, detail).toBeCloseTo(FIXED_DOMAIN_WORST_GOLDEN, 8);
    expect(scan.where, detail).toBe("(17, 0) -> (18, 0)");
  });

  it("④ 对角方向最大差（软指标，不进硬门禁，因对角方向不受棋盘格纹理约束）<= 0.052", () => {
    const grid = measureMaxNeighborDiff(60, DIAGONAL_4, 1);
    const dense = measureMaxNeighborDiff(60, DIAGONAL_4, 0.5);
    // 打印出来供人工/报告引用，不作为硬门禁
    console.info(`[软指标] ±60 整数格对角最大差 = ${grid.worst} @ ${grid.where}（两侧 ${grid.here} / ${grid.there}）`);
    console.info(`[软指标] ±60 0.5 步长对角最大差 = ${dense.worst} @ ${dense.where}`);
    // 对角一步的欧氏长度是 √2，解析上界理论值 √2*0.036075 ≈ 0.0510；这里只给宽松哨兵，
    // 目的是"防止对角方向突然炸掉"，而不是把对角当硬门禁
    expect(grid.worst, `对角（整数格）最大差 ${grid.worst} @ ${grid.where}`).toBeLessThanOrEqual(DIAGONAL_SOFT_LIMIT);
    expect(dense.worst, `对角（0.5 步长）最大差 ${dense.worst} @ ${dense.where}`).toBeLessThanOrEqual(DIAGONAL_SOFT_LIMIT);
    // 金色钉：记录当前对角真实水平（约 0.0353），曲线形状一变即可见
    expect(grid.worst).toBeCloseTo(0.0353418, 6);
    expect(grid.worst).toBeGreaterThan(FIXED_DOMAIN_WORST_GOLDEN);
  });
});

/* ==========================================================================
 * ISSUE-101 第 4 条：独立固定预期值
 *
 * 规则：下面的期望值都从**前置规则**（哈希常量、平滑插值、变体枚举、振幅公式）独立推导，
 * 不把被测函数自己的输出当唯一依据。做法是在测试里按文档化的前置规则写一份参考实现，
 * 金色字面量必须同时满足「参考实现」与「被测实现」两边；任何一边漂移都红。
 * ========================================================================== */

/** 参考哈希：常量与位运算次序来自 wallVariation.ts 中哈希函数定义（前置规则）。 */
/**
 * 与生产实现**同构的固定副本**（不是独立推导）。
 *
 * 第 41 轮 Tester 指出：它逐字复写了生产的哈希，不能证明「两张表独立算出来的结果一致」，
 * 只能证明「生产哈希的实现没被改动」。因此它只当**常量漂移哨兵**用；
 * 真正的独立性由上面的字面量金色值（0.2584921969100833 等）与解析上界关系断言承担。
 */
function pinnedHashUnit(cellX: number, cellZ: number, salt: number): number {
  let h = Math.imul(cellX | 0, 374761393) + Math.imul(cellZ | 0, 668265263) + Math.imul(salt | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function refSmoothStep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** 参考 value noise：floor 取格 + smoothStep 双线性插值（前置规则）。 */
function refValueNoise(x: number, z: number, salt: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = refSmoothStep(x - xi);
  const fz = refSmoothStep(z - zi);
  const n00 = pinnedHashUnit(xi, zi, salt);
  const n10 = pinnedHashUnit(xi + 1, zi, salt);
  const n01 = pinnedHashUnit(xi, zi + 1, salt);
  const n11 = pinnedHashUnit(xi + 1, zi + 1, salt);
  const a = n00 + (n10 - n00) * fx;
  const b = n01 + (n11 - n01) * fx;
  return a + (b - a) * fz;
}

/** 参考明度：振幅公式 + 盐值（SALT_TONE_A=17 / SALT_TONE_B=19）均取自前置规则。 */
function refToneAt(x: number, z: number): number {
  const coarse = refValueNoise(x * TONE_BASELINE.freqCoarse, z * TONE_BASELINE.freqCoarse, 17);
  const fine = refValueNoise(x * TONE_BASELINE.freqFine, z * TONE_BASELINE.freqFine, 19);
  return 1 + (coarse - 0.5) * TONE_BASELINE.ampCoarse + (fine - 0.5) * TONE_BASELINE.ampFine;
}

/** 参考镜像状态：块坐标 = floor(world / (2*cellSize))，状态 = floor(hash*4) & 3，盐 41。 */
function refMirrorState(worldX: number, worldZ: number, cellSize = 1): number {
  const size = cellSize > 1e-6 ? cellSize : 1;
  return Math.floor(pinnedHashUnit(Math.floor(worldX / size / 2), Math.floor(worldZ / size / 2), 41) * 4) & 3;
}

describe("ISSUE-101 固定预期值（字面量金色值；参考实现只作常量漂移哨兵）", () => {
  it("确定性哈希：wallHashUnit(0,0,17) = 0.2584921969100833，且与参考哈希逐位一致", () => {
    // 字面量金色值：这些数字是**硬编码在断言里的**，不是从被测实现读出来的；
  // 参考实现 pinnedHashUnit 只是与生产同构的复写（见其注释），不能当「独立推导」的证据。
    expect(pinnedHashUnit(0, 0, 17)).toBe(0.2584921969100833);
    expect(pinnedHashUnit(0, 0, 19)).toBe(0.29763735365122557);
    expect(pinnedHashUnit(1, 0, 17)).toBe(0.8302802392281592);
    // 再要求被测实现与上述字面量一致（常量漂移时必须有人来改这里）
    expect(wallHashUnit(0, 0, 17)).toBe(0.2584921969100833);
    expect(wallHashUnit(0, 0, 19)).toBe(0.29763735365122557);
    expect(wallHashUnit(1, 0, 17)).toBe(0.8302802392281592);
    for (let i = -8; i <= 8; i += 1) {
      expect(wallHashUnit(i, -i, 17), `wallHashUnit(${i}, ${-i}, 17)`).toBe(pinnedHashUnit(i, -i, 17));
    }
  });

  it("相邻格纹理选择：同一 2×2 块内状态一致，金色 0 / 2 / 3 / 1 由参考哈希独立推出", () => {
    // 2×2 块 (0,0) 覆盖世界 [0,2)×[0,2)：四角必须同状态（金色 0）
    for (const [x, z] of [[0.5, 0.5], [1.5, 0.5], [0.5, 1.5], [1.5, 1.5]] as const) {
      expect(refMirrorState(x, z), `参考推导 (${x}, ${z})`).toBe(0);
      expect(wallMirrorState(x, z, 1), `(${x}, ${z}) 应与块内一致`).toBe(0);
    }
    // 相邻块必须换状态：金色 2 / 3 / 1（负坐标走 floor 而非 trunc，所以是 1 不是 3）
    expect(refMirrorState(17, 0)).toBe(2);
    expect(refMirrorState(18, 0)).toBe(3);
    expect(refMirrorState(-0.5, -0.5)).toBe(1);
    expect(wallMirrorState(17, 0, 1)).toBe(2);
    expect(wallMirrorState(18, 0, 1)).toBe(3);
    expect(wallMirrorState(-0.5, -0.5, 1)).toBe(1);
  });

  it("墙体变体数量：镜像状态恰好 4 种（flipU/flipV 的 2×2 组合），不多不少，且全部落在 0..3", () => {
    const seen = new Set<number>();
    const seenRef = new Set<number>();
    for (let bx = -20; bx < 20; bx += 1) {
      for (let bz = -20; bz < 20; bz += 1) {
        const wx = bx * 2 + 0.5;
        const wz = bz * 2 + 0.5;
        const state = wallMirrorState(wx, wz, 1);
        expect(Number.isInteger(state), `变体状态必须是整数，实际 ${state}`).toBe(true);
        expect(state >= 0 && state <= 3, `变体状态必须落在 0..3，实际 ${state}`).toBe(true);
        seen.add(state);
        seenRef.add(refMirrorState(wx, wz));
      }
    }
    // 恰好 4 种：少一种说明翻转组合丢了，多一种说明位宽算错
    expect([...seen].sort(), "镜像状态种类数必须恰好为 4").toEqual([0, 1, 2, 3]);
    expect([...seenRef].sort(), "参考实现的镜像状态种类数必须恰好为 4").toEqual([0, 1, 2, 3]);
  });

  it("明度幅度极值：±100 整数格 min/max 金色，且落在解析包络 ±0.09 内并基本吃满", () => {
    // 采样域写死在这里，金色值与该域一一对应（换域必须重算，不允许"附近就行"）
    let min = Infinity;
    let max = -Infinity;
    let minAt = "";
    let maxAt = "";
    let refMin = Infinity;
    let refMax = -Infinity;
    for (let x = -100; x <= 100; x += 1) {
      for (let z = -100; z <= 100; z += 1) {
        const tone = wallToneAt(x, z);
        if (tone < min) { min = tone; minAt = `(${x}, ${z})`; }
        if (tone > max) { max = tone; maxAt = `(${x}, ${z})`; }
        const refTone = refToneAt(x, z);
        if (refTone < refMin) refMin = refTone;
        if (refTone > refMax) refMax = refTone;
      }
    }
    // 期望值来自参考实现（前置规则），不是从被测函数抄回来的
    expect(refMin).toBeCloseTo(0.9179456855668999, 12);
    expect(refMax).toBeCloseTo(1.0795486031696055, 12);
    // 被测实现必须复现同一极值（暗色 0.9179... / 亮色 1.0795...）
    expect(min, `最暗点 ${minAt}`).toBeCloseTo(0.9179456855668999, 9);
    expect(max, `最亮点 ${maxAt}`).toBeCloseTo(1.0795486031696055, 9);

    // 解析包络：|tone - 1| <= (A1 + A2)/2 = 0.09，任何采样点都不得越界
    const envelope = (TONE_BASELINE.ampCoarse + TONE_BASELINE.ampFine) / 2;
    expect(envelope).toBeCloseTo(0.09, 12);
    expect(1 - min).toBeLessThanOrEqual(envelope + 1e-12);
    expect(max - 1).toBeLessThanOrEqual(envelope + 1e-12);
    // 振幅必须被真正用上：只吃 85% 以下说明振幅被调小 / 噪声被压平
    expect(max - min, `峰峰值 ${max - min} 太小，振幅可能被调小`).toBeGreaterThan(0.85 * 2 * envelope);
  });
});
