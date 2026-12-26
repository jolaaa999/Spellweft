/**
 * 轻量性能采样。
 *
 * 刻意把三类指标分开，避免把「一帧耗时」混为一谈：
 * 1. frameMs：两帧之间的真实墙钟间隔（受浏览器调度、合成器、GPU 影响，倒数即 FPS）。
 * 2. simMs：我们自己逻辑（输入 → 固定步长模拟 → 特效/视图同步）的 CPU 耗时。
 * 3. renderCpuMs：scene.render() 的 CPU 提交耗时。
 *    **它不是 GPU 时间**——WebGL2 下没有 GL 定时器查询时拿不到真正的 GPU 耗时，
 *    这里只是「把绘制指令提交给驱动花了多久」，用来判断瓶颈是否在 CPU 侧。
 *
 * 采样只往环形缓冲里写几个数字，几乎零开销；分位数在需要时才计算。
 */

export interface PerfSample {
  frameMs: number;
  simMs: number;
  renderCpuMs: number;
  enemies: number;
  projectiles: number;
  effects: number;
  pickups: number;
  activeMeshes: number;
}

export interface PerfStats {
  samples: number;
  fps: number;
  frameAvg: number;
  frameP95: number;
  simAvg: number;
  simP95: number;
  renderAvg: number;
  renderP95: number;
  enemiesMax: number;
  projectilesMax: number;
  effectsMax: number;
  activeMeshesMax: number;
}

const EMPTY_STATS: PerfStats = {
  samples: 0,
  fps: 0,
  frameAvg: 0,
  frameP95: 0,
  simAvg: 0,
  simP95: 0,
  renderAvg: 0,
  renderP95: 0,
  enemiesMax: 0,
  projectilesMax: 0,
  effectsMax: 0,
  activeMeshesMax: 0,
};

export class PerfMonitor {
  private readonly capacity: number;
  private readonly buffer: PerfSample[] = [];
  private head = 0;
  private size = 0;

  constructor(capacity = 240) {
    this.capacity = Math.max(16, capacity);
  }

  /** 记录一帧；环形缓冲满后覆盖最旧的样本 */
  push(sample: PerfSample): void {
    if (this.size < this.capacity) {
      this.buffer.push(sample);
      this.size += 1;
      return;
    }
    this.buffer[this.head] = sample;
    this.head = (this.head + 1) % this.capacity;
  }

  private values(): PerfSample[] {
    if (this.size < this.capacity) return this.buffer.slice(0, this.size);
    return [...this.buffer.slice(this.head), ...this.buffer.slice(0, this.head)];
  }

  snapshot(): PerfStats {
    const samples = this.values();
    if (samples.length === 0) return { ...EMPTY_STATS };

    const frame = samples.map((sample) => sample.frameMs);
    const sim = samples.map((sample) => sample.simMs);
    const render = samples.map((sample) => sample.renderCpuMs);
    const frameAvg = average(frame);
    return {
      samples: samples.length,
      fps: frameAvg > 0 ? Math.round(1000 / frameAvg) : 0,
      frameAvg: round(frameAvg),
      frameP95: round(percentile(frame, 0.95)),
      simAvg: round(average(sim)),
      simP95: round(percentile(sim, 0.95)),
      renderAvg: round(average(render)),
      renderP95: round(percentile(render, 0.95)),
      enemiesMax: Math.max(...samples.map((sample) => sample.enemies)),
      projectilesMax: Math.max(...samples.map((sample) => sample.projectiles)),
      effectsMax: Math.max(...samples.map((sample) => sample.effects)),
      activeMeshesMax: Math.max(...samples.map((sample) => sample.activeMeshes)),
    };
  }

  reset(): void {
    this.buffer.length = 0;
    this.head = 0;
    this.size = 0;
  }
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * ratio)));
  return sorted[index] ?? 0;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
