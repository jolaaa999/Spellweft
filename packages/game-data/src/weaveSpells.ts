import type {
  CastFormation, ElementId, ExplosionSpec, ModifierSpellDefinition, MulticastSpellDefinition,
  ProjectileSpellDefinition, ProjectileWeave, SpellDefinition, TriggerSpellDefinition,
} from "@spellweft/spell-core";

/**
 * 星织术谱。每行是一张独立设计的卡，飞行参数按用途归组。
 * 短束 12 格，长束 22 格。伏击弹先飞约 4 格，长投弹约 7 格。
 * 爆炸伤害另计，穿透、反弹与分裂依赖直击伤害，故带范围效果的弹体降低直击。
 */
function flight(speed: number, radius: number, lifetime: number, castDelayDelta: number, rechargeDelta = 0) {
  return { speed, radius, lifetime, castDelayDelta, rechargeDelta };
}
const paths = {
  stitch: flight(37, 0.24, 0.75, -0.03),
  dart: flight(30, 0.31, 1.05, 0),
  lance: flight(41, 0.26, 0.9, 0.09),
  drift: flight(19, 0.44, 1.4, 0.04),
  crescent: flight(24, 0.55, 1.65, 0.09),
  wheel: flight(15, 0.49, 2.15, 0.12, 0.1),
  seed: flight(17, 0.62, 2.9, 0.05, 0.16),
  stake: flight(31, 0.47, 3.8, 0.09, 0.21),
  ward: flight(13, 0.58, 1.85, 0.08, 0.16),
  spark: flight(40, 0.23, 0.3, 0.06, 0.04),
  ray: flight(44, 0.29, 0.5, 0.13, 0.15),
  bell: flight(22, 0.54, 1.1, 0.09, 0.15),
  breach: flight(16, 0.63, 1.35, 0.18, 0.26),
  bud: flight(18, 0.52, 0.45, 0.07, 0.09),
  vial: flight(26, 0.39, 0.6, 0.02, 0.04),
} as const;
type Path = keyof typeof paths;

function burst(radius: number, damage: number, falloff = 0.45): ExplosionSpec {
  return { radius, damage, falloff };
}

function school(element: ElementId) {
  return (
    key: string, name: string, description: string, path: Path, manaCost: number,
    damage: number, weave: ProjectileWeave, explosion?: ExplosionSpec,
  ): ProjectileSpellDefinition => ({
    id: "spell." + key, name, description, kind: "projectile", element,
    ...paths[path], manaCost, damage, weave, ...(explosion ? { explosion } : {}),
  });
}

const fire = school("fire");
const ice = school("ice");
const storm = school("lightning");
const grove = school("poison");
const arc = school("arcane");

const fireSpells = [
  fire("kiln_pin", "窑火针", "贴着波纹快射，穿过首个目标。", "stitch", 8, 9, { motion: "wave", pierce: 1 }),
  fire("ash_kite", "烬纸鸢", "飞出后折返，沿途击退近敌。", "crescent", 16, 13, { motion: "return", pierce: 2, push: 1.3 }),
  fire("ember_skein", "火绒团", "短飞后炸成四缕火线。", "bud", 17, 12, { split: 4 }),
  fire("cinder_clasp", "炭火扣", "近处埋伏，炸开时留下一片火场。", "seed", 24, 8, { motion: "mine", field: "burn" }, burst(1.7, 15)),
  fire("furnace_wake", "炉心尾焰", "越飞越快，撞开前排并在末端燃烧。", "drift", 21, 16, { motion: "accelerate", push: 2, field: "burn" }),
  fire("forge_hammer", "熔炉锤", "重击震退敌群，爆炸额外开凿两格。", "breach", 37, 19, { push: 3, dig: 2 }, burst(2.3, 26)),
  fire("ember_halo", "炽羽轮", "绕身扫过，可额外穿过四名敌人。", "ward", 22, 15, { motion: "orbit", pierce: 4 }),
  fire("wick_runner", "走灯芯", "碰壁反弹两次，命中时跳向邻敌。", "dart", 13, 11, { bounces: 2, chain: 1 }),
  fire("suncut", "切日线", "瞬扫十二格，穿两敌后仍可引爆。", "spark", 26, 14, { motion: "beam", pierce: 2 }, burst(1.35, 11)),
  fire("magma_lens", "熔金镜", "螺旋推进，末端迸出六片炽屑。", "bell", 29, 17, { motion: "helix", split: 6 }),
  fire("red_tithe", "赤契", "直击吸取两成生命，留下火场。", "drift", 28, 18, { leech: 0.2, field: "burn" }),
  fire("sunken_sun", "沉日", "远投后留置，爆破时拉拢周围敌人。", "stake", 44, 14, { motion: "mine", field: "gravity" }, burst(2.7, 32, 0.6)),
];

