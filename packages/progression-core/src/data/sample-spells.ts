/**
 * 抽样用的示例法术目录。
 *
 * 注意：这不是 Spell Core 的第二份实现——它只提供 library.ts 需要的 id 与 kind，
 * 真实游戏里这个目录由调用方（game-data / spell-core）传进来。
 * 这里保留一份最小的 8 条数据，只为了让「永久库 + 起始抽样」能被单独测试。
 */

import type { SpellLike } from "../library";

export interface SampleSpell extends SpellLike {
  name: string;
}

export const SAMPLE_SPELLS: Readonly<Record<string, SampleSpell>> = {
  "spell.spark": { id: "spell.spark", name: "火花弹", kind: "projectile" },
  "spell.bolt": { id: "spell.bolt", name: "能量弹", kind: "projectile" },
  "spell.spitter": { id: "spell.spitter", name: "喷吐弹", kind: "projectile" },
  "spell.rubber": { id: "spell.rubber", name: "橡胶弹", kind: "projectile" },
  "spell.fireball": { id: "spell.fireball", name: "火球", kind: "projectile" },
  "spell.sharpen": { id: "spell.sharpen", name: "伤害增强", kind: "modifier" },
  "spell.homing": { id: "spell.homing", name: "追踪修正", kind: "modifier" },
  "spell.double": { id: "spell.double", name: "双重施法", kind: "multicast" },
  "spell.trigger": { id: "spell.trigger", name: "命中触发弹", kind: "trigger" },
};
