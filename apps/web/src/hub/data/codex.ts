import { ARCANE_GUARDIAN, ENEMY_ROSTER, SPELLS } from "@spellweft/game-data";
import { GUARDIAN_BOSS_PLAN, resolveAttacks, type EnemyAttackKind } from "@spellweft/combat-core";
import { BIOME_SPAWN_TABLE, keeperForBiome, pressureForBiome } from "../../game/biomeContent";
import { eliteBiome, eliteBiomes, eliteDefinition, eliteId, eliteInfo } from "../../game/expedition/elites";
import { FINAL_HP } from "../../game/expedition/progress";
import { biomeLabel, permanentBonuses } from "../adapters/progressionAdapter";
import { openingWand, previewLoadout } from "../components/wand/loadout";
import { STARTING_WAND, questsFor, type HubProfile } from "./content";
import { normalizeSlots } from "./wandCollection";

import { PRACTICE_WAND, TRIAL_PATTERNS } from "./spellPatterns";

interface Pattern { title: string; ids: string[]; text: string; practice?: boolean }

export const patterns: Pattern[] = [
  { title: "冬雷三叠", ids: ["spell.icicle", "spell.spark", "spell.spark_bolt"],
    text: "三张起始法术分三次出手。沿怪群边缘移动，观察每一发和下一轮充能之间的空隙。" },
  { title: "双星破冰", ids: ["spell.double", "spell.icicle", "spell.spark"],
    text: "让双重施法先读两张攻击法术，把冰锥和雷弧压进同一次出手。适合冲刺脱身后迅速还击。" },
  { title: "烬心", ids: ["spell.sharpen", "spell.fireball"],
    text: "先放伤害增强，再接火球。瞄准挤在一起的敌人，利用爆炸清出一条退路。" },
  { title: "弦外霜", ids: ["spell.trigger", "spell.icicle", "spell.spark_bolt"],
    text: "命中触发弹携带冰锥，火花弹留给下一次出手。尽量让第一发打中目标，别把冰锥带出射程。" },
  ...TRIAL_PATTERNS.map(({ name, slots, text }) => ({ title: name, ids: slots, text, practice: true })),
];

/** 入门组合用学徒杖，进阶组合展示试射配置，标清练习与收藏的差别。 */
export function readPattern(profile: HubProfile, pattern: typeof patterns[number]) {
  const wand = pattern.practice ? PRACTICE_WAND : openingWand(STARTING_WAND, permanentBonuses(profile));
  const slots = normalizeSlots(pattern.ids, wand.capacity);
  return {
    wand,
    preview: previewLoadout(wand, slots),
    missing: pattern.ids.filter(id => !profile.meta.library.unlocked.includes(id)).map(id => SPELLS[id].name),
  };
}

export const lessons = [
  { name: "第一场遭遇", art: "magic-cards", lead: "先练习绕开怪群，再尝试手动瞄准。",
    notes: [
      ["移动与施法", "用 WASD 移动。自动模式会寻找目标。按 F 切到手动瞄准，按住鼠标左键施法。"],
      ["躲避与还击", "按空格或 Shift 冲刺，横穿敌人的进攻路线。用 E 和 Q 施放角色技能。升级时按 1、2、3 选择强化。"],
      ["恢复生命", "出发前从仓库带上治疗药剂，受伤后按 H 或点击战斗界面的「治疗药剂」。生命已满时不会消耗。"],
    ], action: "准备出发", path: "/adventure/prepare" },
  { name: "法杖与织式", art: "wand-rack", lead: "先看施法顺序，再看单张伤害。",
    notes: [
      ["从左往右读", "在顺序法杖上，将修正器放在投射物前。把二者顺序对调，再看施法预览，就能发现哪张修正器落了空。"],
      ["洗牌与常驻", "洗牌法杖装填时会重新排列抽取顺序。常驻法术每次都先读，不占普通槽位。记得至少装入一张能攻击的法术。"],
      ["带回收藏", "拾取新杖后击败守卫，才能将它带回大厅。带出时仅保留永久库里已解锁且不重复的法术。"],
    ], action: "查看组合", path: "/grimoire" },
  { name: "探索与破墙", art: "rune-slab", lead: "不要把一面墙当作死路。",
    notes: [
      ["读地图", "按 M 查看区域和地点，靠近可互动地点后按 G 调查。地图打开时战斗仍会继续。"],
      ["打开缺口", "用碎石爆破轰击可破坏的岩壁。开一条近路也会失去掩体，先确认墙后有没有远程敌人。"],
      ["祭坛抉择", "祭坛给出选择时，按 Z 稳妥领取，按 X 冒险引战。缺少药剂时先留好退路。"],
    ], action: "查看区域与敌人", path: "/journal/exploration" },
  { name: "守卫与结算", art: "hourglass", lead: "击败" + ARCANE_GUARDIAN.name + "才能获胜。",
    notes: [
      ["收集猎印", "清理怪群、解开踏盘或搜寻宝箱，积累猎场线索。每段击败一名狩猎精英可得一枚猎印，前两段从中继门选择下一片区域。"],
      ["准备迎战", "集齐三枚猎印，做好补给，再去终战祭坛唤醒遗迹守卫。"],
      ["躲开震地", "别贴着墙角迎战。看到震地预警时立刻冲出范围，留意坍塌后的通路，等守卫出招后再反击。"],
      ["返回大厅", "胜利可以带回全部材料。阵亡时矿石和魔晶各保留一半，向下取整，特殊结晶全部遗失。回到工坊研究新的永久法术。"],
    ], action: "前往研究台", path: "/workshop/research" },
  { name: "生灵图鉴", art: "quill-ink", lead: "从低语森林里的第一丛苔藓开始观察。",
    notes: [
      ["留下记录", "靠近敌人或将其击败，结束冒险回到大厅后，剪影就会变成画像。同种敌人在一局里相遇多次，只算一局。"],
      ["寻找精英", "猎场的狩猎精英会留下猎印。巢穴与封印宝库另有守卫，击败整队可取走战利品。"],
      ["阅读预警", "来不及看清敌人招式时，先冲出预警范围。回来查阅它的蓄力时间，下一次就知道何时反击。"],
    ], action: "翻开生灵图鉴", path: "/journal/bestiary" },
  { name: "星灵伙伴", art: "celestial-model", lead: "出发前，先去角色页认识星灵伙伴。",
    notes: [
      ["星灵同行", "在角色页查看星灵伙伴，根据准备携带的法杖与法术安排同行伙伴。"],
      ["强化织者", "每位织者单独积累技能点。用同一位织者完成两次冒险就能升一级，放弃不计入。"],
    ], action: "前往角色页", path: "/characters" },
] as const;

