import { type Scene } from "@babylonjs/core";
import type { CastIntent, CombatEvent, CombatState, EnemyState } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { canopyLight } from "../../ridgeModel";
import { ecotoneAt } from "../../biomes/ecotone";
import { keeperClearance } from "../actorFocus";
import { Workshop, type Puppet } from "./workshop";
import { advanceStride, HeroCadence } from "./heroes/cadence";
import { HeroBearing } from "./heroes/bearing";
import { Fall, type Contact } from "./fall";
import type { Motion, V } from "./sculpt";
import { auraColour, Lanterns } from "./lanterns";
import { compression, contactWeight, ContactResponse, Footing, pulse } from "./response";
import { isExpeditionElite } from "../../expedition/elites";
import type { ShadowTarget } from "../../contactShadows";

interface Actor {
  id:string;
  handle:Puppet;
  motion:Motion;
  rx:number;
  rz:number;
  lightX:number;
  lightZ:number;
  yaw:number;
  direction:number;
  dashLeft:number;
  recovery:number;
  actionLeft:number;
  specialLeft:number;
  contact:ContactResponse;
  attackLeft:number;
  enemy?: EnemyState;
  fall?: Fall;
  arrival:number;
  weight:number;
  initial:boolean;
}

const neutral=[.59,.8,.94,.91] as const;
const hue:Record<string,V>={
  forest:[.61,.9,.8], frontier:[1.06,.704,.53], mine:[.55,.69,.94], ice:[.69,.89,1.12],
  ruins:[.86,.74,.93], fungal:[.59,.83,.97], abyss:[.7,.55,1.08],
};
const walk=(dt:number,k:number)=>1-Math.exp(-dt*k);
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a));
const clip=(f:number)=>Math.min(1,Math.max(0,f));
const smooth=(x:number)=>x*x*(3-2*x);
function drift(a:Actor,x:number,z:number,yaw:number,step:number,hero:boolean,aim=false) {
  const distance=Math.hypot(a.rx-x,a.rz-z);
  if(a.initial || distance>1.6 || step===0 && distance>.32){
    a.rx=x; a.rz=z; a.yaw=yaw;
  }else if(step>0){
    const k=walk(step,a.motion.dash>.1?57:hero?37:26);
    a.rx+=(x-a.rx)*k;a.rz+=(z-a.rz)*k;
    const maxTurn=step*(aim?23.6:hero?17.4:13.5);
    const angle=wrap(yaw-a.yaw);
    a.yaw+=Math.max(-maxTurn,Math.min(maxTurn,angle*walk(step,aim?27:hero?18:12)));
  }
}

function warmth(out:Float32Array,world:WorldRuntime | undefined,x:number,z:number){
  const biome=world && ecotoneAt(world,world.world.regions,x,z);
  if(!biome?.length){out.set(neutral);return;}
  const day=canopyLight(x,z);
  let r=0,g=0,b=0, sun=0;
  for(const {id,weight} of biome){
    const shade=hue[id]??hue.frontier;
    r+=shade[0]*weight;g+=shade[1]*weight;b+=shade[2]*weight;
    const direct=id==="forest"?.42+.65*day:id==="mine"||id==="abyss"?.5+.28*day:.79+.21*day;
    sun+=weight*direct;
  }
  out[0]=r;out[1]=g;out[2]=b;out[3]=Math.max(.4,sun);
}

function angularSpeed(speed:number,id:string){
  const scale=id.includes("crystal_brute")?4.65:id.includes("slime")?4.4:7.4;
  return Math.min(21,scale*speed);
}

function impact(m:Motion,a:Actor,dt:number){
  a.actionLeft=Math.max(0,a.actionLeft-dt);
  a.attackLeft=Math.max(0,a.attackLeft-dt);
  a.specialLeft=Math.max(0,a.specialLeft-dt);
  a.contact.advance(m,dt);
  m.attack=clip(a.attackLeft/.32);
  m.cast=smooth(clip(a.actionLeft/.32));
  m.special=smooth(clip(a.specialLeft/.62));
}

const affinity=(id:string)=>id==="character.frostbell"?"ice":id==="character.stormcaller"?"lightning":"fire";
const enemySize=(e:EnemyState)=> Math.max(.75,Math.min(2.25,e.radius*2.48));

