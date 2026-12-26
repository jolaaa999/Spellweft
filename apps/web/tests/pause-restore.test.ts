import { describe, expect, it } from "vitest";
import { pauseRun } from "@spellweft/combat-core";
import { dumpSimulationState } from "../src/game/save/index.ts";
import { adopt, advanceTicks, createRig } from "./support.ts";

/**
 * 暂停菜单保存的恢复保真度（回归护栏）。
 *
 * 这条用例守的是两个真实踩过的坑：
 * 1. 存档把 phase 从 paused 记成 playing（恢复后不该掉回暂停菜单），比较前必须归一化；
 * 2. 法杖 uses 字段在恢复后曾经从 [] 变成 undefined —— 形状不一致会让「状态对照」
 *    永远差一个字段，进而掩盖真正的状态丢失。
 */
describe("暂停菜单保存的恢复保真度", () => {
  it("暂停状态下保存 → 恢复，全量状态逐字节一致", async () => {
    const rig = createRig({ wandId: "wand.gambler", slots: ["spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt"] });
    advanceTicks(rig, 240);
    // 模拟真实流程：先按 Esc 暂停，再从暂停菜单保存
    pauseRun(rig.target.combat);
    const before = dumpSimulationState(rig.target);
    const report = await rig.service.saveNow("quit");
    expect(report.ok).toBe(true);

    const load = await rig.service.loadLatest();
    if (!load.ok || !load.restored) throw new Error("恢复失败");
    adopt(rig, load.restored);
    const after = dumpSimulationState(rig.target);
    // 存档把 paused 记为 playing（恢复后不应掉回暂停菜单），因此比较前归一化
    const normalize = (text: string) => text.split('"paused"').join('"playing"');
    expect(normalize(after)).toBe(normalize(before));
  });
});
