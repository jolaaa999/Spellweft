import type { ExpeditionBiome } from "./types";

/** 普通局不自动升阶。选择在出发时冻结，继续游戏只读取当局记录。 */
export type EclipseTier = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type OathId = "runes" | "risk" | "haste";

export interface AscentChoice {
  /** 星蚀 III 后可选；老档无此开关。 */
  dual?: true;
  /** 完成 VI 后可自选。缺省时完全沿用旧规则。 */
  vigil?: true;
  tier: EclipseTier;
  oath: OathId | null;
  sigil?: string;
}

export interface VoyageFacts extends AscentChoice {
  duets?: number;
  /** 三站守印累计拍数，每站 3 拍。 */
  vigilBeats?: number;
  seals: number;
  trials: number;
  opened: number;
  risks: number;
  route: ExpeditionBiome[];
}

export interface StudyEntry {
  label: string;
  points: number;
}

export interface VoyageResult extends VoyageFacts {
  oathMet: boolean;
  firstClear: boolean;
  newBest: boolean;
  unlocked?: EclipseTier;
  study: StudyEntry[];
  /** 本次首次达成的星冕目标。仅在所属局的正式成绩内。 */
  honours?: VigilGoal[];
}

interface Chapter {
  tier: EclipseTier;
  name: string;
  detail: string;
  bonus: number;
}

export const TIERS: readonly Chapter[] = [
  { tier: 0, name: "普通远征", detail: "三域猎印，沿途寻找踏盘和机关宝箱。集齐猎印唤醒守卫。", bonus: 0 },
  { tier: 1, name: "星蚀 I", detail: "大地苏醒。地面会出现朱红预警，在符纹闭合前离开。", bonus: 1 },
  { tier: 2, name: "星蚀 II", detail: "围猎。怪群会带着强化斥候前来，优先击破队伍里的异色个体。", bonus: 1 },
  { tier: 3, name: "星蚀 III", detail: "地貌换招。六域各有新阵势，狭路留意环心和侧翼的缺口。", bonus: 2 },
  { tier: 4, name: "星蚀 IV", detail: "借招。第二站起，精英会在半血后借用上个地域的招式。", bonus: 2 },
  { tier: 5, name: "星蚀 V", detail: "叠潮。部分危机会追击，首击时踏青印可断招、反攻并重置冲刺。", bonus: 3 },
  { tier: 6, name: "星蚀 VI", detail: "长夜。每次危机都有追击，踏青印可反攻。守卫 24% 生命时进入星冠阶段。", bonus: 3 },
];

export const MAX_TIER: EclipseTier = 6;
export const DUAL_TIER: EclipseTier = 3;
export const HASTE_SECONDS = 390;
export const hasteSeconds = (vigil?: boolean) => vigil ? 450 : HASTE_SECONDS;
export const OATHS: readonly { id: OathId; name: string; detail: string; bonus: number }[] = [
  { id: "runes", name: "踏遍星轨", detail: "解开三个地域的回响踏盘并通关。", bonus: 1 },
  { id: "risk", name: "险中取宝", detail: "至少两次选择冒险开箱并通关。", bonus: 1 },
  { id: "haste", name: "逐光而行", detail: "在 6 分 30 秒内通关，暂停与选牌不计时。", bonus: 1 },
];

/** 只允许可长期生效的既有升级进入这个列表。随身的星印也占用本局的唯一名额。 */
export const SIGILS: readonly { id: string; tier: EclipseTier; name: string; detail: string }[] = [
  { id: "gift.hero.dash", tier: 0, name: "踏焰靴", detail: "冲刺留下三簇火，点燃追兵。" },
  { id: "gift.hero.counter", tier: 1, name: "冬棘斗篷", detail: "受击时向四周反射十枚冰针。" },
  { id: "gift.talent.bloom", tier: 2, name: "荆花葬", detail: "每击败三名敌人，在倒下的位置绽开毒刺。" },
  { id: "gift.skill.sigil", tier: 3, name: "冰棱星爆", detail: "施放技能后，首次暴击从落点射出穿透冰棱。" },
  { id: "gift.wand.echo", tier: 4, name: "三拍回响", detail: "每射击三次，法杖追发一束连锁闪电。" },
  { id: "gift.talent.lattice", tier: 5, name: "星脉共振", detail: "让持续法阵和地面元素也能暴击。" },
  { id: "gift.wand.gilt", tier: 6, name: "金翎杖芯", detail: "暴击率提高 10 个百分点，暴击时放出追敌金翎。" },
];

export type VigilGoal = "first" | "regions" | "heroes";
export type Sigil = typeof SIGILS[number] & { vigilGoal?: VigilGoal };
export const VIGIL_SIGILS: readonly (Sigil & { vigilGoal: VigilGoal })[] = [
  { id: "gift.skill.nova", tier: 6, vigilGoal: "first", name: "落日花冠",
    detail: "施放绝技时，从落点向外放射十二道穿透火矢。" },
  { id: "gift.wand.prism", tier: 6, vigilGoal: "regions", name: "棱镜双翼",
    detail: "法杖开火时，两翼各射出一发同系追踪弹。" },
  { id: "gift.skill.wake", tier: 6, vigilGoal: "heroes", name: "双星卫轨",
    detail: "施放技能或绝技时，召来一对雷星绕身拦截敌人。" },
];
export const ALL_SIGILS: readonly Sigil[] = [...SIGILS, ...VIGIL_SIGILS];

export function isTier(value: unknown): value is EclipseTier {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_TIER;
}

export function validChoice(value: unknown): value is AscentChoice {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Partial<AscentChoice>;
  return isTier(item.tier) && (item.dual === undefined || (item.dual === true && item.tier >= DUAL_TIER)) &&
    (item.vigil === undefined || (item.vigil === true && item.tier === MAX_TIER)) &&
    (item.oath === null || OATHS.some(o => o.id === item.oath)) &&
    (item.sigil === undefined || ALL_SIGILS.some(s => s.id === item.sigil));
}

export function copyChoice(value: AscentChoice): AscentChoice {
  return { tier: value.tier, oath: value.oath, ...(value.sigil && { sigil: value.sigil }),
    ...(value.dual && { dual: true }), ...(value.vigil && { vigil: true }) };
}

export function ordinary(): AscentChoice {
  return { tier: 0, oath: null };
}

/** 双猎只在第二、三站生效。旧局没有该字段，普通局不接受附加战果。 */
export function validDuoFacts(facts: VoyageFacts, kills?: number): boolean {
  if (!facts.dual) return facts.duets === undefined;
  const expected = Math.max(0, facts.seals - 1);
  return facts.tier >= DUAL_TIER && facts.duets === expected &&
    (kills === undefined || kills >= facts.seals + expected);
}

export function oathFulfilled(facts: VoyageFacts, elapsed: number): boolean {
  switch (facts.oath) {
    case "runes": return facts.trials === 3;
    case "risk": return facts.risks >= 2;
    case "haste": return elapsed > 0 && elapsed <= hasteSeconds(facts.vigil);
    default: return false;
  }
}

export function oathProgress(facts: VoyageFacts, elapsed: number): string {
  switch (facts.oath) {
    case "runes": return "踏盘 " + facts.trials + "/3";
    case "risk": return "冒险开箱 " + Math.min(2, facts.risks) + "/2";
    case "haste": {
      const limit = hasteSeconds(facts.vigil);
      const left = Math.ceil(limit - elapsed);
      if (left <= 0) return elapsed > limit ? "逐光超时" : "逐光 0:00";
      return "逐光 " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    }
    default: return "";
  }
}
