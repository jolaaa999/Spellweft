import type { WandDefinition } from "@spellweft/spell-core";

/** 组合手记和试法庭共用的练习配置，不写入收藏。 */
export const PRACTICE_WAND: WandDefinition = {
  id: "trial.court", name: "观星练习杖", capacity: 9, spellsPerCast: 1, castDelay: 0.26,
  manaMax: 320, manaRegen: 105, rechargeTime: 0.42, spread: 0, shuffle: false,
};

export const ARRANGEMENTS = [
  { id: "rank", name: "纵列", hint: "穿透前排，或让闪电跳向左右两翼。" },
  { id: "orbit", name: "包围", hint: "靠近的靶子适合环射、旋绕与击退。" },
  { id: "wall", name: "岩壁", hint: "岩层会挡住投射物。用反弹、挖掘或爆破打开缺口。" },
  { id: "tide", name: "群潮", hint: "移动的幻影会围攻你。试试击败触发、冲刺和主动技能。" },
  { id: "evade", name: "反击", hint: "提示亮起，按住 W 或 S 再按 Shift，也可以点击冲刺。闪过直箭、落圈和扇射，收齐三枚印记。" },
] as const;
export type Arrangement = typeof ARRANGEMENTS[number]["id"];

export const TRIAL_PATTERNS = ([
  { name: "霜雷交织", mode: "rank", ids: ["fuse_braid", "blue_comet", "storm_choir"],
    hint: "双股引线同时放出冰枪与雷弧。",
    text: "让双股引线带着冰枪和雷矛穿过前排。命中或飞行 0.35 秒就会释放，后排的目标也会被雷弧击中。" },
  { name: "六曜花火", mode: "orbit", ids: ["star_dial", "ember_skein", "floe_disc", "volt_lance", "ash_kite", "thorn", "star_purse"],
    hint: "六向齐射，跟着回旋弹穿过空隙。",
    text: "同时向六个方向出手。留意折返的烬纸鸢和引星囊的落点，沿着聚拢后的空隙移动。" },
  { name: "裂石回声", mode: "wall", ids: ["tram_lines", "glass_chisel", "echo_nail", "forge_hammer"],
    hint: "先用琉璃凿开口，再挥锤扩宽。",
    text: "琉璃凿先在墙上开口，回声钉与它并排飞出。下一锤会炸开更大的通道。" },
  { name: "落叶回环", mode: "orbit", ids: ["cardinal_star", "leaf_satchel", "ember_halo", "hail_cradle", "vine_cage", "drift_snow"],
    hint: "先聚怪，再铺开回旋的冰雪。",
    text: "把回旋和聚怪分到不同方向。靠近藤牢的落点，等回雪在周围铺开减速区。" },
  { name: "雪后燎原", mode: "rank", ids: ["sleet_clock", "winter_case", "magma_lens", "furnace_wake"],
    hint: "等冬藏消散，观察嵌套的火焰。",
    text: "雪漏先放出冬藏。等冰壳消散，熔金镜和炉心尾焰才会从里面冲出来。" },
  { name: "月轮叠影", mode: "orbit", ids: ["lunar_clock", "static_crown", "hail_cradle", "quiet_well", "ember_halo"],
    hint: "贴身旋绕，靠静井回蓝。",
    text: "贴身绕行的月相钟装着静电冠和雹篮。第二次出手靠静井回蓝，再放出炽羽轮。" },
  { name: "潮生引雷", mode: "rank", ids: ["tide_lock", "spark", "cloud_nail"],
    hint: "铺水后放雷，电流沿积水传开。",
    text: "潮汐锁落地铺水，再从水面发出雷弧。细电沿着相连的水洼扩散，霆雨针接手第二次施法。" },
  { name: "松脂琉璃", mode: "rank", ids: ["amber_case", "icicle", "sap_halo", "pine_glass"],
    hint: "铺下树脂，再用冰锥凝出琉璃。",
    text: "先用琥珀匣洒下树脂，随后的冰锥使它结晶。走进敌群，贴身释放琥珀环。" },
  { name: "油灯长街", mode: "rank", ids: ["lamp_fuse", "ember_skein", "oil_coat", "kiln_pin"],
    hint: "灯捻先铺油，火绒团随后点燃。",
    text: "第一发灯捻铺开油面，载荷从落点点燃它。蘸油后的窑火针可以在远处再点起一盏灯。" },
  { name: "蛇影流萤", mode: "rank", ids: ["viper_seal", "kiln_pin", "adder_net", "serpent_torch"],
    hint: "用火引燃毒池，再把靶子拖入。",
    text: "让窑火针引燃毒液。缚蛇网把靶子拖向毒池，蛇焰在落点炸出三枚火星。" },
  { name: "霜林雾汐", mode: "rank", ids: ["spring_vial", "frost_lily", "water_coat", "ember_skein"],
    hint: "结冰后再放火，冰面升起蒸汽。",
    text: "清水先在地面铺展。冰莲冻结水面，来一发淬水的火绒团，看冰面化作短暂的蒸汽。" },
] satisfies { name: string; mode: Arrangement; ids: string[]; hint: string; text: string }[]).map(({ name, mode, ids, hint, text }) => ({
  name, mode, hint, text, slots: ids.map(id => "spell." + id),
}));
