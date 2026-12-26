import { describe, expect, it } from "vitest";

import { TICK_SKEW_TOLERANCE, decideTickSkew, evaluateTickSkew } from "../src/game/save/service";
import { classifyAdventurePointers, resolveSettledRunId } from "../src/hub/adapters/adventureProbe";
import type { SavePointer, SaveSummary } from "@spellweft/save-core";

/**
 * ISSUE-107 / ISSUE-062 收口回归（含 Reviewer F 复审 P0-2）。
 *
 * 两条语义都在「已提交/已结算之后」才成立，靠真实存储重建成本过高，
 * 因此把它们收敛成纯判定函数，用真实实现（不 mock）测：
 * 1）tick 偏斜：容差内只警告，超出容差或信封更旧必须失败（delta=1207 不许再绿）；
 * 2）结算 runId：settled 名单必须用存档槽 runId，结算过的档不能再被判「可继续」。
 */

describe("tick 偏斜：提交成功后不再翻转结果为失败", () => {
  it("信封与区块集一致 → aligned（不产生任何错误）", () => {
    expect(evaluateTickSkew(120, 120)).toEqual({ kind: "aligned" });
  });

  it("信封比区块集新且在容差内 → world-lags，只记警告，不判失败", () => {
    const verdict = evaluateTickSkew(123, 120);
    expect(verdict.kind).toBe("world-lags");
    if (verdict.kind !== "world-lags") throw new Error("unreachable");
    expect(verdict.delta).toBe(3);
  });

  it("信封比区块集旧（指针被指回更早的世界）→ envelope-older，仍然报失败", () => {
    const verdict = evaluateTickSkew(117, 120);
    expect(verdict.kind).toBe("envelope-older");
    if (verdict.kind !== "envelope-older") throw new Error("unreachable");
    expect(verdict.delta).toBe(3);
  });
});

describe("tick 偏斜容差边界（P0-2：容忍必须有上限）", () => {
  it("容差取 4（批处理抖动上限，写死常量便于契约核对）", () => {
    expect(TICK_SKEW_TOLERANCE).toBe(4);
  });

  it("delta 恰好等于容差（4）→ 仍然成功", () => {
    expect(evaluateTickSkew(120 + TICK_SKEW_TOLERANCE, 120).kind).toBe("world-lags");
    expect(decideTickSkew(120 + TICK_SKEW_TOLERANCE, 120).ok).toBe(true);
  });

  it("delta 等于容差 + 1（5）→ 必须失败", () => {
    const verdict = evaluateTickSkew(120 + TICK_SKEW_TOLERANCE + 1, 120);
    expect(verdict.kind).toBe("tick-skew-exceeded");
    const decision = decideTickSkew(120 + TICK_SKEW_TOLERANCE + 1, 120);
    expect(decision.ok).toBe(false);
    if (decision.ok) throw new Error("unreachable");
    expect(decision.code).toBe("tick-mismatch");
  });

  it("Reviewer 实测的 delta=1207（信封 1218 / 区块 11）→ 必须失败，不再报「已自动保存」", () => {
    const verdict = evaluateTickSkew(1218, 11);
    expect(verdict.kind).toBe("tick-skew-exceeded");
    if (verdict.kind !== "tick-skew-exceeded") throw new Error("unreachable");
    expect(verdict.delta).toBe(1207);

    const decision = decideTickSkew(1218, 11);
    expect(decision.ok).toBe(false);
    if (decision.ok) throw new Error("unreachable");
    expect(decision.code).toBe("tick-mismatch");
    expect(decision.message).toContain("1207");
  });

  it("成功分支带的 stage 警告会写明容差，便于 HUD/日志核对", () => {
    const decision = decideTickSkew(122, 120);
    expect(decision.ok).toBe(true);
    if (!decision.ok) throw new Error("unreachable");
    expect(decision.stage).toContain(String(TICK_SKEW_TOLERANCE));
  });
});

describe("结算 runId：settled 名单必须用存档槽 runId（ISSUE-062）", () => {
  it("拿得到存档槽 runId 时优先用它（run.<seed>），不用会话时间戳", () => {
    expect(resolveSettledRunId("run.seed-abc", "session-1720000000000")).toBe("run.seed-abc");
  });

  it("拿不到存档 runId（从未保存/读取失败）时退回会话 runId 兜底", () => {
    expect(resolveSettledRunId(null, "session-1720000000000")).toBe("session-1720000000000");
    expect(resolveSettledRunId(undefined, "session-1")).toBe("session-1");
    expect(resolveSettledRunId("   ", "session-1")).toBe("session-1");
  });
});

describe("探测分类：已结算的存档不能再被判「可继续」", () => {
  const pointer: SavePointer = {
    runId: "run.seed-abc",
    currentKey: "record.seed-abc",
    previousKey: null,
    currentRevision: 4,
    updatedAt: new Date(0).toISOString(),
  };

  it("同一份存档未结算时会被列出（缺少摘要 → 判为损坏，说明它确实被纳入候选）", () => {
    const result = classifyAdventurePointers([pointer], [] as SaveSummary[], []);
    expect(result.state).toBe("corrupt");
  });

  it("结算后（runId 进入 settled）同一份存档不再出现在候选里", () => {
    const result = classifyAdventurePointers([pointer], [] as SaveSummary[], ["run.seed-abc"]);
    expect(result.state).toBe("none");
    expect(result.runId).toBeNull();
  });
});
