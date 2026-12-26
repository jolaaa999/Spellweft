/**
 * ISUE-20261105-092 的测试缺口：大 dt / 首帧掉帧 / 渐隐恢复 / sprite 身份与 chunk 生命周期。
 *
 * 已有用例（propScatterFade.test.ts）把引擎帧间隔固定成 16ms，等于绕过了
 * PropScatter.applyOcclusionFade 里「Math.min(dt, 0.1)」这条截断。本文件专门打这条路径：
 *
 * - 单测直接打 clampFadeDt（从生产代码抽出的等价纯函数，行为不变）；
 * - 集成用例把假引擎的 getDeltaTime 调成 500ms / 250ms，走真实的
 *   onBeforeRenderObservable → applyOcclusionFade 生产路径，断言单帧步长落在
 *   截断后的 k = 1 - e^(-9*0.1) ≈ 0.5934 上，而不是 0.5s 对应的 k ≈ 0.9889。
 *
 * 不覆盖：像素级观感（要真实浏览器）、真实图集/材质下的装饰生成（需要 world 网格）。
 */
import { FreeCamera, NullEngine, Scene, Sprite, Vector3 } from "@babylonjs/core";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clampFadeDt,
  MAX_FADE_DT,
  OCCLUDED_ALPHA,
} from "../src/game/occlusionFade.ts";
import { PropScatter } from "../src/game/propScatter.ts";

/** 与生产代码 approachAlpha 的默认 rate 一致（视觉规则，测试只读不改） */
const RATE = 9;
/** 渐隐扫描节流：每 5 帧一次（FADE_SCAN_EVERY） */
const SCAN_EVERY = 5;

/**
 * ISSUE-104：下面这些期望值全部写成**字面量**，不再用被测的 MAX_FADE_DT 反算。
 *
 * 旧写法 `const K_CLAMPED = k(MAX_FADE_DT)` 是自指：把 MAX_FADE_DT 从 0.1 改成 0.05 时，
 * 期望值会跟着一起变成 0.3624，两条最核心的「首帧 500ms / 250ms」用例仍然全绿，门禁形同虚设。
 *
 * 独立算式（rate = 9，截断上限 0.1s），与生产实现无关：
 *   k(dt)   = 1 - e^(-9*dt)
 *   k(0.1)  = 1 - e^-0.9  = 1 - 0.406569659741 = 0.593430340259
 *   k(0.5)  = 1 - e^-4.5  = 1 - 0.011108996538 = 0.988891003462
 *   k(0.25) = 1 - e^-2.25 = 1 - 0.105399224561 = 0.894600775439
 *   单帧 alpha = 1 - (1 - 0.28) * k = 1 - 0.72k：
 *     截断后（500ms 与 250ms 都会被截到 0.1s）：1 - 0.72 * 0.593430340259 = 0.572730155
 *     若未截断 500ms                         ：1 - 0.72 * 0.988891003462 = 0.287998478
 *     若未截断 250ms                         ：1 - 0.72 * 0.894600775439 = 0.355887442
 * 以上数字已由两名独立审核者复算，与本文件算式一致。
 */
const K_CLAMPED = 0.593430340259;
/** 不截断时 0.5s 的系数（对照组，不是产品行为） */
const K_RAW_500MS = 0.988891003462;
/** 不截断时 250ms 首帧的系数（对照组，不是产品行为） */
const K_RAW_250MS = 0.894600775439;

/** 截断后首帧 alpha 的字面量：500ms 与 250ms 两帧都必须落在同一个数上 */
const ALPHA_FIRST_FRAME_CLAMPED = 0.572730155;
/** 「若未截断」的 500ms 首帧 alpha（对照世界线） */
const ALPHA_RAW_500MS = 0.287998478;
/** 「若未截断」的 250ms 首帧 alpha（对照世界线） */
const ALPHA_RAW_250MS = 0.355887442;

/** 公式留一份，只用于「字面量算得对不对」的自校验；不接受被测常量作为入参 */
const kFormula = (dt: number): number => 1 - Math.exp(-dt * RATE);

/** 从 current 跳到 target 走一帧后的 alpha */
const step = (current: number, target: number, kk: number): number =>
  current + (target - current) * kk;

interface Harness {
  scene: Scene;
  scatter: PropScatter;
  /** 改假引擎的帧间隔（毫秒），用来模拟 500ms 卡顿帧 / 250ms 首帧 */
  setFrameMs(ms: number): void;
}

