import type { GeneratedWorld, RegionEventSpec } from "@spellweft/world-runtime";
import type { EnemyState } from "@spellweft/combat-core";
import { copyEncounters, eligibleEncounter, verifiedEncounters, type ActiveEncounter } from "./encounterBook";
import {
  eventForRegion,
  findInteractable,
  outcomeFor,
  regionAtWorld,
  type HarvestGrant,
  type HarvestId,
  type RegionAtWorld,
  type RuntimeLocation,
} from "@spellweft/world-runtime";
import type { LocationDirectory, LocationProgress } from "@spellweft/world-runtime";

/**
 * 探索账本（World Exploration 0.1 的运行时状态）。
 *
 * 职责切分：
 * - **地点发现 / 已清理 / 已领奖** → 交给既有的 LocationProgress（它已经进存档、按 locationId 去重）
 * - **本局采集到的材料、已进入的区域、已触发的事件** → 在这里，随本局存档一起存
 *
 * 为什么不把这些塞进 CombatState：战斗核心不认识世界与地点，
 * 而 RunState 是战斗的一致性权威（Tick 窗口），混入世界状态会破坏它的语义。
 */

/**
 * 探索账本快照。
 *
 * v2 增加了"当前追踪目标"和"祭坛选择结果"：
 * 完成状态一律不存（从 LocationProgress 推导），只存不可重建的东西。
 * v1 旧档仍然可读（缺的字段按空值处理），不做破坏性迁移。
 */
export interface ExplorationSnapshot {
  readonly version: 1 | 2;
  readonly harvest: Record<HarvestId, number>;
  readonly visitedRegions: string[];
  readonly events: Record<string, { kind: string; message: string }>;
  /** 当前追踪的目标 id（`obj.<locationId>`），null 表示没在追 */
  readonly tracked?: string | null;
  /** 秘库/祭坛的选择结果：一旦选过就锁死，避免刷新重选 */
  readonly choices?: Record<string, "safe" | "risk">;
  /** v2 可选扩展。旧档缺关联时只允许重试，不能用唤醒记录推断已清剿。 */
  readonly encounters?: readonly ActiveEncounter[];
}

/** 需要真实敌人遭遇的请求（由 GameApp 用 spawnEnemy 落实，不另建战斗） */
export interface EncounterRequest {
  readonly count: number;
  readonly x: number;
  readonly z: number;
  readonly reason: "nest" | "event";
  /** 触发这次遭遇的地点（巢穴清剿完成判定要用它） */
  readonly locationId?: string;
}

export interface InteractResult {
  readonly ok: boolean;
  readonly message: string;
  readonly encounters: EncounterRequest | null;
  readonly harvest: HarvestGrant[];
}

const EMPTY_HARVEST = (): Record<HarvestId, number> => ({ ore: 0, "mana-crystal": 0, "special-crystal": 0 });

function clampInt(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : 0;
  return n > 0 ? n : 0;
}

export interface TileMapper {
  /** 世界坐标 → tile 坐标（worldgen 的 placements 用的是 tile 坐标） */
  toTile(x: number, z: number): { x: number; z: number };
}

export class ExplorationLedger {
  private readonly world: GeneratedWorld;
  private readonly tileMapper: TileMapper;
  private readonly progress: LocationProgress;
  private readonly directory: LocationDirectory;
  private harvest: Record<HarvestId, number> = EMPTY_HARVEST();
  private visited: string[] = [];
  private events: Record<string, { kind: string; message: string }> = {};
  private currentRegion: RegionAtWorld | null = null;
  /** 最近一次交互结果，给 HUD 提示用；不参与存档 */
  private lastMessage = "";
  /** 当前追踪的目标 id；跨区域、跨存档都保留 */
  private tracked: string | null = null;
  /** 秘库/祭坛的选择结果（一次性，选完锁定） */
  private choices: Record<string, "safe" | "risk"> = {};
  private encounters: readonly ActiveEncounter[] = Object.freeze([]);

  constructor(
    world: GeneratedWorld,
    progress: LocationProgress,
    directory: LocationDirectory,
    tileMapper: TileMapper,
  ) {
    this.world = world;
    this.progress = progress;
    this.directory = directory;
    this.tileMapper = tileMapper;
  }

  /** 当前所在区域（HUD 区域名用） */
  get region(): RegionAtWorld | null {
    return this.currentRegion;
  }

  get message(): string {
    return this.lastMessage;
  }

  get harvestTotals(): Record<HarvestId, number> {
    return { ...this.harvest };
  }

  get visitedRegionIds(): readonly string[] {
    return this.visited;
  }

  get eventCount(): number {
    return Object.keys(this.events).length;
  }

