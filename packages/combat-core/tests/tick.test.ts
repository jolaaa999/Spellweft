import { describe, expect, it } from "vitest";
import { createCombatState, pauseRun, resumeRun, stepCombat } from "../src/index";
import { createWandState } from "@spellweft/spell-core";

/**
 * 固定步长 Tick 的契约（Integration-0.4A 存档一致性窗口的坐标）。
 * 为什么它必须由模拟层拥有：存档要在「同一个 Tick」上采集全部组件，
 * 而 elapsed 是浮点累加、帧数受渲染影响，只有 stepCombat 自己数的整数才是最硬的。
 */
function makeState() {
  // 空目录 + 空槽位：这里只数 Tick，不需要任何法术内容（也避免 combat-core 反向依赖内容层）
  const definition = {
    id: "wand.test",
    name: "测试法杖",
    capacity: 1,
    manaMax: 100,
    manaRegen: 10,
    castDelay: 0.12,
    rechargeTime: 0.5,
    spellsPerCast: 1,
    spread: 0,
    shuffle: false,
  };
  return createCombatState({
    weapon: {
      catalog: {},
      wand: definition,
      build: { wandId: definition.id, slots: [null] },
      state: createWandState(definition),
    },
    arenaHalfSize: 40,
    spawn: null,
  });
}

describe("固定步长 Tick", () => {
  it("每执行一次 stepCombat 恰好 +1", () => {
    const state = makeState();
    expect(state.run.tick).toBe(0);
    for (let index = 0; index < 7; index += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
    }
    expect(state.run.tick).toBe(7);
  });

  it("暂停或结算阶段不推进 Tick", () => {
    const state = makeState();
    stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
    pauseRun(state);
    stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
    expect(state.run.tick).toBe(1);
    resumeRun(state);
    stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
    expect(state.run.tick).toBe(2);
  });

  it("Tick 与模拟时间同步累积（同一 dt 下线性）", () => {
    const state = makeState();
    for (let index = 0; index < 60; index += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
    }
    expect(state.run.tick).toBe(60);
    expect(state.run.elapsed).toBeCloseTo(1, 6);
    expect(state.time).toBeCloseTo(1, 6);
  });
});