export class FolioActors {
  private readonly workshop:Workshop;
  private readonly lamps:Lanterns;
  private hero:Actor;
  private readonly enemies=new Map<number,Actor>();
  private readonly shadows:ShadowTarget[]=[];
  private readonly active=new Set<number>();
  private readonly recent=new Map<number,Contact>();
  private readonly reduced = typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private cadence: HeroCadence;
  private bearing=new HeroBearing();
  private footing=new Footing();
  private nextMob = 0;
  private lastPoint?:V;
  private spell:string;
  private phase=0;
  private alive=true;
  private power=1;
  private close=false;
  private readonly shotTrace: string[] = [];
  private readonly signals: Array<{position:V;power:number}> = [];
  private oldHero="";
  private disposed=false;

  constructor(private readonly scene:Scene,characterId="character.emberwright",
              private readonly world?:()=>WorldRuntime) {
    this.workshop=new Workshop(scene);
    this.lamps=Lanterns.for(scene);
    this.hero=this.spawn(characterId,"folio.hero",0);
    this.oldHero=characterId;
    this.spell=affinity(characterId);
    this.cadence=new HeroCadence(characterId);
  }

  private spawn(id:string,tag:string,key:number):Actor{
    const handle=this.workshop.join(id,tag);
    const phase=key*2.39996323 % 6.283185;
    const motion: Motion={time:phase,dt:0,stride:phase,move:0,cast:0,special:0,hurt:0,dash:0,
      attack:0,windup:0,fall:0,victory:0,steer:0};
    if (key === 0) {
      motion.extension = motion.flourish = 0;
      motion.reducedMotion = this.reduced;
    }
    return {id,handle,motion,initial:true,rx:0,rz:0,lightX:0,lightZ:0,yaw:Math.PI,direction:0,dashLeft:0,recovery:0,
      actionLeft:0,specialLeft:0,attackLeft:0,contact:new ContactResponse(),arrival:0,weight:1};
  }

  get debug(){
    const h=this.hero;
    return {character:h.id,heroTris:h.handle.triangles,heroBones:h.handle.rig.size,
      subjects:this.enemies.size,shapes:this.workshop.shapes,draws:this.workshop.draws,
      tip:this.lastPoint,yaw:h.yaw,motion:{...h.motion},traces:this.shotTrace.slice(-8),
      activeLights:this.lamps.active,lights:this.lamps.points,
      tint:Array.from(h.handle.light),shadows:this.shadows.length,
      roster:Array.from(this.enemies,([index,u])=>({index,id:u.id,yaw:u.yaw,position:[u.handle.mesh.position.x,u.handle.mesh.position.z],
        triangles:u.handle.triangles,death:!!u.fall,phase:u.motion.stride,hit:u.motion.hurt,cast:u.motion.attack,
        windup:u.motion.windup,rebound:u.motion.rebound,compression:u.handle.mesh.scaling.y,
        gather:u.motion.gather,unfurl:u.motion.unfurl,arrival:u.arrival,visible:u.handle.mesh.isEnabled()}))};
  }

  setQuality(level:number){this.power=level;}
  setSpellLight(level:number):void {this.lamps.setSpellLight(level);}
  setCharacter(id:string){
    if(id===this.oldHero)return;
    const next=this.spawn(id,"folio.hero",0);
    this.workshop.release(this.oldHero,this.hero.handle);
    this.hero=next;
    this.oldHero=id;
    this.clearMovement();
  }

  private clearMovement(){
    this.lastPoint=undefined;
    this.spell=affinity(this.oldHero);
    this.shotTrace.length=0;
    this.lamps.trackTip(undefined,this.spell,0);
    this.bearing=new HeroBearing();
    this.footing=new Footing();
    this.cadence=new HeroCadence(this.oldHero);
  }

  /** 只读当前瞄准方向。实际出杖始终等待成功施法的事件。 */
  setAimIntent(intent:CastIntent | null) {
    this.bearing.intend(intent);
  }