  /**
   * 玩家位置变化时调用。
   *
   * 返回 `firstVisit = true` 表示这次踏进了一个新区域 —— 事件只在这一刻触发，
   * 之后重复进入（含区块卸载再加载）都不会再算一次，这是「不重复触发」的根。
   */
  enterRegion(x: number, z: number): { region: RegionAtWorld | null; firstVisit: boolean } {
    // 世界坐标必须换成 tile 坐标再查：placements.tileBounds 是 tile 空间
    const tile = this.tileMapper.toTile(x, z);
    const region = regionAtWorld(this.world, tile.x, tile.z);
    this.currentRegion = region;
    if (!region) return { region: null, firstVisit: false };
    if (this.visited.includes(region.regionId)) return { region, firstVisit: false };
    this.visited.push(region.regionId);
    return { region, firstVisit: true };
  }

  /**
   * 该区域的探索事件（已触发过则返回 null）。
   *
   * 事件编排是纯函数（eventForRegion），所以同一世界种子结果固定；
   * 这里只负责「每局每区域最多一次」。
   */
  /**
   * 该区域待触发的事件。
   *
   * 材料由世界层（按种子 + 群系）算好一起带下来，本层不自己造奖励，
   * 避免"事件奖励"和"地点奖励"两套口径。
   */
  pendingEvent(regionId: string): RegionEventSpec | null {
    const spec = eventForRegion(this.world, regionId);
    if (!spec) return null;
    if (this.events[spec.eventId] !== undefined) return null;
    return spec;
  }

  /** 标记事件已完成（奖励只在这里发一次） */
  completeEvent(eventId: string, kind: string, message: string): void {
    this.events[eventId] = { kind, message };
    this.lastMessage = message;
  }

  /** 探索型事件（宝箱 / 采集点）：把世界层算好的确定性材料记进本局采集账 */
  grantEventLoot(spec: RegionEventSpec): HarvestGrant[] {
    const grants = spec.harvest.map((grant) => ({ id: grant.id, count: grant.count }));
    if (grants.length > 0) this.applyHarvest(grants);
    return grants;
  }

  private applyHarvest(grants: readonly HarvestGrant[]): void {
    for (const grant of grants) this.harvest[grant.id] = clampInt(this.harvest[grant.id] + grant.count);
  }

  /** 当前可交互地点（HUD 提示用，不改状态） */
  interactableAt(x: number, z: number): RuntimeLocation | null {
    const near = findInteractable(this.progressLocations(), x, z);
    if (!near) return null;
    return near.location;
  }

  private progressLocations(): Iterable<RuntimeLocation> {
    // 交互只看地点目录，与区块是否加载无关：半径很小，命中的必然是玩家眼前那个，
    // 所以「区块卸载再加载」不会让同一个地点变成另一个可领对象。
    return this.directory.all();
  }

  /**
   * 执行一次交互。
   *
   * 领奖去重完全依赖 LocationProgress.claimReward 的返回值：
   * 已经领过的 rewardKey 会返回 false，这里就不会再加资源，
   * 所以「重新加载区块 / 读档 / 刷新网页」都不可能刷资源。
   */
  interact(x: number, z: number): InteractResult {
    const near = findInteractable(this.progressLocations(), x, z);
    if (!near) return { ok: false, message: "附近没有可调查的地点", encounters: null, harvest: [] };
    const location = near.location;
    const outcome = outcomeFor(location);

    // 秘库/祭坛一旦做过选择，就不能再走"按一下领宝库奖励"的旧通道：
    // 否则选完稳妥还能再按一次 G 多领一份，等于把一次性事件变成提款机。
    if (location.kind === "hidden_vault" && this.choices[location.locationId]) {
      return { ok: false, message: "这里已经打开过了", encounters: null, harvest: [] };
    }

    // 精英巢穴：不直接给资源，而是拉起真实敌人（走战斗系统的 spawnEnemy）
    if (outcome.encounters > 0) {
      const first = this.progress.claimReward(location.locationId, outcome.rewardKey);
      this.progress.discover(location.locationId);
      if (!first) {
        return { ok: false, message: "这里的守卫已经被惊动过了", encounters: null, harvest: [] };
      }
      this.lastMessage = outcome.message;
      return {
        ok: true,
        message: outcome.message,
        encounters: {
          count: outcome.encounters,
          x: location.anchorWorld.x,
          z: location.anchorWorld.z,
          reason: "nest",
          locationId: location.locationId,
        },
        harvest: [],
      };
    }

    const claimed = this.progress.claimReward(location.locationId, outcome.rewardKey);
    this.progress.discover(location.locationId);
    if (!claimed) {
      return { ok: false, message: "这里已经被搜刮干净了", encounters: null, harvest: [] };
    }
    this.applyHarvest(outcome.harvest);
    if (outcome.clearsLocation) this.progress.markCleared(location.locationId);
    this.lastMessage = outcome.message;
    return { ok: true, message: outcome.message, encounters: null, harvest: outcome.harvest };
  }

  /**
   * 脚下的秘库/祭坛（还没做过选择的）。
   *
   * 单独一个方法而不是塞进 interact()：祭坛需要"先问玩家选哪条路"，
   * 和"按一下就拿走"的矿脉/遗迹是两种交互。
   */
  altarAt(x: number, z: number): { location: RuntimeLocation } | null {
    const near = findInteractable(this.progressLocations(), x, z);
    if (!near) return null;
    if (near.location.kind !== "hidden_vault") return null;
    if (this.choices[near.location.locationId]) return null;
    return { location: near.location };
  }

