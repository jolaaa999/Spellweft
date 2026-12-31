import { advanceWards,guardReadout,startWards } from "../../game/expedition/wards/director";
import type { GuardReadout } from "../../game/expedition/wards/types";
import { beforeStepElitePhase,eliteDefinition,eliteTell } from "../../game/expedition/elites";
import type { ExpeditionBiome } from "../../game/expedition/types";
import { practicePlan } from "../../game/draft/practice";
import { castAdventureSkill, stepAdventure } from "../../game/draft/adventure";
import { Riposte, ripostePlan } from "../../game/draft/riposte";
import { RiposteDrill, type DrillReadout } from "./riposteDrill";
import { drink, type Clocks } from "../../game/draft/effects";
import { bindCriticalGifts } from "../../game/draft/criticalGifts";
import { bindResonance, resonanceView } from "../../game/draft/resonance/score";
import type { ResonanceView } from "../../game/draft/resonance/types";
import { treeForWeaver } from "../../game/characterSnapshot";
import { buildSkillSpec } from "../../game/characterSkills";
import { computeSkillRuntime, createCharacterProgress } from "@spellweft/progression-core";
import { SLIME } from "@spellweft/game-data";
import { PLAY_SPELLS as SPELLS } from "../../game/draft/pacedSpells";
import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import { createCombatState, criticalProfile, drainEvents, skillReadyIn, spawnEnemy, vec3, vec3Normalize, type SkillCastSpec,
  type CombatState, type EnemyState, type SurfaceProduct, type TerrainService, type Vec3 } from "@spellweft/combat-core";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService } from "@spellweft/world-runtime";
import type { TrialSession } from "../state/trySpell";

import { PRACTICE_WAND, TRIAL_PATTERNS, type Arrangement } from "../data/spellPatterns";

export { PRACTICE_WAND, ARRANGEMENTS, TRIAL_PATTERNS, type Arrangement } from "../data/spellPatterns";
export const STEP = 1 / 60;

/** 单张修正、编队或触发牌需要搭配弹体。明确返回自动补入的部分，正式装配永不代填。 */
export function demoSlots(id: string): string[] {
  const spell = SPELLS[id];
  if (!spell) return [];
  const count = spell.kind === "modifier" ? 1 : spell.kind === "multicast"
    ? 1 + spell.drawCount : spell.kind === "trigger" ? spell.payloadDraws : 0;
  const shots = ["spell.spark_bolt", "spell.icicle", "spell.kiln_pin", "spell.spark", "spell.thorn", "spell.rubber"];
  if (count && "weave" in spell && spell.weave?.medium) {
    // 贴地接力与从施法者出发的独立修正都能在靶阵内形成反应。
    shots[0] = { water: "spell.spark", oil: "spell.ember_skein", venom: "spell.ember_skein", resin: "spell.icicle" }[spell.weave.medium];
  }
  return [id, ...shots.slice(0, count)];
}

export function trialSetup(session: TrialSession) {
  const wand = session.wand
    ? { ...session.wand, alwaysCast: session.wand.alwaysCast?.slice() }
    : PRACTICE_WAND;
  const supplied = session.slots ?? TRIAL_PATTERNS[0].slots;
  const demo = !session.wand && supplied.length === 1 && supplied[0] ? demoSlots(supplied[0]) : null;
  const cards = demo ?? supplied;
  const slots = Array.from({ length: wand.capacity }, (_, i) => cards[i] ?? null);
  const spell = slots[0] ? SPELLS[slots[0]] : null;
  const weave = spell && "weave" in spell ? spell.weave : undefined;
  const mode: Arrangement = weave?.dig || (weave?.bounces && !weave.medium) ? "wall"
    : weave?.motion === "orbit" || (spell?.kind === "multicast" && spell.formation?.kind === "ring") ? "orbit" : "rank";
  // 回看冒险时让连杀、收割和受击加持有机会触发。依赖地形的织式仍有反弹墙。
  if (session.origin) {
    const encounter: Arrangement = session.origin.traits.includes("gift.wand.rebound") || mode === "wall"
      ? "wall" : mode === "orbit" ? "orbit" : "tide";
    return { wand, slots, mode: encounter, assisted: false, preset: "" };
  }
  const preset = wand.id === PRACTICE_WAND.id && !demo
    ? TRIAL_PATTERNS.find(p => slots.every((id, i) => id === (p.slots[i] ?? null)))
    : undefined;
  return { wand, slots, mode: preset?.mode ?? mode, assisted: !!demo && demo.length > 1, preset: preset?.name ?? "" };
}

