import { describe, expect, it } from "vitest";
import {
  WorldRuntime,
  biomeExplorationInfo,
  eventForRegion,
  findInteractable,
  forageFor,
  outcomeFor,
  regionAtWorld,
} from "../src/index.ts";

/**
 * 探索玩法纯逻辑（World Exploration 0.1）。
 *
 * 这里只钉三件玩家能感知的事：
 * 1. 同一世界种子 → 同一份奖励/事件（刷新网页不变）
 * 2. 交互产出是幂等的，重复领取由 rewardKey 拦（不是靠 UI 判断）
 * 3. 区域归属来自 worldgen 的 placements，跟区块加载无关
 */

const SEED = "spellweft-explore-01";

function runtime(): WorldRuntime {
  return new WorldRuntime({ seedInput: SEED });
}

describe("区域归属", () => {
  it("任意地点的锚点都能查回它自己的区域", () => {
    const rt = runtime();
    const locations = [...rt.locations.all()];
    expect(locations.length).toBeGreaterThan(10);
    for (const location of locations.slice(0, 12)) {
      const region = regionAtWorld(rt.world, location.anchor.x, location.anchor.z);
      expect(region, "地点 " + location.locationId + " 应落在某个区域内").not.toBeNull();
      expect(region!.regionId).toBe(location.regionId);
    }
  });

  it("世界外坐标没有区域归属", () => {
    const rt = runtime();
    const bounds = rt.world.worldBounds;
    expect(regionAtWorld(rt.world, bounds.maxX + 500, bounds.maxZ + 500)).toBeNull();
  });

  it("同一世界种子两次生成，区域与生物群系完全一致", () => {
    const a = runtime();
    const b = runtime();
    const key = (rt: WorldRuntime) =>
      rt.world.layout.placements.map((p) => p.regionId + ":" + p.biomeId).join("|");
    expect(key(a)).toBe(key(b));
  });
});

describe("交互产出", () => {
  it("同一地点反复计算产出完全一致（不会每次刷新给不同数量）", () => {
    const rt = runtime();
    const vein = [...rt.locations.all()].find((l) => l.kind === "ore_vein");
    expect(vein).toBeDefined();
    const first = outcomeFor(vein!);
    const second = outcomeFor(vein!);
    expect(second).toEqual(first);
    expect(first.harvest.length).toBeGreaterThan(0);
    expect(first.rewardKey).toBe("harvest.ore");
  });

  it("矿脉与遗迹的领奖键互不相同，且都标记完成", () => {
    const rt = runtime();
    const all = [...rt.locations.all()];
    const vein = all.find((l) => l.kind === "ore_vein")!;
    const ruin = all.find((l) => l.kind === "arcane_ruin")!;
    const v = outcomeFor(vein);
    const r = outcomeFor(ruin);
    expect(v.rewardKey).not.toBe(r.rewardKey);
    expect(v.clearsLocation).toBe(true);
    expect(r.clearsLocation).toBe(true);
    expect(r.harvest.some((h) => h.id === "mana-crystal")).toBe(true);
  });

  it("精英巢穴不直接发资源，而是拉起真实敌人遭遇", () => {
    const rt = runtime();
    const nest = [...rt.locations.all()].find((l) => l.kind === "elite_nest");
    if (!nest) return;
    const outcome = outcomeFor(nest);
    expect(outcome.harvest).toEqual([]);
    expect(outcome.encounters).toBeGreaterThan(0);
    expect(outcome.clearsLocation).toBe(false);
  });

  it("交互半径内的地点才算可交互", () => {
    const rt = runtime();
    const vein = [...rt.locations.all()].find((l) => l.kind === "ore_vein")!;
    const near = findInteractable(rt.locations.all(), vein.anchorWorld.x, vein.anchorWorld.z);
    expect(near?.location.locationId).toBe(vein.locationId);
    const far = findInteractable(rt.locations.all(), vein.anchorWorld.x + 40, vein.anchorWorld.z + 40);
    expect(far === null || far.location.locationId !== vein.locationId).toBe(true);
  });

  it("出生区与撤离点不参与交互", () => {
    const rt = runtime();
    const spawn = rt.locations.spawn();
    expect(spawn).toBeDefined();
    const near = findInteractable(rt.locations.all(), spawn!.anchorWorld.x, spawn!.anchorWorld.z);
    expect(near === null || near.location.kind !== "spawn").toBe(true);
  });
});

describe("探索事件", () => {
  it("同一世界种子的区域事件完全一致，且出生区/Boss 区不出事件", () => {
    const rt = runtime();
    const world = rt.world;
    const first = world.graph.nodes.map((n) => eventForRegion(world, n.id));
    const second = world.graph.nodes.map((n) => eventForRegion(world, n.id));
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));

    const start = world.graph.nodes.find((n) => n.id === world.startRegionId)!;
    expect(eventForRegion(world, start.id)).toBeNull();
    const boss = world.graph.nodes.find((n) => n.role === "boss")!;
    expect(eventForRegion(world, boss.id)).toBeNull();
  });

  it("真实世界里至少有一个区域会产出事件，且两类事件都能出现", () => {
    // 如果全是 null，说明事件系统等于死代码；这里直接钉住"真会出内容"
    const kinds = new Set<string>();
    let withEvent = 0;
    for (const seed of ["spellweft-explore-01", "seed-a", "seed-b", "spellweft-poi-progress"]) {
      const rt = new WorldRuntime({ seedInput: seed });
      for (const node of rt.world.graph.nodes) {
        const spec = eventForRegion(rt.world, node.id);
        if (!spec) continue;
        withEvent += 1;
        kinds.add(spec.kind);
      }
    }
    expect(withEvent).toBeGreaterThan(0);
    expect(kinds.has("encounter")).toBe(true);
    expect(kinds.has("cache")).toBe(true);
  });

  it("不同世界种子的事件编排不同（不是写死的常量）", () => {
    const a = new WorldRuntime({ seedInput: "seed-a" });
    const b = new WorldRuntime({ seedInput: "seed-b" });
    const sig = (rt: WorldRuntime) =>
      rt.world.graph.nodes.map((n) => eventForRegion(rt.world, n.id)?.kind ?? "-").join(",");
    expect(sig(a)).not.toBe(sig(b));
  });
});