const iceSpells = [
  ice("rime_thread", "霜丝", "细针穿过两名敌人，适合狭道。", "stitch", 9, 9, { pierce: 2 }),
  ice("floe_disc", "浮冰盘", "贴墙反弹四次，穿过首个敌人。", "wheel", 15, 13, { bounces: 4, pierce: 1 }),
  ice("drift_snow", "回雪", "回旋至身边，在末端留下霜场。", "crescent", 17, 12, { motion: "return", field: "frost" }),
  ice("frozen_reed", "冻苇", "远投冰刺，停驻后守住一处路口。", "stake", 20, 21, { motion: "mine", push: 2.6 }),
  ice("brine_bell", "盐冰钟", "近距碎裂，震退周围敌人并铺霜。", "bud", 23, 8, { field: "frost", push: 2 }, burst(2.1, 14, 0.7)),
  ice("blue_comet", "蓝彗枪", "加速贯穿五敌，适合纵深阵列。", "lance", 27, 20, { motion: "accelerate", pierce: 5 }),
  ice("glass_chisel", "琉璃凿", "瞬扫二十二格，末端额外凿开三格。", "ray", 31, 20, { motion: "beam", dig: 3 }),
  ice("hail_cradle", "雹篮", "绕身拦敌，末端迸出三片冰雹。", "ward", 18, 13, { motion: "orbit", split: 3 }),
  ice("sleet_cord", "冻雨索", "波形扫过，连跳两敌后留下霜场。", "drift", 25, 14, { motion: "wave", chain: 2, field: "frost" }),
  ice("ice_cairn", "寒冢", "投下冰雷，炸开八片碎冰封路。", "seed", 38, 15, { motion: "mine", split: 8 }, burst(1.8, 17)),
  ice("polar_lens", "极夜棱镜", "螺旋穿过三敌，末端聚怪。", "bell", 32, 17, { motion: "helix", pierce: 3, field: "gravity" }),
  ice("spring_eye", "冰泉眼", "弹开一次后仍可开辟治疗泉。", "dart", 30, 10, { bounces: 1, field: "mend" }),
];

const stormSpells = [
  storm("wire_swift", "铜燕", "迅速跃向一名邻敌。", "stitch", 8, 8, { chain: 1 }),
  storm("flash_shear", "闪剪", "瞬扫十二格，击退贴身目标。", "spark", 12, 15, { motion: "beam", push: 2.5 }),
  storm("coil_lark", "鸣簧", "螺旋追过前排，再跳向两名邻敌。", "dart", 15, 11, { motion: "helix", chain: 2 }),
  storm("thunder_drum", "滚雷鼓", "碰壁弹回三次，末端炸出雷场。", "wheel", 25, 10, { bounces: 3, field: "storm" }, burst(1.6, 13)),
  storm("kite_tail", "引雷尾", "回返时穿透，末端留下雷场。", "crescent", 21, 12, { motion: "return", pierce: 1, field: "storm" }),
  storm("copper_fence", "伏雷栏", "留置在近处，接敌后连跳四次。", "seed", 24, 17, { motion: "mine", chain: 4 }),
  storm("crackle_fan", "鸣电扇", "短飞后分作五道电弧并留下雷场。", "bud", 23, 11, { split: 5, field: "storm" }),
  storm("volt_lance", "雷贯长针", "瞬扫二十二格，额外穿透六敌。", "ray", 32, 19, { motion: "beam", pierce: 6 }),
  storm("fulgurite", "雷熔砂", "加速撞岩，爆破后额外开凿四格。", "drift", 34, 13, { motion: "accelerate", dig: 4 }, burst(1.9, 18)),
  storm("static_crown", "静电冠", "围身旋转，近敌间连跳三次。", "ward", 26, 16, { motion: "orbit", chain: 3 }),
  storm("flood_wire", "雨幕电缆", "波形贯穿两敌，末端铺霜。", "bell", 25, 14, { motion: "wave", pierce: 2, field: "frost" }),
  storm("storm_choir", "雷群合鸣", "连跳五次，末端唤出雷场。", "lance", 43, 24, { chain: 5, field: "storm" }),
];

