/**
 * 尾迹采样器（纯数学，不依赖引擎，可单测）。
 *
 * 为什么不用引擎自带的 TrailMesh：
 * 1. TrailMesh 每段固定用上一帧的位置，转向时会「甩出去」形成折角；
 *    这里改为「按最小间距记录历史点」，转向后的点仍然贴着真实轨迹。
 * 2. 我们需要逐顶点控制宽度、颜色、侧向扰动和消失顺序，
 *    自建 ribbon（每条 2N 个顶点）比在 TrailMesh 外面再插一层便宜。
 * 3. 没有任何引擎对象，单测可以直接断言顶点数据。
 *
 * 采样模型（这里踩过一次坑，写清楚）：
 *   历史点（points）一旦记录就**不移动**，另外维护一个跟随弹体的「尖端」（tip）。
 *   如果像早期实现那样「间距不足就把最后一个历史点挪到弹体上」，
 *   那么 60fps 下速度低于 minDistance × 60（0.22m × 60 = 13.2m/s）的投射物
 *   永远攒不够间距，尾迹会一条都画不出来——慢速投射物「没有尾迹」的锅就是它。
 *   现在尖端每帧都贴住弹体，历史点只按间距追加，任何速度下都能出尾迹。
 *
 * 坐标约定：y 向上，世界空间。摄像机的眼睛位置每帧传进来，用于算「面向摄像机」的侧向量。
 */
import type { VfxVec3 } from "./types";

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
  /** 生成时刻（秒），用来算年龄 */
  birth: number;
}

/** 颜色停靠点：t=0 是尾部，t=1 是头（贴近投射物） */
export interface TrailColorStop {
  t: number;
  rgb: readonly [number, number, number];
  alpha: number;
}

/** 尾迹配色：头白热 → 中橙 → 尾暗红，越靠后越透明 */
export const FIRE_TRAIL_COLORS: readonly TrailColorStop[] = [
  { t: 0, rgb: [0.45, 0.08, 0.02], alpha: 0 },
  { t: 0.45, rgb: [1, 0.42, 0.1], alpha: 0.55 },
  { t: 0.82, rgb: [1, 0.78, 0.35], alpha: 0.9 },
  { t: 1, rgb: [1, 0.99, 0.9], alpha: 1 },
];

export interface TrailSamplerOptions {
  /** 最多保留多少个历史点 */
  maxPoints: number;
  /** 相邻点的最小间距（米）：太小会浪费顶点，太大轨迹会变折线 */
  minDistance: number;
  /** 点存活时间（秒）：决定尾迹多长 */
  maxAge: number;
  /** 头部宽度（米） */
  width: number;
  /** 宽度衰减指数：越大收得越快，看起来越「尖」 */
  widthFalloff: number;
  /** 侧向扰动幅度（相对宽度），制造不规则飘动的尾迹 */
  wobble: number;
  /** 尾迹配色（元素相关：火焰橙红、冰霜冷白、闪电紫白、奥术紫罗兰） */
  colors: readonly TrailColorStop[];
  /** 折线抖幅（米）：闪电用大值做出「电芒」，其它元素接近 0 */
  jagged: number;
  /** 折线重播种频率（次/秒）：越高越噼啪作响 */
  jaggedRate: number;
  /**
   * 单帧最大步长（米）——**绝对上限**，超过它就不再连成一段，而是**重开一段新尾迹**。
   *
   * 为什么必须有：上一帧到这一帧的位置如果是一次「瞬移」（同一 id 被对象池复用、传送、
   * 集成层丢弃中间帧），历史点会被直接串起来，画出一条横跨地图的带状尾迹
   * （实测跳 66 单位 → 单段 gap 66.067、spanZ 69.4，见 ISSUE-20261029-063 的第 ④ 项）。
   *
   * 取值依据（ISSUE-20261029-080 及其复核；旧值 4 米是错的）：
   * 旧注释按「28 单位/秒 × 0.1 秒 = 2.8 米」留一倍余量取 4 米，但仓内真实弹速上限远高于 28：
   * `packages/game-data/src/spells.ts` 的 speed 已是 46，原版 SPEED（`spell.haste`）的
   * `speedMultiplier = 2.5`（同文件 :210），而 `packages/spell-core/src/evaluator.ts:212` 是
   * `context.speedMultiplier *= spell.speedMultiplier` —— **叠乘**，两张 haste 就是 46 × 2.5² = 287.5 单位/秒，
   * 0.1 秒帧长下真实位移 28.75 米，远超上一轮按「一张 haste」算出的 17.25 米上限
   * （那一版会让叠乘加速的弹**每帧**被判瞬移 → 尾迹断段，与 080 的原始故障同类）。
   * 现取 `MAX_LEGIT_STEP(2 层叠乘) × 1.5 = 43.125` 米（推导见下方常量）；
   * 66 单位（≈ 竞技场宽度）的真瞬移仍然会被拦下。**覆盖范围与不覆盖的部分见 README「已知限制」。**
   */
  maxStep: number;
}

