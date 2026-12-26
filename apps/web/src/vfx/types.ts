/**
 * VFX 模块的数据契约（纯类型，零引擎依赖）。
 *
 * 设计原则：VFX 只**消费**战斗数据，绝不持有或修改战斗状态。
 * 因此这里用「结构类型」重新描述一遍需要的数据，而不是直接
import combat-core：
 * 1. 模块可以独立编译、独立演示，不依赖核心包的实现细节；
 * 2. 数据流方向被类型系统固定成单向（核心 → VFX），不存在反向写回的口子；
 * 3. 结构兼容性由 `combatCompat.ts` 在编译期做断言，核心改了字段这里会立刻报错。
 */

/** 只读三维坐标：不引入 Vector3，避免核心侧被迫依赖引擎 */
export interface VfxVec3 {
  x: number;
  y: number;
  z: number;
}

/** 实战投射物的只读表现标记。轨道和碰撞仍完全取自模拟。 */
export interface VfxWeave {
  motion?: "wave" | "helix" | "return" | "orbit" | "accelerate" | "mine" | "beam";
  bounces?: number;
  pierce?: number;
  chain?: number;
  split?: number;
  dig?: number;
  leech?: number;
  push?: number;
  field?: VfxField["kind"];
  medium?: "water" | "oil" | "venom" | "resin";
}

export interface VfxField {
  id: number;
  spellId?: string;
  kind: "burn" | "frost" | "venom" | "storm" | "gravity" | "mend";
  position: VfxVec3;
  radius: number;
  age: number;
  lifetime: number;
  element: string;
}

/**
 * 投射物状态快照（结构兼容 combat-core 的 ProjectileState）。
 * VFX 每帧只读它来对齐特效位置、速度和朝向。
 */
export interface VfxProjectileState {
  id: number;
  spellId: string;
  element: string;
  owner: "player" | "enemy";
  position: VfxVec3;
  velocity: VfxVec3;
  radius: number;
  age: number;
  alive: boolean;
  homing: boolean;
  weave?: VfxWeave;
  payload?: unknown;
  /** 定时释放后载体可继续飞行，不能靠 payload 是否存在判断释放状态。 */
  triggered?: boolean;
  lifetime?: number;
}

/**
 * 战斗事件（结构兼容 combat-core 的 CombatEvent 全量联合）。
 *
 * 刻意把全部成员都列出来而不是只挑用得到的：
 * 核心新增事件类型时，这里必须同步——否则编译期兼容断言会失败。
 * VFX 内部只对其中少数几类做表现，其余直接忽略（见 VfxManager.consumeEvent）。
 *
 * 注意 terrain-hit / terrain-explosion：这两个事件由 **Combat Core 在 `main` 主线实现**
 * （`packages/combat-core/src/types.ts` 的事件定义 + `combat.ts` 的 hit/explosion 结算，
 * 由 `packages/combat-core/tests/terrain.test.ts` 覆盖；本模块的 `feat/vfx` 基线较旧、**待同步**）。
 * VFX 侧只按该契约消费：字段照抄核心定义，不发明字段、不推导规则。
 * 其中 terrain-hit 的 `blockedByUnloaded` 表示弹丸被「未加载区块」挡下——
 * 这种情况**不得当作实体墙命中**表现（VFX 只把强度减半，见 VfxManager.consumeEvent）。
 */