const groveSpells = [
  grove("thorn_whip", "藤鞭刺", "窄幅摆动，直击吸取一成生命。", "stitch", 9, 10, { motion: "wave", leech: 0.1 }),
  grove("pollen_knot", "花粉结", "近处散成三粒孢子，留下毒场。", "bud", 16, 10, { split: 3, field: "venom" }),
  grove("hooked_burr", "钩芒", "折返时穿过两敌，直击吸血 12%。", "crescent", 21, 14, { motion: "return", pierce: 2, leech: 0.12 }),
  grove("bog_lantern", "沼灯", "近投后留置，接敌爆开毒场。", "seed", 24, 9, { motion: "mine", field: "venom" }, burst(1.9, 14)),
  grove("vine_cage", "藤牢", "旋绕身侧，末端聚拢敌群。", "ward", 22, 14, { motion: "orbit", field: "gravity" }),
  grove("root_saw", "裂根锯", "螺旋穿透两敌，额外开凿两格。", "dart", 19, 13, { motion: "helix", dig: 2, pierce: 2 }),
  grove("plague_vine", "疫藤", "连跳三敌，末端残留毒场。", "drift", 26, 15, { chain: 3, field: "venom" }),
  grove("blood_briar", "凝血荆", "瞬扫十二格，直击吸血 25%。", "spark", 29, 21, { motion: "beam", leech: 0.25 }),
  grove("mist_melon", "雾瓜", "碰壁弹回两次，炸开六粒果核。", "bell", 30, 15, { bounces: 2, split: 6 }, burst(1.6, 12)),
  grove("seed_rain", "甘霖种", "短飞后开出治疗花圃。", "bud", 29, 11, { field: "mend" }),
  grove("nightbloom", "夜绽", "投放远处伏种，炸开后将敌人拉至中心。", "stake", 34, 12, { motion: "mine", field: "gravity" }, burst(2, 22)),
  grove("thorn_comet", "棘星落", "加速穿过四敌，末端迸出五根毒刺。", "lance", 37, 17, { motion: "accelerate", pierce: 4, split: 5 }),
];

const arcaneSpells = [
  arc("glass_skip", "跳晶", "轻弹连续反射三次，适合窄室。", "stitch", 7, 9, { bounces: 3 }),
  arc("stair_key", "阶梯钥", "短束瞬扫十二格，末端开凿一格。", "spark", 13, 12, { motion: "beam", dig: 1 }),
  arc("mirror_skein", "镜纱", "螺旋飞行，碰壁反弹两次。", "dart", 14, 16, { motion: "helix", bounces: 2 }),
  arc("bell_orbit", "环星铃", "绕身直到命中，以强推力打开缺口。", "ward", 18, 18, { motion: "orbit", push: 4 }),
  arc("star_purse", "引星囊", "短飞后聚怪，分出两颗微星。", "bud", 21, 13, { field: "gravity", split: 2 }),
  arc("folded_blade", "折页刃", "出手后返回，末端炸开四片刃光。", "crescent", 24, 16, { motion: "return", split: 4 }, burst(1.3, 10)),
  arc("hollow_pearl", "空心珠", "定在近处，敌人靠近时爆破开路。", "seed", 19, 11, { motion: "mine", dig: 2 }, burst(2, 18)),
  arc("echo_nail", "回声钉", "碰壁反射六次，命中时跳向两敌。", "wheel", 23, 17, { bounces: 6, chain: 2 }),
  arc("rift_scribe", "写隙笔", "贯穿九敌并额外开凿两格。", "lance", 31, 22, { pierce: 9, dig: 2 }),
  arc("twilight_gate", "暮色门", "瞬扫二十二格，在落点聚怪。", "ray", 32, 22, { motion: "beam", field: "gravity" }),
  arc("silk_comet", "流绢", "波形飞行，末端铺开治疗区。", "drift", 30, 17, { motion: "wave", field: "mend" }),
  arc("fault_star", "断层星", "逐渐加速，重爆后震开四格岩层。", "breach", 48, 18, { motion: "accelerate", dig: 4, push: 3 }, burst(2.8, 34)),
];

