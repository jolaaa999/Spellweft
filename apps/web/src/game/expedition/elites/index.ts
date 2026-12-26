import type { CombatState, EnemyAttackSpec, EnemyDefinition } from "@spellweft/combat-core";
import type { ExpeditionBiome } from "../types";

interface Technique extends EnemyAttackSpec {
  label: string;
  evade: string;
}

interface Hunt {
  name: string;
  color: string;
  role: string;
  trace: string;
  clue: string;
  cue: string;
  tip: string;
  radius: number;
  speed: number;
  archetype: "slime" | "archer" | "mage";
  preferred: number;
  retreat: number;
  resist: number;
  hpScale: number;
  tactics: Technique[];
}

/** 命中半径、预警和投射物都从同一招生成。仅在建立内容表时运行。 */
function shot(id: string, label: string, kind: "shoot" | "bolt" | "barrage", damage: number,
  speed: number, minRange: number, maxRange: number, windup: number, cooldown: number,
  recovery: number, count = 1, spread = 0): Technique {
  const fan = kind === "barrage";
  const radius = fan ? .28 : .34;
  return {
    id, label, kind, damage, minRange, maxRange, windup, cooldown, recovery, radius,
    evade: fan ? "穿过弹隙" : "横移躲开",
    shape: fan ? "fan" : "line", telegraphRadius: maxRange,
    ...(fan && { count, spread }),
    projectile: { damage, radius, speed, lifetime: (maxRange + 3) / speed },
  };
}

function slam(id: string, label: string, damage: number, maxRange: number, radius: number,
  windup: number, cooldown: number, recovery: number): Technique {
  return { id, label, kind: "aoe", shape: "ring", evade: "离开圆环", damage,
    minRange: 0, maxRange, radius, telegraphRadius: radius, windup, cooldown, recovery };
}

function close(id: string, label: string, damage: number, reach: number,
  windup: number, cooldown: number, recovery: number): Technique {
  return { id, label, kind: "melee", shape: "circle", evade: "退到圈外", damage,
    minRange: 0, maxRange: reach, radius: reach, whiffRange: reach, telegraphRadius: reach,
    windup, cooldown, recovery };
}

function rush(id: string, label: string, damage: number, minRange: number, speed: number,
  duration: number, radius: number, windup: number, cooldown: number, recovery: number): Technique {
  const distance = speed * duration;
  return { id, label, kind: "rush", shape: "line", evade: "横向闪避", damage,
    minRange, maxRange: distance + .65, radius, telegraphRadius: distance,
    dashSpeed: speed, dashDuration: duration, windup, cooldown, recovery };
}