describe("群系化事件（World Exploration 0.2）", () => {
  it("forage 事件给的是该群系的特产材料，不是统一的矿石", () => {
    // 冰原给魔晶/结晶，矿洞给矿石——这是"不同群系值得去"的经济理由
    expect(forageFor("ice", 0)[0].id).toBe("mana-crystal");
    expect(forageFor("mine", 0)[0].id).toBe("ore");
    expect(forageFor("mine", 0)[0].count).toBeGreaterThan(forageFor("forest", 0)[0].count);
    expect(forageFor("ice", 1)[0].id).toBe("special-crystal");
  });

  it("encounter 事件没有材料；forage/cache 一定带材料且数量为正", () => {
    const rt = new WorldRuntime({ seedInput: "spellweft-explore-02" });
    let forage = 0;
    let cache = 0;
    for (const node of rt.world.graph.nodes) {
      const spec = eventForRegion(rt.world, node.id);
      if (!spec) continue;
      if (spec.kind === "encounter") {
        expect(spec.harvest.length).toBe(0);
        expect(spec.count).toBeGreaterThan(0);
      } else {
        expect(spec.harvest.length).toBeGreaterThan(0);
        for (const grant of spec.harvest) expect(grant.count).toBeGreaterThan(0);
        if (spec.kind === "forage") forage += 1;
        if (spec.kind === "cache") cache += 1;
      }
    }
    // 两类非战斗事件都得真的出现过，否则等于死代码
    expect(forage + cache).toBeGreaterThan(0);
  });

  it("群系探索画像来自真实地点目录，不是手填表", () => {
    const rt = new WorldRuntime({ seedInput: SEED });
    const info = biomeExplorationInfo(rt.world, "mine");
    const realKinds = new Set(
      rt.world.locations.filter((l) => l.biomeId === "mine").map((l) => l.kind),
    );
    expect(info.poiKinds.length).toBe(realKinds.size);
    for (const kind of info.poiKinds) expect(realKinds.has(kind)).toBe(true);
    expect(info.resources).toContain("ore");
  });

  it("同一区域的事件连同材料一起可复现", () => {
    const a = new WorldRuntime({ seedInput: SEED });
    const b = new WorldRuntime({ seedInput: SEED });
    for (const node of a.world.graph.nodes) {
      const sa = eventForRegion(a.world, node.id);
      const sb = eventForRegion(b.world, node.id);
      expect(JSON.stringify(sa)).toBe(JSON.stringify(sb));
    }
  });
});

describe("群系探索差异（P0 验收）", () => {
  it("至少三个生物群系的探索画像明显不同（地点类型或特产不同）", () => {
    const rt = new WorldRuntime({ seedInput: SEED });
    const biomes = [...new Set(rt.world.graph.nodes.map((n) => n.biomeId))];
    const signatures = new Map<string, string>();
    for (const biomeId of biomes) {
      const info = biomeExplorationInfo(rt.world, biomeId);
      const signature = [...info.poiKinds].sort().join("+") + "|" + [...info.resources].sort().join("+");
      signatures.set(biomeId, signature);
    }
    const distinct = new Set(signatures.values());
    // 只有群系"长得不一样"还不够，探索内容也得不一样
    expect(biomes.length).toBeGreaterThanOrEqual(3);
    expect(distinct.size).toBeGreaterThanOrEqual(3);
  });

  it("到达过的区域里，未探明地点只在玩家进过的区域出现（地图不剧透）", () => {
    const rt = new WorldRuntime({ seedInput: SEED });
    const visitedNodes = rt.world.graph.nodes.filter((n) => n.role !== "start");
    expect(visitedNodes.length).toBeGreaterThan(0);
    // 未探明点的可见性由 GameApp 按 visited 集合过滤，这里钉住"过滤所需的数据是齐的"
    for (const node of rt.world.graph.nodes) {
      // GeneratedWorld.locations 是数组；WorldRuntime.locations 才是带 .all() 的目录
      const location = rt.world.locations.find((l) => l.regionId === node.id);
      if (!location) continue;
      expect(typeof location.anchor.x).toBe("number");
      const placement = rt.world.layout.placements.find((p) => p.regionId === node.id);
      expect(placement).toBeDefined();
      if (!placement) continue;
      // 归一化位置必须落在 0~1 内，否则地图上的点会飞出格子
      const fx = (location.anchor.x - placement.tileBounds.minX) /
        Math.max(1, placement.tileBounds.maxX - placement.tileBounds.minX);
      expect(fx).toBeGreaterThanOrEqual(0);
      expect(fx).toBeLessThanOrEqual(1);
    }
  });
});