/** 图鉴的提示语与战斗数值分开。种类按基础定义登记，不把同种强化个体重复列入收集数。 */
const tracks = [
  { id: "enemy.slime", trace: "圆形苔印", role: "跃击", color: "#aee995",
    clue: "林间空地有一串深浅不一的圆印。沿着草地边缘走，留意快要跳起来的影子。",
    tip: "它会先收紧身体，再沿直线扑向你。等预警出现再横移，趁它落地时还击。" },
  { id: "enemy.chaser", trace: "焦黑爪痕", role: "追咬", color: "#ffaf73",
    clue: "一对细长的焦痕从林缘拐入小径。顺着路走，别让灌木挡住脚下。",
    tip: "它靠近后会停下来蓄力。沿弧线退向空地，把它带离挡路的岩角，再转身施法。" },
  { id: "enemy.archer", trace: "残箭", role: "狙击", color: "#efd79e",
    clue: "断箭嵌在岩壁的同一侧。换一处掩体，找出箭射来的方向。",
    tip: "让岩柱挡住第一箭。趁它重新拉弓时绕出掩体，优先处理射程内的弓手。" },
  { id: "enemy.hexer", trace: "紫色余辉", role: "远射", color: "#c9aeff",
    clue: "狭道尽头有一束紫光时明时暗。靠近拐角时，给自己留一条横移的路。",
    tip: "它会保持距离发射魔弹。横穿射线接近它，在狭道中先退到转角，避免正面换血。" },
  { id: "enemy.mage", trace: "灰烬符环", role: "爆发", color: "#83dfef",
    clue: "地上有一圈散落的灰烬。靠近时，留意由远处飞来的法球。",
    tip: "法球可以借墙挡住。贴近时注意脚下的范围预警，先冲出圆环，再从侧面还击。" },
  { id: "enemy.crystal_brute", trace: "裂石深印", role: "重锤", color: "#b8b7ff",
    clue: "矿石之间留着很深的拳印。调查精英巢穴，或在封印宝库选择冒险引战。",
    tip: "看到直线就侧闪。冲撞停下后先看它有没有举锤，退出震地圈再上前反击。" },
  { id: "enemy.fungal_queen", trace: "发光孢子", role: "散射", color: "#f7aee8",
    clue: "菌伞下飘着淡紫色的粉末。调查精英巢穴，或在封印宝库选择冒险引战。",
    tip: "先拉开距离，从扇形孢子之间穿过。近身爆发蓄力时离开圆环，避开后再逼近。" },
  { id: "enemy.guardian", trace: "碎裂星冠", role: "阶段战", color: "#ffcf77",
    clue: "猎印会让碎裂的星冠重新亮起。集齐三枚猎印，前往终战祭坛唤醒它。",
    tip: "横穿冲锋路线，借石柱遮挡弹幕。半血后进入第二阶段，注意震地的圆环，冲锋结束还会紧接弹幕。" },
] as const;

// 旧图录的编号不变。同种生灵在远征各段共用战绩，三档生命均取实战定义。
const hunts = eliteBiomes.map(biome => {
  const { trace, role, color, clue, tip } = eliteInfo(biome);
  return { id: eliteId(biome), biome, trace, role, color, clue, tip };
});

