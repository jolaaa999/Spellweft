import type { BiomeId, GeneratedWorld, SpecialLocationKind, TileBounds } from "@spellweft/worldgen-core";
import { createRng, hashString } from "@spellweft/worldgen-core";
import type { RuntimeLocation } from "./locations.ts";

/**
 * 探索玩法的最小逻辑层（World Exploration 0.1）。
 *
 * 这里**只做纯计算**：区域归属、可交互判定、确定性奖励、确定性事件。
 * 真正改世界/发奖的调用方是 GameApp；账本（已发现/已领取）落在
 * world-runtime 的 LocationProgress，不在这里再存一份。
 *
 * 确定性来源只有两个：
 * 1. 世界种子派生的 `location.seed`（世界生成期就给好了）
 * 2. `hashString` 派生的稳定 key（区域事件用它，避免依赖运行时随机数）
 * 这样「同一世界种子 → 同一份奖励与事件」，刷新网页不会变。
 */

/** 玩家与地点锚点的交互半径（世界单位；玩家半径 0.55） */
export const INTERACT_RADIUS = 3.4;

/** 可交互种类：出生区、Boss 巢穴、撤离点不参与采集/调查 */
const INTERACTABLE_KINDS: readonly SpecialLocationKind[] = [
  "arcane_ruin",
  "ore_vein",
  "hidden_vault",
  "elite_nest",
];

export function isInteractableKind(kind: SpecialLocationKind): boolean {
  return INTERACTABLE_KINDS.includes(kind);
}

/** 区域归属查询结果 */
export interface RegionAtWorld {
  readonly regionId: string;
  readonly biomeId: BiomeId;
  readonly label: string;
  readonly depth: number;
  readonly dangerLevel: number;
}

