import type { Motion } from "../sculpt";

/** 下摆的惯性由每位角色的时间控制，不把上一次演出保存在共享模型中。 */
export interface FabricMotion extends Motion {
  hemTwist?: number;
  hemPitch?: number;
}

const unit = (n: number) => Math.max(0, Math.min(1, n));
const bound = (n: number) => Math.max(-1, Math.min(1, n));

/** 精确积分临界阻尼。连发时从当前角度和速度起手，不把杖和衣摆瞬移回绑定姿势。 */
class Hinge {
  x = 0;
  private velocity = 0;

  aim(target: number, rate: number, dt: number) {
    const offset = this.x - target;
    const slope = this.velocity + rate * offset;
    const decay = Math.exp(-rate * dt);
    this.x = target + (offset + slope * dt) * decay;
    this.velocity = (this.velocity - rate * slope * dt) * decay;
    if (Math.abs(this.velocity) + Math.abs(this.x - target) < .0001) {
      this.velocity = 0;
      this.x = target;
    }
    return this.x;
  }
}

/**
 * 只持有屏幕动作。准备动作依照角色已有的施法意图和杖冷却，出手、发光和
 * 收势仍由实际成功事件决定。弹丸群产生一次身体发力，不按颗数重复扭身。
 */
export class HeroCadence {
  private readonly arm = new Hinge();
  private readonly lift = new Hinge();
  private readonly raise = new Hinge();
  private readonly roll = new Hinge();
  private readonly sway = new Hinge();
  private readonly flutter = new Hinge();
  private readonly hemYaw = new Hinge();
  private readonly hemLift = new Hinge();
  private readonly drapeRate: number;
  private lastYaw?: number;
  private power = 1;
  private side = 1;
  private queued = false;
  private readonly snap: number;

  constructor(id: string) {
    // 厚绒下落最慢，窄围巾在甩腕后迅速收拢。
    this.drapeRate = id === "character.frostbell" ? 11.5 : id === "character.stormcaller" ? 17 : 14;
    this.snap = id === "character.stormcaller" ? 64 : id === "character.frostbell" ? 45 : 52;
  }

  release(shots: number) {
    const weight = Math.min(1.18, .96 + .055 * (shots - 1));
    this.power = this.queued ? Math.max(this.power, weight) : weight;
    this.queued = true;
  }

  advance(m: FabricMotion, yaw: number, untilNext: number, wantsFire: boolean) {
    const dt = m.dt;
    if (!(dt > 0)) return;
    if (this.queued) {
      this.side *= -1;
      this.queued = false;
    }
    const error = this.lastYaw === undefined ? 0 : yaw - this.lastYaw;
    this.lastYaw = yaw;
    const turning = bound(Math.atan2(Math.sin(error), Math.cos(error)) / (dt * 13));
    const ready = wantsFire && untilNext > 0 && untilNext < .18 ? Math.sin(untilNext / .18 * Math.PI) : 0;
    const act = m.cast * this.power;
    const extension = Math.min(1, act * (1.12 + .22 * (m.follow ?? 0)));
    const cast = unit(this.arm.aim(extension, extension > this.arm.x ? this.snap : 23, dt));
    const flourish = unit(this.lift.aim(m.special, m.special > this.lift.x ? 34 : 20, dt));
    const follow = (m.follow ?? 0) - .68 * (m.recoil ?? 0);
    m.prepare = unit(this.raise.aim(ready, 40, dt)) * (1 - cast);
    m.extension = cast;
    m.flourish = flourish;
    m.stroke = bound(this.roll.aim(this.side * follow * this.power, 34, dt));

    // 以世界朝向的最短弧和真实起停施加惯性，避免越过 ±π 时衣料翻转。
    const turn = -.83 * turning - .21 * (m.driveX ?? 0) - .22 * m.stroke;
    const lift = .64 * m.dash + .39 * (m.driveZ ?? 0) - .45 * (m.landing ?? 0)
      + .27 * cast - .18 * (m.recoil ?? 0) + .33 * flourish;
    m.clothTwist = bound(this.sway.aim(turn, 16, dt));
    m.clothPitch = bound(this.flutter.aim(lift, 19, dt));
    // 衣角接收经过肩口滤波后的位移。含反向移动和收杖的速度变化，不叠加循环摇摆。
    m.hemTwist = bound(this.hemYaw.aim(m.clothTwist, this.drapeRate, dt));
    m.hemPitch = bound(this.hemLift.aim(m.clothPitch, this.drapeRate + 1.7, dt));
  }
}

/** 模拟帧位移决定步相；高速冲刺保持展开姿势，收势后才接回步伐。 */
export function advanceStride(phase: number, travel: number, elapsed: number, scale: number, dash: number) {
  if (!(elapsed > 0 && travel > 0)) return phase;
  // 支撑腿经过髋关节时的鞋速约等于前进速度。高速时限制交替频率以保留可读的脚步。
  const radians = travel / (scale * .284 * .9);
  return (phase + Math.min(24.3 * elapsed, radians) * (1 - .94 * dash)) % (Math.PI * 2);
}