export type TrialAction = "E"|"Q"|"dash";
export interface TrialHunt { biome:ExpeditionBiome; rank:1|2|3 }
export interface TrialReadout {
  drill?: DrillReadout;
  riposte?: { count?: number; signal?: "leave" | "side" };
  opponent?:{ guard?:GuardReadout; name:string; phase:number; hp:number; maxHp:number; signal:string; critical:boolean; cleared:boolean; seconds:number };
  critical?: { chance:number; outgoing:number; incoming:number; peak:number };
  defeated: boolean;
  kills: number;
  resonance?: ResonanceView;
  cooldowns: Record<TrialAction,number>;
  damage: number;
  casts: number;
  triggers: number;
  mana: number;
  hp: number;
  maxHp: number;
  elapsed: number;
  hits: number;
  projectiles: number;
  fields: number;
  manaCost: number;
  reactions: number;
  surface: SurfaceProduct | null;
}

export const WALL_X = 0;
export const WALL_MIN_Z = -3;
export const WALL_MAX_Z = 3;

function courtGrid(mode: Arrangement) {
  const grid = new WorldGrid({ chunkSize: 32, cellSize: 1 });
  grid.ensureChunk(0, 0);
  if (mode === "wall") {
    for (let z = WALL_MIN_Z; z < WALL_MAX_Z; z++) {
      grid.setMaterial(WALL_X + 16.5, z + 16.5, DEFAULT_MATERIAL_IDS.rock);
    }
    grid.drainEvents();
  }
  const terrain = createTerrainService(grid, { x: 16, z: 16 });
  return { grid, terrain };
}

interface Target { x: number; z: number; actor?: EnemyState; ready: number; look: string }

function placeTargets(mode: Arrangement) {
  const points = mode === "tide"
    ? Array.from({length:20},(_,i)=>{
        const a=(i+.5)*Math.PI/10, r=i%2 ? .82 : 1;
        return [Math.cos(a)*9.25*r,Math.sin(a)*5.6*r];
      })
    : mode === "orbit"
    ? Array.from({ length: 12 }, (_, i) => {
        const a = i * Math.PI / 6;
        const r = i % 2 ? 5.3 : 2.85;
        return [Math.cos(a) * r, Math.sin(a) * r];
      })
    : mode === "wall" ? [[3.5, 0], [6.5, 0], [4, -3.6], [4, 3.6]]
      : [[1.15, 0], [4.2, 0], [7.35, 0], [3.8, 2.9], [3.8, -2.9], [6.75, 3.4], [6.75, -3.4]];
  return points.map(([x, z], i): Target => ({
    x, z, ready: 0, look: ["enemy.slime", "enemy.archer", "enemy.mage"][i % 3],
  }));
}

/** 沙盒没有档案、掉落、结算、存储或世界种子入口。所有弹道和命中依然走 stepCombat。 */
export class SpellTrial {
  readonly state: CombatState;
  readonly grid: WorldGrid;
  readonly terrain: TerrainService;
  private readonly targets: Target[];
  private rival?:EnemyState;
  private readonly riposte=new Riposte();
  private readonly drill?: RiposteDrill;
  private lastReply=false;
  get response() { return this.lastReply ? this.riposte.cue : undefined; }
  private clearedAt?:number;
  private damage = 0;
  private casts = 0;
  private triggers = 0;
  private hits = 0;
  private cost = 0;
  private reactions = 0;
  private lastSurface?: { kind: SurfaceProduct; at: number };
  private begin: number | null = null;

  private readonly gifts?: Clocks;
  readonly caster: string;
  private readonly skills: Record<"E" | "Q", SkillCastSpec|null>;
  lastSkill?: "E"|"Q";