export type VfxEvent =
  | { type: "cast"; projectileCount: number; manaCost: number; position: VfxVec3; element?: string | null }
  | { type: "weave-beam"; projectileId: number; element: string; from: VfxVec3; position: VfxVec3 }
  | {
      type: "projectile-hit";
      critical?: boolean;
      targetPosition?: VfxVec3;
      projectileId: number;
      enemyId: number;
      damage: number;
      position: VfxVec3;
      element: string;
      spellId: string;
      source: "direct" | "explosion" | "field" | "chain" | "surface";
      from?: VfxVec3;
    }
  | { type: "explosion"; projectileId: number; position: VfxVec3; radius: number; affected: number; element?: string }
  | {
      type: "terrain-hit";
      projectileId: number;
      position: VfxVec3;
      normalX: number;
      normalZ: number;
      owner: "player" | "enemy";
      /** 弹丸被「未加载区块」挡下（区块没加载，不是实体墙）：这时不该演成「打在墙上」 */
      blockedByUnloaded: boolean;
    }
  | {
      type: "terrain-explosion";
      projectileId: number;
      position: VfxVec3;
      radius: number;
      /** 被摧毁的地形单元数：只用来缩放碎屑量，VFX 不据此推断任何规则 */
      cellsRemoved: number;
      incomplete: boolean;
    }
  | { type: "trigger-activated"; projectileId: number; position: VfxVec3; projectileCount: number }
  | { type: "enemy-died"; enemyId: number; position: VfxVec3; xp: number; definitionId: string }
  | { type: "enemy-telegraph"; enemyId: number; position: VfxVec3; kind: string; radius: number; duration: number }
  | { type: "enemy-fired"; enemyId: number; position: VfxVec3 }
  | { type: "enemy-attack-missed"; enemyId: number; position: VfxVec3 }
  | { type: "player-hit"; sourceId: number; damage: number; sourceKind: "melee" | "projectile" }
  | { type: "xp-picked"; amount: number; position: VfxVec3 }
  | { type: "level-up"; level: number }
  | { type: "upgrade-applied"; upgradeId: string }
  | { type: "player-died" }
  | { type: "victory"; elapsed: number; kills: number; level: number };

/**
 * 上游（combat-core）**应当**提供的稳定事件身份（V-4 契约）。
 *
 * 现状：本分支基线（feat/vfx-0.3r2）的核心事件里还没有 eventId / simulationTick / sequence，
 * 所以 VfxManager 只能靠「对象引用同一性 + 内容指纹」兜底去重，并在 `getStats()` 里如实报告
 * `simulationTick === null`（＝上游未提供）。核心补上这三个字段后，去重与统计会直接采用它们，
 * **不需要再改 VFX 内部逻辑**：
 *   - eventId：同一事件在全生命周期内唯一（UUID 或 单调递增 id）；
 *   - simulationTick：产生该事件时的模拟帧号（暂停时不推进）——**只有上游能提供**。
 *     VFX 自己的帧计数叫 `renderFrame`，两者语义不同、不得互相替代（ISSUE-20261029-077）；
 *   - sequence：同一 tick 内的事件序号（多重施法同帧多次命中靠它区分）。
 *
 * 上游缺省时的保守策略：内容指纹只在「同一域」内算重复（缺 simulationTick 时＝同一渲染帧内），
 * 宁可多演一次，也不把跨帧的合法事件并成一次（详见 VfxManager.isDuplicateEvent）。
 */
export interface VfxEventIdentity {
  eventId?: string;
  simulationTick?: number;
  sequence?: number;
}

/**
 * 真实物质生成请求（VFX → World Core 的**声明式**契约）。
 *
 * 规则（本轮写死）：
 * 1. VFX 只声明，不写世界；数量与位置的最终裁量权在 World Core；
 * 2. 字段里带上来源与确定性身份（eventId / seed），World Core 才能做去重与可复现模拟；
 * 3. **不允许**把这里的 amount / 位置直接换算成 cosmetic 粒子的寿命或数量——
 *    视觉层用的粒子参数一律来自原版发射器测量值（见 noita/NoitaVfxReference.ts）。
 */
