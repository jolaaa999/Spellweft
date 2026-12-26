/**
 * PropScatter 的遮挡渐隐 / reset 回归用例（Review 的 P2-1 与 P3-1）。
 *
 * 为什么这样测：`applyOcclusionFade` / `reset` 是 PropScatter 的私有实现，但算法本身全在
 * 生产代码里；这里用 NullEngine 起一个真场景，把精灵按生产的数据结构（byChunk + fadeTargets）
 * 放进去，再通过 `scene.onBeforeRenderObservable`（构造时注册的真实回调）驱动每一帧，
 * 而不是重建一份判定逻辑来对照。
 *
 * 无法覆盖的部分：像素结果（半透明看起来对不对）需要真实浏览器，这里不验证。
 */
import { FreeCamera, NullEngine, Scene, Sprite, Vector3 } from "@babylonjs/core";
import { describe, expect, it } from "vitest";
import { OCCLUDED_ALPHA } from "../src/game/occlusionFade.ts";
import { PropScatter } from "../src/game/propScatter.ts";

/** 与 propScatter 的 FADE_RANGE 一致：超出这个距离就不再做遮挡检测 */
const FADE_RANGE = 26;
/** 每帧 16ms，approachAlpha 的 rate=9 → 约 0.22s 收敛 */
const FRAME_MS = 16;
const FPS_FRAMES = 60;

/**
 * 单帧 alpha 变化上限（R3-F2）。
 *
 * 依据：生产代码用 approachAlpha(current, target, dt, rate = 9) 做指数收敛，
 * 单帧步长 = (1 - e^(-dt*rate)) × |target - current|。测试把 dt 固定成 16ms，
 * 因此系数 k = 1 - e^(-0.144) ≈ 0.1341，单帧最多走剩余差距的 13.4%。
 * |target - current| 的物理上限是 1（1 ↔ OCCLUDED_ALPHA=0.28 的实际差距只有 0.72，
 * 探针实测最大单帧步长 0.0966）。取 0.15 作阈值：比理论最坏值 0.1341 留约 12% 余量，
 * 覆盖 |target-current| < 0.002 的吸附分支与浮点误差；同时对"单帧走 90%"
 * （步长 ≥ 0.648）这种变异必然变红。
 */
const MAX_ALPHA_STEP_PER_FRAME = 0.15;

interface Harness {
  scene: Scene;
  scatter: PropScatter;
}

/** 起一个无头场景 + 只装了渐隐逻辑的 PropScatter（不加载任何图集/材质） */
function makeHarness(): Harness {
  const engine = new NullEngine({ renderWidth: 64, renderHeight: 64, textureSize: 64, deterministicLockstep: false, lockstepMaxSteps: 1 });
  // NullEngine 的 getDeltaTime 依赖真实帧节奏；测试里固定成 16ms，保证插值可预测
  (engine as unknown as { getDeltaTime: () => number }).getDeltaTime = () => FRAME_MS;
  const scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 0, 0), scene);
  scene.activeCamera = camera;
  // library / materials 传 null：构造函数只需要 runtime.world.regions
  // grid.getChunk 固定返回 null：syncChunk 只走"销毁旧装饰"这条分支（TMP-01 用例需要）
  const runtime = {
    world: { regions: [] },
    grid: { getChunk: () => null },
  } as unknown as ConstructorParameters<typeof PropScatter>[1];
  const scatter = new PropScatter(scene, runtime, null, null);
  return { scene, scatter };
}

/** 造一个挂在假 SpriteManager 上的精灵：Sprite 构造只要求 manager.sprites / manager.scene */
function makeSprite(scene: Scene, x: number, z: number): Sprite {
  const manager = { sprites: [] as Sprite[], scene, releaseSprite() {} };
  const sprite = new Sprite("prop", manager as unknown as ConstructorParameters<typeof Sprite>[1]);
  sprite.position = new Vector3(x, 0, z);
  sprite.width = 4;
  sprite.height = 6;
  (sprite as unknown as { __big?: boolean }).__big = true;
  return sprite;
}

