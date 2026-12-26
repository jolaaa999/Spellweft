import { describe, expect, it } from "vitest";
import { ANIM_PRIORITY, CharacterAnimator, type AnimClip, type CharacterAnimState } from "../src/game/visual/animation/characterAnimator";

/**
 * 角色动画状态机单测。
 *
 * 这里验证的是**表现层的行为契约**，不是美术效果：
 * 哪个事件能打断哪个动作、动作播完怎么回落、终结态怎么锁住。
 * 这些是"受击动画没播""死亡后角色还在走路"这类 bug 的唯一防线。
 */

const CLIPS: Partial<Record<CharacterAnimState, AnimClip>> = {
  idle: { frameMs: 200, loop: true, frames: 4 },
  move: { frameMs: 100, loop: true, frames: 6 },
  cast: { frameMs: 100, loop: false, frames: 4 },
  attack: { frameMs: 100, loop: false, frames: 4 },
  hurt: { frameMs: 100, loop: false, frames: 3 },
  dash: { frameMs: 100, loop: false, frames: 3 },
  death: { frameMs: 100, loop: false, frames: 6 },
  victory: { frameMs: 200, loop: true, frames: 4 },
};

function makeAnimator(): CharacterAnimator {
  return new CharacterAnimator(CLIPS);
}

describe("CharacterAnimator", () => {
  it("默认播 idle，移动时切到 move", () => {
    const animator = makeAnimator();
    expect(animator.current).toBe("idle");
    animator.update(16, "move");
    expect(animator.current).toBe("move");
    animator.update(16, "idle");
    expect(animator.current).toBe("idle");
  });

  it("施法事件打断移动，保持时间结束后回落到基础循环", () => {
    const animator = makeAnimator();
    animator.update(16, "move");
    expect(animator.trigger("cast")).toBe(true);
    expect(animator.current).toBe("cast");
    // 施法总时长 = 4 帧 × 100ms，未走完之前一直是 cast
    animator.update(300, "move");
    expect(animator.current).toBe("cast");
    // 走完 400ms 之后应回到 move（基础态是移动）
    animator.update(150, "move");
    expect(animator.current).toBe("move");
  });

  it("低优先级事件不能打断高优先级动作", () => {
    const animator = makeAnimator();
    animator.trigger("hurt", 300);
    expect(animator.current).toBe("hurt");
    // 受击期间来一次施法/冲刺：都不该盖掉受击
    expect(animator.trigger("cast")).toBe(false);
    expect(animator.trigger("dash")).toBe(false);
    expect(animator.current).toBe("hurt");
  });

  it("同优先级可以重触发（连续两次施法要重新起手）", () => {
    const animator = makeAnimator();
    animator.trigger("cast");
    animator.update(200, "idle");
    expect(animator.frame).toBe(2);
    expect(animator.trigger("cast")).toBe(true);
    expect(animator.frame).toBe(0);
  });

  it("死亡是终结态：锁住后续所有打断，直到显式 unlock", () => {
    const animator = makeAnimator();
    expect(animator.trigger("death")).toBe(true);
    animator.update(200, "move");
    expect(animator.current).toBe("death");
    expect(animator.trigger("victory")).toBe(false);
    expect(animator.trigger("hurt")).toBe(false);
    animator.unlock();
    expect(animator.current).toBe("idle");
    // 解锁后新的打断态必须能正常播放（尸体回收后重开一局就靠这个）
    expect(animator.trigger("hurt")).toBe(true);
    expect(animator.current).toBe("hurt");
  });

  it.each(["death", "victory"] as const)("每帧同步 %s 不得把终结动画反复倒回第零帧", state => {
    const animator = makeAnimator();
    expect(animator.trigger(state)).toBe(true);
    for (let i = 0; i < 5; i++) {
      animator.trigger(state);
      animator.update(100, "idle");
    }
    expect(animator.frame).toBe(state === "death" ? 5 : 2);
  });

  it("非循环动作播完停在最后一帧并报告 finished", () => {
    const animator = makeAnimator();
    animator.trigger("hurt", 10_000); // 故意给一个很长的保持时间，只看帧推进
    animator.update(500, "idle");
    expect(animator.frame).toBe(2); // 3 帧的动作最多到第 2 帧（0 基）
    expect(animator.finished).toBe(true);
  });

  it("循环动作按帧数取模，不会越界取到别的动作", () => {
    const animator = makeAnimator();
    animator.update(16, "move"); // 先切到 move（切状态会把帧计时归零）
    expect(animator.current).toBe("move");
    expect(animator.frame).toBe(0);
    // 再走 1000ms：累计 1016ms / 100ms = 第 10 帧 → 10 % 6 = 4
    animator.update(1_000, "move");
    expect(animator.frame).toBe(4);
    // 再走 400ms：累计 1416ms → 第 14 帧 → 14 % 6 = 2
    animator.update(400, "move");
    expect(animator.frame).toBe(2);
  });

  it("优先级表本身满足设计的偏序（死亡 > 胜利 > 受击 > 冲刺 > 施法 > 攻击 > 移动）", () => {
    expect(ANIM_PRIORITY.death).toBeGreaterThan(ANIM_PRIORITY.victory);
    expect(ANIM_PRIORITY.victory).toBeGreaterThan(ANIM_PRIORITY.hurt);
    expect(ANIM_PRIORITY.hurt).toBeGreaterThan(ANIM_PRIORITY.dash);
    expect(ANIM_PRIORITY.dash).toBeGreaterThan(ANIM_PRIORITY.cast);
    expect(ANIM_PRIORITY.cast).toBeGreaterThan(ANIM_PRIORITY.attack);
    expect(ANIM_PRIORITY.attack).toBeGreaterThan(ANIM_PRIORITY.move);
    expect(ANIM_PRIORITY.move).toBeGreaterThan(ANIM_PRIORITY.idle);
  });
});
