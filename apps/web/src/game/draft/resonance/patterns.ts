import type { ElementId } from "@spellweft/spell-core";
import type { LinkFigure, LinkHint } from "./types";

/** 配方中的元素取自能实际飞出的弹体（含修正、常驻、载荷）。角色取本局出发快照。 */
export const labels = {
  hero:"角色祝福", wand:"法杖特性", skill:"技能强化", talent:"局内天赋", evolution:"法术进化",
  "hero.focus":"掠日步","wand.gilt":"金翎杖芯","talent.lattice":"星脉共振",
  "potion.luck":"鎏金蜜酒","skill.sigil":"冰棱星爆",
  "hero.dash":"踏焰靴", "hero.counter":"冬棘斗篷", "hero.ward":"星幕护体",
  "wand.echo":"三拍回响", "wand.prism":"棱镜双翼", "wand.rebound":"镜面杖箍",
  "talent.bloom":"荆花葬", "talent.arc":"雷火接力", "talent.harvest":"拾光者",
  "skill.wake":"双星卫轨", "skill.twin":"冰燕双飞", "skill.nova":"落日花冠",
  "potion.vortex":"星涡秘药", "potion.flare":"龙息烈酿", "potion.dew":"月露灵泉",
  "character.emberwright":"织火者", "character.frostbell":"霜铃客", "character.stormcaller":"引雷师",
  fire:"火系飞弹", ice:"冰系飞弹", poison:"毒系飞弹", lightning:"雷系飞弹", arcane:"奥术飞弹",
  trigger:"有载荷的触发弹", double:"单法术两项进化",
};
export type Note = keyof typeof labels;
export const HERO_INK: Record<string, ElementId> = {
  "character.emberwright":"fire", "character.frostbell":"ice", "character.stormcaller":"lightning",
};
function link<const K extends string>(id:K, name:string, element:ElementId, kind:LinkFigure,
    notes:Note[], description:string) {
  const hint: LinkHint = { id, name, element, recipe:notes.map(n=>labels[n]).join(" ＋ "), description };
  return { id, hint, notes, kind };
}

