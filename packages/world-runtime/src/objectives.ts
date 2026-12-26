/**
 * 冒险目标（World Exploration 0.3）。
 *
 * 设计约束：
 * 1. 目标必须绑定世界里**真实生成**的地点（RuntimeLocation），不能写死坐标，
 *    也不能凭种子另造一套"任务地点"。
 * 2. 完成状态一律从既有真相推导（LocationProgress 的 discovered / cleared / claimed），
 *    这里不保存第二份完成状态，避免"地图说完成、任务说没完成"。
 * 3. 未发现的地点只能给出"未探明"，绝不外泄坐标、名称或奖励内容。
 */
import type { GeneratedWorld } from "@spellweft/worldgen-core";
import type { LocationProgress } from "./locationProgress.ts";

/**
 * 目标系统关心的最小地点信息。
 *
 * 刻意用结构类型而不是直接依赖 RuntimeLocation：
 * worldgen 的静态地点（SpecialLocation）和运行期地点（RuntimeLocation）都能直接用，
 * 不会为了多一个地区段字段就把两个类型强行捆死。
 */
export interface ObjectiveLocation {
  /** 运行期地点用 locationId，静态地点用 id，两者取其一 */
  readonly locationId?: string;
  readonly id?: string;
  readonly kind: string;
  readonly regionId: string;
  readonly displayName?: string;
  readonly regionDepth?: number;
  readonly seed?: number;
  readonly anchorWorld?: { x: number; z: number };
  readonly anchor?: { x: number; z: number };
}

/** 统一取地点 id（两个类型命名不同，这里只在一处做兼容） */
export function locationIdOf(location: ObjectiveLocation): string {
  return location.locationId ?? location.id ?? "";
}

/** 目标类型：采集 / 调查 / 危险 / 主线 Boss */
export type ObjectiveKind = "gather" | "survey" | "danger" | "boss";

/** 目标状态：未完成 / 已完成 / 未探明（还没发现对应地点） */
export type ObjectiveState = "open" | "done" | "unknown";

export interface ObjectiveDef {
  /** 稳定 id：`obj.<locationId>`，读档后仍然指向同一个真实地点 */
  readonly id: string;
  readonly kind: ObjectiveKind;
  /** 目标标题（中文，直接给 HUD 用） */
  readonly title: string;
  /** 一句话说明怎么完成（不剧透奖励数值） */
  readonly hint: string;
  /** 绑定的真实地点；Boss 目标也指向 boss_lair 地点 */
  readonly locationId: string;
  readonly regionId: string;
  /** 是否主线目标（Boss） */
  readonly main: boolean;
}

/**
 * 地点种类 → 目标种类。
 *
 * 只把"玩家能动手做点什么"的地点变成目标：
 * 出生点、撤离点这类纯导航点不生成目标，避免任务列表被灌水。
 */
const OBJECTIVE_OF_KIND: Record<string, { kind: ObjectiveKind; title: string; hint: string } | undefined> = {
  ore_vein: { kind: "gather", title: "采集矿脉", hint: "走到矿脉旁按 G 采集" },
  arcane_ruin: { kind: "survey", title: "调查魔力遗迹", hint: "走到遗迹旁按 G 解析织式" },
  hidden_vault: { kind: "survey", title: "开启隐藏宝库", hint: "走到宝库旁按 G 开启，可选择稳妥或冒险" },
  elite_nest: { kind: "danger", title: "清剿精英巢穴", hint: "唤醒巢穴并击败全部敌人" },
  boss_lair: { kind: "boss", title: "击败最终 Boss", hint: "找到 Boss 巢穴并击败它" },
};

/** 该地点是否值得生成一个冒险目标 */
export function objectiveForLocation(location: ObjectiveLocation): ObjectiveDef | null {
  const spec = OBJECTIVE_OF_KIND[location.kind];
  if (!spec) return null;
  const locationId = locationIdOf(location);
  if (!locationId) return null;
  return {
    id: "obj." + locationId,
    kind: spec.kind,
    title: spec.title,
    hint: spec.hint,
    locationId,
    regionId: location.regionId,
    main: spec.kind === "boss",
  };
}

/**
 * 世界里的全部目标（真实地点推导，顺序稳定）。
 *
 * 排序：主线在前，然后按区域深度由浅到深（越浅越先遇到），同层按 id，
 * 保证同一世界每次得到同样的顺序。
 */
