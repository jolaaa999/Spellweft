import { describe, expect, it } from "vitest";
import {
  COMBAT_EVENT_KINDS,
  createEffectBudgetState,
  createEventLedger,
  deriveEvent,
  dispatchCombatEvent,
  eventPhaseOf,
  markEventSeen,
  summarizeBudget,
  type CombatEvent,
  type EffectDescriptor,
  type EffectBudgetState,
  type EventLedger,
} from "../src/index";

function event(eventId: string, kind: CombatEvent["kind"] = "kill", depth = 0): CombatEvent {
  return { eventId, runId: "run-events", kind, tick: 1, depth, amount: 1 };
}

function setup(effects: EffectDescriptor[], budgetConfig = {}, ledgerCapacity = 256): {
  effects: EffectDescriptor[];
  budget: EffectBudgetState;
  ledger: EventLedger;
} {
  return {
    effects,
    budget: createEffectBudgetState(budgetConfig),
    ledger: createEventLedger(ledgerCapacity),
  };
}

const KILL_EFFECTS: EffectDescriptor[] = [
  {
    channel: "relic-trigger",
    on: "on-kill",
    source: "test.hunter",
    actions: [
      { channel: "world", request: { kind: "spawn-pickup", pickup: "xp-orb", amount: 3 } },
      { channel: "stat", stat: "luck", op: "add", value: 1 },
    ],
  },
];

