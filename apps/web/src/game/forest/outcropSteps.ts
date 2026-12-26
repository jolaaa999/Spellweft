import type { Facets } from "../ridgeModel";

/** 露头来自一整条对着空地的格边。中点、朝向与种子都不随粗细分块改变。 */
export interface StoneStep {
  middle: number;
  dx: number;
  dz: number;
  seed: number;
}

/**
 * 一片斜插进崖脚的台岩，前缘有三个倾角，后缘收进原岩。宽度不超本格，
 * 前伸最多 0.21，低于岩唇。和原有墙共用批次、贴图与遮挡淡出。
 */
export function addStoneSteps(data: Facets, steps: StoneStep[]): void {
  const { positions, colors, uvs, indices } = data;
  for (const { middle, dx, dz, seed } of steps) {
    const base = positions.length / 3;
    if (base + 10 > 65535) break;
    const x = positions[3 * middle], z = positions[3 * middle + 2];
    const height = positions[3 * (middle + 4) + 1] * (0.51 + 0.42 * seed);
    const width = 0.64 + 0.34 * (1 - seed);
    const u = uvs[2 * middle];
    // local 沿岩层走向，depth 朝通行侧。两端嵌入岩体，棱面错层。
    const point = (local: number, depth: number, h: number, tone: number, v: number) => {
      const tangent = width * local;
      positions.push(x + dx * tangent + dz * depth, 0.025 + height * h, z + dz * tangent - dx * depth);
      colors.push(tone * (0.58 + 0.38 * h), tone * (0.76 + 0.29 * h), tone * (0.87 + 0.13 * h), 1);
      uvs.push(u + tangent * 0.114, v);
    };
    point(-0.46, -0.14, 0, 0.43, 0.11);
    point(-0.34, 0.14, 0, 0.53, 0.12);
    point(0.12 + seed * 0.15, 0.21, 0, 0.52, 0.12);
    point(0.48, -0.09, 0, 0.41, 0.11);
    point(-0.49, -0.15, 0.69 + 0.18 * seed, 0.74, 0.47);
    point(-0.19 - 0.14 * seed, 0.13, 0.79 + 0.09 * seed, 0.98, 0.58);
    point(0.14, 0.09 + 0.08 * seed, 0.93 - 0.32 * seed, 0.84, 0.55);
    point(0.43, -0.14, 0.82 - 0.21 * seed, 0.74, 0.48);
    point(-0.19, -0.32, 1, 1.12, 0.73);
    point(0.21, -0.34, 0.98 - 0.12 * seed, 0.99, 0.69);
    for (let k = base; k < base + 3; k++) indices.push(k, k + 5, k + 1, k, k + 4, k + 5);
    const a = base + 4;
    indices.push(a, a + 4, a + 1, a + 4, a + 5, a + 1,
      a + 1, a + 5, a + 2, a + 2, a + 5, a + 3);
  }
}
