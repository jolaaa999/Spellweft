import { describe, expect, it } from "vitest";
import { WorldRuntime } from "../src/index.ts";
import {
  altarOffer,
  bearingTo,
  isTrackable,
  nestClearHarvest,
  objectiveForLocation,
  objectiveState,
  objectivesForWorld,
} from "../src/objectives.ts";
import { restoreLocationProgress } from "../src/locationProgress.ts";

const SEED = "spellweft-explore-01";

/**
 * 冒险目标（World Exploration 0.3）的硬约束。
 *
 * 这里钉的是"目标是真的"这件事：
 * 1. 目标必须来自 worldgen 真实生成的地点，不是写死坐标
 * 2. 完成状态从 LocationProgress 推导，不存第二份真相
 * 3. 未发现的地点不能被追踪，也不能泄露名字/方位
 */
function rig(seed = SEED) {
  const rt = new WorldRuntime({ seedInput: seed });
  // LocationProgress 由 runtime 创建（内置目录 + 发现/领奖状态）
  const progress = rt.createLocationProgress();
  return { rt, progress };
}

describe("目标来自真实地点", () => {
  it("每个目标都指向世界里真实存在的地点，且 id 稳定可复算", () => {
    const { rt } = rig();
    const objectives = objectivesForWorld(rt.world);
    expect(objectives.length).toBeGreaterThan(0);
    for (const objective of objectives) {
      const location = rt.world.locations.find((item) => item.id === objective.locationId);
      expect(location).toBeDefined();
      expect(objective.regionId).toBe(location?.regionId);
      expect(objective.id).toBe("obj." + objective.locationId);
    }
    // 同一世界再算一次，顺序与内容必须一致（读档不会换目标）
    expect(JSON.stringify(objectivesForWorld(new WorldRuntime({ seedInput: SEED }).world))).toBe(
      JSON.stringify(objectives),
    );
  });

  it("三类 P0 目标都真实存在：资源 / 遗迹 / 危险", () => {
    const { rt } = rig();
    const kinds = new Set(objectivesForWorld(rt.world).map((objective) => objective.kind));
    expect(kinds.has("gather")).toBe(true);
    expect(kinds.has("survey")).toBe(true);
    expect(kinds.has("danger")).toBe(true);
  });

  it("主线 Boss 目标绑定真实 Boss 地点", () => {
    const { rt } = rig();
    const bossObjectives = objectivesForWorld(rt.world).filter((objective) => objective.main);
    expect(bossObjectives.length).toBeGreaterThan(0);
    for (const objective of bossObjectives) {
      const location = rt.world.locations.find((item) => item.id === objective.locationId);
      expect(location?.kind).toBe("boss_lair");
      expect(objective.kind).toBe("boss");
    }
  });

  it("纯导航点（出生点/撤离点）不会变成目标", () => {
    const { rt } = rig();
    for (const location of rt.world.locations) {
      if (location.kind === "spawn" || location.kind === "extraction") {
        expect(objectiveForLocation(location)).toBeNull();
      }
    }
  });
});

describe("完成状态只从既有进度推导", () => {
  it("没发现 → unknown；发现未做 → open；领奖/清理 → done", () => {
    const { rt, progress } = rig();
    const objective = objectivesForWorld(rt.world).find((item) => item.kind === "gather");
    expect(objective).toBeDefined();
    if (!objective) return;
    expect(objectiveState(objective, progress)).toBe("unknown");
    progress.discover(objective.locationId);
    expect(objectiveState(objective, progress)).toBe("open");
    progress.claimReward(objective.locationId, "harvest.ore");
    expect(objectiveState(objective, progress)).toBe("done");
  });

  it("危险目标：只被'唤醒'过不算完成，必须真的清剿", () => {
    const { rt, progress } = rig();
    const objective = objectivesForWorld(rt.world).find((item) => item.kind === "danger");
    expect(objective).toBeDefined();
    if (!objective) return;
    progress.discover(objective.locationId);
    progress.claimReward(objective.locationId, "nest.wake");
    // 唤醒只搬走了 claim，巢穴本身还没清
    expect(objectiveState(objective, progress)).toBe("open");
    progress.markCleared(objective.locationId);
    expect(objectiveState(objective, progress)).toBe("done");
  });

  it("未发现的地点不可追踪（不能用任务系统绕开探索）", () => {
    const { rt, progress } = rig();
    const objective = objectivesForWorld(rt.world)[0];
    expect(isTrackable(objective, progress)).toBe(false);
    progress.discover(objective.locationId);
    expect(isTrackable(objective, progress)).toBe(true);
  });
});