// 一段就能应对远近两种距离。半血招式使用同一个冷却表，仍需满足射程、视线和完整前摇。
const hunts: Record<ExpeditionBiome, Hunt> = {
  forest: {
    name: "枝灯鹿王", color: "#bce781", role: "突进", trace: "发芽的蹄印",
    clue: "树根间的蹄印里冒出了嫩芽。去低语森林的猎场，找一盏在树枝之间晃动的金灯。",
    cue: "低头时横移，半血后留意脚下的荆棘。",
    tip: "低头时横移，扬角时后退。半血后枝灯会在你脚下催生荆棘，走出圆环再回头。",
    radius: .79, speed: 3.15, archetype: "slime", preferred: 1.85, retreat: 0, resist: .86, hpScale: 1,
    tactics: [
      rush("stag.run", "穿林", 14, 2.65, 15, .56, .79, .92, 4.5, .7),
      close("stag.toss", "挑角", 13, 2.85, .78, 2.15, .53),
      { ...slam("stag.briar", "荆棘", 16, 12, 2.55, 1.56, 5.4, .65), minPhase: 2 },
    ],
  },
  mine: {
    name: "熔钻甲王", color: "#ffa960", role: "破阵", trace: "螺旋凿痕",
    clue: "成串的凿痕通向深凿矿脉的猎场。每道螺旋的尽头都嵌着一粒滚烫的铜珠。",
    cue: "侧闪钻头，背甲张开时穿过弹隙。",
    tip: "直线预警亮起时躲向钻头两侧，贴近就留意钳击。半血后背甲张开，碎矿会扇形飞散。",
    radius: .88, speed: 2.55, archetype: "slime", preferred: 1.65, retreat: 0, resist: .94, hpScale: 1.08,
    tactics: [
      rush("auger.bore", "凿岩", 17, 2.45, 12, .53, .88, 1.02, 4.6, .82),
      close("auger.pinch", "钳击", 15, 2.62, .81, 2.45, .53),
      shot("auger.slag", "熔矿", "bolt", 12, 12, 6.2, 13, .88, 3.1, .47),
      { ...shot("auger.shards", "碎矿", "barrage", 9, 10, 2.8, 11, 1.1, 4, .61, 5, 1.71), minPhase: 2 },
    ],
  },
  fungal: {
    name: "烛孢月蛾", color: "#ff9bcb", role: "封路", trace: "烛色鳞粉",
    clue: "菌伞背面粘着一层细密的粉。沿着粉迹去菌潮秘境的猎场，抬头找两弯月牙。",
    cue: "先躲孢爆，收翼时横移避开快针。",
    tip: "扇形孢子飞得慢，先看脚下的孢爆圈。半血后它会收翼射出快针，穿过弹隙后继续横移。",
    radius: .72, speed: 2.92, archetype: "mage", preferred: 7.8, retreat: 4.25, resist: .8, hpScale: .94,
    tactics: [
      shot("moth.dust", "散粉", "barrage", 8, 7.65, 3.6, 13.5, 1.12, 3.85, .41, 7, 1.94),
      slam("moth.bloom", "孢爆", 15, 10.5, 2.95, 1.72, 4.9, .48),
      { ...shot("moth.needle", "烛针", "bolt", 11, 18, 0, 13.5, .77, 2.6, .53), minPhase: 2 },
    ],
  },
  ice: {
    name: "霜矛雪鸮", color: "#89eaff", role: "狙击", trace: "冰纹翎羽",
    clue: "霜寂冰域的猎场里插着一根比肩膀还高的冰羽。冰面上有一对深深的爪印。",
    cue: "借冰柱挡矛，半血后横移躲开俯冲。",
    tip: "绕冰柱躲开远射。贴近时留意横开的翼刃，半血后它会收起双翼俯冲，横穿直线后追击。",
    radius: .75, speed: 3.27, archetype: "archer", preferred: 10.6, retreat: 6.25, resist: .84, hpScale: .96,
    tactics: [
      shot("owl.spear", "霜矛", "shoot", 15, 19.2, 5.15, 14, .96, 2.22, .45),
      shot("owl.wing", "翼刃", "barrage", 10, 11.2, 0, 6.45, .95, 3.45, .56, 5, 2.15),
      { ...rush("owl.dive", "俯冲", 16, 3.1, 18, .59, .75, .91, 5.3, .76), minPhase: 2 },
    ],
  },
  ruins: {
    name: "暮钟司铎", color: "#ffda7b", role: "震地", trace: "裂纹钟舌",
    clue: "残响遗迹的猎场里倒着半截钟楼，断墙上有深浅不一的锤痕。晚风吹来时，空钟也会响。",
    cue: "走出震地圆环，借断墙挡住扇形音刃。",
    tip: "敲钟时走出脚下的圆环，挥锤时退到它的身外。半血后的钟声还会化作扇形音刃，借断墙挡住。",
    radius: .84, speed: 2.6, archetype: "slime", preferred: 2.1, retreat: 0, resist: .92, hpScale: 1.05,
    tactics: [
      slam("bell.toll", "钟鸣", 18, 13, 3.26, 1.83, 4.35, .62),
      close("bell.swing", "横锤", 17, 3.42, 1.05, 2.72, .64),
      { ...shot("bell.echo", "回响", "barrage", 10, 11.8, 2, 13, 1.21, 3.45, .48, 7, 2.24), minPhase: 2 },
    ],
  },
  abyss: {
    name: "夜潮星鳐", color: "#cfa1ff", role: "游猎", trace: "星砂尾迹",
    clue: "深渊裂隙的猎场边，星砂时聚时散。看清那道弧形尾迹，别把背上发亮的星点当成远处的灯。",
    cue: "贴地时横移，尾刺抬起时走出漩涡。",
    tip: "它会贴地掠过，再回身射出星芒。半血后尾刺抬起时立刻移出脚下漩涡，留一次冲刺躲下一次掠袭。",
    radius: .82, speed: 3.4, archetype: "mage", preferred: 6.75, retreat: 3.25, resist: .87, hpScale: 1,
    tactics: [
      rush("ray.glide", "掠袭", 15, 2.5, 17, .46, .82, .82, 4.05, .5),
      shot("ray.star", "星芒", "bolt", 12, 14.4, 0, 13.45, .82, 2.5, .4),
      { ...slam("ray.tide", "夜潮", 17, 12, 2.85, 1.65, 4.9, .58), minPhase: 2 },
    ],
  },
};

