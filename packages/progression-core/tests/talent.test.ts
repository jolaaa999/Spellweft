import { describe, expect, it } from "vitest";
import {
  TALENT_TREE,
  allocateTalent,
  availableTalentPoints,
  branchSpentPoints,
  collectTalentEffects,
  createTalentState,
  respecTalents,
  resolveStats,
  setAccountLevel,
  talentRank,
  type TalentAllocateResult,
  type TalentState,
} from "../src/index";

/** 断言加点成功并取出新状态，避免每处都写 if 收窄 */
function allocated(result: TalentAllocateResult): TalentState {
  if (!result.ok) throw new Error("预期加点成功，实际失败：" + result.reason);
  return result.state;
}

/** 连续点同一节点，返回最终状态 */
function allocateTimes(state: TalentState, nodeId: string, times: number): TalentState {
  let current = state;
  for (let index = 0; index < times; index += 1) {
    current = allocated(allocateTalent(current, TALENT_TREE, nodeId));
  }
  return current;
}

describe("全局天赋", () => {
  it("点天赋会消耗天赋点并累加等级", () => {
    let state = createTalentState(3);
    expect(availableTalentPoints(state)).toBe(3);

    state = allocateTimes(state, "talent.survival.vigor", 2);
    expect(talentRank(state, "talent.survival.vigor")).toBe(2);
    expect(state.spent).toBe(2);
    expect(availableTalentPoints(state)).toBe(1);
  });

  it("每级重复产出同一份效果，最多到等级上限", () => {
    const state = allocateTimes(createTalentState(9), "talent.survival.vigor", 5);
    expect(talentRank(state, "talent.survival.vigor")).toBe(5);

    const resolved = resolveStats(collectTalentEffects(TALENT_TREE, state));
    // maxRank=5 的 +8 最大生命 → 5 条 add 效果累加
    expect(resolved.stats.maxHealth).toBe(40);

    const overCap = allocateTalent(state, TALENT_TREE, "talent.survival.vigor");
    expect(overCap.ok).toBe(false);
    if (!overCap.ok) expect(overCap.reason).toBe("max-rank");
  });

  it("前置条件未满足时拒绝加点", () => {
    const state = createTalentState(6);
    const result = allocateTalent(state, TALENT_TREE, "talent.survival.hide");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("prerequisite");

    // 补上前置（vigor 2 级）后就能点
    const ready = allocateTimes(state, "talent.survival.vigor", 2);
    expect(allocateTalent(ready, TALENT_TREE, "talent.survival.hide").ok).toBe(true);
  });

  it("账号等级不足时拒绝加点，等级提上去后放行", () => {
    // talent.magic.edge 需要 3 级账号（同时要求 well 至少 1 级）
    const blocked = allocateTalent(createTalentState(1), TALENT_TREE, "talent.magic.edge");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("level-requirement");

    const leveled = setAccountLevel(allocateTimes(createTalentState(1), "talent.magic.well", 1), 3);
    expect(allocateTalent(leveled, TALENT_TREE, "talent.magic.edge").ok).toBe(true);
  });

  it("天赋点不足时拒绝加点", () => {
    // 1 级账号只有 1 点：点完一个节点后就没点了
    const spent = allocateTimes(createTalentState(1), "talent.magic.well", 1);
    expect(availableTalentPoints(spent)).toBe(0);
    const result = allocateTalent(spent, TALENT_TREE, "talent.explore.lightfoot");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not-enough-points");
  });

  it("重置加点会退还全部天赋点并清空等级", () => {
    const state = allocateTimes(createTalentState(4), "talent.explore.magnet", 3);
    const { state: reset, refunded } = respecTalents(state);
    expect(refunded).toBe(3);
    expect(reset.spent).toBe(0);
    expect(reset.ranks).toEqual({});
    expect(reset.respecCount).toBe(1);
    expect(availableTalentPoints(reset)).toBe(4);
    expect(collectTalentEffects(TALENT_TREE, reset)).toEqual([]);
  });

  it("分支统计按节点配置的分支归属累加", () => {
    const state = allocateTimes(createTalentState(6), "talent.explore.magnet", 2);
    const withMagic = allocated(allocateTalent(state, TALENT_TREE, "talent.magic.well"));
    const spent = branchSpentPoints(TALENT_TREE, withMagic);
    expect(spent.exploration).toBe(2);
    expect(spent.magic).toBe(1);
    expect(spent.survival).toBe(0);
  });

  it("全局天赋是所有角色共享的一份状态", () => {
    // 天赋状态里没有任何角色维度：同一份 TalentState 对任何角色产出的效果都一样
    const state = allocateTimes(createTalentState(5), "talent.magic.well", 2);
    const first = resolveStats(collectTalentEffects(TALENT_TREE, state));
    const second = resolveStats(collectTalentEffects(TALENT_TREE, state));
    expect(first.stats).toEqual(second.stats);
    expect(state.ranks).toEqual({ "talent.magic.well": 2 });
    // 换角色不会重置天赋：状态对象里没有 characterId 字段
    expect(Object.keys(state).sort()).toEqual(["level", "ranks", "respecCount", "spent"]);
  });
});