  /** 直接把材料记进本局采集账（战斗奖励/祭坛奖励走这里，仍然只有一套材料经济） */
  grantHarvestDirect(grants: readonly HarvestGrant[]): void {
    this.applyHarvest(grants.map((grant) => ({ id: grant.id, count: grant.count })));
  }

  /** 只读副本：祭坛选择结果（调试/验收读取用，外部改不了内部状态） */
  get choicesSnapshot(): Record<string, "safe" | "risk"> {
    return { ...this.choices };
  }

  /** 当前追踪的目标 id（没有则 null） */
  get trackedId(): string | null {
    return this.tracked;
  }

  /**
   * 切换追踪目标。
   *
   * 只接受**已发现**地点的目标：未发现的东西不能靠任务系统定位，
   * 否则玩家可以用"追踪"绕过探索。传入 null 表示取消追踪。
   */
  track(objectiveId: string | null, locationId?: string): boolean {
    if (!objectiveId || !locationId) {
      this.tracked = null;
      return true;
    }
    if (!this.progress.isDiscovered(locationId)) return false;
    this.tracked = objectiveId;
    return true;
  }

  /** 已选过的祭坛分支（没选过返回 null） */
  choiceOf(locationId: string): "safe" | "risk" | null {
    return this.choices[locationId] ?? null;
  }

  /** 记下祭坛选择；已经选过则返回 false（一次性） */
  recordChoice(locationId: string, choice: "safe" | "risk"): boolean {
    if (this.choices[locationId]) return false;
    this.choices[locationId] = choice;
    return true;
  }

  /** 每帧可直接读取，结束某一组不会跳过本帧其余待检查的组。 */
  get activeEncounters(): readonly ActiveEncounter[] {
    return this.encounters;
  }

  hasEncounter(locationId: string): boolean {
    return this.encounters.some(group => group.locationId === locationId);
  }

  private get encounterContext() {
    return { directory: this.directory, progress: this.progress, choices: this.choices };
  }

  beginEncounter(locationId: string, enemyIds: readonly number[]): boolean {
    if (this.hasEncounter(locationId) || !eligibleEncounter({ locationId, enemyIds }, this.encounterContext)) return false;
    if (this.encounters.some(group => group.enemyIds.some(id => enemyIds.includes(id)))) return false;
    const group = Object.freeze({ locationId, enemyIds: Object.freeze([...enemyIds]) });
    this.encounters = Object.freeze([...this.encounters, group]);
    return true;
  }

  endEncounter(locationId: string): boolean {
    if (!this.hasEncounter(locationId)) return false;
    this.encounters = Object.freeze(this.encounters.filter(group => group.locationId !== locationId));
    return true;
  }

  /** 结算用：本局采集到的材料按既有资源 id 交回（沿用单一材料经济） */
  harvestHaul(): { itemId: string; count: number }[] {
    const haul: { itemId: string; count: number }[] = [];
    for (const id of Object.keys(this.harvest) as HarvestId[]) {
      const count = this.harvest[id];
      if (count > 0) haul.push({ itemId: "item." + id, count });
    }
    return haul;
  }

  snapshot(enemies?: readonly EnemyState[]): ExplorationSnapshot {
    return {
      version: 2,
      harvest: { ...this.harvest },
      visitedRegions: [...this.visited],
      events: structuredClone(this.events),
      tracked: this.tracked,
      choices: { ...this.choices },
      encounters: copyEncounters(this.encounters, enemies),
    };
  }

  restore(snapshot: ExplorationSnapshot | null | undefined, enemies: readonly EnemyState[] = []): void {
    this.encounters = Object.freeze([]);
    // v1 与 v2 都能读：v1 没有 tracked/choices，按"没在追踪、没选过"处理
    if (!snapshot || (snapshot.version !== 1 && snapshot.version !== 2)) return;
    this.tracked = typeof snapshot.tracked === "string" ? snapshot.tracked : null;
    this.choices = {};
    for (const [key, value] of Object.entries(snapshot.choices ?? {})) {
      if (value === "safe" || value === "risk") this.choices[key] = value;
    }
    if (snapshot.version === 2) {
      for (const group of verifiedEncounters(snapshot.encounters, enemies, this.encounterContext)) {
        this.beginEncounter(group.locationId, group.enemyIds);
      }
    }
    this.harvest = EMPTY_HARVEST();
    for (const id of Object.keys(this.harvest) as HarvestId[]) {
      this.harvest[id] = clampInt(snapshot.harvest?.[id]);
    }
    this.visited = Array.isArray(snapshot.visitedRegions) ? [...snapshot.visitedRegions] : [];
    this.events = {};
    for (const [key, value] of Object.entries(snapshot.events ?? {})) {
      if (!value || typeof value.kind !== "string") continue;
      this.events[key] = { kind: value.kind, message: String(value.message ?? "") };
    }
  }
}