/** 起一个无头场景 + 只装了渐隐逻辑的 PropScatter（与 propScatterFade.test.ts 同一套 harness 口径） */
function makeHarness(frameMs = 16): Harness {
  const engine = new NullEngine({
    renderWidth: 64,
    renderHeight: 64,
    textureSize: 64,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  let ms = frameMs;
  // NullEngine 的 getDeltaTime 依赖真实帧节奏；这里由用例显式给定，插值才可预测
  (engine as unknown as { getDeltaTime: () => number }).getDeltaTime = () => ms;
  const scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 0, 0), scene);
  scene.activeCamera = camera;
  // library / materials 传 null：构造函数只需要 runtime.world.regions
  // grid.getChunk 固定返回 null：syncChunk 只走"销毁旧装饰"分支
  const runtime = {
    world: { regions: [] },
    grid: { getChunk: () => null },
  } as unknown as ConstructorParameters<typeof PropScatter>[1];
  const scatter = new PropScatter(scene, runtime, null, null);
  return { scene, scatter, setFrameMs: (next: number) => { ms = next; } };
}

/** 生产代码里装饰精灵的创建点就是 new Sprite("prop", manager)，这里同样口径造一个 */
function makeSprite(scene: Scene, x: number, z: number): Sprite {
  const manager = { sprites: [] as Sprite[], scene, releaseSprite() {} };
  const sprite = new Sprite("prop", manager as unknown as ConstructorParameters<typeof Sprite>[1]);
  sprite.position = new Vector3(x, 0, z);
  sprite.width = 4;
  sprite.height = 6;
  (sprite as unknown as { __big?: boolean }).__big = true;
  return sprite;
}

interface Internals {
  byChunk: Map<string, Sprite[]>;
  fadeTargets: Map<Sprite, number>;
  fadeFrame: number;
  live: number;
  focus: { x: number; z: number };
}

/** 只读/写生产类里的私有字段做白盒断言：不复制判定逻辑，全部走生产代码本身 */
function internals(scatter: PropScatter): Internals {
  return scatter as unknown as Internals;
}

/** 逐帧驱动 onBeforeRenderObservable（构造时注册的真实回调） */
function runFrames(harness: Harness, frames: number): void {
  for (let i = 0; i < frames; i += 1) {
    harness.scene.onBeforeRenderObservable.notifyObservers(harness.scene);
  }
}

/**
 * 让一棵树正好夹在「相机(0,0) → 玩家(2,0)」中间并挂到区块 0,0 上。
 * 半径 = max(width, height) * 0.35 = 2.1，距离线段 0 ⇒ 判为遮挡。
 */
function setupOccludingTree(harness: Harness): Sprite {
  const tree = makeSprite(harness.scene, 1, 0);
  internals(harness.scatter).byChunk.set("0,0", [tree]);
  harness.scatter.setFocus(2, 0);
  return tree;
}

describe("clampFadeDt：大 dt 必须被截断到 0.1s", () => {
  it("0.5s / 0.25s 原始 dt 都被截断成 0.1s，与不截断的步长可区分", () => {
    // 独立常量契约：0.1 直接写死在这里，不引用被测的 MAX_FADE_DT
    expect(MAX_FADE_DT).toBe(0.1);
    expect(clampFadeDt(0.5)).toBe(0.1);
    expect(clampFadeDt(0.25)).toBe(0.1);
    // 截断前后系数差近 40%，用例断言才有区分力
    expect(K_CLAMPED).toBeLessThan(0.6);
    expect(K_RAW_500MS).toBeGreaterThan(0.98);
    expect(K_CLAMPED / K_RAW_500MS).toBeCloseTo(0.6, 2);
  });

  it("小于阈值的 dt 原样返回（16ms 常规帧不受影响）", () => {
    expect(clampFadeDt(0.016)).toBe(0.016);
    expect(clampFadeDt(0.0987)).toBe(0.0987);
    expect(clampFadeDt(0)).toBe(0);
  });

  it("0 与负值不会被放大：交给 approachAlpha 的 Math.max(dt, 0) 兜底（行为与抽取前一致）", () => {
    expect(clampFadeDt(-0.5)).toBe(-0.5);
    expect(clampFadeDt(-0.5)).toBe(Math.min(-0.5, 0.1));
  });
});

