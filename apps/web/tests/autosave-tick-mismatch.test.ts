import { describe, expect, it } from "vitest";
import { createRig } from "./support.ts";
import { AdventureSaveService } from "../src/game/save/index.ts";
import { TICK_SKEW_TOLERANCE, evaluateTickSkew } from "../src/game/save/service.ts";
import { describeAutosaveStatus } from "../src/game/save/autosave.ts";

/**
 * ISSUE-107（第 42 轮 · Agent C，第 4 次修订：对齐 A 落地的 tick-skew 契约）
 *
 * 语义契约（service.ts · evaluateTickSkew）：
 *   1. 相等                                        → aligned
 *   2. 0 < envelope - chunk <= TICK_SKEW_TOLERANCE → world-lags（**成功**，stage 记警告）
 *   3. envelope - chunk >  TICK_SKEW_TOLERANCE     → tick-skew-exceeded（**失败**）
 *   4. envelope < chunk                            → envelope-older（**失败**）
 *
 * 对外契约（主控裁定）：**report.code 一律是 "tick-mismatch"**，
 * tick-skew-exceeded / envelope-older 只是内部分类，不得当作 report.code 使用 ——
 * 本文件因此按 code="tick-mismatch" + message 内容断言，另外直接断言内部分类函数的结果。
 *
 * 容差常量一律 import，不复制魔法数字：A 调整 TICK_SKEW_TOLERANCE 时本文件自动跟随。
 *
 * 自包含约束（评审 P1-1）：不读写仓库内任何 .tmp-* 目录，不落盘证据；
 * 断言即证据，保证在干净目录 / CI 上可独立跑绿。
 */
function sequencedGate(ticks: number[]) {
  let i = 0;
  const calls: number[] = [];
  return {
    calls,
    getTick(): number {
      const v = ticks[Math.min(i, ticks.length - 1)];
      i += 1;
      calls.push(v);
      return v;
    },
    pause(_reason: string): () => void { return () => {}; },
  };
}

/** 第一次 getTick 给区块集，第二次给信封（service.saveNow 的调用顺序）。 */
function serviceWith(rig: ReturnType<typeof createRig>, chunkTick: number, envelopeTick: number) {
  const gate = sequencedGate([chunkTick, envelopeTick, envelopeTick, envelopeTick]);
  const service = new AdventureSaveService({
    target: rig.target,
    gate: gate as never,
    saveStorage: rig.saveStorage,
    chunkStorage: rig.chunkStorage,
  });
  return { gate, service };
}

/** 报告里的阶段文本：A 的字段名变化时这里仍读得到证据。 */
function stagesOf(report: unknown): string {
  const r = report as { stages?: string[]; warnings?: string[] };
  return [...(r.stages ?? []), ...(r.warnings ?? [])].join(" | ");
}