function withinBounds(bounds: TileBounds, x: number, z: number): boolean {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

/**
 * 世界坐标 → 区域归属。
 *
 * 用 worldgen 已经算好的 `layout.placements`（一个宏观格只有一个区域，
 * 天然不重叠），不自己重算噪声。区块加载/逐出完全不影响这个结果，
 * 所以「区块流式加载不改变区域身份」是结构性成立的。
 */
export function regionAtWorld(world: GeneratedWorld, x: number, z: number): RegionAtWorld | null {
  const layout = world.layout;
  for (const placement of layout.placements) {
    if (!withinBounds(placement.tileBounds, x, z)) continue;
    const node = world.graph.nodes.find((n) => n.id === placement.regionId);
    return {
      regionId: placement.regionId,
      biomeId: placement.biomeId,
      label: node?.label ?? placement.regionId,
      depth: node?.depth ?? 0,
      dangerLevel: node?.dangerLevel ?? 0,
    };
  }
  return null;
}

/** 距离最近的可交互地点（不做遮挡判定：地形可达性由 world-runtime 负责） */
export interface NearbyInteractable {
  readonly location: RuntimeLocation;
  readonly distance: number;
}

export function findInteractable(
  locations: Iterable<RuntimeLocation>,
  x: number,
  z: number,
  radius: number = INTERACT_RADIUS,
): NearbyInteractable | null {
  let best: NearbyInteractable | null = null;
  for (const location of locations) {
    if (!isInteractableKind(location.kind)) continue;
    const dx = location.anchorWorld.x - x;
    const dz = location.anchorWorld.z - z;
    const distance = Math.hypot(dx, dz);
    if (distance > radius) continue;
    if (best === null || distance < best.distance) best = { location, distance };
  }
  return best;
}

/** 局内资源 id：与 progression-core 的 ResourceId 对齐，不另建货币 */
export type HarvestId = "ore" | "mana-crystal" | "special-crystal";

export interface HarvestGrant {
  readonly id: HarvestId;
  readonly count: number;
}

/** 一次交互的产出 */
export interface ExplorationOutcome {
  /** 领奖去重键：同一地点 + 同一键只能领一次（LocationProgress 负责落地） */
  readonly rewardKey: string;
  readonly harvest: HarvestGrant[];
  /** 是否把该地点标记为已完成（矿脉采空、遗迹考古完成） */
  readonly clearsLocation: boolean;
  /** 是否会拉起真实敌人遭遇（复用战斗系统，不另建战斗） */
  readonly encounters: number;
  /** 面向玩家的结果文案 */
  readonly message: string;
}

function rngFrom(location: RuntimeLocation) {
  return createRng(location.seed >>> 0);
}

/**
 * 地点交互产出。**幂等**：同样的地点永远算出同样的结果，
 * 重复领取由调用方用 rewardKey 拦截（LocationProgress.claimReward）。
 */
export function outcomeFor(location: RuntimeLocation): ExplorationOutcome {
  const rng = rngFrom(location);
  switch (location.kind) {
    case "ore_vein": {
      // 矿脉：区域越深给得越多；不产出特殊结晶（那是 Boss/深层专属）
      const base = 2 + Math.floor(rng.next() * 2);
      const bonus = Math.max(0, location.regionDepth) * 1;
      return {
        rewardKey: "harvest.ore",
        harvest: [{ id: "ore", count: base + bonus }],
        clearsLocation: true,
        encounters: 0,
        message: "采出 " + String(base + bonus) + " 份矿石",
      };
    }
    case "arcane_ruin": {
      // 魔力遗迹：一次性调查奖励，更深更值钱
      const crystals = 1 + Math.floor(location.regionDepth / 2);
      const odds = rng.next();
      const harvest: HarvestGrant[] = [{ id: "mana-crystal", count: crystals }];
      if (odds > 0.6) harvest.push({ id: "special-crystal", count: 1 });
      return {
        rewardKey: "ruin.survey",
        harvest,
        clearsLocation: true,
        encounters: 0,
        message: "解析遗迹织式，获得 " + String(crystals) + " 枚魔晶",
      };
    }
    case "hidden_vault": {
      // 隐藏宝库：矿 + 魔晶，不给特殊结晶
      return {
        rewardKey: "vault.open",
        harvest: [
          { id: "ore", count: 1 + Math.floor(rng.next() * 2) },
          { id: "mana-crystal", count: 1 },
        ],
        clearsLocation: true,
        encounters: 0,
        message: "打开隐秘宝库",
      };
    }
    case "elite_nest": {
      // 精英巢穴：交互 = 唤醒守卫，奖励由战斗掉落承担
      const count = 2 + (location.regionDepth > 0 ? 1 : 0);
      return {
        rewardKey: "nest.wake",
        harvest: [],
        clearsLocation: false,
        encounters: count,
        message: "巢穴守卫被惊动了",
      };
    }
    default:
      return {
        rewardKey: "noop",
        harvest: [],
        clearsLocation: false,
        encounters: 0,
        message: "",
      };
  }
}

/** 探索事件：首版两类 —— 遭遇战、隐藏宝箱 */
export type ExplorationEventKind = "encounter" | "cache" | "forage";

export interface RegionEventSpec {
  /** 稳定 id：同一世界种子 + 同一区域永远一致 */
  readonly eventId: string;
  readonly kind: ExplorationEventKind;
  readonly count: number;
  readonly message: string;
  /**
   * 事件直接给的材料（forage/cache 用）。
   *
   * 走的是既有材料经济（item.ore / item.mana-crystal / item.special-crystal），
   * 不引入新资源，也不绕过结算保留率。
   */
  readonly harvest: readonly HarvestGrant[];
}

/**
 * 生物群系 → 该群系「特产」材料。
 *
 * 这是"不同群系值得去"的经济理由：矿洞出矿石、冰原出魔晶、
 * 遗迹群出魔晶、蘑菇林两类都给一点。
 */
const BIOME_FORAGE: Record<string, readonly HarvestGrant[]> = {
  forest: [
    { id: "ore", count: 2 },
    { id: "ore", count: 1 },
  ],
  mine: [
    { id: "ore", count: 3 },
    { id: "ore", count: 2 },
  ],
  ruins: [
    { id: "mana-crystal", count: 1 },
    { id: "mana-crystal", count: 2 },
  ],
  fungal: [
    { id: "mana-crystal", count: 1 },
    { id: "ore", count: 2 },
  ],
  ice: [
    { id: "mana-crystal", count: 2 },
    { id: "special-crystal", count: 1 },
  ],
  abyss: [
    { id: "ore", count: 2 },
    { id: "mana-crystal", count: 1 },
  ],
};

/** 群系特产材料（按 tier 取不同档位；tier 0/1 由调用方的确定性掷点决定） */
export function forageFor(biomeId: string, tier: number): readonly HarvestGrant[] {
  const table = BIOME_FORAGE[biomeId] ?? BIOME_FORAGE.forest;
  return [table[Math.max(0, Math.min(table.length - 1, tier))]];
}

/**
 * 生物群系探索画像（给地图/图例用）。
 *
 * 全部由「这个世界真实生成了什么」反推，不是另写一份手填表：
 * poiKinds 来自真实地点目录，resources 来自群系特产表。
 */
export interface BiomeExplorationInfo {
  readonly biomeId: string;
  readonly poiKinds: readonly SpecialLocationKind[];
  readonly resources: readonly HarvestId[];
}

export function biomeExplorationInfo(
  world: GeneratedWorld,
  biomeId: string,
): BiomeExplorationInfo {
  const kinds = new Set<SpecialLocationKind>();
  for (const location of world.locations) {
    if (location.biomeId === biomeId) kinds.add(location.kind);
  }
  const table = BIOME_FORAGE[biomeId] ?? [];
  const resources: HarvestId[] = [];
  for (const grant of table) {
    if (!resources.includes(grant.id)) resources.push(grant.id);
  }
  return {
    biomeId,
    poiKinds: [...kinds].sort(),
    resources,
  };
}

/**
 * 区域事件编排。
 *
 * 触发条件写成纯函数，调用方只要保证「每个 eventId 只触发一次」即可：
 * 同种子可复现、离开区块再回来不重复、暂停时计时不推进（调用方按 tick 驱动）。
 */
export function eventForRegion(world: GeneratedWorld, regionId: string): RegionEventSpec | null {
  const node = world.graph.nodes.find((n) => n.id === regionId);
  if (!node) return null;
  if (node.role === "start" || node.role === "boss") return null;
  const roll = createRng(hashString(world.seedInput + ":" + regionId));
  // 深层区域更容易出事件；出生区永远安静
  const chance = Math.min(0.85, 0.35 + node.depth * 0.12);
  if (roll.next() > chance) return null;

  // 事件类型由群系决定倾向：野怪多的群系更容易打，采集型群系更容易捡。
  // 掷点顺序固定（kind → tier），所以同一区域永远同一结果。
  const kindRoll = roll.next();
  const kind: ExplorationEventKind =
    kindRoll < 0.45 ? "encounter" : kindRoll < 0.8 ? "forage" : "cache";
  const tier = roll.next() < 0.65 ? 0 : 1;

  if (kind === "encounter") {
    return {
      eventId: "evt." + regionId + "." + kind,
      kind,
      count: 2 + Math.min(2, node.depth),
      message: "区域守卫出现",
      harvest: [],
    };
  }
  if (kind === "forage") {
    const harvest = forageFor(node.biomeId, tier);
    const label = harvest
      .map((grant) => (grant.id === "ore" ? "矿石" : grant.id === "mana-crystal" ? "魔晶" : "结晶") + " " + grant.count)
      .join(" + ");
    return {
      eventId: "evt." + regionId + "." + kind,
      kind,
      count: 1,
      message: "采集点：" + label,
      harvest,
    };
  }
  return {
    eventId: "evt." + regionId + "." + kind,
    kind,
    count: 1 + Math.floor(roll.next() * 2),
    message: "发现埋藏的宝箱",
    harvest: forageFor(node.biomeId, 0),
  };
}