/**
 * 载荷占后续槽位，数字表示延时秒数。触发时机、张数与中文提示从同一处生成。
 * 定时触发先到先发，计时到了载体仍可继续飞行。
 */
function relay(
  carrier: ProjectileSpellDefinition, timing: "hit" | "death" | number, payloadDraws = 1,
): TriggerSpellDefinition {
  const condition = typeof timing === "number" ? timing + " 秒或命中时" : timing === "hit" ? "命中时" : "消散时";
  return {
    ...carrier, kind: "trigger", payloadDraws,
    hook: typeof timing === "number" ? "on-timer" : timing === "hit" ? "on-hit" : "on-death",
    ...(typeof timing === "number" ? { timerFrames: Math.round(timing * 60) } : {}),
    description: carrier.description + "，" + condition + "释放 " + payloadDraws + " 发载荷。",
  };
}

const relays = [
  relay(fire("brand_seal", "烫金封", "击退并引爆", "bell", 20, 9, { push: 1.5 }, burst(1.2, 8)), "hit"),
  relay(fire("fuse_braid", "双股引线", "加速前冲", "drift", 22, 8, { motion: "accelerate" }), 0.35, 2),
  relay(fire("last_coal", "余烬匣", "投下燃火伏雷", "seed", 19, 9, { motion: "mine", field: "burn" }), "death"),
  relay(ice("frost_letter", "霜函", "瞬扫十二格", "spark", 16, 7, { motion: "beam" }), "hit"),
  relay(ice("sleet_clock", "雪漏", "横摆并留霜", "dart", 17, 10, { motion: "wave", field: "frost" }), 0.5),
  relay(ice("winter_case", "冬藏", "近距炸开冰壳", "bud", 24, 8, { split: 2 }, burst(1.5, 10)), "death", 2),
  relay(storm("arc_bridge", "电桥", "连跳两敌", "lance", 23, 9, { chain: 2 }), "hit", 2),
  relay(storm("flash_wick", "闪烁芯", "穿透两敌", "stitch", 11, 6, { pierce: 2 }), 0.15),
  relay(storm("storm_cache", "雷藏", "远投并留置雷场", "stake", 24, 14, { motion: "mine", field: "storm" }), "death"),
  relay(grove("barbed_letter", "刺信", "直击吸血 20%", "dart", 15, 10, { leech: 0.2 }), "hit"),
  relay(grove("bud_watch", "含苞钟", "近投留置毒种", "seed", 21, 11, { motion: "mine", field: "venom" }), 0.8),
  relay(grove("leaf_satchel", "落叶袋", "回返并分出三叶", "crescent", 22, 14, { motion: "return", split: 3 }), "death"),
  relay(arc("quartz_key", "晶锁钥", "撞岩额外开凿两格", "bell", 18, 12, { dig: 2 }), "hit"),
  relay(arc("lunar_clock", "月相钟", "围身旋转", "ward", 24, 13, { motion: "orbit", pierce: 2 }), 0.65, 2),
  relay(arc("hidden_fold", "暗折页", "反弹两次并在末端聚怪", "drift", 23, 10, { bounces: 2, field: "gravity" }), "death"),
];

function formation(
  key: string, name: string, count: number, layout: CastFormation, manaCost: number, delay: number,
): MulticastSpellDefinition {
  const spacing = layout.kind === "ring" ? "均匀环射"
    : layout.kind === "parallel" ? "平行，间隔 " + layout.spacing + " 格"
    : "扇射，相邻夹角 " + Math.round(layout.spacing * 180 / Math.PI) + "°";
  return {
    id: "spell." + key, name, kind: "multicast", drawCount: count - 1, formation: layout,
    manaCost, castDelayDelta: delay, rechargeDelta: 0,
    description: "额外抽取 " + (count - 1) + " 发，后续同层弹体" + spacing + "。",
  };
}
function fan(degrees: number): CastFormation {
  return { kind: "fan", spacing: degrees * Math.PI / 180 };
}

