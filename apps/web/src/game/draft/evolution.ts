import type { ProjectileWeave, SpellCatalog, SpellDefinition } from "@spellweft/spell-core";
import { PLAY_SPELLS } from "./pacedSpells";

type Shot = Extract<SpellDefinition, { kind: "projectile" | "trigger" }>;
export function isShot(spell: SpellDefinition | undefined): spell is Shot {
  return spell?.kind === "projectile" || spell?.kind === "trigger";
}

/** 分支只增加能力。已有的运动、介质、反应场与触发载荷不能被覆盖。 */
export const BRANCHES = {
  split:  ["霜晶绽裂", "消散时向四周射出 6 枚同系碎片。", "终点散射 · 6 枚"],
  frost:  ["凝霜小径", "落点铺开霜地，持续伤害敌人并拖慢脚步。", "减速霜地 · 2.5 秒"],
  burst:  ["烬花复燃", "落点留下一团火海，火中敌人持续灼烧。", "燃烧地带 · 2.4 秒"],
  link:   ["雷枝串引", "命中后跳向附近敌人，最多再击中 3 个目标。", "连锁闪击 · 3 跳"],
  return: ["候鸟折返", "飞出一段后回到你身边，途中能穿过 3 名敌人。", "折返 · 贯穿 3 次"],
  pierce: ["穿云长矛", "贯穿 4 名敌人，并把命中的敌人推离你。", "贯穿 · 击退"],
  spiral: ["双星旋舞", "沿螺旋轨迹钻过敌阵，能连续穿过 2 名敌人。", "螺旋 · 贯穿 2 次"],
  storm:  ["落雷花庭", "消散时留下雷云，连续电击云下的敌人。", "雷场 · 2.1 秒"],
  seed:   ["荆棘孢子", "消散时种下毒沼，持续侵蚀踏入的敌人。", "毒沼 · 3 秒"],
  well:   ["群星坠井", "落点形成引力井，把敌人拉向中心并持续造成伤害。", "牵引聚怪 · 2.4 秒"],
} as const;
export type Branch = keyof typeof BRANCHES;
const affinities: Record<Shot["element"], readonly Branch[]> = {
  fire: ["burst", "split", "spiral"], ice: ["split", "frost", "pierce"],
  lightning: ["link", "storm", "pierce"], arcane: ["well", "return", "split"],
  poison: ["seed", "spiral", "return"],
};
export const evolutionShape: Readonly<Record<Branch, ProjectileWeave>> = {
  split: { split: 6 }, frost: { field: "frost" }, burst: { field: "burn" },
  link: { chain: 3 }, return: { motion: "return", pierce: 3 }, pierce: { pierce: 4, push: 2 },
  spiral: { motion: "helix", pierce: 2 }, storm: { field: "storm" },
  seed: { field: "venom" }, well: { field: "gravity" },
};
export function accepts(spell: SpellDefinition | undefined, branch: Branch): boolean {
  if (!isShot(spell)) return false;
  const prev = spell.weave ?? {};
  const next = evolutionShape[branch];
  if (next.field) return !prev.field;
  if (next.motion) return !prev.motion && spell.speed > 0 && !prev.pierce;
  if (next.split) return !prev.split;
  if (next.chain) return !prev.chain && prev.motion !== "mine";
  return !prev.pierce && prev.motion !== "mine";
}

export function branchActive(spell: SpellDefinition, branch: Branch): boolean {
  const desired = evolutionShape[branch];
  if (!isShot(spell) || !spell.weave) return false;
  const actual = spell.weave;
  if (desired.motion && desired.motion !== actual.motion) return false;
  if (desired.field && desired.field !== actual.field) return false;
  return (actual.split ?? 0) >= (desired.split ?? 0) && (actual.chain ?? 0) >= (desired.chain ?? 0)
    && (actual.pierce ?? 0) >= (desired.pierce ?? 0);
}

export function branches(spell: Shot): Branch[] {
  const choices: Branch[] = [];
  for (const key of [...affinities[spell.element], "split", "pierce", "link", "well"] as const) {
    if (!choices.includes(key) && accepts(spell, key)) choices.push(key);
    if (choices.length === 3) break;
  }
  return choices;
}

export function canRebound(spell: SpellDefinition | undefined): spell is Shot {
  return isShot(spell) && !(spell.weave?.bounces) && spell.weave?.motion !== "mine"
    && spell.weave?.motion !== "beam" && spell.weave?.motion !== "orbit";
}

export interface Evolution { spellId: string; branch: Branch }
export function catalogFor(evolutions: readonly Evolution[], rebound: boolean): SpellCatalog {
  if (!evolutions.length && !rebound) return PLAY_SPELLS;
  const catalog = { ...PLAY_SPELLS };
  for (const { spellId, branch } of evolutions) {
    const prev = catalog[spellId];
    if (!isShot(prev) || !accepts(prev, branch)) throw new Error("局内法术进化与现有形态冲突");
    const weave = { ...prev.weave, ...evolutionShape[branch] };
    if (branch === "pierce") weave.push = Math.max(2, prev.weave?.push ?? 0);
    catalog[spellId] = { ...prev, weave };
  }
  if (rebound) {
    for (const [id, spell] of Object.entries(catalog)) {
      if (canRebound(spell)) catalog[id] = { ...spell, weave: { ...spell.weave, bounces: 2 } };
    }
  }
  return catalog;
}
