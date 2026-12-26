/**
 * 主线 combat-core ↔ VFX 事件适配层。
 *
 * 为什么不是编译期断言：VFX 0.6 在自己的分支上长出来，它的事件契约和主线
 * `CombatState` 的事件集并不一致——
 *   · 主线多出 element-reaction / enemy-aoe / player-dash（表现仍走主线原有程序化反馈）
 *   · VFX 侧还有 player-hit / xp-picked / level-up 等 UI 类事件（主线不发）
 * 早先的 `AssertAssignable<CombatEvent, VfxEvent>` 在这里必然失败，所以换成**显式白名单映射**：
 * 只把参与光流与粒子模拟的事件传给 VfxManager，其他事件由对应的表现层消费。
 *
 * 约束：这一层只做**类型与事件形态**的翻译，不改任何游戏数值与规则。
 */
import type { CombatEvent, ProjectileState } from "@spellweft/combat-core";
import type { VfxEvent, VfxProjectileState } from "./types";

/** 断言 T 可赋值给 U：不满足时整个文件报错（仍保留弹丸状态的一致性校验） */
type AssertAssignable<T extends U, U> = T;

/** ProjectileState 必须能直接喂给 VfxManager.syncProjectiles */
export type ProjectileStateIsVfxProjectileState = AssertAssignable<ProjectileState, VfxProjectileState>;

/**
 * 需要交给 VFX 的表现事件。
 * 新增事件时必须同时确认 VfxManager 里确有对应分支，避免"透传了但没人消费"。
 */
const VFX_EVENT_TYPES = new Set<string>([
  "cast",
  "weave-beam",
  "projectile-hit",
  "explosion",
  "terrain-hit",
  "terrain-explosion",
  "trigger-activated",
  "enemy-died",
  "enemy-telegraph",
  "enemy-fired",
  "enemy-attack-missed",
]);

/** 单条事件映射；不需要 VFX 的事件返回 null（例如元素反应，保持主线程序化反馈） */
export function toVfxEvent(event: CombatEvent): VfxEvent | null {
  if (!VFX_EVENT_TYPES.has(event.type)) return null;
  // 这几类由实战动态笔触接管。保留事件引用，以便命中去重与连锁起点、施法元素透传。
  if (event.type === "projectile-hit" || event.type === "cast" || event.type === "explosion" ||
      event.type === "trigger-activated" || event.type === "weave-beam") return event;
  // 白名单里的分支在 VfxEvent 中字段是同构的（位置/元素/法术 id），这里只做名义转换。
  return event as unknown as VfxEvent;
}

/** 批量映射，顺便丢掉 null，避免调用点重复写 filter */
export function toVfxEvents(events: readonly CombatEvent[]): VfxEvent[] {
  const out: VfxEvent[] = [];
  for (const event of events) {
    const mapped = toVfxEvent(event);
    if (mapped) out.push(mapped);
  }
  return out;
}