const formations = [
  formation("split_quill", "分毫", 2, fan(12), 2, 0),
  formation("gull_wings", "鸥翼", 3, fan(28), 5, 0.03),
  formation("stage_curtain", "开屏", 5, fan(36), 13, 0.13),
  formation("tram_lines", "双轨", 2, { kind: "parallel", spacing: 0.8 }, 3, 0.01),
  formation("loom_rows", "排梭", 3, { kind: "parallel", spacing: 1.3 }, 7, 0.05),
  formation("floodgate", "垂帘", 4, { kind: "parallel", spacing: 2 }, 11, 0.09),
  formation("two_horizons", "前后照", 2, { kind: "ring" }, 3, 0),
  formation("cardinal_star", "四境星", 4, { kind: "ring" }, 9, 0.07),
  formation("star_dial", "六曜盘", 6, { kind: "ring" }, 15, 0.16),
];

type Alteration = Omit<ModifierSpellDefinition, "id" | "name" | "description" | "kind" | "manaCost" | "castDelayDelta" | "rechargeDelta">;

function alter(
  key: string, name: string, description: string, manaCost: number, effects: Alteration, castDelayDelta = 0, rechargeDelta = 0,
): ModifierSpellDefinition {
  return {
    id: "spell." + key, name, description, kind: "modifier",
    manaCost, castDelayDelta, rechargeDelta, ...effects,
  };
}