export interface MaterialEmissionRequest {
  /** 材质名（与 Noita 材质名一致，便于对照：fire / acid / acid_gas …） */
  material: string;
  /** 本次声明生成多少单位（原版 count 或爆炸格子数）；World Core 可下调 */
  amount: number;
  /** 触发时机：飞行期持续发射 / 爆炸瞬间 */
  trigger: "flight" | "explosion";
  /** 发起该请求的法术（spellId，演示法术是 vfx.demo.*） */
  spellId: string;
  /** 发起该请求的投射物 id（没有就为 null，例如纯指令爆炸） */
  sourceProjectileId: number | null;
  /** 稳定事件 id：同一条请求重复投递时可被 World Core 去重 */
  eventId: string;
  /**
   * VFX 产生该请求时的**渲染帧号**（与 `VfxStats.renderFrame` 同口径）。
   * 说明：VFX 不产生模拟 tick。旧实现把渲染帧写进 `simulationTick` 字段属于**伪造模拟步**
   * （ISSUE-20261029-077），现已拆成两列；`eventId` 的确定性也建立在这一列上。
   */
  renderFrame: number;
  /**
   * 上游透传的模拟 tick（若该请求由某个带身份的 CombatEvent 触发）；上游未提供时为 `null`。
   * 飞行期请求由 `syncProjectiles()` 产生、没有对应事件，因此恒为 `null`。
   */
  simulationTick: number | null;
  /** 生成位置（世界坐标） */
  originWorldPosition: VfxVec3;
  /** 建议发射方向（单位向量；全向请求为 null） */
  emissionDirection: VfxVec3 | null;
  /** 确定性随机种子：同一 eventId 必须得到同一结果，便于回放与调试 */
  seed: number;
  /** 原版字段出处（调试用，World Core 可忽略） */
  source: string;
}
/**
 * 火球特效的质量档位。
 *
 * 降级顺序是固定的（见 VfxBudget.ts）：先砍装饰粒子（火星 → 尾迹长度 → 火焰密度），
 * 最后永远保留「发光核心」——因为核心是玩家判断投射物位置的唯一可靠视觉锚点。
 * 降级只影响观感，不影响任何战斗数值。
 */
export type VfxTier = "full" | "lite" | "minimal";

/** 池复用统计：用来证明「不是每次施法都新建材质/系统」 */
export interface VfxPoolStats {
  /** 累计新建次数 */
  createdMeshes: number;
  createdSystems: number;
  createdMaterials: number;
  createdTextures: number;
  /** 累计复用次数 */
  reusedMeshes: number;
  reusedSystems: number;
  /** 当前存活（在池外被借出）的数量 */
  liveMeshes: number;
  liveSystems: number;
}

/** 一帧的 VFX 运行统计，供性能面板与 Playground 展示 */
/**
 * 命中序列帧（图集）统计。这里只描述结构，不 import 具体实现文件，
 * 以保持本文件「零引擎依赖」的约定。
 */
export interface VfxHitAtlasEffectStats {
  declaredFrames: number;
  playFrames: number;
  fps: number;
  blend: "additive" | "normal";
  played: number;
  active: number;
  /** 活跃槽位当前播放到第几帧（浏览器验收用来核对帧顺序） */
  activeFrames: number[];
  ready: boolean;
  failed: boolean;
}

export interface VfxHitAtlasStats {
  manifestSource: "loading" | "manifest" | "fallback" | "off";
  effects: Record<string, VfxHitAtlasEffectStats>;
  active: number;
  played: number;
  evicted: number;
  skippedNotReady: number;
  failedLoads: string[];
  lastPlayed: string | null;
  lastPlayFrames: number | null;
  /** 最近一次播放的世界坐标（命中位置核对用） */
  lastPosition: { x: number; y: number; z: number } | null;
}