/** 把精灵塞进「生产里应该出现的位置」，并跑若干帧 */
function runFrames(harness: Harness, frames: number): void {
  for (let i = 0; i < frames; i += 1) harness.scene.onBeforeRenderObservable.notifyObservers(harness.scene);
}

describe("PropScatter 遮挡渐隐：回弹不会被距离预筛吞掉（P2-1）", () => {
  it("玩家走出预筛范围后，已渐隐的大件必须回弹到 alpha=1", () => {
    const harness = makeHarness();
    const { scatter } = harness;
    const tree = makeSprite(harness.scene, 0, 0);
    tree.color.a = OCCLUDED_ALPHA; // 上一帧被渐隐过
    (scatter as unknown as { byChunk: Map<string, Sprite[]> }).byChunk.set("0,0", [tree]);
    (scatter as unknown as { fadeTargets: Map<Sprite, number> }).fadeTargets.set(tree, OCCLUDED_ALPHA);

    // 玩家移动到 40 单位外：远超 FADE_RANGE，遮挡检测会被预筛掉
    scatter.setFocus(FADE_RANGE + 14, 0);
    runFrames(harness, FPS_FRAMES);

    expect(tree.color.a).toBeCloseTo(1, 6);
    // 回到 1 之后应该出表，不再每帧被插值
    expect((scatter as unknown as { fadeTargets: Map<Sprite, number> }).fadeTargets.size).toBe(0);
  });

  it("贴身挡住主角时仍然正常渐隐（对照：证明上一条不是空跑）", () => {
    const harness = makeHarness();
    const { scatter } = harness;
    // 相机在原点、玩家在 (2,0)，树木在 (1,0) 正夹在中间 ⇒ 判为遮挡
    const tree = makeSprite(harness.scene, 1, 0);
    (scatter as unknown as { byChunk: Map<string, Sprite[]> }).byChunk.set("0,0", [tree]);
    scatter.setFocus(2, 0);
    runFrames(harness, FPS_FRAMES);

    expect(tree.color.a).toBeCloseTo(OCCLUDED_ALPHA, 6);
    expect((scatter as unknown as { fadeTargets: Map<Sprite, number> }).fadeTargets.get(tree)).toBeCloseTo(OCCLUDED_ALPHA, 6);
  });
});

describe("PropScatter.reset：清空渐隐表（P3-1）", () => {
  it("reset 之后 fadeTargets 为空，不残留已销毁精灵的强引用", () => {
    const harness = makeHarness();
    const { scatter } = harness;
    const first = makeSprite(harness.scene, 0, 0);
    const second = makeSprite(harness.scene, 10, 0);
    first.color.a = 0.5;
    second.color.a = 0.5;

    const internals = scatter as unknown as {
      byChunk: Map<string, Sprite[]>;
      fadeTargets: Map<Sprite, number>;
    };
    internals.byChunk.set("0,0", [first]);
    internals.byChunk.set("1,0", [second]);
    internals.fadeTargets.set(first, OCCLUDED_ALPHA);
    internals.fadeTargets.set(second, 1);
    expect(internals.fadeTargets.size).toBe(2);

    scatter.reset();

    expect(internals.fadeTargets.size).toBe(0);
    expect(internals.byChunk.size).toBe(0);
  });
});

describe("PropScatter.syncChunk：重建区块时同步清理渐隐表（TMP-01）", () => {
  it("被 syncChunk 销毁的精灵不会滞留在 fadeTargets 里", () => {
    const harness = makeHarness();
    const { scatter } = harness;
    const internals = scatter as unknown as {
      byChunk: Map<string, Sprite[]>;
      fadeTargets: Map<Sprite, number>;
    };
    const fading = makeSprite(harness.scene, 0, 0);
    const steady = makeSprite(harness.scene, 4, 0);
    fading.color.a = OCCLUDED_ALPHA;
    internals.byChunk.set("0,0", [fading, steady]);
    internals.fadeTargets.set(fading, OCCLUDED_ALPHA);
    internals.fadeTargets.set(steady, 1);
    expect(internals.fadeTargets.size).toBe(2);

    // harness 的 runtime.grid.getChunk 返回 null：走「销毁旧装饰 → 提前返回」这条分支
    scatter.syncChunk(0, 0);

    expect(internals.fadeTargets.has(fading)).toBe(false);
    expect(internals.fadeTargets.has(steady)).toBe(false);
    expect(internals.fadeTargets.size).toBe(0);
    expect(internals.byChunk.size).toBe(0);
  });
});

