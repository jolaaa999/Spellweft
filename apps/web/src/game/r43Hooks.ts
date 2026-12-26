import type { CombatState } from "@spellweft/combat-core";

/**
 * 外部刷怪扩展点（R43 跨模块契约）。
 *
 * 存在的理由：GameApp.ts 同一时刻只有一个写者（A），但 Boss 阶段战（C）、
 * 后续的事件模块都需要「在真实战局里生成实体」。与其各自去改 GameApp，
 * 不如留一个稳定的小接口：谁需要刷怪，谁往 spawnHooks 里注册一个钩子。
 *
 * 约束（改这里之前先读）：
 * - 本文件**不得** import 任何 Boss/玩法模块，避免循环依赖；
 *   需要 Boss 的人在自己的文件里 registerSpawnHook(...)。
 * - 数组为空时零行为变化：调用方在每帧调用 runSpawnHooks 即可。
 * - 单个钩子抛异常不得让整局崩溃；按 id 只告警一次，避免每帧刷屏。
 */
export interface SpawnHookContext {
  /** 当前战斗状态：钩子自己决定是否生成实体、生成什么 */
  readonly state: CombatState;
  /** 本局已过秒数 */
  readonly elapsed: number;
  /** 玩家当前位置所属生物群系 id；拿不到就是 null（例如世界还没加载） */
  readonly biomeId: string | null;
}

/** 外部模块（如 Boss）注册的刷怪钩子：每帧调用一次，钩子自己决定是否生成实体 */
export interface SpawnHook {
  readonly id: string;
  update(ctx: SpawnHookContext): void;
}

/** 已注册的钩子。顺序即调用顺序（先注册先跑） */
export const spawnHooks: SpawnHook[] = [];

/** 已经告警过的钩子 id：同一个钩子只 warn 一次，避免异常钩子每帧刷屏 */
const warned = new Set<string>();

/** 注册一个刷怪钩子；同 id 重复注册直接忽略（集成时容易重复 import） */
export function registerSpawnHook(hook: SpawnHook): void {
  if (spawnHooks.some((existing) => existing.id === hook.id)) return;
  spawnHooks.push(hook);
}

/** 清空注册（只给测试用，运行期没有清空需求） */
export function clearSpawnHooks(): void {
  spawnHooks.length = 0;
  warned.clear();
}

/**
 * 跑一轮钩子。空数组直接返回，保证「没接线时零行为变化」。
 * 单个钩子异常被吞掉并告警一次：一个模块的 bug 不能带走整局。
 */
export function runSpawnHooks(ctx: SpawnHookContext): void {
  if (spawnHooks.length === 0) return;
  for (const hook of spawnHooks) {
    try {
      hook.update(ctx);
    } catch (error) {
      if (warned.has(hook.id)) continue;
      warned.add(hook.id);
      console.warn(
        "[spawn-hook] 钩子 " + hook.id + " 抛异常，已跳过（后续同一钩子不再告警）",
        error,
      );
    }
  }
}