/**
 * 单帧时间上限（秒）：`VfxManager.update()` 把 dt 夹在 [0, 0.1]，所以一帧最多推进 0.1 秒。
 * 瞬移保护按「速度 × dt」推导时用它当上界（ISSUE-20261029-080）。
 */
export const MAX_FRAME_DT = 0.1;

/** 仓内最高基础弹速（单位/秒）：`packages/game-data/src/spells.ts` 的 speed 最大值为 46 */
export const MAX_PROJECTILE_SPEED = 46;

/** 原版 SPEED（`spell.haste`）的 `speedMultiplier`：`packages/game-data/src/spells.ts:210` */
export const SPEED_MODIFIER_MAX = 2.5;

/**
 * 叠乘覆盖层数（默认上限按它重算，ISSUE-20261029-080 复核项 -04）。
 *
 * 为什么是 2：叠乘层数**没有上界**（`upgrade.wand.capacity` 可重复获取，槽位可以一直涨），
 * 所以「按最大叠乘层数重算上限」只能取一个**声明式的覆盖范围**：
 * - 2 层叠乘（287.5 单位/秒）是 5 槽法杖能凑出的现实组合（2×SPEED + 1 发弹），也是审核实测的故障规模；
 * - 再往上（≥3 层）位移会超过任何「还能拦住 66 单位瞬移」的上限——把它们全部覆盖就等于关掉瞬移保护
 *   （4 层要 179.7 米/帧）。所以默认覆盖 ≤2 层，**≥3 层属已知限制**，需要调用方显式调大 `maxStep`。
 */
export const MAX_SPEED_STACKS = 2;

/**
 * 速度推导余量（TMP-vfxrev2-20261030-05）。
 *
 * 实测依据：位置来自真实模拟步，而 `dt` 用的是 **VfxManager 自己累加的时间**，
 * 它对每帧 dt 做了 `min(0.1, dt)` 的夹紧（`VfxManager.update()`）。
 * 因此唯一会让「位移 / (速度 × 夹紧后 dt)」超过 1 的来源是**渲染帧长 > 100 ms 的掉帧**：
 *   ratio = 真实帧长 / 100 ms。
 * 取 1.5 就是「覆盖到 150 ms 的掉帧」；更长的卡顿会被判成一次瞬移（尾迹重开一段，纯视觉、不影响玩法），
 * 这是刻意选择的取舍：上一轮取 2 倍（覆盖 200 ms）把高速帧的瞬移保护放宽到 5.75–9.2 米不拦。
 */
export const SPEED_STEP_MARGIN = 1.5;

/** 绝对上限余量：绝对上限只兜底「没有速度信息」的路径，留 1.5 倍吸收速度抖动与量化误差 */
export const STEP_CEILING_MARGIN = 1.5;

/** 极小步长下限（米）：避免速度接近 0 时把浮点抖动当成瞬移，导致尾迹反复重开 */
const MIN_STEP_LIMIT = 0.25;