const alterations = [
  // 轨迹改写。后读的轨迹覆盖前者，穿透等附加属性继续保留。
  alter("silk_wave", "绢浪", "改为波形，弹体半径增加 35%。", 6, { weave: { motion: "wave" }, radiusMultiplier: 1.35 }),
  alter("spiral_reamer", "旋膛", "改为螺旋，额外开凿一格。", 9, { weave: { motion: "helix", dig: 1 } }),
  alter("echo_hook", "返钩", "折返并多穿一敌，直击减弱 15%。", 14, { weave: { motion: "return", pierce: 1 }, damageMultiplier: 0.85 }),
  alter("moon_guard", "卫月", "改为绕身，寿命延长 40%。", 17, { weave: { motion: "orbit" }, lifetimeMultiplier: 1.4 }, 0.09),
  alter("tailwind", "长风", "持续加速，初速降低 20%。", 5, { weave: { motion: "accelerate" }, speedMultiplier: 0.8 }),
  alter("nest_knot", "留巢", "短飞后原地留置，寿命翻倍。", 13, { weave: { motion: "mine" }, lifetimeMultiplier: 2 }, 0.03, 0.09),
  alter("straight_edge", "一线天", "改为瞬发光束，射程缩短 45%。", 23, { weave: { motion: "beam" }, lifetimeMultiplier: 0.55 }, 0.12),

  // 命中与终点行为。
  alter("mirror_rim", "镜缘", "多反弹两次，寿命增加 25%。", 9, { weave: { bounces: 2 }, lifetimeMultiplier: 1.25 }),
  alter("thread_eye", "穿针眼", "多穿两敌，半径缩小 20%。", 13, { weave: { pierce: 2 }, radiusMultiplier: 0.8 }),
  alter("arc_knot", "搭桥结", "额外连跳两敌，直击减弱 20%。", 15, { weave: { chain: 2 }, damageMultiplier: 0.8 }),
  alter("seed_shell", "裂种壳", "末端额外分出三枚碎片。", 16, { weave: { split: 3 } }, 0.06),
  alter("rock_teeth", "岩齿", "额外开凿三格，直击减弱 25%。", 12, { weave: { dig: 3 }, damageMultiplier: 0.75 }),
  alter("claret_loop", "绛环", "吸取直击伤害的 15% 回复生命。", 19, { weave: { leech: 0.15 } }, 0.06, 0.09),
  alter("anvil_mark", "砧印", "增加三点推力，弹速降低 15%。", 8, { weave: { push: 3 }, speedMultiplier: 0.85 }),
  alter("guiding_rune", "领航印", "追踪并多穿一敌，速度减半。", 24, { homing: true, speedMultiplier: 0.5, weave: { pierce: 1 } }, 0.04),
  alter("compass_back", "守背", "向身后发射，增加两点推力。", 4, { weave: { angleOffset: Math.PI, push: 2 } }),

  // 五系转化和终点场，元素与原始弹体独立。
  alter("kiln_dye", "窑朱", "转为火系，末端铺火场。", 17, { elementOverride: "fire", weave: { field: "burn" } }, 0.04),
  alter("rime_dye", "霜青", "转为冰系，末端铺霜场。", 15, { elementOverride: "ice", weave: { field: "frost" } }, 0.05),
  alter("storm_dye", "电金", "转为雷系，末端铺雷场。", 18, { elementOverride: "lightning", weave: { field: "storm" } }, 0.06),
  alter("moss_dye", "苔碧", "转为自然系，末端铺毒场。", 16, { elementOverride: "poison", weave: { field: "venom" } }, 0.05),
  alter("rift_dye", "隙紫", "转为奥术，末端聚拢敌人。", 19, { elementOverride: "arcane", weave: { field: "gravity" } }, 0.04),
  alter("spring_ink", "泉墨", "末端铺治疗区，直击减弱 30%。", 22, { weave: { field: "mend" }, damageMultiplier: 0.7 }, 0.12, 0.14),

  // 法力交换。净回蓝也只补到当前杖的上限，费用在整次施法中结算。
  alter("quiet_well", "静井", "回 12 法力，弹速降低 20%，出手稍慢。", -12, { speedMultiplier: 0.8 }, 0.13),
  alter("short_loan", "寸借", "回 8 法力，弹体寿命减半。", -8, { lifetimeMultiplier: 0.5 }),
  alter("pale_tithe", "褪色契", "回 19 法力，直击减弱 40%。", -19, { damageMultiplier: 0.6 }, 0, 0.07),
  alter("long_rest", "长眠", "回 27 法力，装填延长，弹体半径减半。", -27, { radiusMultiplier: 0.5 }, 0.06, 0.45),
  alter("banked_echo", "余响存息", "回 6 法力，增加一次反弹，延长装填。", -6, { weave: { bounces: 1 } }, 0, 0.19),

  // 体积、时序与形变。
  alter("wide_loom", "阔幅", "弹体半径翻倍，速度降低 30%。", 11, { radiusMultiplier: 2, speedMultiplier: 0.7 }),
  alter("fine_chisel", "精刻", "半径缩小 45%，直击增强 45%。", 9, { radiusMultiplier: 0.55, damageMultiplier: 1.45 }),
  alter("hour_fall", "坠时", "寿命缩至三成，直击增强 55%。", 10, { lifetimeMultiplier: 0.3, damageMultiplier: 1.55 }),
  alter("slow_moon", "迟月", "速度降至四成，寿命翻倍，半径增加 50%。", 12, { speedMultiplier: 0.4, lifetimeMultiplier: 2, radiusMultiplier: 1.5 }),
  alter("slip_knot", "脱扣", "出手提前 0.1 秒，直击减弱 15%。", 6, { damageMultiplier: 0.85 }, -0.1),
  alter("quick_wind", "快卷", "缩短装填 0.21 秒，速度降低 10%。", 13, { speedMultiplier: 0.9 }, 0.03, -0.21),
  alter("burst_wrap", "紧缠", "直击翻倍，速度减半，拉长施法间隔。", 24, { speedMultiplier: 0.5, damageMultiplier: 2 }, 0.2),
  alter("needle_rush", "疾缝", "弹速提高 60%，寿命缩短 40%，加快出手。", 10, { speedMultiplier: 1.6, lifetimeMultiplier: 0.6 }, -0.05),
];

/**
 * 林地炼金。每种介质先给一枚廉价投瓶，再给三种不同打法。
 * 接力在终点释放载荷，让第二发接触铺好的地面。浸染只替换介质，保留本层的元素和场。
 */