export function objectivesForWorld(world: GeneratedWorld): ObjectiveDef[] {
  const list: ObjectiveDef[] = [];
  for (const location of world.locations) {
    const objective = objectiveForLocation(location);
    if (objective) list.push(objective);
  }
  const depthOf = (regionId: string): number => {
    const node = world.graph.nodes.find((n) => n.id === regionId);
    return node ? node.depth : 0;
  };
  list.sort((a, b) => {
    if (a.main !== b.main) return a.main ? -1 : 1;
    const da = depthOf(a.regionId);
    const db = depthOf(b.regionId);
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return list;
}

/**
 * 目标当前状态。
 *
 * - 未发现的地点 → "unknown"（HUD 只显示"未探明"，不给名字/距离）
 * - 采集/调查 → 该地点领过奖或已清理即完成
 * - 危险 → 必须真的清剿完（progress.isCleared，由战斗结果写入）
 * - Boss → 只能由结算流程判定，目标系统自己不宣布胜利
 */
export function objectiveState(objective: ObjectiveDef, progress: LocationProgress): ObjectiveState {
  if (!progress.isDiscovered(objective.locationId)) return "unknown";
  if (objective.kind === "boss" || objective.kind === "danger") {
    // Boss 的"胜利"由结算流程宣布；危险目标必须真的清剿完。
    // 两者都只认 isCleared：巢穴被"唤醒"过不算完成（那是 claimReward 的事）。
    return progress.isCleared(objective.locationId) ? "done" : "open";
  }
  if (progress.isCleared(objective.locationId)) return "done";
  if (progress.claimedCount(objective.locationId) > 0) return "done";
  return "open";
}

/** 只有已发现的目标才能被追踪，避免用任务系统绕开探索 */
export function isTrackable(objective: ObjectiveDef, progress: LocationProgress): boolean {
  return progress.isDiscovered(objective.locationId);
}

/** 八向罗盘名（中文），用于 HUD 方向提示 */
const COMPASS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"] as const;

export interface Bearing {
  /** 0~360 度，0 = 正北，顺时针 */
  readonly degrees: number;
  /** 中文罗盘名 */
  readonly compass: string;
  /** 平面距离（世界单位 ≈ 米），已取整 */
  readonly distance: number;
}

/**
 * 从玩家位置指向目标的方向与距离。
 *
 * 世界坐标 x 向右、z 向下（Babylon 的俯视视角），所以：
 * dx > 0 = 东，dz > 0 = 南。这里把 z 取反换算成"上北下南"的罗盘。
 */
export function bearingTo(fromX: number, fromZ: number, toX: number, toZ: number): Bearing {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const distance = Math.round(Math.hypot(dx, dz));
  const raw = (Math.atan2(dx, -dz) * 180) / Math.PI;
  const degrees = Math.round((raw + 360) % 360);
  const index = Math.round(degrees / 45) % 8;
  return { degrees, compass: COMPASS[index], distance };
}

/**
 * 精英巢穴清剿完成后的奖励（确定性，来自地点种子）。
 *
 * 只有在"真的把敌人全打死"之后才会被调用，奖励走既有材料经济。
 */
export function nestClearHarvest(location: ObjectiveLocation): { id: "ore" | "mana-crystal" | "special-crystal"; count: number }[] {
  const depth = Math.max(0, location.regionDepth ?? 0);
  const reward: { id: "ore" | "mana-crystal" | "special-crystal"; count: number }[] = [
    { id: "ore", count: 2 + depth },
  ];
  // 深处的巢穴额外给一块结晶，作为"冒险值得"的理由（仍然走同一材料经济）
  if (depth >= 1) reward.push({ id: "special-crystal", count: 1 });
  return reward;
}

/** 秘境祭坛的两种选择 */
export type AltarChoice = "safe" | "risk";

export interface AltarOffer {
  readonly locationId: string;
  /** 稳妥：立刻拿少量资源 */
  readonly safe: { id: "ore" | "mana-crystal" | "special-crystal"; count: number }[];
  /** 冒险：先打一场，清完再拿更多 */
  readonly risk: { id: "ore" | "mana-crystal" | "special-crystal"; count: number }[];
  /** 冒险分支要引来的敌人数 */
  readonly riskEnemies: number;
}

/**
 * 祭坛/宝库的"风险 vs 收益"报价。
 *
 * 数值由地点种子决定，所以同一地点每次给同一组选项；
 * 奖励仍然是 ore / mana-crystal / special-crystal，不新增货币。
 */
export function altarOffer(location: ObjectiveLocation): AltarOffer {
  const depth = Math.max(0, location.regionDepth ?? 0);
  const seed = String(location.seed ?? 0);
  const safeCount = 1 + (hashPick(seed, 0) % 2);
  const riskCount = safeCount + 2 + depth;
  const safe: AltarOffer["safe"] = [{ id: "ore", count: safeCount }];
  const risk: AltarOffer["risk"] = [{ id: "ore", count: riskCount }];
  if (depth >= 1 || hashPick(seed, 1) % 2 === 0) {
    safe.push({ id: "mana-crystal", count: 1 });
    risk.push({ id: "mana-crystal", count: 2 });
  }
  return {
    locationId: locationIdOf(location),
    safe,
    risk,
    riskEnemies: 1 + Math.min(2, depth),
  };
}

/** 由地点种子取一个稳定的小整数（避免为了掷点再引一个随机源） */
function hashPick(seed: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