/**
 * 最坏**合法**单帧位移（米）：46 × 2.5² × 0.1 = 28.75 米（按 `MAX_SPEED_STACKS` 层叠乘）。
 * 上一版只乘了一次 `SPEED_MODIFIER_MAX`（11.5 米），漏掉 `evaluator.ts:212` 的叠乘（TMP-vfxrev2-20261030-04）。
 */
export const MAX_LEGIT_STEP =
  MAX_PROJECTILE_SPEED * Math.pow(SPEED_MODIFIER_MAX, MAX_SPEED_STACKS) * MAX_FRAME_DT;

/** 默认绝对上限（米）：最坏合法位移再留 `STEP_CEILING_MARGIN` = 43.125 米；66 单位的真瞬移仍会被拦下 */
export const DEFAULT_MAX_STEP = MAX_LEGIT_STEP * STEP_CEILING_MARGIN;

/**
 * maxStep 参数防御（ISSUE-20261029-080）：
 * `NaN` 与任何数比较都是 false，会让瞬移保护**静默失效**；`0` / 负数则会让尾迹**永不显示**。
 * 两种都是「看起来正常、实际没有保护」的隐形故障，所以这里统一回退到默认上限。
 */
export function resolveMaxStep(value: number | undefined | null): number {
  if (value === undefined || value === null) return DEFAULT_MAX_STEP;
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_MAX_STEP;
  return value;
}

export const DEFAULT_TRAIL_OPTIONS: TrailSamplerOptions = {
  maxPoints: 26,
  minDistance: 0.22,
  maxAge: 0.42,
  width: 0.62,
  widthFalloff: 0.85,
  wobble: 0.22,
  colors: FIRE_TRAIL_COLORS,
  jagged: 0.02,
  jaggedRate: 6,
  maxStep: DEFAULT_MAX_STEP,
};

export class TrailSampler {
  readonly options: TrailSamplerOptions;
  /** 历史点，最老在前、最新在最后；记录后不再移动 */
  private readonly points: TrailPoint[] = [];
  /** 跟随弹体的尖端：每帧更新，离最后一个历史点足够远时升格成历史点 */
  private tip: TrailPoint | null = null;
  /** 头部最后一次有效朝向（归一化），用于尾部退化时保持宽度方向稳定 */
  private lastDirection = { x: 0, y: 0, z: 1 };
  /** 上一次采样的时间（秒）：用「本帧 dt」把速度换算成位移上界（见 stepLimit） */
  private lastPushTime: number | null = null;

  constructor(options: Partial<TrailSamplerOptions> = {}) {
    this.options = { ...DEFAULT_TRAIL_OPTIONS, ...options };
  }

  /** 可渲染的点数（历史点 + 尖端），用于判断这条尾迹是否值得绘制 */
  get count(): number {
    // 与 build() 的口径保持一致：历史点 + 真正错开的尖端，且不超过 maxPoints
    return Math.min(this.options.maxPoints, this.path().length);
  }

  /** 历史点数量（单测用：验证「间距不足不追加历史点」） */
  get historyCount(): number {
    return this.points.length;
  }

  /** 清空并从指定位置重新开始（投射物新生成时用，避免尾迹从世界原点拉一条线过来） */
  reset(position: VfxVec3, time: number): void {
    this.points.length = 0;
    this.points.push({ x: position.x, y: position.y, z: position.z, birth: time });
    this.tip = { x: position.x, y: position.y, z: position.z, birth: time };
    this.lastPushTime = time;
  }

  /** 清空所有点（重开局用；与 reset 的区别：reset 会留下当前位置作为新起点） */
  clear(): void {
    this.points.length = 0;
    this.tip = null;
    this.lastPushTime = null;
  }

  /** 弹体消失后松开尖端：之后尾迹只按时间淘汰，自然「缩回」 */
  release(): void {
    this.tip = null;
  }

