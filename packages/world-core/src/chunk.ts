/**
 * 区块：地形高频数据的存储单元。
 *
 * 关键约束（写代码前先记住）：绝不为单个单元创建 JavaScript 对象。
 * 一个 64×64 区块有 4096 个单元，一张大地图轻松上千区块；
 * 若每格一个对象，光对象头就是几百 MB，GC 会把帧率打成碎片。
 * 所以物质与伤害分别放在两块 Uint16Array 里，按 localZ * size + localX 索引。
 */
import { EMPTY_MATERIAL } from "./types";
import type { MaterialId } from "./types";

export class Chunk {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  /** 区块边长（单元数），必须与 WorldGrid 的 layout.chunkSize 一致 */
  readonly size: number;
  readonly cellCount: number;
  /** 物质 ID 平面 */
  readonly material: Uint16Array;
  /** 累积伤害平面（达到物质耐久即摧毁） */
  readonly damage: Uint16Array;
  /** 修改计数：任何一次单元写入 +1，表现层可用来判断是否要重建网格 */
  revision = 0;
  /** 脏标记：等待表现层重建。由 WorldGrid 维护 */
  dirty = false;
  /**
   * 是否被**玩法**修改过（挖过/炸过/放过方块）。
   *
   * 它和 revision 不是一回事：世界生成、快照恢复也会让 revision 涨，
   * 但那些内容可以按确定性种子或存档重建。只有 modified 的区块在逐出时
   * 才必须保存完整载荷（见 residency.ts 的两条恢复路径）。
   */
  modified = false;

  constructor(layer: number, chunkX: number, chunkZ: number, size: number) {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError(`区块边长必须是正整数，收到 ${String(size)}`);
    }
    this.layer = layer;
    this.chunkX = chunkX;
    this.chunkZ = chunkZ;
    this.size = size;
    this.cellCount = size * size;
    this.material = new Uint16Array(this.cellCount);
    this.damage = new Uint16Array(this.cellCount);
  }

  /** 局部坐标 → 平面索引。行主序：先 z 后 x，保证遍历顺序与视觉行一致。 */
  index(localX: number, localZ: number): number {
    return localZ * this.size + localX;
  }

  /** 局部坐标是否落在本区块内（越界查询应当显式判断，而不是让 TypedArray 静默返回 undefined）。 */
  inBounds(localX: number, localZ: number): boolean {
    return localX >= 0 && localX < this.size && localZ >= 0 && localZ < this.size;
  }

  getMaterial(localX: number, localZ: number): MaterialId {
    return this.material[this.index(localX, localZ)];
  }

  getDamage(localX: number, localZ: number): number {
    return this.damage[this.index(localX, localZ)];
  }

  /**
   * 低层写入：不做物质校验、不维护 revision / dirty / 事件。
   * 这些职责全部由 WorldGrid 承担，避免同一份状态有两个真相。
   */
  setCell(localX: number, localZ: number, material: MaterialId, damage = 0): void {
    const index = this.index(localX, localZ);
    this.material[index] = material;
    this.damage[index] = damage;
  }

  /** 整块填充（世界生成用）。 */
  fill(material: MaterialId): void {
    this.material.fill(material);
    this.damage.fill(0);
  }

  /** 统计某种物质占用的单元数（测试与调试用，O(n)）。 */
  countMaterial(material: MaterialId): number {
    let count = 0;
    for (let index = 0; index < this.cellCount; index += 1) {
      if (this.material[index] === material) count += 1;
    }
    return count;
  }

  /** 深拷贝（包含 revision，不含 dirty：脏标记是瞬时状态，不属于数据）。 */
  clone(): Chunk {
    const copy = new Chunk(this.layer, this.chunkX, this.chunkZ, this.size);
    copy.material.set(this.material);
    copy.damage.set(this.damage);
    copy.revision = this.revision;
    copy.modified = this.modified;
    return copy;
  }
}

/** 空气填充的空区块判定辅助：未生成的区块在语义上等价于「全空气区块」。 */
export function isEmptyChunk(chunk: Chunk): boolean {
  for (let index = 0; index < chunk.cellCount; index += 1) {
    if (chunk.material[index] !== EMPTY_MATERIAL) return false;
  }
  return true;
}
