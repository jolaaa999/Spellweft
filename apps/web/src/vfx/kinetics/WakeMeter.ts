import { DEFAULT_MAX_STEP, MAX_FRAME_DT, SPEED_STEP_MARGIN } from "../TrailSampler";
import type { VfxProjectileState } from "../types";

const STRIDE = 8;
const SLOTS = 512;

/**
 * 同一条飞行线按经过的路程布点。短步留下未走完的间隔，掉帧时在前后两个真实位置之间补点。
 * 弹体 id 复用固定槽，发生冲突时只舍弃不足一粒的余量。既不引用弹体，也不为每发创建对象。
 */
export class WakeMeter {
  private readonly slots = new Float64Array(SLOTS * STRIDE);
  first = 0;
  stride = 0;
  serial = 0;

  /** 第一次看到一枚已经飞行了一段时间的弹时，也要先记录它现在的年龄。 */
  prime(p: VfxProjectileState): void {
    if (!Number.isSafeInteger(p.id)) return;
    this.slots[(p.id & (SLOTS-1))*STRIDE+7] = 0;
    this.measure(p,p.position.x,p.position.y,p.position.z,1);
  }

  measure(p: VfxProjectileState, x: number, y: number, z: number, quality: number): number {
    const { position: at, velocity: v, age, id } = p;
    if (!Number.isSafeInteger(id)) return 0;
    const k = (id & (SLOTS - 1)) * STRIDE;
    const slots = this.slots;
    const speed = Math.hypot(v.x, v.y, v.z);
    const length = Math.hypot(at.x - x, at.y - y, at.z - z);
    const linked = slots[k] === id && slots[k + 7] > 0;
    if (!Number.isFinite(length + speed + age + p.radius) || age < 0 || !quality) {
      if (linked) slots[k + 7] = 0;
      return 0;
    }
    const elapsed = linked ? age - slots[k + 1] : age;
    if (linked && elapsed === 0 && at.x === slots[k + 2] && at.y === slots[k + 3] && at.z === slots[k + 4]) return 0;
    // 上次坐标来自 Float32 轨迹。旧位置与本次段首不符时，绝不跨中断处接续。
    const next = linked && Math.abs(x - slots[k + 2]) < .0002 && Math.abs(y - slots[k + 3]) < .0002
      && Math.abs(z - slots[k + 4]) < .0002;
    const dt = elapsed > 0 ? Math.min(MAX_FRAME_DT, elapsed) : MAX_FRAME_DT;
    const limit = Math.min(DEFAULT_MAX_STEP, Math.max(.35, Math.max(speed, next ? slots[k + 5] : 0) * dt * SPEED_STEP_MARGIN));
    if (length > limit || (linked && (!next || elapsed < 0 || elapsed > .28))) {
      slots[k + 7] = 0;
      return 0;
    }
    const initial = Math.imul(id ^ 0x37af4db, 747796405) >>> 0;
    const left = next ? slots[k + 6] : .13 + .66 * initial / 4294967296;
    const index = next ? slots[k + 7] : 1;
    slots[k] = id;
    slots[k + 1] = age;
    slots[k + 2] = at.x;
    slots[k + 3] = at.y;
    slots[k + 4] = at.z;
    slots[k + 5] = speed;
    slots[k + 6] = left;
    slots[k + 7] = index;
    if (length < .00025 || speed < .01) return 0;

    // 每米密度随弹径变化，高倍加速的轨迹用每秒当量限幅，低档只留下间隔较远的亮点。
    const radius = Math.max(.16, Math.min(.72, p.radius));
    const rate = Math.min(4.5 + 2.65 * radius, (117 + 38 * radius) / speed);
    const travelled = length * rate * quality * (quality <= .45 ? .72 : 1);
    const count = Math.floor(left + travelled);
    slots[k + 6] = left + travelled - count;
    slots[k + 7] = index + count;
    if (count) {
      this.first = (1 - left) / travelled;
      this.stride = 1 / travelled;
      this.serial = index;
    }
    return count;
  }

  /** 跳点立即切断上一段。普通飞屑在尾迹末端衰减，不把两屏连成一条轨迹。 */
  opacity(id: number, x: number, y: number, z: number): number {
    const k = (id & (SLOTS-1))*STRIDE, a = this.slots;
    if (a[k] !== id || !a[k+7]) return 0;
    const dx=x-a[k+2], dy=y-a[k+3], dz=z-a[k+4];
    const d2 = dx*dx+dy*dy+dz*dz;
    return Math.max(0, Math.min(1, (36 - d2) / 13));
  }

  reset(): void {
    this.slots.fill(0);
    this.first = this.stride = this.serial = 0;
  }
}