  /**
   * 推进采样。
   * 尖端每帧跟着弹体走（所以尾迹头部永远贴住投射物），
   * 只有离最后一个历史点超过 minDistance 时才把尖端升格成历史点。
   *
   * 跳变保护：单步超过「本帧允许位移」时**不连线**，直接把采样器重开在当前位置——
   * 宁可让尾迹断成两段（视觉上是「新的一发」），也不能拉出一条跨地图的带状尾迹。
   *
   * @param force 间距不足时也强制落一个历史点
   * @param speed 弹体当前速度（单位/秒，可选）：给了就按「速度 × 本帧 dt × 余量」推导位移上界，
   *              不给就退回 maxStep 绝对上限。**快弹体必须传**，否则会被绝对上限误判成瞬移
   *              （旧实现只有绝对上限 4 米，46 单位/秒的弹在 0.1 秒帧里就判成瞬移，见 ISSUE-20261029-080）。
   */
  push(position: VfxVec3, time: number, force = false, speed = 0): void {
    this.prune(time);
    if (this.points.length === 0) {
      this.points.push({ x: position.x, y: position.y, z: position.z, birth: time });
      this.tip = { x: position.x, y: position.y, z: position.z, birth: time };
      this.lastPushTime = time;
      return;
    }

    const last = this.points[this.points.length - 1];
    const dx = position.x - last.x;
    const dy = position.y - last.y;
    const dz = position.z - last.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

    // 瞬移保护：超过「本帧允许位移」就丢弃旧的一段历史，从当前位置重新开始（见 stepLimit）。
    // 放在更新 lastDirection **之前**：瞬移向量不是航向，不能拿它当新段的方向基准，
    // 保留上一次真实航向比用一个传送向量更稳定（新段只有起点，宽度方向也不会突然翻转）。
    if (distance > this.stepLimit(speed, time)) {
      this.reset(position, time);
      return;
    }

    if (distance > 1e-5) {
      this.lastDirection = { x: dx / distance, y: dy / distance, z: dz / distance };
    }

    this.tip = { x: position.x, y: position.y, z: position.z, birth: time };
    if (distance < this.options.minDistance && !force) return;

    this.points.push({ x: position.x, y: position.y, z: position.z, birth: time });
    this.lastPushTime = time;
    // 超出容量就丢最老的：尾迹长度有硬上限，不会因为卡顿突然变长
    while (this.points.length > this.options.maxPoints) this.points.shift();
  }

  /**
   * 本帧允许的最大位移（米）——瞬移判据（ISSUE-20261029-080）。
   *
   * 物理依据：真实运动服从「位移 ≤ 速度 × dt」，瞬移（id 复用 / 传送 / 集成层丢帧）不服从。
   * 因此上界取 min(绝对上限 maxStep, max(下限, 速度 × 本帧 dt × 余量))：
   * - 快弹体（46 × 2.5² 叠乘 × 0.1 秒 = 28.75 米/帧，上限 43.125）不会被误判成瞬移 → 尾迹正常出现；
   * - 慢弹体仍享受紧的判据（速度 8、dt 0.1 → 上界 1.2 米），几米的跳变照样被拦；
   *   这条「按速度收紧」的分支是 080 的核心，回归用例 `trail.test.ts`「速度推导的上限比绝对上限更紧」守着它：
   *   把本方法退回 `return resolveMaxStep(this.options.maxStep)` 必须让那条用例变红；
   * - 没有速度信息（speed 未传 / 0 / 非有限值）时退回绝对上限：宁可严一点，也不放过跨地图带状尾迹。
   */
  private stepLimit(speed: number, time: number): number {
    const ceiling = resolveMaxStep(this.options.maxStep);
    const dt =
      this.lastPushTime === null ? MAX_FRAME_DT : Math.min(MAX_FRAME_DT, Math.max(0, time - this.lastPushTime));
    const measured = Number.isFinite(speed) && speed > 0 ? speed : 0;
    if (measured === 0 || dt <= 0) return ceiling;
    return Math.min(ceiling, Math.max(MIN_STEP_LIMIT, measured * dt * SPEED_STEP_MARGIN));
  }