export interface VfxStats {
  critical?: { outgoing:number; incoming:number; quads:number };
  resonance?: { tier:number; bursts:number; finales:number; quads:number };
  /** 不与驻留弹体额度混算。活动数为模拟中，绘制数为实际写入本帧顶点的数量。 */
  kinetics?: { active: number; drawn: number; emitted: number; bounces: number };
  /** 经过事件去重后的各类型数量。 */
  events?: Record<string, number>;
  /** 实战动态合批，单批含核心、尾流和有限生命周期碎片。 */
  weave?: { quads: number; fields: number; capacity: number; dropped: number };
  /** 仅用于兼容旧面板。实战恒为 off，不请求素材。 */
  hitAtlas: VfxHitAtlasStats;
  /** 火球 bundle 数量与档位分布 */
  bundles: number;
  fullBundles: number;
  liteBundles: number;
  minimalBundles: number;
  /** 持有**真实尾迹对象**的 bundle 数量（不是「档位允许画尾迹」；trail.mode=none 的法术不计入） */
  trails: number;
  /** 活跃爆炸类特效数量（含挖掘爆炸） */
  explosions: number;
  /** 活跃命中类特效数量（命中 / 冻结 / 传送 / 地形直击） */
  impacts: number;
  /** 各元素的活跃投射物数量：{ fire: 3, ice: 1, ... } */
  elements: Record<string, number>;
  /** 估算的装饰粒子总数（与预算比较用；**只覆盖持续发射的 bundle**） */
  particles: number;
  /**
   * 短命特效（爆炸/命中/冻结/传送/挖掘）本帧声明发射的粒子数。
   * 口径：**不计入 particleBudget / pressure**（预算只覆盖 bundle 的持续发射），
   * 由 maxExplosions / maxImpacts / maxExplosionFire / maxExplosionDebris 四条硬上限封顶。
   */
  impactParticles: number;
  /**
   * draw call 口径：`scene.getActiveMeshes().length`（当前参与渲染的网格数）。
   * Babylon 没有直接暴露 GPU draw call 计数，用活跃网格数作为**上界近似**，
   * 性能面板与预算复盘据此判断「特效网格有没有失控」。
   */
  drawCalls: number;
  /** 当前粒子预算 */
  particleBudget: number;
  /** 预算压力：particles / particleBudget，>1 说明正在降级 */
  pressure: number;
  /** 本轮因为超预算被降级的次数（累计） */
  degradations: number;
  /** bundle 复用次数（累计）：证明施法路径上没有反复 new */
  bundleReuses: number;
  /** 各法术（spellId）当前活跃数量：证明「同一元素不同法术」是分开统计的 */
  spells: Record<string, number>;
  /** 正在用 Noita 对照描述符的 bundle 数量（其余走元素通用表现） */
  descriptorBundles: number;
  /** 因为「同事件重复消费」被丢弃的次数（累计，= 引用去重 + 同 tick 指纹去重） */
  dedupedEvents: number;
  /** 其中靠「同一对象引用」判定的次数（集成层重复投递同一个事件对象） */
  dedupedByReference: number;
  /** 其中靠「同 tick 内容指纹」判定的次数（同帧同位置同类型的重复上报） */
  dedupedByTick: number;
  /**
   * VFX 自己的**渲染帧**计数：`update()` 真正推进时 +1（暂停不推进）。
   * 这是「画面推进了几帧」，**不是模拟 tick**：一帧渲染可能对应 0 帧或 N 帧模拟，
   * 掉帧、dt 夹紧、暂停都会让两者错开。集成层**不得**用它对齐 CombatEvent 的事件序号，
   * 只能拿它判断「渲染循环是否在跑」（ISSUE-20261029-077）。
   */
  renderFrame: number;
  /**
   * 上游透传的**模拟 tick**（`VfxEventIdentity.simulationTick`）：只可能来自 CombatEvent 身份，
   * VFX 自己不产生模拟 tick。上游从未提供过身份时为 `null`（＝“未提供”），
   * **绝不**回退成 `renderFrame` 或任何本地计数——否则集成层会拿渲染帧冒充模拟步。
   */
  simulationTick: number | null;
  /** 尚未被 World Core 取走的物质请求数量 */
  materialRequestsPending: number;
  /** 累计向 World Core 声明的真实物质生成请求数（当前未接入，只记录） */
  materialRequests: number;
  /** 是否处于暂停状态（暂停时 update() 不推进时间） */
  paused: boolean;
  /** VFX.update() 的耗时统计（毫秒） */
  updateAvgMs: number;
  updateP95Ms: number;
  pool: VfxPoolStats;
}

/** 传送特效的两种变体：消失 / 出现（核心没有传送事件，由集成层显式调用） */
export type VfxTeleportVariant = "vanish" | "appear";

/** 特效使用的贴图种类 */
export type VfxTextureKind =
  | "glow"
  | "spark"
  | "flame"
  | "ring"
  /** 液滴：酸液弹这种液体法术需要「圆胖 + 下坠」的形状 */
  | "droplet";
