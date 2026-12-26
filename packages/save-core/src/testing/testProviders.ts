import type { ComponentSnapshot } from "../envelope";
import type {
  ComponentValidation,
  RestoreContext,
  SnapshotContext,
  SnapshotProvider,
} from "../snapshot";

/**
 * 测试用组件 provider。
 *
 * 本轮不接入真实模块（战斗/法术/世界/成长由各自 agent 负责），
 * 但存档框架必须先证明「多模块组件化快照」这条路是通的，
 * 因此这里提供四个形状贴近真实模块的测试 provider：
 * combat / spell / world / progression。
 * 它们的实现刻意与真实模块解耦，等真实模块接入时只需替换 provider 实现。
 */

export interface TestProviderOptions<TData> {
  version?: number;
  required?: boolean;
  requires?: readonly string[];
  /** 采集钩子：用于模拟采集期间世界被推进、或采集抛错 */
  onCapture?: (context: SnapshotContext) => void;
  /** 恢复钩子：用于模拟恢复失败 */
  onRestore?: (snapshot: ComponentSnapshot<TData>, context: RestoreContext) => void;
  /** 数据自检；默认只检查是对象 */
  validate?: (data: unknown) => ComponentValidation;
  /** 组件数据版本迁移钩子，用于测试旧版本存档的组件级升级 */
  migrate?: (data: unknown, fromVersion: number, toVersion: number) => TData;
}

export interface TestProvider<TData> extends SnapshotProvider<TData> {
  /** 当前「运行时」状态（可读写，用来模拟游戏推进） */
  state: TData;
  setState(next: TData): void;
  mutate(mutator: (draft: TData) => void): void;
  /** 恢复被调用的次数，用于断言恢复路径确实执行了 */
  restoreCount: number;
  lastRestored: TData | null;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 默认自检：必须是普通对象，避免把 undefined / 函数写进存档 */
function defaultValidate(data: unknown): ComponentValidation {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, message: "组件数据必须是对象" };
  }
  return { ok: true };
}

export function createTestProvider<TData extends object>(
  id: string,
  initialState: TData,
  options: TestProviderOptions<TData> = {},
): TestProvider<TData> {
  const provider: TestProvider<TData> = {
    id,
    version: options.version ?? 1,
    required: options.required ?? true,
    requires: options.requires,
    state: deepClone(initialState),
    restoreCount: 0,
    lastRestored: null,
    setState(next: TData) {
      provider.state = deepClone(next);
    },
    mutate(mutator: (draft: TData) => void) {
      const draft = deepClone(provider.state);
      mutator(draft);
      provider.state = draft;
    },
    capture(context: SnapshotContext) {
      options.onCapture?.(context);
      // 关键：采集必须返回快照副本而不是活引用，
      // 否则写盘前的等待窗口里状态被推进，存进去的就是「未来」的数据
      return deepClone(provider.state);
    },
    restore(snapshot: ComponentSnapshot<TData>, context: RestoreContext) {
      options.onRestore?.(snapshot, context);
      provider.restoreCount += 1;
      provider.lastRestored = deepClone(snapshot.data);
      provider.state = deepClone(snapshot.data);
    },
    validate: options.validate ?? defaultValidate,
    migrate: options.migrate,
  };
  return provider;
}

export interface CombatSnapshotData {
  /** 当前冒险的玩家血量 */
  hp: number;
  enemies: Array<{ id: string; hp: number }>;
  projectiles: Array<{ id: string; element: string }>;
}

export function createCombatTestProvider(initial: Partial<CombatSnapshotData> = {}): TestProvider<CombatSnapshotData> {
  return createTestProvider<CombatSnapshotData>("combat", {
    hp: initial.hp ?? 100,
    enemies: initial.enemies ?? [],
    projectiles: initial.projectiles ?? [],
  });
}

export interface SpellSnapshotData {
  wandSlots: Array<string | null>;
  mana: number;
  castCooldown: number;
}

export function createSpellTestProvider(initial: Partial<SpellSnapshotData> = {}): TestProvider<SpellSnapshotData> {
  return createTestProvider<SpellSnapshotData>("spell", {
    wandSlots: initial.wandSlots ?? [null, null, null],
    mana: initial.mana ?? 100,
    castCooldown: initial.castCooldown ?? 0,
  });
}

export interface WorldSnapshotData {
  seed: number;
  /** 已推演到的区块坐标，字符串化以保持可比较 */
  exploredChunks: string[];
  elapsedTicks: number;
}

export function createWorldTestProvider(initial: Partial<WorldSnapshotData> = {}): TestProvider<WorldSnapshotData> {
  return createTestProvider<WorldSnapshotData>("world", {
    seed: initial.seed ?? 1,
    exploredChunks: initial.exploredChunks ?? [],
    elapsedTicks: initial.elapsedTicks ?? 0,
  });
}

export interface ProgressionSnapshotData {
  level: number;
  xp: number;
  takenUpgrades: string[];
}

export function createProgressionTestProvider(
  initial: Partial<ProgressionSnapshotData> = {},
): TestProvider<ProgressionSnapshotData> {
  // 成长数据依赖战斗结果（击杀数决定经验），因此声明依赖 combat：
  // 采集/恢复都会自动排在 combat 之后，避免读到上一 Tick 的战斗统计
  return createTestProvider<ProgressionSnapshotData>(
    "progression",
    {
      level: initial.level ?? 1,
      xp: initial.xp ?? 0,
      takenUpgrades: initial.takenUpgrades ?? [],
    },
    { requires: ["combat"] },
  );
}

/** 一次性创建四个测试 provider（顺序即注册顺序） */
export function createTestWorldProviders(options: { combat?: Partial<CombatSnapshotData> } = {}): {
  combat: TestProvider<CombatSnapshotData>;
  spell: TestProvider<SpellSnapshotData>;
  world: TestProvider<WorldSnapshotData>;
  progression: TestProvider<ProgressionSnapshotData>;
} {
  return {
    combat: createCombatTestProvider(options.combat),
    spell: createSpellTestProvider(),
    world: createWorldTestProvider(),
    progression: createProgressionTestProvider(),
  };
}