  notifySkillCast(slot:"E"|"Q", yaw?:number){
    this.cadence.release(slot==="Q" ? 5 : 2);
    this.bearing.gesture(slot,yaw);
    if(slot==="Q")this.hero.specialLeft=.62;
    else this.hero.actionLeft=.32;
    this.spell=affinity(this.hero.id);
    this.trace(slot);
  }
  private trace(name:string){
    if(this.shotTrace.at(-1)===name)return;
    this.shotTrace.push(name);
    if(this.shotTrace.length>12)this.shotTrace.shift();
  }
  handleEvents(events:readonly CombatEvent[]){
    this.lamps.handle(events);
    for(const e of events){
      if(e.type==="cast"&&e.projectileCount>0){
        this.cadence.release(e.projectileCount);
        this.hero.actionLeft=.32;
        this.bearing.cast(e);
        this.spell=e.element??"arcane";
        this.trace("cast");
      }else if(e.type==="player-hit")this.hero.contact.strike(contactWeight(e));
      else if(e.type==="projectile-hit"||e.type==="enemy-fired"||e.type==="enemy-attack-missed"||e.type==="enemy-died"){
        const v:Contact=this.recent.get(e.enemyId)??{force:0,strike:false};
        if(e.type==="projectile-hit"){
          const force=contactWeight(e);
          if(force>=v.force){v.force=force;v.hit=e;}
        }else if(e.type==="enemy-died")v.defeat=e;
        else v.strike=true;
        this.recent.set(e.enemyId,v);
      }
    }
  }

  private draw(a:Actor,dt:number,scale:number){
    const mesh=a.handle.mesh;
    mesh.position.set(a.rx,.06,a.rz);
    mesh.rotation.y=a.yaw;
    const height=a===this.hero?1:compression(a.motion);
    const width=scale/Math.sqrt(height);
    mesh.scaling.set(width,scale*height,width);
    this.workshop.move(a.handle,a.motion);
    // 同一落脚点的地貌权重和树影保持不变，静止时省去重复的分区与噪声采样。
    if(a.initial||dt>0&&Math.abs(a.rx-a.lightX)+Math.abs(a.rz-a.lightZ)>.052){
      warmth(a.handle.light,this.world?.(),a.rx,a.rz);
      a.lightX=a.rx;a.lightZ=a.rz;
    }
    a.initial=false;
  }

  private walk(a:Actor,vx:number,vz:number,dt:number,hero:boolean){
    const m=a.motion;
    const speed=Math.hypot(vx,vz);
    const moving=clip(speed/(hero?3.8:1.78));
    if(speed>.18)a.direction=Math.atan2(vx,vz);
    const factor=a.initial?1:walk(dt,hero?(moving>m.move?21:17):13);
    m.move+=(moving-m.move)*factor;
    const steer=wrap(a.direction-a.yaw);
    const gain=hero&&!a.initial?walk(dt,27):factor;
    if(gain>0)m.steer=wrap(m.steer+wrap(steer-m.steer)*gain);
    m.time+=dt;
    m.dt=dt;
    if (hero) {
      const {travel, elapsed} = this.footing;
      m.stride=advanceStride(m.stride,travel,elapsed,this.world?1.1:1.07,m.dash);
    } else m.stride=(m.stride+angularSpeed(speed,a.id)*dt)%(2*Math.PI);
  }