describe("ISSUE-107 tick-skew 语义（对齐 A 的容差契约）", () => {
  it("对齐：getTick 恒定时无偏差，正常落盘且没有容差警告", async () => {
    const rig = createRig();
    const { service } = serviceWith(rig, 11, 11);
    const report = await service.saveNow("auto");
    expect(report.ok).toBe(true);
    expect(report.code).toBeUndefined();
    expect(stagesOf(report)).not.toMatch(/超出容差|早于/);
    expect(evaluateTickSkew(11, 11)).toEqual({ kind: "aligned" });
  });

  it("边界：delta === TICK_SKEW_TOLERANCE 属 world-lags → 成功且 stage 留警告", async () => {
    const rig = createRig();
    const boundary = 11 + TICK_SKEW_TOLERANCE;
    const { service } = serviceWith(rig, 11, boundary);
    const report = await service.saveNow("auto");
    // 契约第 2 条：容差内的「世界快照落后」可接受，不得因此报失败。
    expect(report.ok).toBe(true);
    expect(report.code).toBeUndefined();
    expect(stagesOf(report)).toMatch(/注意|容差|落后/);
    // HUD 只能用生产里的同一个纯函数产出，避免两套真相。
    expect(describeAutosaveStatus(report)).toContain("已自动保存");
    // 内部分类（不是 report.code）
    expect(evaluateTickSkew(boundary, 11)).toEqual({ kind: "world-lags", delta: TICK_SKEW_TOLERANCE });
  });

  it("失败：delta = 容差 + 1 超出范围 → report.code 仍是 tick-mismatch", async () => {
    const rig = createRig();
    const over = 11 + TICK_SKEW_TOLERANCE + 1;
    const { service } = serviceWith(rig, 11, over);
    const report = await service.saveNow("auto");
    expect(report.ok).toBe(false);
    // 对外契约：失败码不因内部分类改名
    expect(report.code).toBe("tick-mismatch");
    // message 必须带上跳变的 delta 数值，便于玩家/日志定位
    expect(String(report.message ?? "")).toContain("新 " + String(TICK_SKEW_TOLERANCE + 1));
    expect(describeAutosaveStatus(report)).toContain("自动保存失败");
    expect(evaluateTickSkew(over, 11)).toEqual({ kind: "tick-skew-exceeded", delta: TICK_SKEW_TOLERANCE + 1 });
  });

  it("失败：大幅快进（delta 1207）同样 code=tick-mismatch", async () => {
    const rig = createRig();
    const { service } = serviceWith(rig, 11, 1218);
    const report = await service.saveNow("auto");
    expect(report.ok).toBe(false);
    expect(report.code).toBe("tick-mismatch");
    expect(String(report.message ?? "")).toContain("1207");
    expect(String(report.message ?? "")).not.toContain("已自动保存");
  });

  it("失败：信封比区块集旧（envelope < chunk）→ 也是 tick-mismatch，message 指出早于", async () => {
    const rig = createRig();
    const { service } = serviceWith(rig, 1218, 11);
    const report = await service.saveNow("auto");
    expect(report.ok).toBe(false);
    expect(report.code).toBe("tick-mismatch");
    expect(String(report.message ?? "")).toContain("早于");
    expect(String(report.message ?? "")).not.toContain("已自动保存");
    expect(evaluateTickSkew(11, 1218).kind).toBe("envelope-older");
  });

  it("已有存档时失败：旧记录仍可读且未被覆盖，指针状态如实断言", async () => {
    const rig = createRig();
    const runId = rig.target.runId;

    // 1) 先正常落一笔，形成「玩家已有有效存档」的真实起点。
    const first = serviceWith(rig, 11, 11);
    const okReport = await first.service.saveNow("auto");
    expect(okReport.ok).toBe(true);

    const pointerBefore = await rig.saveStorage.readPointer(runId);
    expect(pointerBefore).not.toBeNull();
    const recordBefore = await rig.saveStorage.readRecord(pointerBefore!.currentKey);
    expect(recordBefore).not.toBeNull();

    // 2) 同一存储上制造超容差跳变，让保护分支在有存档的基础上触发。
    const second = serviceWith(rig, 11, 1218);
    const report = await second.service.saveNow("auto");
    expect(report.ok).toBe(false);
    expect(report.code).toBe("tick-mismatch");

    // 3) 旧记录本体必须仍可读、内容未被就地覆盖（"不破坏已有有效存档"的最小证据）。
    const recordAfter = await rig.saveStorage.readRecord(pointerBefore!.currentKey);
    expect(recordAfter).not.toBeNull();
    expect(recordAfter!.revision).toBe(recordBefore!.revision);
    expect(recordAfter!.checksum).toBe(recordBefore!.checksum);

    // 4) 指针：只允许两种安全结局，不允许丢指针 / 跳多版 / 丢 previousKey。
    //    "先提交后判定"（指针推进，旧档退位 previousKey）与"先判定后提交"（指针不动）
    //    都不破坏旧存档，故如实接受；具体顺序属 A 的实现细节。
    const pointerAfter = await rig.saveStorage.readPointer(runId);
    expect(pointerAfter).not.toBeNull();
    if (pointerAfter!.currentKey === pointerBefore!.currentKey) {
      expect(pointerAfter!.currentRevision).toBe(pointerBefore!.currentRevision);
    } else {
      expect(pointerAfter!.currentRevision).toBe(pointerBefore!.currentRevision + 1);
      expect(pointerAfter!.previousKey).toBe(pointerBefore!.currentKey);
    }
  });
});