export const eliteBiomes = Object.keys(hunts) as readonly ExpeditionBiome[];
export const eliteId = (biome: ExpeditionBiome) => "enemy.elite_" + biome;
const byId = new Map(eliteBiomes.map(biome => [eliteId(biome), biome] as const));
// 对应地貌的补位招式。招式进入原选招表，仍执行完整预警、视线与冷却。
const specials:Record<ExpeditionBiome,Technique>={
  forest:shot("stag.seeds","角灯散种","barrage",9,10.8,3.25,13,1.04,4.1,.54,5,1.39),
  mine:slam("auger.seam","爆裂矿脊",16,12.8,2.52,1.42,5.35,.6),
  fungal:rush("moth.swoop","逐火振翅",13,3.4,12,.55,.76,.96,4.5,.65),
  ice:slam("owl.hail","坠羽冰障",15,13.9,2.15,1.38,4.85,.47),
  ruins:shot("bell.peal","裂地余音","bolt",13,14.8,3.2,14,.94,3.4,.56),
  abyss:shot("ray.fan","星河分流","barrage",9,10.2,1.5,12.3,1.11,4.1,.52,6,1.84),
};
const techniques = new Map(eliteBiomes.flatMap(biome => [...hunts[biome].tactics,specials[biome]].map(t => [t.id, t] as const)));

export function isExpeditionElite(id: string): boolean { return byId.has(id); }
export function eliteBiome(id: string) { return byId.get(id); }
export function eliteInfo(biome: string) {
  return hunts[Object.hasOwn(hunts, biome) ? biome as ExpeditionBiome : "forest"];
}
export function eliteName(biome: string): string { return eliteInfo(biome).name; }
export function eliteTip(biome: string): string { return eliteInfo(biome).cue; }
export function eliteTell(attackId: string): string | undefined {
  const t = techniques.get(attackId);
  return t ? t.label + " · " + t.evade : undefined;
}

/** 同物种共用一个图鉴键和模型。核心会按 ID 缓存 AI 参数，所以只调整实体自身的数值和攻击表。 */
export function eliteDefinition(biome: string, rank: number, advanced=true): EnemyDefinition {
  const key = Object.hasOwn(hunts, biome) ? biome as ExpeditionBiome : "forest";
  const h = hunts[key];
  const i = rank >= 3 ? 2 : rank >= 2 ? 1 : 0;
  const options=advanced?[...h.tactics,specials[key]]:h.tactics;
  const attacks = options.map(({ label: _label, evade: _evade, ...a }) => {
    const damage = Math.round(a.damage * (advanced?[1.08,1.19,1.32]:[1,1.09,1.18])[i]);
    return { ...a, damage, cooldown:advanced?a.cooldown*.925:a.cooldown, ...(a.projectile && { projectile: { ...a.projectile, damage } }) };
  });
  const first = attacks[0];
  const projectile = attacks.find(a => a.projectile)?.projectile;
  return {
    id: eliteId(key), name: h.name, color: h.color, isBoss: false,
    maxHp: Math.round((advanced?[2340,4580,7540]:[1650,3500,6000])[i] * h.hpScale), xp: [55, 85, 120][i],
    speed: h.speed, radius: h.radius, archetype: h.archetype,
    behavior: h.archetype === "slime" ? "melee" : "ranged",
    attackDamage: first.damage, attackRange: first.maxRange, attackCooldown: first.cooldown,
    windup: first.windup, preferredRange: h.preferred, ...(projectile && { projectile: { ...projectile } }),
    attacks,
    ai: { aggroRange: 23, leashRange: 34, patrol: false, preferredRange: h.preferred, retreatRange: h.retreat,
      // 连续命中时也能进入前摇。保留受击闪色、姿态和击退，避免高频弹幕逐步刷新硬直。
      strafe: .72, hurtStagger: 0, knockbackResist: h.resist, enrageAt: .5, enrageCooldownScale: .77,
      separation: 1.8 },
  };
}

/** 仅改变个体的选招阶段。沿用战斗快照中的 phase，读档不重置冷却、蓄力、暴击或守卫。 */
export function beforeStepElitePhase(state: CombatState): void {
  if (state.run.phase !== "playing") return;
  for (const e of state.enemies) {
    if (!e.alive || e.isBoss || e.ai.phase !== 1 || !isExpeditionElite(e.definitionId)) continue;
    if (e.hp <= 0 || e.hp > e.maxHp * e.params.enrageAt) continue;
    e.ai.phase = 2;
    e.ai.recoveryLeft = Math.max(e.ai.recoveryLeft, .55);
  }
}