const infusions = [
  arc("spring_vial", "涌泉瓶", "洒出一汪清水。接雷导电，接冰冻结，接火化成蒸汽。", "vial", 8, 8, { medium: "water" }),
  storm("cloud_nail", "霆雨针", "雷针瞬扫十二格，在落点铺水导电，直击再跳一敌。", "spark", 24, 12, { motion: "beam", chain: 1, medium: "water" }),
  fire("mist_kettle", "雾鸣壶", "近投时推开目标，火焰将落点的水煮成蒸汽。", "bud", 17, 13, { push: 3, medium: "water" }),
  ice("frost_lily", "冰莲", "沿波纹飞行，落地凝水成冰，绽开四片冰瓣。", "bell", 26, 12, { motion: "wave", split: 4, medium: "water" }),
  relay(arc("tide_lock", "潮汐锁", "落点涌水，适合装入雷弧", "vial", 16, 8, { medium: "water" }), "death"),
  alter("water_coat", "淬水", "为同层后续弹体注水。雷可导电，冰可冻结，火可蒸发。", 6, { weave: { medium: "water" } }),

  arc("oil_flask", "灯油壶", "近投一壶灯油，用火点燃油面。", "bud", 8, 10, { medium: "oil" }),
  arc("seep_drill", "潜油锥", "螺旋撞岩，额外开凿两格，在缺口泼油。", "breach", 22, 14, { motion: "helix", dig: 2, medium: "oil" }),
  fire("wick_wheel", "飞芯轮", "碰壁反弹两次，在尽头洒油并点燃。", "wheel", 24, 14, { bounces: 2, medium: "oil" }),
  arc("black_tide", "墨潮", "埋下油罐，破裂时把敌人拉向油面。", "seed", 23, 9, { motion: "mine", field: "gravity", medium: "oil" }),
  relay(arc("lamp_fuse", "灯捻", "近距洒油，适合装入火绒团", "bud", 15, 9, { medium: "oil" }), "death"),
  alter("oil_coat", "蘸油", "为同层后续弹体蘸油。火系弹体会直接点燃落点。", 7, { weave: { medium: "oil" } }),

  grove("venom_pod", "毒露荚", "射出一枚种荚，落地流出毒液。用火引出毒焰。", "drift", 11, 9, { medium: "venom" }),
  grove("nightshade", "夜茄", "折返飞行，落点留毒液，直击吸取两成生命。", "crescent", 22, 14, { motion: "return", leech: 0.2, medium: "venom" }),
  fire("serpent_torch", "蛇焰", "加速扑向目标，引燃落点毒液，迸出三枚火星。", "drift", 29, 12, { motion: "accelerate", split: 3, medium: "venom" }),
  arc("adder_net", "缚蛇网", "沿波纹撒网，在毒液上展开引力场。", "bell", 28, 10, { motion: "wave", field: "gravity", medium: "venom" }),
  relay(arc("viper_seal", "蝰印", "击退近敌并泼出毒液，适合装入窑火针", "vial", 19, 10, { push: 1, medium: "venom" }), "death"),
  alter("venom_coat", "涂毒", "为同层后续弹体涂上毒液。遇火化作毒焰。", 9, { weave: { medium: "venom" } }),

  arc("resin_pearl", "凝脂珠", "树脂落地后拖慢敌人，遇冰结晶。", "vial", 10, 10, { medium: "resin" }),
  ice("pine_glass", "松晶", "冰弹激起树脂结晶，直击再连跳两敌。", "dart", 23, 11, { chain: 2, medium: "resin" }),
  arc("sap_halo", "琥珀环", "绕身拦截，击退近敌并铺下树脂。", "ward", 19, 13, { motion: "orbit", push: 2, medium: "resin" }),
  grove("pitch_bloom", "滞香", "远投一颗伏种，在树脂上展开毒雾。", "stake", 25, 10, { motion: "mine", field: "venom", medium: "resin" }),
  relay(arc("amber_case", "琥珀匣", "洒下树脂，分出两片碎屑，适合装入冰锥", "vial", 21, 10, { split: 2, medium: "resin" }), "death"),
  alter("resin_coat", "封脂", "为同层后续弹体裹上树脂，可减速，遇冰结晶。", 8, { weave: { medium: "resin" } }),
];

export const WEAVE_SPELLS: SpellDefinition[] = [
  ...fireSpells, ...iceSpells, ...stormSpells, ...groveSpells, ...arcaneSpells,
  ...relays, ...formations, ...alterations, ...infusions,
];
