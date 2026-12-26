import type { Arrangement } from "../data/spellPatterns";

export const trialHeroes = [
  { id:"character.emberwright", name:"织火者" },
  { id:"character.frostbell", name:"霜铃客" },
  { id:"character.stormcaller", name:"引雷师" },
];

export const studyGroups:Record<string,string>={
  wand:"法杖特性", hero:"角色祝福", talent:"局内天赋", skill:"技能强化", potion:"局内药剂",
};

function bundle(name:string, caster:string, mode:Arrangement, cards:string[], gifts:string[], hint:string) {
  return {name,characterId:"character."+caster,mode,slots:cards.map(x=>"spell."+x),perks:gifts.map(x=>"gift."+x),hint};
}

/** 与玩家手选相同，每次装入后都必须通过实际的法杖展开和进化兼容检查。 */
export const bundles=[
  bundle("霜镜星雨","frostbell","tide",["icicle","spark","icicle","spark_bolt"],
    ["evolution.split.icicle","evolution.frost.icicle","wand.prism","hero.dash","talent.arc","skill.twin","wand.echo"],
    "冲刺铺霜，冰针与折返双翼夹击。第八拍让整圈飞弹折返。"),
  bundle("龙焰花庭","emberwright","tide",["fireball","spark","thorn","spark_bolt"],
    ["evolution.burst.fireball","evolution.split.fireball","hero.dash","wand.prism","talent.arc","skill.nova","potion.flare"],
    "朝怪群施放 Q，花心聚怪。看烈酿火弹炸出余烬，跳电再引爆。"),
  bundle("引雷星门","stormcaller","tide",["trigger","spark","icicle","spark","spark_bolt"],
    ["evolution.link.spark","evolution.storm.spark","hero.ward","wand.echo","talent.harvest","skill.wake"],
    "触发弹释放雷弧和双星。冲刺引雷，E 和 Q 都会投出进化法术。"),
  bundle("荆海回潮","emberwright","tide",["thorn","icicle","thorn","bolt"],
    ["evolution.seed.thorn","evolution.spiral.thorn","hero.counter","talent.bloom","talent.harvest","wand.prism","potion.vortex"],
    "每三次击败在花心聚怪、铺毒，吸回经验时让星芒折返。"),
  bundle("鎏金星爆","stormcaller","tide",["icicle","spark","fireball","thorn"],
    ["wand.gilt","talent.arc","hero.focus","potion.luck","skill.sigil","evolution.frost.icicle"],
    "八秒蜜酒让每次直击都暴击。按 E 唤出冰棱，三枚金翎在敌阵间跳电并爆裂。"),
  bundle("星脉冻原","frostbell","tide",["icicle","spark","thorn"],
    ["talent.lattice","wand.gilt","hero.focus","skill.sigil","evolution.frost.icicle","evolution.storm.spark","evolution.seed.thorn"],
    "按 E 或 Q 后冲刺，下一次暴击让冰棱和霜地一起绽开。地面的霜层、雷场、毒沼也会暴击。"),
  bundle("镜墙碎光","frostbell","wall",["icicle","bolt","spark_bolt"],
    ["evolution.split.icicle","wand.rebound","hero.dash","talent.harvest","skill.twin"],
    "朝岩壁试射，反弹的飞弹会再折射出追踪飞晶。"),
];