  constructor(readonly mode: Arrangement, wand: WandDefinition, slots: readonly (string | null)[],
    proposed: readonly string[] = [], characterId?:string, readonly studyLevel=13, critical=!!characterId,
    readonly hunt?:TrialHunt) {
    if (mode==="evade" && !hunt) this.drill=new RiposteDrill();
    const hero=treeForWeaver(characterId);
    this.caster=hero.characterId;
    const basic=computeSkillRuntime(hero,createCharacterProgress(hero));
    this.skills={E:buildSkillSpec(hero,basic,"E"),Q:buildSkillSpec(hero,basic,"Q")};
    const plan = proposed.length ? practicePlan(wand,slots,proposed,this.caster,studyLevel,critical) : undefined;
    this.gifts = plan?.clocks;
    const { grid, terrain } = courtGrid(mode);
    this.grid = grid;
    this.terrain = terrain;
    this.state = createCombatState({
      weapon: {
        catalog: plan?.catalog ?? SPELLS, wand: { ...wand, alwaysCast: wand.alwaysCast?.slice() },
        build: { wandId: wand.id, slots: slots.slice() }, state: createWandState(wand),
      },
      playerPosition: vec3(hunt || this.drill ? -3.75 : mode === "orbit" || mode === "tide" ? 0 : -6.4, 0, 0),
      critical, arenaHalfSize: 16, terrain, run: { seed: 4721, progressionEnabled: false, durationSeconds: 0 },
      spawn: null,
    });
    // 预留少量受损生命，让回复与吸血能被观察到。
    if (mode!=="tide" && !this.drill) this.state.player.hp = this.state.player.maxHp * 0.65;
    if (this.gifts) {
      bindResonance(this.state,this.gifts,this.caster,studyLevel);
      bindCriticalGifts(this.state,this.gifts);
      for (const id of this.gifts.keys()) if (id.startsWith("gift.potion.")) drink(this.state,id);
    }
    // 与冒险使用同一组怪物与 AI。这里只生成一个对手，没有远征账本、进度或结算。
    this.targets = hunt || this.drill ? [] : placeTargets(mode);
    if(hunt) {
      startWards(this.state,[hunt.biome]);
      const foe=eliteDefinition(hunt.biome,hunt.rank);
      this.rival=spawnEnemy(this.state,{...foe,xp:0},vec3(4.6,0,0));
    }else this.replenish();
  }

  private replenish() {
    if (this.drill) { this.drill.refill(this.state); return; }
    for (const target of this.targets) {
      if (target.actor || this.state.time < target.ready) continue;
      if (this.mode==="tide") {
        const origin=this.state.player.position;
        if (Math.hypot(origin.x-target.x,origin.z-target.z)<3.5) continue;
        target.actor=spawnEnemy(this.state,{
          ...SLIME, name:"幻影苔团",maxHp:24,xp:0,speed:1.76,attackDamage:3,
          attacks:SLIME.attacks?.map(a=>({...a,damage:3})),
        },vec3(target.x,0,target.z));
        continue;
      }
      target.actor = spawnEnemy(this.state, {
        id: target.look, name: "幻影靶", maxHp: 160, radius: 0.48, speed: 0, attackDamage: 0,
        attackRange: 0, attackCooldown: 600, color: "#b3d1a8", behavior: "melee", attacks: [],
        ai: { knockbackResist: 0.75 }, xp: 0,
      }, vec3(target.x, 0, target.z));
    }
  }