  /** 丢掉过期点；丢弃后尾迹会自然「缩回」，这就是脱落后渐隐的来源 */
  prune(time: number): void {
    while (this.points.length > 0 && time - this.points[0].birth > this.options.maxAge) {
      this.points.shift();
    }
    // 历史点全过期了，尖端也就没有可连接的对象：一起丢掉，尾迹才算真正消失
    if (this.points.length === 0) this.tip = null;
  }

  /** 组装这一帧要绘制的点序列（历史点 + 尖端，超出容量时丢最老的） */
  private path(): TrailPoint[] {
    const result = this.points.slice();
    if (this.tip) {
      const last = result[result.length - 1];
      const moved =
        !last ||
        Math.abs(this.tip.x - last.x) + Math.abs(this.tip.y - last.y) + Math.abs(this.tip.z - last.z) > 1e-4;
      if (moved) result.push(this.tip);
    }
    while (result.length > this.options.maxPoints) result.shift();
    return result;
  }

  /**
   * 生成 ribbon 顶点数据。
   * @param eye 摄像机位置（算侧向量用）
   * @param positions 长度必须是 maxPoints * 2 * 3
   * @param colors 长度必须是 maxPoints * 2 * 4
   * @returns 有效点数（小于 2 表示这条尾迹不该被绘制）
   */
  build(eye: VfxVec3, time: number, positions: Float32Array, colors: Float32Array): number {
    const path = this.path();
    const count = path.length;
    if (count < 2) return count;

    for (let i = 0; i < count; i += 1) {
      const point = path[i];
      const next = path[Math.min(count - 1, i + 1)];
      const prev = path[Math.max(0, i - 1)];

      // 段方向：用前后点的差分，端点处退化成相邻段，避免极值处侧向量翻转
      let dirX = next.x - prev.x;
      let dirY = next.y - prev.y;
      let dirZ = next.z - prev.z;
      const dirLength = Math.hypot(dirX, dirY, dirZ);
      if (dirLength > 1e-5) {
        dirX /= dirLength;
        dirY /= dirLength;
        dirZ /= dirLength;
        this.lastDirection = { x: dirX, y: dirY, z: dirZ };
      } else {
        dirX = this.lastDirection.x;
        dirY = this.lastDirection.y;
        dirZ = this.lastDirection.z;
      }

      // 视线方向 → 侧向量：ribbon 永远侧对摄像机，任何视角都不会变成一条线
      let viewX = point.x - eye.x;
      let viewY = point.y - eye.y;
      let viewZ = point.z - eye.z;
      const viewLength = Math.hypot(viewX, viewY, viewZ) || 1;
      viewX /= viewLength;
      viewY /= viewLength;
      viewZ /= viewLength;

      let sideX = dirY * viewZ - dirZ * viewY;
      let sideY = dirZ * viewX - dirX * viewZ;
      let sideZ = dirX * viewY - dirY * viewX;
      const sideLength = Math.hypot(sideX, sideY, sideZ);
      if (sideLength < 1e-4) {
        // 视线与飞行方向重合（正后方追踪视角）：退化成一个固定正交向量
        sideX = dirY;
        sideY = -dirX;
        sideZ = 0;
        const fallback = Math.hypot(sideX, sideY, sideZ) || 1;
        sideX /= fallback;
        sideY /= fallback;
        sideZ /= fallback;
      } else {
        sideX /= sideLength;
        sideY /= sideLength;
        sideZ /= sideLength;
      }

      // t=0 尾巴，t=1 头部：宽度与透明度都朝头部集中
      const t = count === 1 ? 1 : i / (count - 1);
      const halfWidth = (this.options.width * (0.3 + 0.7 * t) * Math.pow(t, this.options.widthFalloff)) / 2;
      // 侧向扰动分两层：
      // 1) 平滑正弦：火焰/霜雾的「飘」；
      // 2) 折线抖幅：闪电的「电芒」——用时间桶 + 点序号做确定性哈希，
      //    同一个时间桶内形状稳定（不会逐帧乱跳成一团），换桶才重播种（看起来是噼啪闪烁）。
      const smooth =
        (Math.sin(time * 11 + i * 1.7) + Math.sin(time * 4.3 + i * 0.7) * 0.5) * this.options.wobble * halfWidth;
      let offset = smooth;
      if (this.options.jagged > 0) {
        const bucket = Math.floor(time * this.options.jaggedRate);
        const noise = hash01(i * 17.13 + bucket * 31.7) * 2 - 1;
        // 头部保持贴合弹体：越靠近尾部抖得越厉害，避免弹体自己「飘离」自己的轨迹
        offset += noise * this.options.jagged * (1 - t * 0.65);
      }

      const baseX = point.x + sideX * offset;
      const baseY = point.y + sideY * offset;
      const baseZ = point.z + sideZ * offset;

      const index = i * 6;
      positions[index] = baseX + sideX * halfWidth;
      positions[index + 1] = baseY + sideY * halfWidth;
      positions[index + 2] = baseZ + sideZ * halfWidth;
      positions[index + 3] = baseX - sideX * halfWidth;
      positions[index + 4] = baseY - sideY * halfWidth;
      positions[index + 5] = baseZ - sideZ * halfWidth;

      const color = sampleTrailColor(this.options.colors, t);
      const colorIndex = i * 8;
      for (let side = 0; side < 2; side += 1) {
        const offsetIndex = colorIndex + side * 4;
        colors[offsetIndex] = color.rgb[0];
        colors[offsetIndex + 1] = color.rgb[1];
        colors[offsetIndex + 2] = color.rgb[2];
        colors[offsetIndex + 3] = color.alpha;
      }
    }

    // 未使用的顶点全部塌到头部并清零 alpha：退化三角形不会被绘制
    const head = path[count - 1];
    for (let i = count; i < this.options.maxPoints; i += 1) {
      const index = i * 6;
      positions[index] = head.x;
      positions[index + 1] = head.y;
      positions[index + 2] = head.z;
      positions[index + 3] = head.x;
      positions[index + 4] = head.y;
      positions[index + 5] = head.z;
      const colorIndex = i * 8;
      for (let k = 0; k < 8; k += 1) colors[colorIndex + k] = 0;
    }

    return count;
  }
}

