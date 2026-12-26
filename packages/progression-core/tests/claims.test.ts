import { describe, expect, it } from "vitest";
import {
  ITEM_CATALOG,
  claimPermanentReward,
  createSettlementState,
  hasClaimed,
  normalizeSettlementState,
  permanentClaimKey,
  settleRun,
  type SettlementState,
} from "../src/index";

const HAUL = [{ itemId: "item.ore", count: 4 }];

function settleOnce(state: SettlementState, runId: string): SettlementState {
  const result = settleRun(state, { runId, outcome: "extracted", haul: HAUL }, { catalog: ITEM_CATALOG });
  if (!result.ok) throw new Error("结算失败：" + result.reason);
  return result.state;
}

describe("永久奖励幂等", () => {
  it("同一 runId 的结算只发放一次，并留下凭据与领取记录", () => {
    const before = createSettlementState();

    const first = settleRun(before, { runId: "run-1", outcome: "extracted", haul: HAUL }, { catalog: ITEM_CATALOG });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.applied).toBe(true);
    expect(first.state.wallet.ore).toBe(4);
    expect(hasClaimed(first.state, "run-1", "settlement")).toBe(true);

    const again = settleRun(first.state, { runId: "run-1", outcome: "extracted", haul: HAUL }, { catalog: ITEM_CATALOG });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.applied).toBe(false);
    expect(again.state.wallet.ore).toBe(4);
    expect(again.state.receipts).toEqual(first.state.receipts);
  });

  it("同一 runId 下的不同永久奖励各自只发一次", () => {
    let state = settleOnce(createSettlementState(), "run-2");

    const boss = claimPermanentReward(state, {
      runId: "run-2",
      rewardId: "boss-first-clear",
      label: "Boss 首通",
      resources: { "special-crystal": 2 },
      now: 10,
    });
    expect(boss.applied).toBe(true);
    expect(boss.state.wallet["special-crystal"]).toBe(2);
    state = boss.state;

    const bossAgain = claimPermanentReward(state, {
      runId: "run-2",
      rewardId: "boss-first-clear",
      resources: { "special-crystal": 2 },
      now: 11,
    });
    expect(bossAgain.applied).toBe(false);
    expect(bossAgain.state.wallet["special-crystal"]).toBe(2);
    expect(bossAgain.claim).toEqual(boss.claim);

    // 另一笔奖励（同 runId，不同 rewardId）照常发放
    const quest = claimPermanentReward(state, {
      runId: "run-2",
      rewardId: "quest-crystal",
      resources: { "mana-crystal": 5 },
      now: 12,
    });
    expect(quest.applied).toBe(true);
    expect(quest.state.wallet["mana-crystal"]).toBe(5);
    expect(quest.state.wallet.ore).toBe(4);
  });

  it("不同 runId 的同一类奖励互不影响", () => {
    let state = createSettlementState();
    const first = claimPermanentReward(state, { runId: "run-a", rewardId: "boss", resources: { ore: 1 } });
    state = first.state;
    const second = claimPermanentReward(state, { runId: "run-b", rewardId: "boss", resources: { ore: 1 } });
    expect(second.applied).toBe(true);
    expect(second.state.wallet.ore).toBe(2);
    expect(Object.keys(second.state.claims).sort()).toEqual([permanentClaimKey("run-a", "boss"), permanentClaimKey("run-b", "boss")]);
  });

  it("没有资源负载的奖励只记账，钱包不变", () => {
    const state = createSettlementState({ ore: 7 });
    const result = claimPermanentReward(state, { runId: "run-3", rewardId: "unlock-spell" });
    expect(result.applied).toBe(true);
    expect(result.state.wallet.ore).toBe(7);
    expect(result.claim.granted).toEqual({ "mana-crystal": 0, ore: 0, "special-crystal": 0 });
    expect(result.state.claims[permanentClaimKey("run-3", "unlock-spell")]).toBeDefined();
  });

  it("旧存档缺少 claims 字段时会被补齐，不会崩", () => {
    const legacy = { wallet: { ore: 3 }, receipts: {} } as unknown as SettlementState;
    const normalized = normalizeSettlementState(legacy);
    expect(normalized.claims).toEqual({});
    expect(normalized.wallet.ore).toBe(3);

    const claimed = claimPermanentReward(legacy, { runId: "run-legacy", rewardId: "x", resources: { ore: 1 } });
    expect(claimed.applied).toBe(true);
    expect(claimed.state.wallet.ore).toBe(4);
  });
});