describe("PropScatter.dispose：摘掉渲染观察者（TMP-02）", () => {
  it("dispose 之后观察者已移除，且重复 dispose 不出错", () => {
    const harness = makeHarness();
    const { scatter, scene } = harness;
    const observable = scene.onBeforeRenderObservable;
    const handle = (scatter as unknown as { fadeObserver: unknown }).fadeObserver;
    expect(handle).not.toBeNull();
    const before = observable.observers.length;
    expect(before).toBeGreaterThan(0);

    // 先证明观察者确实在驱动渐隐，否则"移除成功"是空跑
    const tree = makeSprite(scene, 1, 0);
    (scatter as unknown as { byChunk: Map<string, Sprite[]> }).byChunk.set("0,0", [tree]);
    scatter.setFocus(2, 0);
    runFrames(harness, 5);
    expect(tree.color.a).toBeLessThan(1);

    scatter.dispose();

    // Babylon 的 Observable.remove 是"先标记、下一个宏任务才真正摘除"，
    // 所以不按数组长度断言，而是断言标记位 + 真正生效的观察者数量 + 行为。
    const marked = handle as unknown as { _willBeUnregistered?: boolean };
    expect(marked._willBeUnregistered).toBe(true);
    const liveObservers = observable.observers.filter(
      (o) => !(o as unknown as { _willBeUnregistered?: boolean })._willBeUnregistered,
    );
    expect(liveObservers.length).toBe(before - 1);
    expect((scatter as unknown as { fadeObserver: unknown }).fadeObserver).toBeNull();

    // 行为断言：dispose 之后即使把精灵塞回表里，继续渲染也不会再驱动渐隐
    const ghost = makeSprite(scene, 1, 0);
    const afterInternals = scatter as unknown as {
      byChunk: Map<string, Sprite[]>;
      fadeTargets: Map<Sprite, number>;
    };
    afterInternals.byChunk.set("0,0", [ghost]);
    afterInternals.fadeTargets.set(ghost, OCCLUDED_ALPHA);
    expect(() => runFrames(harness, 10)).not.toThrow();
    expect(ghost.color.a).toBe(1);
    // 可重复 dispose
    expect(() => scatter.dispose()).not.toThrow();
  });

  /**
   * R3-F4：dispose 现在带幂等标志。这里用一个记账用的假 SpriteManager 加一个
   * "dispose 之后再塞进去的精灵"来证明第二次调用是原地返回，而不是再跑一遍
   * remove / reset —— 少了早退分支，下面两条断言（管理器计数、byChunk 不被清空）都会红。
   */
  it("连续两次 dispose：第二次直接返回，不重复 dispose 管理器、不重复 reset", () => {
    const harness = makeHarness();
    const { scatter, scene } = harness;
    const internals = scatter as unknown as {
      byChunk: Map<string, Sprite[]>;
      fadeTargets: Map<Sprite, number>;
      managers: { dispose: () => void }[];
    };

    let managerDisposeCalls = 0;
    internals.managers.push({
      dispose: () => {
        managerDisposeCalls += 1;
      },
    });

    const tree = makeSprite(scene, 1, 0);
    internals.byChunk.set("0,0", [tree]);
    internals.fadeTargets.set(tree, OCCLUDED_ALPHA);

    scatter.dispose();
    expect(managerDisposeCalls).toBe(1);
    expect(internals.byChunk.size).toBe(0);
    expect(internals.fadeTargets.size).toBe(0);
    expect(scatter.count).toBe(0);

    // 第一次 dispose 之后再挂一个精灵：第二次 dispose 若没早退，reset 会把它一并清掉
    const ghost = makeSprite(scene, 3, 0);
    internals.byChunk.set("0,0", [ghost]);

    expect(() => scatter.dispose()).not.toThrow();
    expect(managerDisposeCalls).toBe(1); // 管理器没有被第二次 dispose
    expect(internals.byChunk.size).toBe(1); // 没有被第二次 reset 清空：状态不变
    expect(internals.byChunk.get("0,0")).toEqual([ghost]);
  });
});