  private player(state:CombatState,dt:number){
    const player=state.player,h=this.hero,m=h.motion;
    this.footing.sample(player,state.time,dt);
    const {vx,vz}=this.footing;
    // 续局只恢复当前冲刺，不因冷却尚未结束而重放起手。
    if(h.initial)h.recovery=player.dashCooldown;
    if(player.dashTimer>0&&h.dashLeft<=0 || player.dashCooldown>h.recovery+.01){
      h.dashLeft=h.initial?Math.min(.28,player.dashTimer+.12):.28;this.trace("dash");
    }
    h.dashLeft=Math.max(0,h.dashLeft-dt);
    h.recovery=player.dashCooldown;
    m.dash=smooth(clip(h.dashLeft/.26));
    const wand=state.weapon.state;
    const wait=Math.max(wand.nextCastAt,wand.rechargeUntil)-state.time;
    const target=this.bearing.direction(state,this.enemies,h,this.footing,wait,dt);
    drift(h,player.position.x,player.position.z,target,dt,true,this.bearing.aiming);
    this.walk(h,vx,vz,dt,true);
    this.footing.project(m,h.yaw,target,dt);
    impact(m,h,dt);
    const release=.32-h.actionLeft;
    const special=.62-h.specialLeft;
    m.follow=Math.max(pulse(release,0,.064,.16),pulse(special,0,.107,.255));
    m.recoil=Math.max(pulse(release,.09,.194,.316),pulse(special,.191,.345,.551));
    this.cadence.advance(m,h.yaw,wait,this.bearing.wantsFire && state.run.phase==="playing");
    const victory=state.run.phase==="victory";
    this.alive=player.alive||victory;
    m.victory=clip(m.victory+(victory?dt*2.2:-dt*6));
    m.fall=clip(m.fall+(this.alive?-dt*5:dt*1.7));
    const goal=this.world?1.1:1.07;
    this.draw(h,dt,goal);
    this.lastPoint=this.workshop.pin(h.handle,"tip");
    this.lamps.trackTip(this.alive?this.lastPoint:undefined,this.spell,
      Math.max(m.cast*.87,m.special,m.dash*.29)*(this.reduced ? .55 : 1));
    if(this.alive || m.fall<1){
      const soleL=this.workshop.pin(h.handle,"leftSole");
      const soleR=this.workshop.pin(h.handle,"rightSole");
      const head=this.workshop.pin(h.handle,"crown");
      this.shadows.push({x:h.rx,z:h.rz,size:1.54,soleL,soleR,
        strength:(.83+.14*Math.min(1,h.handle.light[3]))*(1-smooth(m.fall)),rise:(head?.[1]??1.8)+.2});
    }
  }

  private mob(e:EnemyState,state:CombatState,dt:number) {
    const p=e.position;
    const k=this.enemies.get(e.id);
    if(k&&(k.id!==e.definitionId||k.fall)){
      this.workshop.release(k.id,k.handle);
      this.enemies.delete(e.id);
    }
    let a=this.enemies.get(e.id);
    if(!a){
      a=this.spawn(e.definitionId,"folio.mob."+e.id,e.id);
      // 从新出现的编号识别到场者。打开存档或试法庭时原有生灵保持当前姿态。
      if(this.nextMob && e.id>=this.nextMob && dt>0)a.arrival=.245;
      this.enemies.set(e.id,a);
    }
    // 只读保留这一帧的实体，结算后沿用真实的击退方向。
    a.enemy=e;
    a.arrival=Math.max(0,a.arrival-dt);
    const m=a.motion;
    m.attackKind=e.ai.attackKind;
    const winding=e.windupTimer>0;
    const lunging=e.ai.lungeLeft>0;
    m.dash=lunging?1:Math.max(0,m.dash-dt*8);
    const hit=this.recent.get(e.id);
    if(hit?.force){a.contact.strike(hit.force);a.handle.edge=auraColour(hit.hit?.element);}
    if(hit?.strike||(!winding&&m.windup>0))a.attackLeft=.32;
    const dist=Math.hypot(p.x-state.player.position.x,p.z-state.player.position.z);
    const target=winding||lunging?Math.atan2(e.ai.aimX,e.ai.aimZ):
       !a.attackLeft&&Math.hypot(e.velocity.x,e.velocity.z)>.38?Math.atan2(e.velocity.x,e.velocity.z):
          Math.atan2(state.player.position.x-p.x,state.player.position.z-p.z);
    drift(a,p.x,p.z,target,dt,false);
    this.walk(a,e.velocity.x,e.velocity.z,dt,false);
    impact(m,a,dt);
    m.windup=winding?clip(1-e.windupTimer/Math.max(.001,e.windupDuration)):0;
    if(isExpeditionElite(e.definitionId))a.contact.phase(m,e.ai.phase,dt,winding||lunging||m.attack>.4);
    else m.phase=e.ai.phase;
    a.weight=enemySize(e);
    a.handle.clearance=keeperClearance(state,e);
    const show=dist<27||e.windupTimer>0;
    if(a.handle.mesh.isEnabled()!==show)a.handle.mesh.setEnabled(show);
    if(!show)return;
    const landing=a.arrival/.245;
    this.draw(a,dt,1-.175*landing*landing+.047*Math.sin(6.28*landing));
    a.handle.vanish=-landing;
    if(landing>0)a.handle.mesh.position.y+=.46*landing*(1-landing)-.19*landing*landing;
    if(m.windup>.23){
      const nozzle=this.workshop.pin(a.handle,"muzzle");
      if(nozzle)this.signals.push({position:nozzle,power:m.windup});
    }
    this.shadows.push({x:a.rx,z:a.rz,size:a.weight*1.14,strength:.91-.34*landing,rise:a.weight>.9?1.26:.86});
  }

