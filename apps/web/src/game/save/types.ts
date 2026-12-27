import type { CharacterProgressState } from "@spellweft/progression-core";
import type { FamiliarId } from "../../hub/data/familiars";
/**
 * 存档集成的共享类型与组件契约。
 *
 * 分层原则：
 * - save-core 不认识任何游戏模块，只认 SnapshotProvider / ChunkedSnapshotProvider；
 * - 本目录是唯一的「翻译层」：把 combat / spell / world / location 的权威状态翻译成快照；
 * - providers 里禁止 import type { ExplorationLedger, ExplorationSnapshot } from "../explorationRuntime.ts";
import Babylon / Vue，这样恢复链路可以在 Node 里跑单元测试。
 */
import type { WandRun } from "../../hub/data/wandCollection.ts";
import type { CombatState, ControlMode, WandInstance, WeaponContext } from "@spellweft/combat-core";
import type { ExplorationLedger, ExplorationSnapshot } from "../explorationRuntime.ts";
import type { LocationProgress, WorldRuntime } from "@spellweft/world-runtime";
import type { MaterialId } from "@spellweft/world-core";
import type { SessionChunkStore } from "./chunkStore.ts";
import type { ChunkManifestEntry } from "./providers/worldGen.ts";

/**
 * 组件 id。
 * 命名必须符合 Save Core 的 provider id 规则（小写 + 点号分段），
 * 同时这些字符串会直接成为 envelope.components 的键，改动等于换存档格式。
 */
export const COMPONENT = {
  /** 冒险元数据：Tick、种子、等级、经验、背包、已选升级 */
  run: "run.state",
  /** 世界生成元信息：种子、生成器版本、布局、物质表、区块清单 */
  worldGen: "world.gen",
  /** 世界区块分片（走 ChunkedWorldBridge，不是普通的组件快照） */
  worldChunks: "world.chunks",
  /**
   * 微单元平面（World Micro 0.2）：只在玩家破坏过、需要格内局部坑洞的区块里存在。
   * 为什么单独一个组件而不是塞进 world.chunks：微块是「稀疏 + 后出现」的数据，
   * 绝大多数区块一辈子没有微块；塞进分片会让每个区块都多带一份空平面。
   * 它是 optional 的：旧档没有这一段，恢复出来就是「没破坏过」的完整世界。
   */
  worldMicro: "world.micro",
  /** 战斗实体与模拟状态 */
  combat: "combat.entities",
  /** 法杖运行时（牌堆/游标/洗牌次数/使用次数） */
  spell: "spell.wand",
  /** 特殊地点的发现/清理/奖励去重账本 */
  locations: "location.progress",
  /** 探索账本：区域足迹、已触发事件、本局采集到的材料 */
  exploration: "world.exploration",
} as const;

export type ComponentId = (typeof COMPONENT)[keyof typeof COMPONENT];

/**
 * 恢复过程中各 provider 之间交接的中间产物。
 *
 * 为什么需要它：真实恢复不是「每个 provider 自己把数据塞回原对象」，
 * 而是要**新建**世界（必须换种子生成）、**新建**战斗状态（依赖新世界的地形服务）。
 * 谁先建、建好放哪，必须有一个明确的交接点，否则 provider 之间会互相猜对方建了没有。
 * 任何一步失败时，整个 scratch 直接丢弃，运行时不会出现「半个新世界」。
 */
export interface RestoreScratch {
  kit?: AdventureKit;
  wandRun?: WandRun;
  world?: WorldRuntime;
  /** 存档里的法杖定义 + 构筑 + 运行时状态，交给 combat provider 建状态用 */
  weapon?: WeaponContext;
  /**
   * 存档里背包中的其它法杖（Wand & Spell 0.3）。
   * 与 weapon 分开暂存：weapon 是「装备中的那把」，这里补上其余实例，
   * combat provider 建状态时一起塞回 state.wandStash。
   */
  wandStash?: WandInstance[];
  combat?: CombatState;
  locationProgress?: LocationProgress;
  /** 探索账本快照：等新世界与地点目录就绪后再灌进新账本 */
  exploration?: ExplorationSnapshot;
  /** 区块 → 存档记录的原始校验和（"x,z" → checksum），pristine 重建后要核对 */
  baselines: Map<string, number>;
  /** 存档物质 id → 当前物质 id 的重映射（物质表顺序变化时用） */
  materialRemap?: Map<MaterialId, MaterialId>;
  /** 存档里的世界种子与生成器签名，用于最终一致性核对 */
  seedInput?: string;
  generatorSignature?: string;
  /** 存档记录的地形摘要，恢复完成后与重算值比对 */
  terrainDigest?: string;
  /** 只在本次恢复期间保留，供分片和原始区块清单逐坐标核对。 */
  terrainChunks?: readonly ChunkManifestEntry[];
  /** 恢复过程产生的告警（不阻断，但必须让玩家/开发者看到） */
  notes: string[];
}

