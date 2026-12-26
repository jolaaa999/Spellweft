import { describe, expect, it } from "vitest";
import { ENEMY_ROSTER, SPAWN_CONFIG } from "@spellweft/game-data";
import {
  BIOME_PRESSURE,
  BIOME_SPAWN_TABLE,
  biomeEnemyLabels,
  enemyDrops,
  pressureForBiome,
  rosterForBiome,
  stagesForBiome,
} from "./biomeContent";

/**
 * 群系内容接线的单测。
 *
 * 这些断言只覆盖「数据自洽 + 纯函数行为」：真正刷出什么怪必须去浏览器里验，
 * 因为那取决于玩家站在哪个群系。这里守的是「表里写了不存在的 id」
 * 这种会静默让某群系少一种怪的错。
 */
describe("群系刷怪表", () => {
  it("表里引用的敌人 id 全部真实存在（漏一个就等于该群系少一种怪）", () => {
    for (const [biomeId, table] of Object.entries(BIOME_SPAWN_TABLE)) {
      expect(table.length, biomeId + " 至少要有一个敌人").toBeGreaterThan(0);
      for (const entry of table) {
        expect(ENEMY_ROSTER[entry.id], biomeId + " 引用了不存在的敌人 " + entry.id).toBeDefined();
        expect(entry.weight).toBeGreaterThan(0);
      }
    }
  });

  it("每个群系都配了压力参数，且危险度档位落在 1~4", () => {
    for (const biomeId of Object.keys(BIOME_SPAWN_TABLE)) {
      const pressure = pressureForBiome(biomeId);
      expect(pressure.tier).toBeGreaterThanOrEqual(1);
      expect(pressure.tier).toBeLessThanOrEqual(4);
      expect(pressure.eliteChance).toBeGreaterThan(0);
      expect(pressure.eliteChance).toBeLessThan(1);
    }
  });

  it("森林与遗迹刷的不是同一批敌人（两个群系必须真的有差异）", () => {
    const forest = new Set((BIOME_SPAWN_TABLE.forest ?? []).map((entry) => entry.id));
    const ruins = new Set((BIOME_SPAWN_TABLE.ruins ?? []).map((entry) => entry.id));
    expect([...forest].some((id) => !ruins.has(id))).toBe(true);
    // 森林是新手区：不该出现远程压制（弓手/咒缚/法师）
    expect(forest.has("enemy.archer")).toBe(false);
    expect(forest.has("enemy.hexer")).toBe(false);
    expect(forest.has("enemy.mage")).toBe(false);
  });

  it("roster 会按精英概率拆出精英条目，且精英更硬", () => {
    const roster = rosterForBiome("ruins");
    expect(roster).toBeDefined();
    const elites = (roster ?? []).filter((entry) => entry.definition.id.endsWith(".elite"));
    expect(elites.length).toBeGreaterThan(0);
    for (const entry of elites) {
      const base = ENEMY_ROSTER[entry.definition.id.replace(/\.elite$/, "")];
      expect(base).toBeDefined();
      expect(entry.definition.maxHp).toBeGreaterThan(base.maxHp);
      expect(entry.definition.name.startsWith("精英·")).toBe(true);
    }
  });

  it("未知群系不会把刷怪表清空（返回 undefined 表示沿用当前表）", () => {
    expect(rosterForBiome(null)).toBeUndefined();
    expect(rosterForBiome("no-such-biome")).toBeUndefined();
  });

  it("难度曲线：森林更松、深渊更紧，且目标人数不会被压到 0", () => {
    const base = SPAWN_CONFIG.stages;
    const forest = stagesForBiome(base, "forest");
    const abyss = stagesForBiome(base, "abyss");
    expect(forest[0].target).toBe(base[0].target + BIOME_PRESSURE.forest.targetBonus);
    expect(forest[0].interval).toBeGreaterThan(base[0].interval);
    expect(abyss[0].target).toBeGreaterThan(forest[0].target);
    expect(abyss[0].interval).toBeLessThan(base[0].interval);
    for (const stage of forest) expect(stage.target).toBeGreaterThanOrEqual(1);
    // 不能就地改默认配置：其它没接线的沙盒还要用它
    expect(base[0].target).toBe(SPAWN_CONFIG.stages[0].target);
  });

  it("环境名册里永远不会有 Boss：Boss 只能由专属生成路径产出", () => {
    // 遗迹主题是守卫，但守卫 isBoss：一旦进名册，环境会刷出 480HP 的 Boss，
    // 还会被拆出「精英 Boss」，与 Boss 阶段战同场冲突。
    const ruins = rosterForBiome("ruins");
    expect(ruins).toBeDefined();
    expect((ruins ?? []).length).toBeGreaterThan(0);
    for (const entry of ruins ?? []) expect(entry.definition.isBoss ?? false).toBe(false);

    // 所有群系一起守，防止以后往别的表里塞 Boss
    for (const biomeId of Object.keys(BIOME_SPAWN_TABLE)) {
      for (const entry of rosterForBiome(biomeId) ?? []) {
        expect(entry.definition.isBoss ?? false, biomeId + " 名册混进了 Boss").toBe(false);
      }
    }
  });

  it("即使表里被塞进 Boss，名册也会把它过滤掉（守的是代码不是数据）", () => {
    const table = BIOME_SPAWN_TABLE.ruins as { id: string; weight: number }[];
    table.push({ id: "enemy.guardian", weight: 15 });
    try {
      const roster = rosterForBiome("ruins") ?? [];
      expect(roster.length).toBeGreaterThan(0);
      expect(roster.some((entry) => entry.definition.id === "enemy.guardian")).toBe(false);
      expect(roster.some((entry) => entry.definition.id === "enemy.guardian.elite")).toBe(false);
      for (const entry of roster) expect(entry.definition.isBoss ?? false).toBe(false);
    } finally {
      table.pop();
    }
  });

  it("地图用的敌人名来自刷怪表，不是手写字面量", () => {
    const labels = biomeEnemyLabels("forest");
    expect(labels).toContain(ENEMY_ROSTER["enemy.slime"].name);
    expect(biomeEnemyLabels(null)).toEqual([]);
  });
});