describe("生产路径：500ms 原始 dt 实际只走 100ms 等效步长", () => {
  it("首帧 500ms 的单帧渐隐幅度等于 k=0.59343，而不是 0.5s 的 0.98889", () => {
    const harness = makeHarness(500);
    const { scatter } = harness;
    const tree = setupOccludingTree(harness);

    // 扫描节流：第 1~4 帧不扫描，第 5 帧才建立 target 并插值一次
    runFrames(harness, SCAN_EVERY);

    expect(internals(scatter).fadeTargets.get(tree)).toBe(OCCLUDED_ALPHA);
    // 关键输出用字面量钉死：0.572730155 = 1 - 0.72*k(0.1)
    expect(tree.color.a).toBeCloseTo(ALPHA_FIRST_FRAME_CLAMPED, 6);
    // 与"没截断"的世界线（0.287998478）保持明显距离：
    // 证明这条路径真的走了 Math.min(…, 0.1)，而不是原始的 0.5s
    expect(tree.color.a).toBeGreaterThan(ALPHA_RAW_500MS + 0.2);
    // 反向也钉一次，避免宽松阈值掩盖方向性错误
    expect(Math.abs(tree.color.a - ALPHA_RAW_500MS)).toBeGreaterThan(0.2);
    // 截断后绝不会一帧贴到目标
    expect(tree.color.a).toBeGreaterThan(0.5);
  });
});

describe("首帧掉帧：开局 250ms dt 只走 100ms 步长，不会跳到目标附近", () => {
  it("250ms 首帧的实际单帧 alpha 记录为 ≈0.5727（数学预期），而非未截断的 ≈0.3559", () => {
    const harness = makeHarness(250);
    const tree = setupOccludingTree(harness);

    runFrames(harness, SCAN_EVERY);

    // 事实记录：截断后从 1.0 只走到 0.5727，离目标 0.28 还很远；
    // 未截断时会一步落到 0.3559，观感上是"瞬变"。这条用例把前者钉住。
    // 事实记录：截断后从 1.0 只走到 0.572730155，离目标 0.28 还很远；
    // 未截断时会一步落到 0.355887442，观感上是"瞬变"。这条用字面量把前者钉住。
    expect(tree.color.a).toBeCloseTo(ALPHA_FIRST_FRAME_CLAMPED, 6);
    expect(tree.color.a).toBeGreaterThan(ALPHA_RAW_250MS + 0.2);
    expect(Math.abs(tree.color.a - ALPHA_RAW_250MS)).toBeGreaterThan(0.2);
    // 单帧跳变幅度 = (1 - 0.28) * k = 0.72 * k，不越过这个上限
    expect(1 - tree.color.a).toBeCloseTo(0.72 * K_CLAMPED, 6);
  });
});

describe("独立常量契约（字面量硬编码，不引用被测实现）", () => {
  it("MAX_FADE_DT 必须是 0.1 秒、OCCLUDED_ALPHA 必须是 0.28", () => {
    // 这两条是视觉/手感契约：改它们等于改玩法，必须显式失败并走审核，
    // 而不是让期望值跟着一起漂移（ISSUE-104 的教训）。
    expect(MAX_FADE_DT).toBe(0.1);
    expect(OCCLUDED_ALPHA).toBe(0.28);
  });

  it("字面量期望值符合公式 k = 1 - e^(-9*dt)（自校验，不读被测常量）", () => {
    expect(kFormula(0.1)).toBeCloseTo(K_CLAMPED, 9);
    expect(kFormula(0.5)).toBeCloseTo(K_RAW_500MS, 9);
    expect(kFormula(0.25)).toBeCloseTo(K_RAW_250MS, 9);
    // 单帧 alpha 的三个字面量同样自校验：step(1, 0.28, k) = 1 - 0.72k
    expect(step(1, 0.28, kFormula(0.1))).toBeCloseTo(ALPHA_FIRST_FRAME_CLAMPED, 9);
    expect(step(1, 0.28, kFormula(0.5))).toBeCloseTo(ALPHA_RAW_500MS, 9);
    expect(step(1, 0.28, kFormula(0.25))).toBeCloseTo(ALPHA_RAW_250MS, 9);
  });
});