/** 在颜色梯度上线性插值（尾迹配色专用，停靠点必须按 t 递增） */
export function sampleTrailColor(
  stops: readonly TrailColorStop[],
  t: number,
): { rgb: readonly [number, number, number]; alpha: number } {
  const clamped = Math.min(1, Math.max(0, t));
  if (stops.length === 0) return { rgb: [1, 1, 1], alpha: 1 };
  if (clamped <= stops[0].t) return { rgb: stops[0].rgb, alpha: stops[0].alpha };
  const last = stops[stops.length - 1];
  if (clamped >= last.t) return { rgb: last.rgb, alpha: last.alpha };

  for (let i = 1; i < stops.length; i += 1) {
    const right = stops[i];
    if (clamped > right.t) continue;
    const left = stops[i - 1];
    const span = right.t - left.t || 1;
    const k = (clamped - left.t) / span;
    return {
      rgb: [
        left.rgb[0] + (right.rgb[0] - left.rgb[0]) * k,
        left.rgb[1] + (right.rgb[1] - left.rgb[1]) * k,
        left.rgb[2] + (right.rgb[2] - left.rgb[2]) * k,
      ],
      alpha: left.alpha + (right.alpha - left.alpha) * k,
    };
  }
  return { rgb: last.rgb, alpha: last.alpha };
}

/**
 * 确定性伪随机（0..1）。
 * 用 sin 哈希而不是 Math.random：尾迹形状必须可复现，
 * 否则单测无法断言「同一时间桶内形状稳定、换桶才变化」，也没法回放录像。
 */
export function hash01(x: number): number {
  const value = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}