describe("PropScatter 渐隐插值：逐帧逼近而不是一帧到位（TMP-04）", () => {
  /**
   * 复审的 M2 变异（把 approachAlpha 换成直接取 target）三例全绿，因为已有用例只断言
   * 60 帧之后的终值。这里改成逐帧采样，并硬性要求"存在严格介于起止之间的采样值"：
   * 一帧到位时，第一个生效帧就直接等于目标，中间值集合为空。
   */
  function collectFrames(harness: Harness, frames: number, read: () => number): number[] {
    const samples: number[] = [];
    for (let i = 0; i < frames; i += 1) {
      runFrames(harness, 1);
      samples.push(read());
    }
    return samples;
  }

  /** 相邻采样之间的最大单帧变化量：用例标题里的"单帧不跳变"由此真正被钉住 */
  function maxStep(samples: number[]): number {
    let max = 0;
    for (let i = 1; i < samples.length; i += 1) {
      max = Math.max(max, Math.abs(samples[i] - samples[i - 1]));
    }
    return max;
  }

  it("渐隐与回弹都留下严格介于起止之间的中间值，且各自单帧不跳变", () => {
    const harness = makeHarness();
    const { scatter } = harness;
    const tree = makeSprite(harness.scene, 1, 0);
    (scatter as unknown as { byChunk: Map<string, Sprite[]> }).byChunk.set("0,0", [tree]);
    // 相机在原点、玩家在 (2,0)、树在 (1,0) 正夹在中间 ⇒ 目标 OCCLUDED_ALPHA
    scatter.setFocus(2, 0);

    const fade = collectFrames(harness, 8, () => tree.color.a);
    const fadeMid = fade.filter((a) => a > OCCLUDED_ALPHA + 1e-3 && a < 1 - 1e-3);
    expect(fadeMid.length).toBeGreaterThan(0); // 一帧到位时这里为空
    expect(fade[fade.length - 1]).toBeLessThan(1); // 确实朝目标走了
    for (let i = 1; i < fade.length; i += 1) {
      expect(fade[i]).toBeLessThanOrEqual(fade[i - 1] + 1e-9); // 单调下降，不来回抖
    }
    // 逐帧步长不超过指数收敛允许的上限："一帧到位"或"单帧走 90%"都会在这里变红
    expect(maxStep(fade)).toBeLessThanOrEqual(MAX_ALPHA_STEP_PER_FRAME);

    // 收敛到目标后再走出预筛范围 ⇒ 目标变回 1，回弹同样必须有中间值
    runFrames(harness, FPS_FRAMES);
    expect(tree.color.a).toBeCloseTo(OCCLUDED_ALPHA, 6);
    scatter.setFocus(FADE_RANGE + 14, 0);
    const rebound = collectFrames(harness, 8, () => tree.color.a);
    const reboundMid = rebound.filter((a) => a > OCCLUDED_ALPHA + 1e-3 && a < 1 - 1e-3);
    expect(reboundMid.length).toBeGreaterThan(0);
    for (let i = 1; i < rebound.length; i += 1) {
      expect(rebound[i]).toBeGreaterThanOrEqual(rebound[i - 1] - 1e-9);
    }
    expect(maxStep(rebound)).toBeLessThanOrEqual(MAX_ALPHA_STEP_PER_FRAME);
  });
});