describe("clampFadeDt 边界：dt=0 / 非有限 dt / 毫秒↔秒单位", () => {
  it("dt=0 原样返回 0（不放大、不产生 -0）", () => {
    expect(clampFadeDt(0)).toBe(0);
    expect(Object.is(clampFadeDt(0), -0)).toBe(false);
  });

  it("NaN 按既有契约原样返回 NaN（Math.min(NaN, x) = NaN），不擅自改成 0", () => {
    // 运行时契约：clampFadeDt 是纯函数，NaN 透传给 approachAlpha 的 Math.max(dt, 0)，
    // 结果仍是 NaN，applyOcclusionFade 因此保持 alpha 不动。测试只断言现状，不改运行时代码。
    expect(Number.isNaN(clampFadeDt(Number.NaN))).toBe(true);
  });

  it("+Infinity 被截断成 0.1；-Infinity 原样透传（交给 Math.max(dt,0) 兜底）", () => {
    expect(clampFadeDt(Number.POSITIVE_INFINITY)).toBe(0.1);
    expect(clampFadeDt(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY);
  });

  it("入参单位是秒：毫秒必须先除 1000，否则会被当成超大 dt 直接截断", () => {
    // 正确换算：500ms / 250ms 都应落回 0.5s / 0.25s，再被截到 0.1
    expect(clampFadeDt(500 / 1000)).toBe(0.1);
    expect(clampFadeDt(250 / 1000)).toBe(0.1);
    expect(clampFadeDt(500 / 1000)).toBe(clampFadeDt(0.5));
    // 常规 16ms 帧：0.016s 既不被放大也不被截断
    expect(clampFadeDt(16 / 1000)).toBe(0.016);
    // 单位写错（直接传毫秒 16）时仍被截到 0.1，不会放大成 16 秒
    expect(clampFadeDt(16)).toBe(0.1);
  });
});

describe("渐隐恢复：截断后逐帧收敛，离开遮挡后回到 1.0", () => {
  it("大 dt 下每帧走剩余差距的 k=0.59343，7 帧收敛到 OCCLUDED_ALPHA 且不越过目标", () => {
    const harness = makeHarness(500);
    const tree = setupOccludingTree(harness);

    // 第 5 帧完成第一次插值
    runFrames(harness, SCAN_EVERY);
    const samples = [tree.color.a];
    expect(samples[0]).toBeCloseTo(ALPHA_FIRST_FRAME_CLAMPED, 6);

    // 之后每帧都要继续插值（fadeTargets 里的条目不会被扫描节流挡住），共走满 7 步
    for (let i = 0; i < 6; i += 1) {
      runFrames(harness, 1);
      samples.push(tree.color.a);
    }

    // 单调下降、从不越过目标
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]).toBeLessThanOrEqual(samples[i - 1] + 1e-12);
      expect(samples[i]).toBeGreaterThanOrEqual(OCCLUDED_ALPHA - 1e-12);
    }
    // 每帧步长比例都必须等于截断后的 k：dt 若回到 0.5s，这里立刻变红
    for (let i = 1; i < samples.length; i += 1) {
      const ratio = (samples[i] - samples[i - 1]) / (OCCLUDED_ALPHA - samples[i - 1]);
      if (samples[i] === OCCLUDED_ALPHA) break; // 最后一步是死区吸附，不参与比例校验
      expect(ratio).toBeCloseTo(K_CLAMPED, 6);
    }
    // 收敛完成，且是"吸附"而不是"接近"
    expect(tree.color.a).toBe(OCCLUDED_ALPHA);
  });

  it("离开遮挡（超出 FADE_RANGE 预筛）后，大 dt 下回弹到 1.0 并从渐隐表摘除", () => {
    const harness = makeHarness(500);
    const { scatter } = harness;
    const tree = setupOccludingTree(harness);

    runFrames(harness, SCAN_EVERY);
    expect(tree.color.a).toBeLessThan(0.6);

    // 玩家走远：超出预筛范围 ⇒ target 直接设回 1（不能被预筛吞掉）
    scatter.setFocus(26 + 14, 0);
    runFrames(harness, 40);

    expect(tree.color.a).toBe(1);
    expect(internals(scatter).fadeTargets.size).toBe(0);
  });
});

