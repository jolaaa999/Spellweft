/**
 * World → 表现层的桥（Integration-World-0.1）。
 *
 * 数据流（单向，不许反向）：
 *   World（WorldGrid 逐格事件）
 *     → world-runtime/feedback.ts（聚合成「破坏簇」，纯函数、可单测）
 *     → 本文件（换算材质色、调用 VFX）
 *     → SpellVfxProcedural.terrainDebris（只画，不判断该不该破坏）
 *
 * 为什么需要它：world-core 的逐格事件没人消费过，
 * 队列涨到上限后开始静默丢弃（世界数据不受影响，但「刚炸开的墙没有尘土」会成为常态）；
 * 同时表现层也不能逐格播粒子，否则一次爆炸几十格会叠成一团糊。
 *
 * 红线：这里**只读**世界、只调 VFX；任何时候都不允许通过它写地形。
 */
import type { CombatState } from "@spellweft/combat-core";
import { drainTerrainFeedback, type TerrainFeedback, type TerrainFeedbackOptions, type WorldRuntime } from "@spellweft/world-runtime";
import type { SpellVfxProcedural } from "./vfx/spellVfxProcedural";
import type { Rgba } from "./vfx/particlePool";

/** 空反馈：没有修改时复用同一个对象，避免每帧产生垃圾 */
const EMPTY_FEEDBACK: TerrainFeedback = { removedCells: 0, damagedCells: 0, clusters: [], droppedEvents: 0 };

/**
 * 十六进制颜色 → 粒子颜色。
 * 只支持 #rgb / #rrggbb；解析失败给中性灰而不是抛错——
 * 美术配色表出错不该让整局游戏崩掉，画成灰色至少还能玩。
 */
export function colorFromHex(hex: string, alpha = 1): Rgba {
  const text = hex.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (!match) return { r: 0.42, g: 0.45, b: 0.5, a: alpha };
  const digits = match[1];
  const expanded = digits.length === 3 ? digits.split("").map((char) => char + char).join("") : digits;
  const value = Number.parseInt(expanded, 16);
  return {
    r: ((value >> 16) & 0xff) / 255,
    g: ((value >> 8) & 0xff) / 255,
    b: (value & 0xff) / 255,
    a: alpha,
  };
}

export interface WorldBridgeStats {
  /** 上一次 pump 的汇总 */
  readonly last: { readonly removedCells: number; readonly damagedCells: number; readonly clusters: number };
  /** 本局累计 */
  readonly removedCells: number;
  readonly damagedCells: number;
  /** 实际交给 VFX 的采样点数（= 播了几次碎石/扬尘） */
  readonly debrisPoints: number;
  /** 世界事件队列累计丢弃条数（> 0 说明有帧没 pump） */
  readonly droppedEvents: number;
}

/**
 * 每帧把「世界刚刚改了什么」翻译成表现层调用。
 *
 * 生命周期要求：**每帧必须 pump 一次**，包括暂停/升级界面期间
 * （暂停时不会有新的修改，但上一帧产生的事件必须被取走，
 * 否则下一局开局会补播一段「上一局炸墙」的尘土）。
 */
export class WorldBridge {
  private runtime: WorldRuntime;
  private readonly options: TerrainFeedbackOptions;
  private vfx: SpellVfxProcedural | null = null;
  private feedback: TerrainFeedback = EMPTY_FEEDBACK;
  private removedTotal = 0;
  private damagedTotal = 0;
  private debrisTotal = 0;

  constructor(runtime: WorldRuntime, options: TerrainFeedbackOptions = {}) {
    this.runtime = runtime;
    // 一帧最多 6 簇 × 每簇 6 点：够看出「这一发炸塌了一片」，又不会把粒子预算吃光
    this.options = { maxClusters: 6, maxPointsPerCluster: 6, ...options };
  }

  /** 接上特效层。传 null 表示暂无特效（美术资源没加载好时游戏仍然要能跑）。 */
  attach(vfx: SpellVfxProcedural | null): void {
    this.vfx = vfx;
  }

  /**
   * 换绑世界。
   *
   * 为什么必须显式换绑：重开一局会新建 WorldRuntime（旧网格整体丢掉），
   * 如果桥还指着旧 grid，新世界的逐格事件永远没人 drain——
   * 表现上就是「重开之后炸墙再也没有尘土」，而且事件队列会在后台悄悄堆满。
   */
  rebind(runtime: WorldRuntime): void {
    this.runtime = runtime;
    this.feedback = EMPTY_FEEDBACK;
    this.removedTotal = 0;
    this.damagedTotal = 0;
    this.debrisTotal = 0;
  }

  /**
   * 取走本帧的世界修改事件并播放反馈。返回本次汇总（调试/验收用）。
   *
   * 即使 phase 不是 playing 也要 drain：暂停只是「不再产生新修改」，
   * 已经排进队列的事件仍然需要被消费掉。
   */
  pump(state: CombatState): TerrainFeedback {
    const feedback = drainTerrainFeedback(this.runtime.grid, this.runtime.materials, this.runtime.gridOffset, this.options);
    this.feedback = feedback;
    if (feedback.removedCells > 0) this.removedTotal += feedback.removedCells;
    if (feedback.damagedCells > 0) this.damagedTotal += feedback.damagedCells;

    const vfx = this.vfx;
    if (vfx && feedback.clusters.length > 0 && state.run.phase === "playing") {
      for (const cluster of feedback.clusters) {
        this.debrisTotal += vfx.terrainDebris(
          {
            points: cluster.points,
            removed: cluster.removed,
            damaged: cluster.damaged,
            tint: colorFromHex(cluster.color),
          },
          state,
        );
      }
    }
    return feedback;
  }

  get last(): TerrainFeedback {
    return this.feedback;
  }

  get stats(): WorldBridgeStats {
    return {
      last: {
        removedCells: this.feedback.removedCells,
        damagedCells: this.feedback.damagedCells,
        clusters: this.feedback.clusters.length,
      },
      removedCells: this.removedTotal,
      damagedCells: this.damagedTotal,
      debrisPoints: this.debrisTotal,
      droppedEvents: this.feedback.droppedEvents,
    };
  }
}