  update(state:CombatState,seconds:number) {
    if(this.disposed)return;
    const dt=Number.isFinite(seconds)?Math.min(.08,Math.max(0,seconds)):0;
    this.phase+=dt;
    this.shadows.length=0;
    this.signals.length=0;
    this.player(state,dt);
    this.active.clear();
    for(const e of state.enemies){
      if(e.isBoss||!e.alive)continue;
      this.active.add(e.id);
      this.mob(e,state,dt);
    }
    for(const [id,u] of this.enemies){
      if(this.active.has(id))continue;
      if(!u.fall){
        const hit=this.recent.get(id), enemy=u.enemy;
        // 中继门与区域卸载也会移除仍活着的生灵；它们没有击杀证据。
        if (!enemy || !u.handle.mesh.isEnabled() ||
            !((!enemy.alive && enemy.hp<=0 && enemy.ai.behavior==="dead") || hit?.defeat?.definitionId===u.id)){
          this.workshop.release(u.id,u.handle);this.enemies.delete(id);continue;
        }
        u.fall=new Fall(u.rx,u.rz,u.yaw,enemy,state,hit,this.reduced);
        u.enemy=undefined;
        if(hit?.force){
          u.contact.strike(hit.force);
          u.handle.edge=auraColour(hit.hit?.element);
        }
      }
      const m=u.motion;
      m.dt=dt;m.time+=dt;
      m.fall=clip(m.fall+dt*u.fall.rate);m.move*=1-walk(dt,12);
      m.windup=m.dash=0;
      impact(m,u,dt);
      if(m.fall>=1){
        this.workshop.release(u.id,u.handle);this.enemies.delete(id);continue;
      }
      const fade=smooth(clip((m.fall-.365)/.635));
      this.draw(u,dt,1-.36*fade);u.handle.vanish=fade;
      const rise=u.fall.project(u.handle.mesh,m.fall);
      const {x,z}=u.handle.mesh.position;
      this.shadows.push({x,z,size:u.weight*(1-.19*fade),strength:(.8-rise)*(1-fade),rise:.6+rise});
    }
    this.recent.clear();
    this.nextMob=state.nextEnemyId;
    this.lamps.update(state,dt,this.power);
  }
  get clock(){return this.phase;}
  get tip(){return this.alive?this.lastPoint:undefined;}
  get elements(){return this.spell;}
  get attackSignals(){return this.signals;}
  get flare(){return Math.max(this.hero.motion.cast,this.hero.motion.special);}
  getPlayerPosition(){return {x:this.hero.rx,y:.79,z:this.hero.rz};}
  isPlayerReady(){return !this.disposed&&this.workshop.ready;}
  isEnemyReady(id:number){return !this.disposed&&this.workshop.ready&&this.active.has(id);}
  getShadowAnchors(){return this.shadows;}
  alignPlayerToCamera(){
    this.close=this.scene.activeCamera?.name==="camera.third-person";
    // 只调整深度，不沿屏幕抬高人物。脚底与阴影保持原投影。
    this.hero.handle.clearance=this.world?(this.close?1.7:1.16):0;
  }
  reset() {
    for(const entry of this.enemies.values())this.workshop.release(entry.id,entry.handle);
    this.enemies.clear();this.active.clear();this.shadows.length=0;
    this.workshop.release(this.oldHero,this.hero.handle);
    this.hero=this.spawn(this.oldHero,"folio.hero",0);
    this.clearMovement();this.phase=0;this.alive=true;
    this.signals.length=0;this.recent.clear();
    this.nextMob=0;this.lamps.clear();
  }
  dispose(){
    if(this.disposed)return;this.disposed=true;
    this.workshop.dispose();this.enemies.clear();this.recent.clear();this.lamps.clear();
    this.active.clear();this.shadows.length=this.signals.length=0;
    this.lastPoint=undefined;
  }
}