const attackNames: Record<EnemyAttackKind, string> = {
  melee: "近身攻击", shoot: "远射", bolt: "法球", rush: "突进", aoe: "范围爆发", barrage: "扇形弹幕", charge: "冲锋",
};

const namedAttacks: Record<string, string> = {
  "slime.flop": "扑击", "slime.rush": "跃击", "archer.shoot": "射箭", "mage.nova": "近身爆发",
  "brute.hammer": "震地重锤", "brute.rush": "短程冲撞", "queen.petals": "孢子散射", "queen.spore": "孢子爆发",
  "guardian.slam": "震地 · 二阶段", "guardian.charge": "冲锋", "guardian.barrage": "星冠弹幕",
};

const routeNotes: Record<string, string> = {
  forest: "沿林间旧道前进。遇到追兵时，在岔路口横移，给冲刺留出空间。",
  frontier: "留意两片地貌的交界。边走边清理身后的追兵，避免被两侧夹击。",
  mine: "进入狭道前先找出口。靠岩角躲开箭矢，挖墙时留一段掩体。",
  fungal: "从空地边缘接近怪群，沿着菌伞之间的空隙避开近身爆发。",
  ice: "远程敌人密集。借冰壁遮挡视线，等第一轮弹丸飞过再穿行。",
  ruins: "借断墙分开追兵与射手。想在墙上开口时，先看好能绕回去的路。",
  abyss: "沿裂隙一侧移动，先清掉能封住退路的射手，再去调查地点。",
};

export const regions = Object.entries(BIOME_SPAWN_TABLE).map(([id, entries]) => ({
  id, name: biomeLabel(id), tier: pressureForBiome(id).tier,
  route: routeNotes[id],
  keeperId: keeperForBiome(id)?.id,
  huntId: hunts.find(hunt => hunt.biome === id)?.id,
  enemies: entries.flatMap(entry => {
    const enemy = ENEMY_ROSTER[entry.id];
    const guide = tracks.find(track => track.id === entry.id);
    return !enemy || enemy.isBoss ? [] : [{ id: enemy.id, name: enemy.name, hp: enemy.maxHp,
      tip: guide?.tip ?? "看清预警范围后再出手。" }];
  }),
})).sort((a, b) => a.tier - b.tier);

const species = [...tracks, ...hunts].flatMap(track => {
  const biome = eliteBiome(track.id);
  const enemy = biome ? eliteDefinition(biome, 1) : ENEMY_ROSTER[track.id];
  if (!enemy) return [];
  const habitats = regions.filter(region =>
    region.huntId === enemy.id || region.keeperId === enemy.id || region.enemies.some(member => member.id === enemy.id));
  const hp = enemy.isBoss ? FINAL_HP : enemy.maxHp;
  const stageHp = biome ? [hp, eliteDefinition(biome, 2).maxHp, eliteDefinition(biome, 3).maxHp] : undefined;
  const tactics = biome ? eliteInfo(biome).tactics : [];
  return [{
    ...track, name: enemy.name, hp, stageHp, habitats,
    rank: biome ? "狩猎精英" : enemy.isBoss ? "最终首领" :
      habitats.some(region => region.keeperId === enemy.id) ? "巢穴守卫" : "常见生灵",
    attacks: (enemy.id === GUARDIAN_BOSS_PLAN.definitionId ? GUARDIAN_BOSS_PLAN.attacks : resolveAttacks(enemy)).map(a => ({
      id: a.id, name: biome ? (tactics.find(t => t.id === a.id)?.label ?? attackNames[a.kind]) +
        (a.minPhase === 2 ? " · 二阶段" : "") : namedAttacks[a.id] ?? attackNames[a.kind], seconds: a.windup,
      shape: a.shape,
    })),
  }];
});

/** 旧档没有明细时只给线索。总击杀、造访地域和上一局胜负都不能替代目击记录。 */
export function creaturePages(profile: HubProfile) {
  return species.map((specimen, index) => {
    const record = profile.bestiary?.[specimen.id];
    const known = !!record && Number.isSafeInteger(record.journeys) && record.journeys > 0 &&
      Number.isSafeInteger(record.kills) && record.kills >= 0;
    return {
      ...specimen, number: String(index + 1).padStart(2, "0"), known,
      journeys: known ? record.journeys : 0, kills: known ? record.kills : 0,
    };
  });
}

export type CreaturePage = ReturnType<typeof creaturePages>[number];

/** 只在同一档案从地域跳至生灵或反向时消费一次，不修改存档。 */
const bookmarks = new WeakMap<HubProfile, { page: "bestiary" | "exploration"; id: string }>();
export function bookmarkJournal(profile: HubProfile, page: "bestiary" | "exploration", id: string) {
  bookmarks.set(profile, { page, id });
}
export function takeJournalBookmark(profile: HubProfile, page: string): string | undefined {
  const previous = bookmarks.get(profile);
  bookmarks.delete(profile);
  return previous?.page === page ? previous.id : undefined;
}

export {questsFor as journalQuests};