describe("事件驱动效果处理", () => {
  it("事件种类与触发阶段一一对应", () => {
    expect([...COMBAT_EVENT_KINDS]).toEqual([
      "run-start",
      "combat-start",
      "cast",
      "hit",
      "kill",
      "damage-taken",
      "pickup",
      "room-clear",
      "run-end",
    ]);
    expect(eventPhaseOf("kill")).toBe("on-kill");
    expect(eventPhaseOf("damage-taken")).toBe("on-damage-taken");
    expect(eventPhaseOf("cast")).toBe("on-cast");
  });

  it("同一个 eventId 重复投递只生效一次，且不消耗预算", () => {
    const ctx = setup(KILL_EFFECTS);
    const kill = event("run-events:kill:1");

    const first = dispatchCombatEvent({ effects: ctx.effects, event: kill, ledger: ctx.ledger, budget: ctx.budget });
    expect(first.accepted).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(first.requests).toEqual([{ kind: "spawn-pickup", pickup: "xp-orb", amount: 3 }]);
    expect(first.stats.luck).toBe(1);
    const budgetAfterFirst = summarizeBudget(ctx.budget);

    const second = dispatchCombatEvent({
      effects: ctx.effects,
      event: kill,
      ledger: first.ledger,
      budget: ctx.budget,
    });
    expect(second.accepted).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.reason).toBe("duplicate-event");
    expect(second.requests).toEqual([]);
    expect(second.fired).toBe(0);
    // 重复投递既不推进账本，也不再消耗动作额度
    expect(second.ledger.seen).toEqual(first.ledger.seen);
    expect(summarizeBudget(ctx.budget).actionsUsed).toBe(budgetAfterFirst.actionsUsed);
    expect(summarizeBudget(ctx.budget).throttledCount).toBe(budgetAfterFirst.throttledCount);
  });

  it("不同 eventId 的正常事件互不影响", () => {
    let ledger = createEventLedger();
    const budget = createEffectBudgetState();
    for (let index = 0; index < 3; index += 1) {
      const result = dispatchCombatEvent({
        effects: KILL_EFFECTS,
        event: event("run-events:kill:" + String(index)),
        ledger,
        budget,
      });
      expect(result.accepted).toBe(true);
      ledger = result.ledger;
    }
    expect(ledger.seen).toHaveLength(3);
  });

  it("事件链深度超限时直接拒绝，不产生任何请求", () => {
    const ctx = setup(KILL_EFFECTS, { maxChainDepth: 2 });
    const tooDeep = event("run-events:kill:deep", "kill", 3);
    const result = dispatchCombatEvent({ effects: ctx.effects, event: tooDeep, ledger: ctx.ledger, budget: ctx.budget });
    expect(result.accepted).toBe(false);
    expect(result.reason).toBe("chain-depth");
    expect(result.requests).toEqual([]);
    expect(ctx.budget.actionsUsed).toBe(0);
    // 拒绝了也不记账本：这条事件以后不该被当成"已处理"
    expect(result.ledger.seen).toEqual([]);
  });

  it("派生事件的深度递增，超过上限后链会被掐断", () => {
    const budget = createEffectBudgetState({ maxChainDepth: 2 });
    let ledger = createEventLedger();
    let current = event("run-events:damage-taken:0", "damage-taken", 0);
    const acceptedDepths: number[] = [];

    for (let hop = 0; hop < 5; hop += 1) {
      const result = dispatchCombatEvent({ effects: [], event: current, ledger, budget });
      if (result.accepted) acceptedDepths.push(result.depth);
      ledger = result.ledger;
      current = deriveEvent(current, { kind: "damage-taken", index: hop });
    }

    // 只接受 depth 0/1/2，第 3 跳起被拒绝
    expect(acceptedDepths).toEqual([0, 1, 2]);
    // 循环派生了 5 次，所以链尾 depth = 5：每跳都 +1，与是否被接受无关
    expect(current.depth).toBe(5);
    expect(budget.throttled.some((record) => record.reason === "chain-depth")).toBe(true);
  });

  it("单事件动作预算会截断扇出", () => {
    const effects: EffectDescriptor[] = [
      {
        channel: "relic-trigger",
        on: "on-hit",
        source: "test.volley",
        actions: [
          { channel: "world", request: { kind: "reveal-area", radius: 1 } },
          { channel: "world", request: { kind: "reveal-area", radius: 2 } },
          { channel: "world", request: { kind: "reveal-area", radius: 3 } },
          { channel: "world", request: { kind: "reveal-area", radius: 4 } },
        ],
      },
    ];
    const ctx = setup(effects, { perEventActions: 2 });
    const result = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:hit:1", "hit"),
      ledger: ctx.ledger,
      budget: ctx.budget,
    });
    expect(result.fired).toBe(2);
    expect(result.dropped).toBe(2);
    expect(result.requests).toHaveLength(2);
    expect(result.throttled.some((record) => record.reason === "event-actions")).toBe(true);
  });

  it("单事件动作额度按事件重置，单局额度继续累计", () => {
    const ctx = setup(KILL_EFFECTS, { perEventActions: 1 });
    const first = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:kill:a"),
      ledger: ctx.ledger,
      budget: ctx.budget,
    });
    // 第一件事只能派 1 条动作，第二条被挡
    expect(first.fired).toBe(1);
    expect(first.dropped).toBe(1);

    // 第二件事重新拿到 1 条额度（说明是"单事件"而不是"单局"）
    const second = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:kill:b"),
      ledger: first.ledger,
      budget: ctx.budget,
    });
    expect(second.fired).toBe(1);
  });

  it("追加攻击同时受单事件与单局两道上限约束", () => {
    const effects: EffectDescriptor[] = [
      {
        channel: "relic-trigger",
        on: "on-cast",
        source: "test.echo",
        actions: [{ channel: "world", request: { kind: "extra-attack", count: 3, tag: "echo" } }],
      },
    ];
    const ctx = setup(effects, { extraAttacksPerEvent: 2, extraAttacksPerRun: 3 });

    const first = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:cast:1", "cast"),
      ledger: ctx.ledger,
      budget: ctx.budget,
    });
    expect(first.extraAttacks).toBe(2); // 单事件上限 2
    expect(first.requests).toEqual([{ kind: "extra-attack", count: 2, tag: "echo" }]);

    const second = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:cast:2", "cast"),
      ledger: first.ledger,
      budget: ctx.budget,
    });
    expect(second.extraAttacks).toBe(1); // 单局只剩 1 次

    const third = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:cast:3", "cast"),
      ledger: second.ledger,
      budget: ctx.budget,
    });
    expect(third.extraAttacks).toBe(0);
    expect(third.requests).toEqual([]);
    expect(third.throttled.some((record) => record.reason === "extra-attacks-run")).toBe(true);
  });

  it("追加触发受单局派生事件额度约束", () => {
    const effects: EffectDescriptor[] = [
      {
        channel: "relic-trigger",
        on: "on-kill",
        source: "test.chain",
        actions: [
          { channel: "world", request: { kind: "extra-trigger", triggerId: "t1" } },
          { channel: "world", request: { kind: "extra-trigger", triggerId: "t2" } },
        ],
      },
    ];
    const ctx = setup(effects, { perRunTriggeredEvents: 1 });
    const result = dispatchCombatEvent({
      effects: ctx.effects,
      event: event("run-events:kill:chain"),
      ledger: ctx.ledger,
      budget: ctx.budget,
    });
    expect(result.extraTriggers).toBe(1);
    expect(result.requests).toEqual([{ kind: "extra-trigger", triggerId: "t1" }]);
    expect(result.throttled.some((record) => record.reason === "run-triggered-events")).toBe(true);
    expect(ctx.budget.triggeredEventsUsed).toBe(1);
  });

  it("事件账本按容量淘汰最老的记录", () => {
    let ledger = createEventLedger(2);
    ledger = markEventSeen(ledger, "a");
    ledger = markEventSeen(ledger, "b");
    ledger = markEventSeen(ledger, "c");
    expect(ledger.seen).toEqual(["b", "c"]);
    expect(ledger.capacity).toBe(2);
  });

  it("派生事件的 id 与深度都是确定性的", () => {
    const parent = event("run-events:kill:1");
    const child = deriveEvent(parent, { kind: "hit", index: 2 });
    expect(child.eventId).toBe("run-events:kill:1>hit#2");
    expect(child.depth).toBe(1);
    expect(child.runId).toBe(parent.runId);
    expect(deriveEvent(parent, { kind: "hit", index: 2 })).toEqual(child);
  });
});
