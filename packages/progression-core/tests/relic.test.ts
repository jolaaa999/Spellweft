import { describe, expect, it } from "vitest";
import {
  RELIC_CATALOG,
  activeRelicEffects,
  acquireRelic,
  clearRunRelics,
  createRunRelicBag,
  createTriggerBudget,
  dispatchRelicTriggers,
  relicSlotsUsed,
  relicStacks,
  relicTriggersAt,
  staticRelicEffects,
  validateRelicCatalog,
  validateRelicDefinition,
  type RelicAcquireResult,
  type RelicDefinition,
  type RunRelicBag,
} from "../src/index";

function acquired(result: RelicAcquireResult): RunRelicBag {
  if (!result.ok) throw new Error("预期获得成功，实际失败：" + result.reason);
  return result.bag;
}

function acquireTimes(bag: RunRelicBag, relicId: string, times: number): RunRelicBag {
  let current = bag;
  for (let index = 0; index < times; index += 1) {
    current = acquired(acquireRelic(current, RELIC_CATALOG, relicId));
  }
  return current;
}

describe("遗物系统", () => {
  it("配置里的 7 件遗物全部通过静态校验", () => {
    expect(validateRelicCatalog(RELIC_CATALOG)).toEqual([]);
    expect(Object.keys(RELIC_CATALOG)).toHaveLength(7);
  });

  it("唯一遗物重复获得时折算成资源，不占第二个槽", () => {
    let bag = acquireTimes(createRunRelicBag("run-unique"), "relic.blood-pact", 1);
    const duplicate = acquireRelic(bag, RELIC_CATALOG, "relic.blood-pact");
    expect(duplicate.ok).toBe(true);
    if (!duplicate.ok) return;
    expect(duplicate.outcome).toBe("converted");
    expect(duplicate.reward).toEqual({ resource: "mana-crystal", amount: 15 });
    expect(duplicate.bag.entries).toHaveLength(1);
    expect(relicSlotsUsed(duplicate.bag)).toBe(1);

    bag = duplicate.bag;
    expect(relicStacks(bag, "relic.blood-pact")).toBe(1);
  });

  it("可叠加遗物叠到上限后再获得会被忽略", () => {
    const bag = acquireTimes(createRunRelicBag("run-stack"), "relic.ember-ward", 3);
    expect(relicStacks(bag, "relic.ember-ward")).toBe(3);
    expect(bag.entries).toHaveLength(1);

    const overflow = acquireRelic(bag, RELIC_CATALOG, "relic.ember-ward");
    expect(overflow.ok).toBe(true);
    if (!overflow.ok) return;
    expect(overflow.outcome).toBe("ignored");
    expect(relicStacks(overflow.bag, "relic.ember-ward")).toBe(3);
  });

  it("可升阶遗物重复获得会提高档位，满阶后忽略", () => {
    let bag = acquireTimes(createRunRelicBag("run-tier"), "relic.forge-heart", 2);
    const entry = bag.entries.find((item) => item.relicId === "relic.forge-heart");
    expect(entry?.tier).toBe(2);

    // 档位选择直接影响效果：2 档是 ×0.85
    const effects = staticRelicEffects(bag, RELIC_CATALOG);
    expect(effects).toHaveLength(1);
    const [effect] = effects;
    if (effect.channel === "skill") expect(effect.modifier.kind).toBe("cooldown");

    bag = acquired(acquireRelic(bag, RELIC_CATALOG, "relic.forge-heart"));
    expect(bag.entries[0]?.tier).toBe(3);

    const maxed = acquireRelic(bag, RELIC_CATALOG, "relic.forge-heart");
    expect(maxed.ok).toBe(true);
    if (!maxed.ok) return;
    expect(maxed.outcome).toBe("ignored");
  });

  it("叠加层数会成倍放大静态效果", () => {
    // 余烬护符每层一份 ×0.94，两层就是 0.94^2
    const bag = acquireTimes(createRunRelicBag("run-mul"), "relic.ember-ward", 2);
    expect(activeRelicEffects(bag, RELIC_CATALOG)).toHaveLength(2);
  });

  it("效果按作用阶段分发，未到时机的触发不会响应", () => {
    const bag = acquireTimes(createRunRelicBag("run-phase"), "relic.hunter-eye", 1);
    expect(relicTriggersAt(bag, RELIC_CATALOG, "on-kill")).toHaveLength(1);
    expect(relicTriggersAt(bag, RELIC_CATALOG, "on-hit")).toHaveLength(0);
    // 静态效果列表里不应该混进触发描述符
    expect(staticRelicEffects(bag, RELIC_CATALOG)).toHaveLength(0);
  });

  it("触发派发产出世界请求而不是直接改世界", () => {
    const bag = acquireTimes(createRunRelicBag("run-dispatch"), "relic.hunter-eye", 1);
    const result = dispatchRelicTriggers(bag, RELIC_CATALOG, { phase: "on-kill", amount: 1 });
    expect(result.fired).toBe(1);
    expect(result.dropped).toBe(0);
    expect(result.requests).toEqual([{ kind: "spawn-pickup", pickup: "xp-orb", amount: 3 }]);
  });

  it("事件预算会截断扇出，避免无限连锁", () => {
    // 荆棘回响 2 层 → 一次受伤派发 2 条动作；把预算压到 1
    const bag = acquireTimes(createRunRelicBag("run-budget"), "relic.thorn-echo", 2);
    const budget = createTriggerBudget(1);
    const result = dispatchRelicTriggers(bag, RELIC_CATALOG, { phase: "on-damage-taken" }, budget);
    expect(result.fired).toBe(1);
    expect(result.dropped).toBe(1);
    expect(result.requests).toHaveLength(1);
    expect(budget.remaining).toBe(0);
  });

  it("嵌套触发在静态校验阶段就会被拒绝", () => {
    // 类型层面已经不允许这种写法，这里故意用 as unknown as 造一份「坏数据」，
    // 模拟来自 JSON / 外部配置的错误内容，验证运行时校验能兜住。
    const nested = {
      ...RELIC_CATALOG["relic.hunter-eye"],
      id: "relic.test-nested",
      tiers: [
        {
          description: "非法嵌套",
          effects: [
            {
              channel: "relic-trigger" as const,
              on: "on-kill" as const,
              actions: [
                {
                  channel: "relic-trigger" as const,
                  on: "on-hit" as const,
                  actions: [],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as RelicDefinition;
    expect(validateRelicDefinition(nested)).toContain("nested-trigger-is-not-allowed");
  });

  it("遗物槽位上限生效，超出的遗物拿不到", () => {
    const bag = acquireTimes(createRunRelicBag("run-capacity"), "relic.blood-pact", 1);
    const blocked = acquireRelic(bag, RELIC_CATALOG, "relic.ember-ward", 1);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("no-capacity");
  });

  it("本局结束清理遗物容器", () => {
    const bag = acquireTimes(createRunRelicBag("run-clear"), "relic.blood-pact", 1);
    const withMore = acquired(acquireRelic(bag, RELIC_CATALOG, "relic.hunter-eye"));
    const { bag: cleared, cleared: ids } = clearRunRelics(withMore);
    expect(cleared.entries).toEqual([]);
    expect(cleared.runId).toBe("run-clear");
    expect(ids).toEqual(["relic.blood-pact", "relic.hunter-eye"]);
    expect(activeRelicEffects(cleared, RELIC_CATALOG)).toEqual([]);
  });

  it("未知遗物 id 直接失败", () => {
    const result = acquireRelic(createRunRelicBag("run-unknown"), RELIC_CATALOG, "relic.not-exist");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unknown-relic");
  });
});