export function emptyScratch(): RestoreScratch {
  return { baselines: new Map(), notes: [] };
}

/**
 * 采集/恢复共同访问的运行时现场。
 *
 * 由 GameApp 持有：采集时读 target.world / target.combat（当前正在玩的那一份），
 * 恢复时把新建的对象写进 target.scratch，成功后才由 GameApp 一次性接管。
 */
export interface SaveTarget {
  readKit?: () => AdventureKit;
  /** 大厅查验通过的档案归属和可选的旧槽。无大厅的离线模拟仍可独立保存。 */
  profileKey?: string;
  legacySlot?: string;
  /** 同地图的多局共用存档槽，收藏必须另存真实结算 runId。 */
  wandRun?: WandRun;
  runId: string;
  world: WorldRuntime;
  combat: CombatState;
  locationProgress: LocationProgress;
  /** 探索账本（区域足迹 / 事件 / 本局采集）；未创建时允许缺省，provider 会写空账 */
  explore?: ExplorationLedger | null;
  /** 攻击模式（localStorage 之外也必须进档，否则恢复后手感会变） */
  controlMode: ControlMode;
  /** 当前法杖变体下标（HUD 标签与换杖循环的起点） */
  wandVariantIndex: number;
  /** 调试预设下标；null 表示不是预设构筑 */
  presetIndex: number | null;
  /**
   * 会话区块存储：逐出时把区块载荷写进 IndexedDB，恢复时直接喂回。
   *
   * 为什么放在 target 上：世界 provider 在「恢复」分支里要新建 WorldRuntime，
   * 新的世界同样要能逐出——所以存储端口必须跟着现场一起交到它手里，
   * 而不是让 provider 去全局找一个单例（那会让单测和第二次读档互相污染）。
   */
  chunkStore?: SessionChunkStore;
  /**
   * 按 runId 取会话区块存储。
   *
   * 恢复时必须用它而不是 chunkStore：恢复面对的是**存档里那一局**的 runId，
   * 玩家可能正要打开另一张地图的档；直接用「当前这局」的 store 会把数据写错槽位。
   */
  resolveChunkStore?: (runId: string) => SessionChunkStore;
  scratch: RestoreScratch;
}

/**
 * runId 规则：与 Save Core 的 RUN_ID_PATTERN 对齐（不含 #、不含空格的稳定字符串）。
 * 用世界种子派生而不是随机/时间戳：同一张地图永远对应同一个 runId，
 * 「重新打开游戏继续这一局的冒险」才有稳定指向，而不是每开一局多一条孤立存档。
 */
export function runIdFor(seedInput: string, profileKey?: string, legacySlot?: string): string {
  const base = "run." + seedInput.replace(/[^A-Za-z0-9._:-]/g, "-");
  if (!profileKey || (legacySlot === base && isLegacyAdventureSlot(base))) return base;
  return base + ":owner:" + profileKey;
}

export function isLegacyAdventureSlot(id: string): boolean {
  return /^run\.spellweft-\d+$/.test(id);
}

export function belongsToProfile(id: string, profileKey?: string, legacySlot?: string): boolean {
  if (!profileKey) return true;
  if (isLegacyAdventureSlot(id)) return id === legacySlot;
  const boundary = id.indexOf(":owner:");
  return boundary > 0 && isLegacyAdventureSlot(id.slice(0, boundary)) && id.slice(boundary + 7) === profileKey;
}

/** 随当局存档冻结，读档不从大厅重新扣除或叠加。 */
export interface AdventureKit {
  /** 本局接受的开局身份。冷却与计数由单独的运行记录保存。 */
  relic?: import("../relics/catalog").EquippedRelic;
  sightings?: import("../encounterNotes").EncounterNotes;
  /** 出发当时的人物与有序点亮记录，旧档仅含织火者。 */
  character?: CharacterProgressState;
  potions: number;
  familiar?: { id: FamiliarId; level: number };
  mods: NonNullable<CombatState["playerMods"]>;
}
