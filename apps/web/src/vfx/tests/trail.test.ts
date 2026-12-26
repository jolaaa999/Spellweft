/**
 * 尾迹采样器的纯数学测试。
 * 守住三件事：转向后仍然贴着真实轨迹、长度/宽度有硬上限、脱落后能自己缩没。
 */
import { assert, assertClose, assertEqual, TestRunner } from "./harness";
import {
  DEFAULT_MAX_STEP,
  DEFAULT_TRAIL_OPTIONS,
  FIRE_TRAIL_COLORS,
  MAX_FRAME_DT,
  MAX_LEGIT_STEP,
  MAX_PROJECTILE_SPEED,
  MAX_SPEED_STACKS,
  SPEED_MODIFIER_MAX,
  SPEED_STEP_MARGIN,
  TrailSampler,
  resolveMaxStep,
  sampleTrailColor,
} from "../TrailSampler";
import { getElementProfile } from "../ElementPresets";

const EYE = { x: 0, y: 6, z: -12 };

function makeBuffers(maxPoints: number): { positions: Float32Array; colors: Float32Array } {
  return {
    positions: new Float32Array(maxPoints * 2 * 3),
    colors: new Float32Array(maxPoints * 2 * 4),
  };
}

export async function run() {
  const runner = new TestRunner();

  runner.test("间距不足时不追加历史点，但头部始终贴着投射物", () => {
    const sampler = new TrailSampler();
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    assertEqual(sampler.historyCount, 1, "reset 之后有一个历史点");
    assertEqual(sampler.count, 1, "只有一个点时不足一条尾迹");

    // 只走 0.05m（小于 minDistance）：不追加历史点，但尖端要跟上
    sampler.push({ x: 0.05, y: 0, z: 0 }, 0.01);
    assertEqual(sampler.historyCount, 1, "距离小于 minDistance 不追加历史点");
    assertEqual(sampler.count, 2, "但尖端跟着弹体走，尾迹仍然从起点连到弹体");

    sampler.push({ x: 1, y: 0, z: 0 }, 0.02);
    assertEqual(sampler.historyCount, 2, "超过 minDistance 追加历史点");
  });

  runner.test("慢速投射物也能攒出尾迹（早期实现的致命 bug 回归测试）", () => {
    // 8m/s @ 60fps = 每帧 0.133m < minDistance(0.22)：老实现会把最后一个点挪到弹体上，
    // 于是永远攒不够间距，整条尾迹一条都画不出来。
    const sampler = new TrailSampler({ maxAge: 10, minDistance: 0.22 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    const speed = 8;
    for (let frame = 1; frame <= 60; frame += 1) {
      sampler.push({ x: 0, y: 0, z: (speed * frame) / 60 }, frame / 60);
    }
    assert(sampler.historyCount >= 6, `1 秒后应该攒到多个历史点（实际 ${sampler.historyCount}）`);
    const buffers = makeBuffers(26);
    const count = sampler.build(EYE, 1, buffers.positions, buffers.colors);
    assert(count >= 3, `慢速投射物也要画出尾迹（实际 ${count} 个顶点）`);
  });

  runner.test("点数不超过容量上限", () => {
    const sampler = new TrailSampler({ maxPoints: 8 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let i = 0; i < 100; i += 1) {
      sampler.push({ x: i * 0.5, y: 0, z: 0 }, i * 0.001);
    }
    assert(sampler.count <= 8, "容量上限生效");
    assertEqual(sampler.count, 8, "到达上限后保持满员");
  });

  runner.test("超过存活时间的点会被淘汰（尾迹自然缩短）", () => {
    const sampler = new TrailSampler({ maxAge: 0.3 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let i = 1; i <= 5; i += 1) sampler.push({ x: i, y: 0, z: 0 }, i * 0.05);
    assert(sampler.count >= 5, "刚生成时点都在");
    sampler.prune(10);
    assertEqual(sampler.count, 0, "时间过去后全部淘汰");
  });

  runner.test("顶点数据：头部最亮、越靠尾越透明，未使用顶点塌到头部", () => {
    const sampler = new TrailSampler({ maxPoints: 10, maxAge: 100 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let i = 1; i <= 6; i += 1) sampler.push({ x: i, y: 0, z: 0 }, i * 0.05);

    const buffers = makeBuffers(10);
    const count = sampler.build(EYE, 0.4, buffers.positions, buffers.colors);
    assert(count >= 2, "至少两个点才能成带");

    const tailAlpha = buffers.colors[3];
    const headAlpha = buffers.colors[(count - 1) * 8 + 3];
    assert(headAlpha > tailAlpha, "头部不透明度高于尾部");
    assertClose(headAlpha, 1, 0.001, "头部完全实心");
    assertClose(tailAlpha, 0, 0.001, "尾部完全透明");

    // 未使用的顶点必须塌到头部，否则会画出飞到世界原点的三角形
    const headX = buffers.positions[(count - 1) * 6];
    for (let i = count; i < 10; i += 1) {
      assertClose(buffers.positions[i * 6], headX, 1e-4, "未使用顶点贴在头部");
      assertClose(buffers.colors[i * 8 + 3], 0, 1e-6, "未使用顶点 alpha 为 0");
    }
  });

  runner.test("90 度转向后尾迹跟随新航向，宽度保持稳定", () => {
    const sampler = new TrailSampler({ maxPoints: 20, maxAge: 100, width: 0.6, minDistance: 0.1 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    // 先沿 +x 飞 8 步，再沿 +z 飞 8 步：模拟追踪弹突然转向
    for (let i = 1; i <= 8; i += 1) sampler.push({ x: i, y: 0, z: 0 }, i * 0.02);
    for (let i = 1; i <= 8; i += 1) sampler.push({ x: 8, y: 0, z: i }, 0.16 + i * 0.02);

    const buffers = makeBuffers(20);
    const count = sampler.build({ x: 0, y: 8, z: -8 }, 0.4, buffers.positions, buffers.colors);
    assert(count >= 10, "转向后点数正常");

    for (let i = 0; i < count; i += 1) {
      const ax = buffers.positions[i * 6];
      const ay = buffers.positions[i * 6 + 1];
      const az = buffers.positions[i * 6 + 2];
      const bx = buffers.positions[i * 6 + 3];
      const by = buffers.positions[i * 6 + 4];
      const bz = buffers.positions[i * 6 + 5];
      const width = Math.hypot(ax - bx, ay - by, az - bz);
      assert(Number.isFinite(width), "顶点必须是有限值");
      assert(width <= 0.6 + 1e-3, "宽度不超过配置上限");
    }

    // 转向点附近的两个点朝向必须不同：证明尾迹真的跟着转了，而不是笔直延长
    const firstX = buffers.positions[0];
    const lastX = buffers.positions[(count - 1) * 6];
    const lastZ = buffers.positions[(count - 1) * 6 + 2];
    assert(lastZ > firstX - 1e-3, "头部已经转到 +z 方向");
    assertClose(lastX, 8, 0.7, "头部 x 停在转向点附近");
  });

  runner.test("视线与航向重合时退化成稳定侧向量（不产生 NaN）", () => {
    const sampler = new TrailSampler({ maxAge: 100 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let i = 1; i <= 4; i += 1) sampler.push({ x: 0, y: 0, z: i }, i * 0.02);
    const buffers = makeBuffers(20);
    const count = sampler.build({ x: 0, y: 0, z: -20 }, 0.2, buffers.positions, buffers.colors);
    assert(count >= 2, "仍然能生成顶点");
    for (let i = 0; i < count * 6; i += 1) {
      assert(Number.isFinite(buffers.positions[i]), "正面追踪视角下不能出现 NaN");
    }
  });

  runner.test("颜色梯度插值：端点夹住、中段线性", () => {
    const first = sampleTrailColor(FIRE_TRAIL_COLORS, -1);
    const last = sampleTrailColor(FIRE_TRAIL_COLORS, 2);
    assertClose(first.alpha, FIRE_TRAIL_COLORS[0].alpha, 1e-6, "t<0 取第一个停靠点");
    assertClose(last.alpha, FIRE_TRAIL_COLORS[FIRE_TRAIL_COLORS.length - 1].alpha, 1e-6, "t>1 取最后一个停靠点");

    const middle = sampleTrailColor(
      [
        { t: 0, rgb: [0, 0, 0], alpha: 0 },
        { t: 1, rgb: [1, 1, 1], alpha: 1 },
      ],
      0.5,
    );
    assertClose(middle.rgb[0], 0.5, 1e-6, "rgb 线性插值");
    assertClose(middle.alpha, 0.5, 1e-6, "alpha 线性插值");
  });

  runner.test("尾迹配色可配置：换元素就换颜色（冰霜偏冷、闪电偏紫）", () => {
    const build = (element: string) => {
      const sampler = new TrailSampler({ colors: getElementProfile(element).trail.colors, maxAge: 100 });
      sampler.reset({ x: 0, y: 0, z: 0 }, 0);
      for (let i = 1; i <= 4; i += 1) sampler.push({ x: i * 0.5, y: 0, z: 0 }, i * 0.02);
      const buffers = makeBuffers(20);
      const count = sampler.build(EYE, 0.2, buffers.positions, buffers.colors);
      // 取中段的颜色：头部是白热（各颜色都接近 1），看不出元素差异
      const index = Math.floor(count * 0.4) * 8;
      return { r: buffers.colors[index], g: buffers.colors[index + 1], b: buffers.colors[index + 2] };
    };

    const ice = build("ice");
    const arc = build("lightning");
    assert(ice.b > ice.r, `冰霜尾迹偏冷（r=${ice.r.toFixed(2)} b=${ice.b.toFixed(2)}）`);
    assert(arc.b > arc.r, `电弧尾迹也偏冷色（r=${arc.r.toFixed(2)} b=${arc.b.toFixed(2)}）`);
    assert(arc.r > ice.r, "电弧比冰霜多一点紫红，两者不能是同一个色");
  });

  runner.test("折线抖幅：同一时间桶内形状稳定，换桶才重播种", () => {
    const sampler = new TrailSampler({ wobble: 0, jagged: 0.3, jaggedRate: 20, maxAge: 100 });
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 2, y: 0, z: 0 },
      { x: 3, y: 0, z: 0 },
    ];
    sampler.reset(points[0], 0);
    for (let i = 1; i < points.length; i += 1) sampler.push(points[i], i * 0.02);

    const first = makeBuffers(20);
    const second = makeBuffers(20);
    sampler.build(EYE, 1.0, first.positions, first.colors);
    sampler.build(EYE, 1.0, second.positions, second.colors);
    for (let i = 0; i < first.positions.length; i += 1) {
      assertClose(first.positions[i], second.positions[i], 1e-6, "同一时间桶内形状必须完全一致（不能逐帧乱跳）");
    }

    const other = makeBuffers(20);
    sampler.build(EYE, 1.1, other.positions, other.colors);
    let changed = false;
    for (let i = 0; i < first.positions.length; i += 1) {
      if (Math.abs(first.positions[i] - other.positions[i]) > 1e-3) changed = true;
    }
    assert(changed, "换时间桶后要重播种（这才是「噼啪」的电芒）");

    // 抖幅有界：每个截面的中点相对真实轨迹点的偏移不超过配置的 jagged
    for (let i = 0; i < 4; i += 1) {
      const mx = (first.positions[i * 6] + first.positions[i * 6 + 3]) / 2;
      const my = (first.positions[i * 6 + 1] + first.positions[i * 6 + 4]) / 2;
      const mz = (first.positions[i * 6 + 2] + first.positions[i * 6 + 5]) / 2;
      const offset = Math.hypot(mx - points[i].x, my - points[i].y, mz - points[i].z);
      assert(offset <= 0.3 + 1e-3, `抖动幅度不超过 jagged（实际 ${offset.toFixed(3)}）`);
    }
  });

  runner.test("单步跳变超过 maxStep 时重开一段，不拉出跨地图的带状尾迹（需求 9）", () => {
    // 实测故障：同一个 id 被对象池复用 / 传送 / 集成层丢帧时，位置一步跳 66 单位，
    // 历史点被直接串起来 → 单段 gap 66.067、spanZ 69.4，画面里出现一条横跨地图的带子。
    const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22, maxStep: 4 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let i = 1; i <= 10; i += 1) sampler.push({ x: 0, y: 0, z: i * 0.5 }, i * 0.01);
    assert(sampler.historyCount >= 5, `正常飞行要攒出历史点（实际 ${sampler.historyCount}）`);

    sampler.push({ x: 0, y: 0, z: 66 }, 0.2);
    assertEqual(sampler.historyCount, 1, "跳变后重开一段（只保留新起点，不连旧点）");

    const buffers = makeBuffers(26);
    const count = sampler.build(EYE, 0.2, buffers.positions, buffers.colors);
    assert(count <= 2, `跳变帧最多只有「起点 + 尖端」（实际 ${count}）`);
    // 已写入缓冲的顶点跨度不得超过 maxStep：超了就说明还在把 66 单位的两点连成一段
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const z = buffers.positions[i * 6 + 2];
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    if (count >= 2) {
      assert(maxZ - minZ <= 4 + 1e-6, `单段跨度不得超过 maxStep（实际 ${(maxZ - minZ).toFixed(3)}）`);
    }
  });

  runner.test("maxStep 可配置；正常飞行速度不会被误判成跳变", () => {
    // 默认值必须覆盖「最坏合法单帧位移」：28 单位/秒 × 0.1 秒（VfxManager 的 dt 夹紧）= 2.8
    assert(DEFAULT_TRAIL_OPTIONS.maxStep >= 2.8, `默认 maxStep 必须覆盖最坏合法单帧位移（实际 ${DEFAULT_TRAIL_OPTIONS.maxStep}）`);
    // ISSUE-20261029-080：真正的上界是 46 单位/秒 × spell.haste 2.5 × 0.1 秒 = 11.5 米，不是 2.8
    assert(
      DEFAULT_TRAIL_OPTIONS.maxStep >= MAX_LEGIT_STEP,
      `默认 maxStep 必须覆盖最坏合法位移 11.5 米（46×2.5×0.1），实际 ${DEFAULT_TRAIL_OPTIONS.maxStep}`,
    );

    const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.1, maxStep: 1 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    sampler.push({ x: 0, y: 0, z: 0.2 }, 0.01);
    sampler.push({ x: 0, y: 0, z: 1.2 }, 0.02);
    assertEqual(sampler.historyCount, 3, "1.0 米单步不超过 maxStep=1，正常追加历史点");

    sampler.push({ x: 0, y: 0, z: 3 }, 0.03);
    assertEqual(sampler.historyCount, 1, "1.8 米单步超过 maxStep=1 → 重开一段");
  });

  runner.test("高速弹（≥60 单位/秒）仍然画出尾迹，不被瞬移保护误杀（ISSUE-20261029-080）", () => {
    // 旧实现只有绝对上限 maxStep = 4 米：46 单位/秒 × 0.1 秒 = 4.6 米 > 4 →
    // 每一帧都被判「瞬移」→ 采样器每帧重开 → 尾迹一条都画不出来（且旧用例全绿）。
    const cases = [
      { speed: 60, label: "60 单位/秒（下界）" },
      { speed: 115, label: "115 单位/秒（46 × haste 2.5）" },
    ];
    for (const item of cases) {
      const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22 });
      sampler.reset({ x: 0, y: 0, z: 0 }, 0);
      const dt = 0.1; // VfxManager 的 dt 夹紧上限
      for (let frame = 1; frame <= 5; frame += 1) {
        sampler.push({ x: 0, y: 0, z: (item.speed * dt * frame) }, frame * dt, false, item.speed);
      }
      assert(
        sampler.historyCount >= 4,
        `${item.label} 在 0.1 秒帧长下必须攒出尾迹（实际 ${sampler.historyCount} 个历史点）`,
      );
      const buffers = makeBuffers(26);
      const count = sampler.build(EYE, 0.5, buffers.positions, buffers.colors);
      assert(count >= 3, `${item.label} 必须能画出尾迹（实际 ${count} 个顶点）`);
    }
  });

  runner.test("高速弹的真实位置跳变仍然被拦下（速度信息不能把瞬移也放过）", () => {
    const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let frame = 1; frame <= 5; frame += 1) sampler.push({ x: 0, y: 0, z: 11.5 * (frame / 5) }, frame * 0.1, false, 115);
    assert(sampler.historyCount >= 4, `正常高速飞行先攒出历史点（实际 ${sampler.historyCount}）`);
    // 同一速度上报却在 0.1 秒里跳了 66 单位：这不可能是真实运动，必须重开一段
    sampler.push({ x: 0, y: 0, z: 66 }, 0.6, false, 115);
    assertEqual(sampler.historyCount, 1, "高速弹的 66 单位跳变仍被判为瞬移（不拉跨地图带状尾迹）");
  });

  runner.test("按速度推导的位移上界：比绝对上限更紧时必须按速度判瞬移（080 的核心分支）", () => {
    // 瞬移保护有两条腿：绝对上限（无速度信息时兜底）与「速度 × 本帧 dt × 余量」。
    // 过去只覆盖了后者「更宽」的一面（高速弹有尾迹），于是「把 stepLimit 退回纯绝对上限」
    // 这种变异全绿——它恰好把 080 的核心（按速度收紧）删掉了。
    // 这里构造后者**更紧**的一面：速度 8 单位/秒、dt 0.1 秒 → 合法位移上限 1.2 米，
    // 弹体却一步走了 5 米（把约 0.6 秒的路程挤进一帧），绝对是瞬移。
    const speed = 8;
    const dt = MAX_FRAME_DT;
    const legal = speed * dt * SPEED_STEP_MARGIN;
    const step = 5;
    assert(step > legal, `用例前提：5 米必须超过速度推导的上界 ${legal} 米`);
    assert(
      step < DEFAULT_TRAIL_OPTIONS.maxStep,
      `用例前提：5 米必须落在绝对上限 ${DEFAULT_TRAIL_OPTIONS.maxStep} 米之内，否则这条用例证明不了「按速度收紧」`,
    );

    const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    sampler.push({ x: 0, y: 0, z: step }, dt, false, speed);
    assertEqual(sampler.historyCount, 1, "超过速度推导上界的位移必须按瞬移重开一段（绝对上限对此毫无鉴别力）");
  });

  runner.test("两层 SPEED 叠乘（46×2.5² = 287.5 单位/秒）仍然画出尾迹：上限必须按叠乘重算（-04）", () => {
    // evaluator.ts:212 是 `context.speedMultiplier *= spell.speedMultiplier`（叠乘），
    // 两张 SPEED 就是 46 × 6.25 = 287.5 单位/秒，0.1 秒帧长下真实位移 28.75 米。
    // 上一版上限按「一张 SPEED」算成 17.25 米 → 叠乘弹每帧被判瞬移 → 尾迹整条消失（与 080 原始故障同类）。
    const speed = MAX_PROJECTILE_SPEED * Math.pow(SPEED_MODIFIER_MAX, MAX_SPEED_STACKS);
    assertClose(speed, 287.5, 1e-9, "用例前提：两层 SPEED 叠乘的真实弹速 287.5 单位/秒");
    const single = MAX_PROJECTILE_SPEED * SPEED_MODIFIER_MAX * MAX_FRAME_DT;
    const step = speed * MAX_FRAME_DT;
    assert(step > single, `叠乘位移 ${step} 米必须真的超过「只乘一次倍率」的 ${single} 米，否则用例没有鉴别力`);

    const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22 });
    sampler.reset({ x: 0, y: 0, z: 0 }, 0);
    for (let frame = 1; frame <= 5; frame += 1) {
      sampler.push({ x: 0, y: 0, z: step * frame }, frame * MAX_FRAME_DT, false, speed);
    }
    assert(sampler.historyCount >= 4, `叠乘加速的弹必须攒出尾迹（实际 ${sampler.historyCount} 个历史点）`);
    const buffers = makeBuffers(26);
    const count = sampler.build(EYE, 0.5, buffers.positions, buffers.colors);
    assert(count >= 3, `叠乘加速的弹必须能画出尾迹（实际 ${count} 个顶点）`);
  });

  runner.test("速度余量只覆盖 1.5 倍掉帧：150 ms 帧长不误杀、200 ms 帧长仍按瞬移处理（-05）", () => {
    // dt 用的是 VfxManager 自己累加、并被 min(0.1 s) 夹紧的时间（VfxManager.update），
    // 位置却来自真实模拟步：帧长 150 ms 时「位移 /(速度 × 夹紧 dt)」= 1.5，必须放过；
    // 200 ms 时 = 2，在 1.5 倍口径下必须按瞬移处理（上一轮 2 倍口径会放过它）。
    const speed = 20;
    const clampedDt = MAX_FRAME_DT;
    const historyAfterStep = (ratio: number) => {
      const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22 });
      sampler.reset({ x: 0, y: 0, z: 0 }, 0);
      sampler.push({ x: 0, y: 0, z: speed * clampedDt * ratio }, clampedDt, false, speed);
      return sampler.historyCount;
    };
    assertEqual(SPEED_STEP_MARGIN, 1.5, "余量口径：覆盖到 1.5 倍（150 ms）掉帧");
    assertEqual(historyAfterStep(SPEED_STEP_MARGIN), 2, "1.5 倍掉帧是合法运动，不能被误判成瞬移");
    assertEqual(historyAfterStep(2), 1, "2 倍掉帧超出余量 → 按瞬移重开一段");
  });

  runner.test("maxStep 的 NaN / 0 / 负数不会静默关闭瞬移保护（ISSUE-20261029-080）", () => {
    // NaN 与任何数比较都是 false → 保护静默失效；0 / 负数 → 尾迹永不显示。两者都必须回退到默认上限。
    assertEqual(resolveMaxStep(Number.NaN), DEFAULT_MAX_STEP, "NaN 回退默认上限");
    assertEqual(resolveMaxStep(0), DEFAULT_MAX_STEP, "0 回退默认上限");
    assertEqual(resolveMaxStep(-3), DEFAULT_MAX_STEP, "负数回退默认上限");
    assertEqual(resolveMaxStep(Number.POSITIVE_INFINITY), DEFAULT_MAX_STEP, "Infinity 回退默认上限");
    assertEqual(resolveMaxStep(undefined), DEFAULT_MAX_STEP, "未配置回退默认上限");
    assertEqual(resolveMaxStep(2), 2, "合法值原样使用");

    for (const bad of [Number.NaN, 0, -3]) {
      const sampler = new TrailSampler({ maxAge: 100, minDistance: 0.22, maxStep: bad });
      sampler.reset({ x: 0, y: 0, z: 0 }, 0);
      for (let frame = 1; frame <= 10; frame += 1) sampler.push({ x: 0, y: 0, z: frame * 0.5 }, frame * 0.01);
      assert(sampler.historyCount >= 5, `maxStep=${bad} 时正常飞行仍要攒点（实际 ${sampler.historyCount}）`);
      sampler.push({ x: 0, y: 0, z: 66 }, 0.2);
      assertEqual(sampler.historyCount, 1, `maxStep=${bad} 时 66 单位跳变仍被拦下（保护没有被静默关掉）`);
    }
  });

  runner.test("默认参数是一套可用的尾迹配置", () => {
    assert(DEFAULT_TRAIL_OPTIONS.maxPoints >= 12, "点数够长才看得出尾迹");
    assert(DEFAULT_TRAIL_OPTIONS.maxAge > 0.2, "存活时间够长");
    assert(DEFAULT_TRAIL_OPTIONS.minDistance > 0, "必须有最小间距，否则顶点会堆在同一点");
    assert(DEFAULT_TRAIL_OPTIONS.width > 0, "宽度为正");
  });

  return runner.run();
}