  step(aim: Vec3, held: boolean, moveX = 0, moveZ = 0, action?:TrialAction, target?:Vec3) {
    this.lastSkill=undefined;
    this.lastReply=false;
    const s = this.state;
    if (!s.player.alive||this.clearedAt!==undefined)return [];
    if(this.rival){beforeStepElitePhase(s);advanceWards(s,STEP);}
    else this.replenish();
    const healthBefore = s.enemies.reduce((sum, e) => sum + e.hp, 0);
    if (action==="E" || action==="Q") {
      const spec=this.skills[action];
      if (spec && castAdventureSkill(s,spec,{direction:aim,point:target},this.gifts).ok) this.lastSkill=action;
    }
    if (this.drill) {
      const lateral=this.drill.lateral(s,action==="dash",!!(moveX||moveZ),STEP);
      if (lateral) moveZ=lateral;
    } else if (action==="dash" && !moveX && !moveZ) {
      const d=vec3Normalize(aim);
      moveX=d.x; moveZ=d.z;
    }
    const first=s.events.length;
    if (action==="dash" && (this.drill || this.mode==="tide")) this.riposte.prepare(s);
    stepAdventure(s, {
      moveX, moveZ, dash: action==="dash", cast: {
        wantsToFire: held, aimDirection: vec3Normalize(aim), targetId: null, aimSource: "manual", mode: "manual",
      },
    }, STEP, this.gifts);
    s.player.position.x = Math.max(-8.6, Math.min(8.6, s.player.position.x));
    s.player.position.z = Math.max(-5, Math.min(5, s.player.position.z));
    if (this.drill || this.mode==="tide") {
      this.lastReply=this.riposte.advance(s,first);
      this.drill?.advance(s,first,this.lastReply);
    }
    // 上限按剩余生命计算。包括燃烧、元素反应，不把过量伤害计入总数。
    this.damage += Math.max(0, healthBefore - s.enemies.reduce((sum, e) => sum + Math.max(0, e.hp), 0));
    if(this.rival) {
      // 封闭练习台的边沿保留敌方可见性，不使用普通靶子的定时刷新。
      const v=this.rival;
      if (!v.alive||!s.player.alive){
        if(!v.alive&&s.player.alive)this.clearedAt=s.time;
        // 结束对练即停止新判定。最后一次命中的绘制事件仍会被消费并自然衰减。
        s.projectiles=[];s.pendingTriggers=[];s.fields=[];s.surfaces.clear();
        v.windupTimer=0;delete v.critical;
      }
      else {
        v.position.x=Math.max(-8.5,Math.min(8.5,v.position.x));
        v.position.z=Math.max(-4.9,Math.min(4.9,v.position.z));
      }
    }
    for (const t of this.targets) {
      const actor = t.actor;
      if (!actor) continue;
      if (!actor.alive) {
        t.actor = undefined;
        t.ready = s.time + (this.mode==="tide" ? 1.25 : 0.75);
      } else if (Math.abs(actor.position.x) > 9.5 || Math.abs(actor.position.z) > 5.7) {
        actor.position = vec3(t.x, 0, t.z);
        actor.knockbackLeft = actor.knockbackX = actor.knockbackZ = 0;
      }
    }
    const events = drainEvents(s);
    for (const event of events) {
      if (event.type === "cast") {
        this.begin ??= s.time;
        this.casts++;
        this.cost = event.manaCost;
      }
      if (event.type === "trigger-activated") this.triggers++;
      if (event.type === "projectile-hit") this.hits++;
      if (event.type === "element-reaction" || event.type === "surface-reaction") this.reactions++;
      if (event.type === "surface-reaction") this.lastSurface = { kind: event.kind, at: s.time };
    }
    return events;
  }

  read(): TrialReadout {
    const v=this.rival;
    return {
      ...(this.drill && {drill:this.drill.read(this.riposte,!!ripostePlan(this.state))}),
      ...((this.drill || this.mode==="tide") && {riposte:{count:this.riposte.cue?.count,signal:this.riposte.signal}}),
      ...(v&&{opponent:{name:v.name,guard:v.alive&&this.state.player.alive?guardReadout(this.state,v.id):undefined,phase:v.ai.phase,hp:Math.max(0,Math.ceil(v.hp)),maxHp:v.maxHp,
        signal:v.windupTimer>0 ? eliteTell(v.ai.attackSpecId??"")??"" : "",
        critical:!!v.critical,cleared:this.clearedAt!==undefined,seconds:this.clearedAt??this.state.time}}),
      ...(this.state.critical && {critical:{...this.state.critical,chance:criticalProfile(this.state).chance}}),
      defeated:!this.state.player.alive, kills:this.state.run.kills,resonance:resonanceView(this.state),
      cooldowns:{E:skillReadyIn(this.state,"E"),Q:skillReadyIn(this.state,"Q"),dash:this.state.player.dashCooldown},
      damage: this.damage, casts: this.casts, triggers: this.triggers, mana: this.state.weapon.state.mana,
      hits: this.hits, hp: this.state.player.hp, maxHp: this.state.player.maxHp,
      elapsed: this.begin === null ? 0 : this.state.time - this.begin, manaCost: this.cost,
      projectiles: this.state.projectiles.length, fields: this.state.fields.length, reactions: this.reactions,
      surface: this.lastSurface && this.state.time - this.lastSurface.at < 1.7 ? this.lastSurface.kind : null,
    };
  }
}