describe("方向与距离", () => {
  it("八向罗盘按世界坐标换算（x 东、z 南）", () => {
    expect(bearingTo(0, 0, 0, -10).compass).toBe("北");
    expect(bearingTo(0, 0, 10, 0).compass).toBe("东");
    expect(bearingTo(0, 0, 0, 10).compass).toBe("南");
    expect(bearingTo(0, 0, -10, 0).compass).toBe("西");
    expect(bearingTo(0, 0, 10, -10).compass).toBe("东北");
  });

  it("距离取整，且同一点返回 0", () => {
    expect(bearingTo(5, 5, 5, 5).distance).toBe(0);
    expect(bearingTo(0, 0, 3, 4).distance).toBe(5);
  });
});

describe("风险与收益（P1）", () => {
  it("祭坛报价确定性：同一种子两次完全一致，且冒险收益更高", () => {
    const { rt } = rig();
    const vault = rt.world.locations.find((item) => item.kind === "hidden_vault");
    expect(vault).toBeDefined();
    if (!vault) return;
    const a = altarOffer(vault);
    const b = altarOffer(vault);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const safeTotal = a.safe.reduce((sum, item) => sum + item.count, 0);
    const riskTotal = a.risk.reduce((sum, item) => sum + item.count, 0);
    expect(riskTotal).toBeGreaterThan(safeTotal);
    expect(a.riskEnemies).toBeGreaterThanOrEqual(1);
    // 奖励只用既有材料 id，不新增货币
    for (const grant of [...a.safe, ...a.risk]) {
      expect(["ore", "mana-crystal", "special-crystal"]).toContain(grant.id);
    }
  });

  it("巢穴清剿奖励走既有材料经济，深层更多", () => {
    const shallow = nestClearHarvest({ locationId: "x", kind: "elite_nest", regionId: "r", regionDepth: 0 });
    const deep = nestClearHarvest({ locationId: "y", kind: "elite_nest", regionId: "r", regionDepth: 2 });
    expect(shallow[0].id).toBe("ore");
    const total = (grants: { count: number }[]) => grants.reduce((sum, item) => sum + item.count, 0);
    expect(total(deep)).toBeGreaterThan(total(shallow));
    expect(deep.some((grant) => grant.id === "special-crystal")).toBe(true);
  });
});

describe("领取锁跨存档恢复", () => {
  it("恢复后已领取的奖励不会再发一次，清剿状态也不丢", () => {
    const { rt, progress } = rig();
    const vault = rt.world.locations.find((item) => item.kind === "hidden_vault");
    expect(vault).toBeDefined();
    if (!vault) return;
    // 真实领奖路径：第一次 true，第二次 false
    expect(progress.claimReward(vault.id, "altar.safe")).toBe(true);
    expect(progress.claimReward(vault.id, "altar.safe")).toBe(false);
    progress.markCleared(vault.id);

    // 存档 → 新实例恢复：领取锁与清剿状态必须原样回来
    const snapshot = progress.snapshot();
    // 走生产恢复路径：未知地点会被丢弃并报告，不是把快照直接塞回对象
    const report = restoreLocationProgress(rt.locations, snapshot);
    const restored = report.progress;
    expect(report.droppedUnknownIds).toEqual([]);
    expect(restored.claimedCount(vault.id)).toBe(progress.claimedCount(vault.id));
    expect(restored.isCleared(vault.id)).toBe(true);
    // 恢复后重复领取仍然被拒 —— 否则读档就是免费的提款机
    expect(restored.claimReward(vault.id, "altar.safe")).toBe(false);
    expect(restored.claimReward(vault.id, "altar.risk")).toBe(true);
  });
});