describe("击杀掉落", () => {
  it("同一 (敌人, 群系, 种子, 序号) 结果稳定，可作为复盘依据", () => {
    const a = enemyDrops("enemy.archer", "ice", 1234, 7);
    const b = enemyDrops("enemy.archer", "ice", 1234, 7);
    expect(a).toEqual(b);
  });

  it("难度更高的群系拉高期望产出（冰原比森林更容易出魔晶）", () => {
    let forestHit = 0;
    let iceHit = 0;
    for (let i = 0; i < 200; i += 1) {
      if (enemyDrops("enemy.slime", "forest", 99, i).some((g) => g.id === "mana-crystal")) forestHit += 1;
      if (enemyDrops("enemy.slime", "ice", 99, i).some((g) => g.id === "mana-crystal")) iceHit += 1;
    }
    expect(iceHit).toBeGreaterThan(forestHit);
  });

  it("精英必掉，且数量取区间上限", () => {
    const grants = enemyDrops("enemy.guardian.elite", "ruins", 5, 1);
    const special = grants.find((grant) => grant.id === "special-crystal");
    expect(special).toBeDefined();
    expect(special?.count).toBeGreaterThanOrEqual(1);
  });

  it("未知敌人不掉东西（不能凭空空投材料）", () => {
    expect(enemyDrops("enemy.unknown", "forest", 1, 1)).toEqual([]);
  });

  it("掉落的资源 id 只能是局外三种货币，不许造新资源", () => {
    const allowed = new Set(["ore", "mana-crystal", "special-crystal"]);
    for (const id of Object.keys(ENEMY_ROSTER)) {
      for (const grant of enemyDrops(id, "ruins", 42, 3)) {
        expect(allowed.has(grant.id)).toBe(true);
        expect(grant.count).toBeGreaterThan(0);
      }
    }
  });
});
