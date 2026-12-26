import type { WorldGrid } from "@spellweft/world-core";

/** 左、右、近、远。仅在相邻块标脏、落地或逐出时，复查已绘制网格相应的一条边。 */
export const RIM_SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

/**
 * 记录这张网格建墙时实际看见的外圈。相邻块修订号不会在本块挖洞时跟着变，
 * 只按自己的 revision 重绘会漏掉朝向新缺口的侧壁。每块 4 × 64 或 4 × 128 字节。
 */
export class RimSamples {
  private readonly bits: Uint8Array;
  constructor(
    private readonly grid: WorldGrid, private readonly x: number, private readonly z: number,
    private readonly span: number,
  ) {
    this.bits = new Uint8Array(4 * span * grid.micro.layout.microPerCell);
    for (let side = 0; side < 4; side++) this.scan(side, true);
  }

  /** side 是变更方相对本块的方向。值按真实微单元比较，不依赖摘要是否仍为实心。 */
  changed(side: number): boolean {
    return this.scan(side, false);
  }

  private scan(side: number, capture: boolean): boolean {
    const [dx, dz] = RIM_SIDES[side];
    const { grid, span, bits } = this;
    const n = grid.micro.layout.microPerCell;
    let offset = side * span * n;
    for (let i = 0; i < span; i++) {
      const x = this.x + (dx ? (dx > 0 ? span : -1) : i);
      const z = this.z + (dz ? (dz > 0 ? span : -1) : i);
      // 封存的微块可能还在内存里。逐出后的空白边缘必须以驻留格为准。
      const solid = grid.getCellAtCell(x, z).solid;
      const refined = solid && grid.isMicroRefinedAtCell(x, z);
      for (let k = 0; k < n; k++, offset++) {
        const mx = x * n + (dx ? (dx > 0 ? 0 : n - 1) : k);
        const mz = z * n + (dz ? (dz > 0 ? 0 : n - 1) : k);
        const bit = refined ? Number(grid.micro.isSolidMicro(mx, mz) ?? solid) : Number(solid);
        if (capture) bits[offset] = bit;
        else if (bit !== bits[offset]) return true;
      }
    }
    return false;
  }
}

/**
 * 当前格还没有细化，邻格摘要仍实心，但靠过来的边缘可能已被挖掉几段。
 * 沿 pushSide 的绕序合并连续空段，端点参数是本条整边的 0..1 位置。
 */
export function exposedRuns(
  grid: WorldGrid, cellX: number, cellZ: number, dx: number, dz: number,
  draw: (from: number, to: number) => void,
): void {
  if (!grid.isMicroRefinedAtCell(cellX + dx, cellZ + dz)) return;
  const n = grid.micro.layout.microPerCell;
  const firstX = cellX * n + (dx > 0 ? n : dx < 0 ? -1 : dz > 0 ? n - 1 : 0);
  const firstZ = cellZ * n + (dz > 0 ? n : dz < 0 ? -1 : dx < 0 ? n - 1 : 0);
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const exposed = i < n && grid.micro.isSolidMicro(firstX - dz * i, firstZ + dx * i) === false;
    if (exposed && start < 0) start = i;
    if (!exposed && start >= 0) {
      draw(start / n, i / n);
      start = -1;
    }
  }
}
