import type { UpgradeDefinition } from "@spellweft/combat-core";
import { UPGRADE_POOL } from "@spellweft/game-data";
import type { HudTraitView } from "../../ui/hud";
import { BRANCHES, branches, isShot, type Evolution } from "./evolution";
import { PLAY_SPELLS } from "./pacedSpells";

export interface Gift {
  definition: UpgradeDefinition;
  face: HudTraitView;
  forecast: string;
  evolution?: Evolution;
  requiresCritical?: boolean;
}
export const gifts = new Map<string, Gift>();

function gift(face: HudTraitView, name: string, description: string, forecast: string, evolution?: Evolution) {
  const suffix = evolution ? "." + evolution.spellId.replace(/^spell\./, "") : "";
  const id = "gift." + face.family + "." + face.motif + suffix;
  const definition: UpgradeDefinition = {
    id, name, description, weight: 1, effect: { kind: "run-trait" }, repeatable: false,
  };
  gifts.set(id, { definition, face, forecast, ...(evolution && { evolution }) });
}

gift({ family: "hero", motif: "dash", element: "fire", subject: "冲刺" },
  "踏焰靴", "冲刺沿路点燃三簇火，追来的敌人会持续受伤。", "空格冲刺 · 留火 2 秒");
gift({ family: "hero", motif: "counter", element: "ice", subject: "受击反制" },
  "冬棘斗篷", "受伤时向周围反射 10 枚能穿透敌人的冰针。", "受击触发 · 冷却 2 秒");
gift({ family: "hero", motif: "ward", element: "arcane", subject: "护身符" },
  "星幕护体", "每击败 8 名敌人，获得短暂无敌并立即重置冲刺。", "8 次击败 · 无敌 1.2 秒");

gift({ family: "wand", motif: "echo", element: "lightning", subject: "法杖施放" },
  "三拍回响", "法杖每开火 3 次，额外射出一束能连锁的闪电。", "不耗魔 · 连锁 3 跳");
gift({ family: "wand", motif: "prism", element: "arcane", subject: "法杖施放" },
  "棱镜双翼", "法杖开火时，两翼各射出一发同系追踪弹。", "每次开火 · 2 枚");
gift({ family: "wand", motif: "rebound", element: "ice", subject: "法杖弹道" },
  "镜面杖箍", "原本不会反弹的飞弹可以借墙折射，扫向另一群敌人。", "可弹射的飞弹 · 反弹 2 次");

gift({ family: "potion", motif: "flare", element: "fire", subject: "选中即饮" },
  "龙息烈酿", "法杖每次开火都附送一枚会爆炸的火弹。", "额外火弹 · 持续 30 秒");
gift({ family: "potion", motif: "vortex", element: "arcane", subject: "选中即饮" },
  "星涡秘药", "立刻聚怪，每隔 3 秒在最近的敌人脚下再开引力井。", "牵引地带 · 持续 24 秒");
gift({ family: "potion", motif: "dew", element: "ice", subject: "选中即饮" },
  "月露灵泉", "立刻恢复全部生命与法力，重置双技能，短暂无敌。", "回复 · E/Q 就绪 · 无敌 4 秒");

gift({ family: "talent", motif: "bloom", element: "poison", subject: "击败触发" },
  "荆花葬", "每击败 3 名敌人，最后一个敌人会迸出 7 枚毒刺。", "扇环散射 · 敌群中引爆");
gift({ family: "talent", motif: "arc", element: "lightning", subject: "击败触发" },
  "雷火接力", "每击败 2 名敌人，从倒下的位置飞出一枚追踪跳电。", "跳电追敌 · 连锁 2 跳");
gift({ family: "talent", motif: "harvest", element: "arcane", subject: "经验收割" },
  "拾光者", "每击败 6 名敌人，吸回场上所有经验并恢复 6 点生命。", "全场拾取 · 回复");

gift({ family: "skill", motif: "twin", element: "ice", subject: "主动技 E" },
  "冰燕双飞", "施放 E 时，左右再飞出两只穿过敌阵后折返的冰燕。", "E · 双翼贯穿折返");
gift({ family: "skill", motif: "nova", element: "fire", subject: "绝技 Q" },
  "落日花冠", "从 Q 的落点向四周放射 12 道穿透火矢。", "Q · 向外放射 12 道");
gift({ family: "skill", motif: "wake", element: "lightning", subject: "主动技 E / Q" },
  "双星卫轨", "每次施放 E 或 Q，召来一对雷星绕身拦截敌人。", "技能触发 · 绕身 3 秒");

/** 共用同一个奖励池和选择入口。没有暴击状态的旧局不抽取这些牌。 */
function criticalGift(face:HudTraitView,name:string,desc:string,forecast:string) {
  gift(face,name,desc,forecast);
  gifts.get("gift."+face.family+"."+face.motif)!.requiresCritical=true;
}

criticalGift({family:"hero",motif:"focus",element:"fire",subject:"冲刺蓄势"},
  "掠日步","冲刺后 1.4 秒，暴击率提高 35 个百分点。","冲刺后 · 暴击率 ＋35%");
criticalGift({family:"wand",motif:"gilt",element:"lightning",subject:"暴击分叉"},
  "金翎杖芯","暴击率提高 10 个百分点。暴击从命中处放出三枚追敌金翎。","追敌金翎 · 冷却 0.5 秒");
criticalGift({family:"talent",motif:"lattice",element:"arcane",subject:"地面脉冲"},
  "星脉共振","持续法阵和地面元素每次造成伤害时，也能打出暴击。","法阵与地表 · 独立判定");
criticalGift({family:"potion",motif:"luck",element:"lightning",subject:"选中即饮"},
  "鎏金蜜酒","饮下后 8 秒内，所有可暴击的伤害都必定暴击。","暴击率 100% · 8 秒");
criticalGift({family:"skill",motif:"sigil",element:"ice",subject:"主动技 E / Q"},
  "冰棱星爆","施放 E 或 Q 后 2.5 秒内，首次暴击从落点射出六枚穿透冰棱。","含本次技能 · 每次蓄势触发一次");

for (const spell of Object.values(PLAY_SPELLS)) {
  if (!isShot(spell)) continue;
  for (const branch of branches(spell)) {
    const [name, description, forecast] = BRANCHES[branch];
    const title = branch === "split" && spell.element !== "ice" ? "繁星散华" : name;
    gift({ family: "evolution", motif: branch, element: spell.element, subject: spell.name, spellId: spell.id },
      title, description, forecast, { spellId: spell.id, branch });
  }
}

// 基础火花弹原本只在起始槽。换掉它出门的玩家也能在升级时重新获得。
const spark = PLAY_SPELLS["spell.spark_bolt"];
const foundation: UpgradeDefinition = {
  id: "upgrade." + spark.id, name: "获得法术：" + spark.name,
  description: spark.description ?? "将火花弹装入法杖或背包",
  effect: { kind: "grant-spell", spellId: spark.id }, weight: 1, repeatable: false,
};
export const ADVENTURE_REWARDS = UPGRADE_POOL.concat(
  UPGRADE_POOL.some(u => u.id === foundation.id) ? [] : [foundation],
  Array.from(gifts.values(), g => g.definition),
);
export const REWARD_BY_ID = new Map(ADVENTURE_REWARDS.map(reward => [reward.id, reward]));