export const book = [
  // 将多个独立动作串联成同一轮施法。高级组合排在前面，以便选卡时优先显示。
  link("overture", "四季回廊", "arcane", "spiral", ["hero","wand","talent","evolution"],
    "9 级开启盛放后，最早进化的在杖法术再向四方投射。"),
  link("gilded","金羽引雷","lightning","fork",["wand.gilt","talent.arc"],
    "暴击唤出的金翎命中后，向周围敌人再跳两次。"),
  link("icefall","霜核落地","ice","petal",["skill.sigil","talent.lattice"],
    "冰棱星爆在暴击点多留一片能暴击的减速霜地。"),
  link("parry","逆刃回光","fire","veil",["hero.focus","hero.counter"],
    "被敌方暴击并存活时，立即重置冲刺，并进入 1.4 秒掠日状态。"),
  link("eclipse","日冕流火","fire","crown",["potion.luck","wand.gilt"],
    "蜜酒期间召出的金翎命中时会爆炸。"),
  link("afterimage","双生星图","arcane","wing",["double","talent"],
    "同一法术的两项进化一同生效。本杖每六拍向两侧各放一道双进化投影。"),
  link("phoenix","焰羽掠阵","fire","wing",["character.emberwright","hero","evolution"],
    "冲刺时向前抛出两翼火羽，沿弧线穿过敌阵。"),
  link("chime","霜铃回旋","ice","veil",["character.frostbell","hero","evolution"],
    "冲刺时在起点铺霜，身边升起三枚绕行冰晶。"),
  link("tempest","掠空惊雷","lightning","fork",["character.stormcaller","hero","evolution"],
    "冲刺时向最近目标劈出两道分叉连锁雷光。"),
  link("imprint","杖心摹印","arcane","crown",["wand","evolution"],
    "本杖每四拍多射一枚追踪投影，轮流复现已装配的进化。"),
  link("relay","星门接引","arcane","well",["wand","trigger"],
    "触发弹释放载荷时，从开口处再飞出一对追敌星。"),
  link("mirror","霜镜双生","ice","wing",["wand.prism","ice"],
    "棱镜双翼可以贯穿敌群，飞到远处再折返。"),
  link("sparks","焰羽爆鸣","fire","petal",["wand.prism","fire"],
    "双翼的追踪弹消散时，各炸开一朵火花。"),
  link("tuning","三弦齐鸣","lightning","fork",["wand.echo","lightning"],
    "每次三拍回响都向两侧再劈两束穿透雷光。"),
  link("flint","碎壁流萤","ice","rain",["wand.rebound","evolution"],
    "法杖弹借墙反弹时，折射出三枚追踪飞晶。"),
  link("vine","荆棘之眼","poison","well",["talent.bloom","evolution"],
    "荆花葬开花时在花心留下引力井，卷入周围敌人。"),
  link("venom","腐花返青","poison","petal",["talent.bloom","poison"],
    "荆花葬的花心还会长出毒沼，持续侵蚀靠近的敌人。"),
  link("fuse","引火雷芯","fire","fork",["talent.arc","fire"],
    "击杀接力的跳电携带爆芯，落点引起爆炸。"),
  link("swallow","拾光飞燕","arcane","rain",["talent.harvest","wand"],
    "收回经验时，五枚穿透星从倒下的敌人身旁向你折返。"),
  link("circuit","追魂星弧","lightning","fork",["talent","wand"],
    "本杖每五拍，朝最近敌人射出一枚可连跳四次的星弧。"),
  link("stair","冰火踏歌","ice","petal",["hero.dash","ice"],
    "踏焰靴起步时向周围撒出六枚穿透冰针。"),
  link("shatter","冬棘借光","ice","veil",["hero.counter","wand"],
    "受击反射的冰针可以额外借墙折射两次。"),
  link("choir","星幕垂帘","arcane","veil",["hero.ward","talent"],
    "星幕护体生效时，召来三枚雷星环护自身。"),
  link("tread","踏风并翼","arcane","wing",["hero","wand"],
    "冲刺时从两侧射出一对飞弹，沿途借用法杖首发元素。"),
  link("winter","寒燕栖雪","ice","spiral",["skill.twin","wand"],
    "施放 E 时，折返的两只冰燕消散后留下霜地。"),
  link("sun","日蚀花庭","fire","crown",["skill.nova","talent"],
    "施放 Q 时，花冠中心形成引力井，把敌群拖回火海。"),
  link("twilight","星轨回声","lightning","spiral",["skill.wake","evolution"],
    "施放 E 或 Q 时，护身雷星之间再飞出一对进化投影。"),
  link("heir","借势流星","arcane","rain",["skill","hero"],
    "施放技能时，从敌群外侧向内落下三枚本职业的追踪星。"),
  link("brew","龙焰散华","fire","petal",["potion.flare","wand"],
    "烈酿生效时，附送的火弹爆开后再散出四枚余烬。"),
  link("vortex","雷涡秘仪","lightning","well",["potion.vortex","talent"],
    "药剂每次打开引力井，井中都会落下一片雷场。"),
  link("dew","月下千瓣","ice","veil",["potion.dew","hero"],
    "月露护身的四秒内，法杖每次开火都向身后撒出五枚折返冰晶。"),
] as const;
export const reprises = {
  fire:link("sunfall","日落群星","fire","rain",[],"第 2 拍，三枚追踪焰星炸开并留下火海。"),
  ice:link("floe","霜天织网","ice","crown",[],"第 2 拍，近敌脚下凝出霜地，花心射出六枚往返冰梭。"),
  lightning:link("ripple","云端雷阵","lightning","fork",[],"第 2 拍，最多锁定三名近敌，分叉雷光落地化为雷场。"),
} as const;
export type Pattern = (typeof book)[number] | (typeof reprises)[keyof typeof reprises];
export type LinkId = Pattern["id"];
export const finale: LinkHint = {
  id:"finale", name:"万象盛放", element:"arcane", recipe:"9 级 ＋ 四条基础共鸣 ＋ 三类加持",
  description:"本杖每八拍出弹时，轮用法杖元素放出十二道星芒。职业决定弹环的形态。",
};
