import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTLEMENT_RULES,
  ITEM_CATALOG,
  RESOURCE_IDS,
  createSettlementState,
  hasSettled,
  settleRun,
  walletTotal,
} from "../src/index";

describe("局外资源结算", () => {
  it("三种测试资源都定义在规则里", () => {
    expect([...RESOURCE_IDS]).toEqual(["mana-crystal", "ore", "special-crystal"]);
  });

  it("安全撤离把全部战利品带回", () => {
    const result = settleRun(
      createSettlementState(),
      {
        runId: "run-extracted",
        outcome: "extracted",
        haul: [
          { itemId: "item.ore", count: 10 },
          { itemId: "item.special-crystal", count: 3 },
        ],
      },
      { catalog: ITEM_CATALOG },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.applied).toBe(true);
    expect(result.receipt.granted.ore).toBe(10);
    expect(result.receipt.granted["special-crystal"]).toBe(3);
    expect(result.receipt.lost.ore).toBe(0);
    expect(result.state.wallet.ore).toBe(10);
  });

  it("死亡只保留一部分，特殊结晶全损", () => {
    const result = settleRun(
      createSettlementState(),
      {
        runId: "run-death",
        outcome: "death",
        haul: [
          { itemId: "item.ore", count: 10 },
          { itemId: "item.mana-crystal", count: 7 },
          { itemId: "item.special-crystal", count: 4 },
        ],
      },
      { catalog: ITEM_CATALOG },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 10 与 7 各保留 50%（向下取整），特殊结晶归零
    expect(result.receipt.granted.ore).toBe(5);
    expect(result.receipt.granted["mana-crystal"]).toBe(3);
    expect(result.receipt.granted["special-crystal"]).toBe(0);
    expect(result.receipt.lost.ore).toBe(5);
    expect(result.receipt.lost["special-crystal"]).toBe(4);
  });

  it("Boss 胜利全额带回并追加固定奖励", () => {
    const result = settleRun(
      createSettlementState(),
      {
        runId: "run-boss",
        outcome: "boss-victory",
        haul: [{ itemId: "item.special-crystal", count: 2 }],
      },
      { catalog: ITEM_CATALOG },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const bonus = DEFAULT_SETTLEMENT_RULES["boss-victory"].bonus;
    expect(bonus).toBeDefined();
    expect(result.receipt.granted["special-crystal"]).toBe(2 + (bonus?.["special-crystal"] ?? 0));
    expect(result.receipt.granted["mana-crystal"]).toBe(bonus?.["mana-crystal"] ?? 0);
  });

  it("同一次冒险重复结算不会重复发放资源", () => {
    const request = {
      runId: "run-idempotent",
      outcome: "extracted" as const,
      haul: [
        { itemId: "item.ore", count: 4 },
        { itemId: "item.mana-crystal", count: 2 },
      ],
    };

    const first = settleRun(createSettlementState(), request, { catalog: ITEM_CATALOG });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.applied).toBe(true);
    const walletAfterFirst = first.state.wallet;
    expect(walletTotal(walletAfterFirst)).toBe(6);

    const second = settleRun(first.state, request, { catalog: ITEM_CATALOG });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    // 第二次调用不产生任何新入账
    expect(second.applied).toBe(false);
    expect(second.state.wallet).toEqual(walletAfterFirst);
    expect(second.receipt).toEqual(first.receipt);
    expect(hasSettled(second.state, "run-idempotent")).toBe(true);
  });

  it("不同冒险的结算凭据互不干扰", () => {
    const first = settleRun(
      createSettlementState(),
      { runId: "run-a", outcome: "extracted", haul: [{ itemId: "item.ore", count: 3 }] },
      { catalog: ITEM_CATALOG },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = settleRun(
      first.state,
      { runId: "run-b", outcome: "extracted", haul: [{ itemId: "item.ore", count: 5 }] },
      { catalog: ITEM_CATALOG },
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.applied).toBe(true);
    expect(second.state.wallet.ore).toBe(8);
    expect(Object.keys(second.state.receipts).sort()).toEqual(["run-a", "run-b"]);
  });

  it("未知物品与不可结算物品会明确报错，不会静默吞掉战利品", () => {
    const unknown = settleRun(
      createSettlementState(),
      { runId: "run-x", outcome: "extracted", haul: [{ itemId: "item.not-exist", count: 1 }] },
      { catalog: ITEM_CATALOG },
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.reason).toBe("unknown-item");

    const notMaterial = settleRun(
      createSettlementState(),
      { runId: "run-y", outcome: "extracted", haul: [{ itemId: "item.heal-potion", count: 1 }] },
      { catalog: ITEM_CATALOG },
    );
    expect(notMaterial.ok).toBe(false);
    if (!notMaterial.ok) expect(notMaterial.reason).toBe("not-material");
  });
});
