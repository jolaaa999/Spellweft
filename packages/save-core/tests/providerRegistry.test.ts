import { describe, expect, it } from "vitest";
import type { ComponentSnapshot } from "../src/envelope";
import { SnapshotRegistry, type RestoreContext, type SnapshotContext } from "../src/snapshot";
import {
  createCombatTestProvider,
  createProgressionTestProvider,
  createSpellTestProvider,
  createTestProvider,
} from "../src/testing/testProviders";
import { makeComponents } from "./support/envelopes";

function captureContext(tick = 7): SnapshotContext {
  return { runId: "run-a", simulationTick: tick, captureId: "cap-1", startedAt: 0 };
}

function restoreContext(): RestoreContext {
  return { runId: "run-a", simulationTick: 42, revision: 1, warnings: [] };
}

describe("组件注册", () => {
  it("重复注册同一组件 id 直接失败（两个模块抢同一个键一定是 bug）", () => {
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    expect(() => registry.register(createCombatTestProvider())).toThrow();
  });

  it("拒绝非法组件 id 与非正整数版本", () => {
    const registry = new SnapshotRegistry();
    expect(() => registry.register(createTestProvider("Combat", {}))).toThrow();
    expect(() => registry.register(createTestProvider("combat", {}, { version: 0 }))).toThrow();
  });

  it("按依赖拓扑排序：成长依赖战斗，因此战斗先采集", async () => {
    const registry = new SnapshotRegistry();
    // 故意先注册依赖方
    registry.register(createProgressionTestProvider());
    registry.register(createCombatTestProvider());
    registry.register(createSpellTestProvider());

    const order = registry.list().map((provider) => provider.id);
    // 依赖方必须排在被依赖方之后（其余顺序不做限定）
    expect(order.indexOf("combat")).toBeLessThan(order.indexOf("progression"));

    const outcome = await registry.captureAll(captureContext());
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const keys = Object.keys(outcome.components);
    expect(keys.indexOf("combat")).toBeLessThan(keys.indexOf("progression"));
    expect(keys).toHaveLength(3);
  });

  it("依赖的组件未注册时报告 missing-provider", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createProgressionTestProvider());
    const outcome = await registry.captureAll(captureContext());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure.code).toBe("missing-provider");
    expect(outcome.failure.providerId).toBe("progression");
    expect(registry.missingDependencies()).toEqual([{ providerId: "progression", missing: ["combat"] }]);
  });
});

describe("采集一致性", () => {
  it("每个组件快照都 stamped 同一个 Tick", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    registry.register(createSpellTestProvider());
    const outcome = await registry.captureAll(captureContext(1234));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    for (const snapshot of Object.values(outcome.components)) {
      expect(snapshot.simulationTick).toBe(1234);
    }
  });

  it("采集返回的是副本，之后推进世界不会污染已采集的快照", async () => {
    const registry = new SnapshotRegistry();
    const combat = createCombatTestProvider({ hp: 100 });
    registry.register(combat);
    const outcome = await registry.captureAll(captureContext());
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    combat.mutate((draft) => {
      draft.hp = 1;
      draft.enemies.push({ id: "e9", hp: 5 });
    });

    const snapshot = outcome.components.combat as ComponentSnapshot<{ hp: number; enemies: unknown[] }>;
    expect(snapshot.data.hp).toBe(100);
    expect(snapshot.data.enemies).toHaveLength(0);
  });

  it("任何一个组件采集抛错都整体失败，不产出半份快照", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    registry.register(
      createTestProvider("spell", { mana: 1 }, {
        onCapture: () => {
          throw new Error("法术运行时正在写状态");
        },
      }),
    );
    const outcome = await registry.captureAll(captureContext());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure.code).toBe("capture-failed");
    expect(outcome.failure.providerId).toBe("spell");
  });

  it("采集结果未通过自检时报 component-invalid（坏数据绝不写盘）", async () => {
    const registry = new SnapshotRegistry();
    registry.register(
      createTestProvider("world", { seed: 1 }, { validate: () => ({ ok: false, message: "区块索引越界" }) }),
    );
    const outcome = await registry.captureAll(captureContext());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure.code).toBe("component-invalid");
  });

  it("没有任何 provider 时明确失败", async () => {
    const outcome = await new SnapshotRegistry().captureAll(captureContext());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.failure.code).toBe("no-providers");
  });
});