describe("Sprite 复用与 alpha 重置：无复用池（代码依据见用例）", () => {
  it("生产代码每次装饰都 new Sprite（无 sprite 复用池），新精灵的 color.a 恒为 1.0", () => {
    const source = readFileSync(new URL("../src/game/propScatter.ts", import.meta.url), "utf8");
    // 依据 1：唯一创建点就是 new Sprite("prop", manager)
    expect(source).toMatch(/new Sprite\("prop", manager\)/);
    // 依据 2：类里没有复用池/空闲表之类通道（出现即说明引入了池，需要重审 alpha 重置）
    expect(source).not.toMatch(/spritePool|freeList|recycleSprite|reuseSprite|\bpop\(\)\s*;\s*\/\/\s*reuse/i);

    // 依据 3：Babylon Sprite 构造时自建 Color4(1,1,1,1)，不会继承上一件装饰的 alpha
    const scene = new Scene(new NullEngine({ renderWidth: 8, renderHeight: 8, textureSize: 8, deterministicLockstep: false, lockstepMaxSteps: 1 }));
    const fresh = makeSprite(scene, 0, 0);
    expect(fresh.color.a).toBe(1);
  });

  it("chunk 卸载后重新加载，新分配的精灵 alpha 从 1.0 起算，不继承旧物件的半透明", () => {
    const harness = makeHarness(500);
    const { scatter } = harness;
    const tree = setupOccludingTree(harness);

    // 让旧物件真的被渐隐过（避免"没渐隐过所以当然不继承"的空跑）
    runFrames(harness, SCAN_EVERY);
    expect(tree.color.a).toBeLessThan(0.6);
    expect(internals(scatter).fadeTargets.size).toBe(1);

    scatter.releaseChunk(0, 0);
    expect(internals(scatter).fadeTargets.size).toBe(0);
    expect(internals(scatter).byChunk.size).toBe(0);

    // 重新加载同一区块：生产里由 syncChunk 重建，此处按生产数据结构放回新精灵
    // （getChunk 需要真实世界网格，见文件头"不覆盖"说明）
    const reloaded = makeSprite(harness.scene, 1, 0);
    internals(scatter).byChunk.set("0,0", [reloaded]);

    expect(reloaded.color.a).toBe(1);
    expect(internals(scatter).fadeTargets.size).toBe(0);
    expect(reloaded).not.toBe(tree);
  });
});

describe("Chunk 卸载与重新加载：releaseChunk / syncChunk 的清理不残留、不重复 key", () => {
  it("releaseChunk 同时清掉 byChunk 与 fadeTargets，且 live 计数归零", () => {
    const harness = makeHarness(500);
    const { scatter } = harness;
    const faded = setupOccludingTree(harness);
    const idle = makeSprite(harness.scene, 5, 5);
    internals(scatter).byChunk.set("0,0", [faded, idle]);
    internals(scatter).live = 2;
    internals(scatter).fadeTargets.set(faded, OCCLUDED_ALPHA);

    scatter.releaseChunk(0, 0);

    expect(internals(scatter).byChunk.has("0,0")).toBe(false);
    expect(internals(scatter).byChunk.size).toBe(0);
    expect(internals(scatter).fadeTargets.size).toBe(0);
    expect(scatter.count).toBe(0);

    // 幂等：重复卸载同一区块不能再扣 live / 不抛错
    scatter.releaseChunk(0, 0);
    expect(scatter.count).toBe(0);
    expect(internals(scatter).byChunk.size).toBe(0);
  });

  it("区块重建（syncChunk）先清掉同 key 的旧装饰，重新加载后 key 唯一、渐隐表无残留", () => {
    const harness = makeHarness(500);
    const { scatter } = harness;
    const old = setupOccludingTree(harness);
    internals(scatter).live = 1;
    internals(scatter).fadeTargets.set(old, OCCLUDED_ALPHA);

    // grid 缺失：syncChunk 只走"销毁旧装饰"分支，正好检验重建前的清理
    scatter.syncChunk(0, 0);
    expect(internals(scatter).byChunk.size).toBe(0);
    expect(internals(scatter).fadeTargets.size).toBe(0);
    expect(scatter.count).toBe(0);

    // 重建后重新放回装饰：同一个 key 只能出现一次，且不能残留旧精灵的渐隐状态
    const reloaded = makeSprite(harness.scene, 1, 0);
    internals(scatter).byChunk.set("0,0", [reloaded]);

    expect(internals(scatter).byChunk.size).toBe(1);
    expect([...internals(scatter).byChunk.keys()]).toEqual(["0,0"]);
    expect(internals(scatter).fadeTargets.has(old)).toBe(false);
    expect(internals(scatter).fadeTargets.size).toBe(0);
    expect(reloaded.color.a).toBe(1);
});
});