describe("恢复", () => {
  it("按依赖顺序恢复，并把数据写回运行时", async () => {
    const registry = new SnapshotRegistry();
    const combat = createCombatTestProvider({ hp: 100 });
    const progression = createProgressionTestProvider({ level: 1 });
    registry.register(progression);
    registry.register(combat);

    const outcome = await registry.restoreAll(
      {
        combat: { providerId: "combat", providerVersion: 1, simulationTick: 42, data: { hp: 12, enemies: [], projectiles: [] } },
        progression: { providerId: "progression", providerVersion: 1, simulationTick: 42, data: { level: 4, xp: 9, takenUpgrades: ["up.one"] } },
      },
      restoreContext(),
    );

    expect(outcome.ok).toBe(true);
    expect(combat.state.hp).toBe(12);
    expect(progression.state.level).toBe(4);
    expect(combat.restoreCount).toBe(1);
  });

  it("strict 策略下缺少 required 组件即失败", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    const outcome = await registry.restoreAll({}, restoreContext(), "strict");
    expect(outcome.ok).toBe(false);
    expect(outcome.issues[0]?.code).toBe("missing");
    expect(outcome.issues[0]?.blocking).toBe(true);
  });

  it("best-effort 策略下非必需组件缺失只降级为告警", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createTestProvider("cosmetic", { theme: "default" }, { required: false }));
    const outcome = await registry.restoreAll({}, restoreContext(), "best-effort");
    expect(outcome.ok).toBe(true);
    expect(outcome.issues[0]?.blocking).toBe(false);
  });

  it("必需组件缺失在 best-effort 下同样阻断（缺了就跑不起来）", async () => {
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    const outcome = await registry.restoreAll({}, restoreContext(), "best-effort");
    expect(outcome.ok).toBe(false);
    expect(outcome.issues[0]?.blocking).toBe(true);
  });

  it("存档里有未注册组件时，strict 阻断、best-effort 只记录", async () => {
    const components = makeComponents();
    const registry = new SnapshotRegistry();
    registry.register(createCombatTestProvider());
    registry.register(createSpellTestProvider());

    const strict = await registry.restoreAll(components, restoreContext(), "strict");
    expect(strict.ok).toBe(true); // 组件都在

    const extra = { ...components, mods: { providerId: "mods", providerVersion: 1, simulationTick: 42, data: {} } };
    const withUnknown = await registry.restoreAll(extra, restoreContext(), "strict");
    expect(withUnknown.ok).toBe(false);
    expect(withUnknown.issues.some((issue) => issue.code === "unregistered")).toBe(true);

    const tolerant = await registry.restoreAll(extra, restoreContext(), "best-effort");
    expect(tolerant.ok).toBe(true);
  });

  it("组件版本不同时有 migrate 就走迁移，没有就报 version-mismatch", async () => {
    const migrated: unknown[] = [];
    const combat = createTestProvider<{ hp: number; enemies: unknown[]; projectiles: unknown[] }>(
      "combat",
      { hp: 100, enemies: [], projectiles: [] },
      {
        version: 2,
        migrate: (data: unknown) => {
          migrated.push(data);
          const legacy = data as { hp: number };
          // 旧版只有 hp，新版补齐了敌人与投射物列表
          return { hp: legacy.hp, enemies: [], projectiles: [] };
        },
      },
    );

    const registry = new SnapshotRegistry();
    registry.register(combat);
    const context = restoreContext();
    const outcome = await registry.restoreAll(
      { combat: { providerId: "combat", providerVersion: 1, simulationTick: 42, data: { hp: 33 } } },
      context,
    );
    expect(outcome.ok).toBe(true);
    expect(migrated).toEqual([{ hp: 33 }]);
    expect(combat.state.hp).toBe(33); // 迁移后的数据被写回运行时
    expect(combat.state.enemies).toEqual([]);
    expect(context.warnings.some((warning) => warning.includes("迁移"))).toBe(true);

    const noMigrate = new SnapshotRegistry();
    noMigrate.register(createTestProvider("combat", { hp: 1 }, { version: 3 }));
    const failed = await noMigrate.restoreAll(
      { combat: { providerId: "combat", providerVersion: 1, simulationTick: 42, data: { hp: 33 } } },
      restoreContext(),
    );
    expect(failed.ok).toBe(false);
    expect(failed.issues[0]?.code).toBe("version-mismatch");
  });

  it("provider.restore 抛错时报告 restore-failed 并阻断", async () => {
    const registry = new SnapshotRegistry();
    registry.register(
      createTestProvider("combat", { hp: 1 }, {
        onRestore: () => {
          throw new Error("运行时拒绝恢复");
        },
      }),
    );
    const outcome = await registry.restoreAll(makeComponents(), restoreContext());
    expect(outcome.ok).toBe(false);
    expect(outcome.issues.some((issue) => issue.code === "restore-failed" && issue.blocking)).toBe(true);
  });
});
