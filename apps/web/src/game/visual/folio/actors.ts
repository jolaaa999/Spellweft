import { type Scene } from "@babylonjs/core";
import type { CastIntent, CombatEvent, CombatState, EnemyState } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { canopyLight } from "../../ridgeModel";
import { ecotoneAt } from "../../biomes/ecotone";
import { keeperClearance } from "../actorFocus";
import { Workshop, type Puppet } from "./workshop";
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
  yaw:number;
  direction:number;
  dashLeft:number;
  recovery:number;
  actionLeft:number;
  specialLeft:number;
  contact:ContactResponse;
  attackLeft:number;
  dying:boolean;
  arrival:number;
  weight:number;
  initial:boolean;
}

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
    const k=walk(step,a.motion.dash>.1?46:hero?32:26);
    a.rx+=(x-a.rx)*k;a.rz+=(z-a.rz)*k;
    const maxTurn=step*(aim?23.6:hero?17.4:13.5);
    const angle=wrap(yaw-a.yaw);
    a.yaw+=Math.max(-maxTurn,Math.min(maxTurn,angle*walk(step,aim?27:hero?18:12)));
  }
}

function warmth(out:Float32Array,world:WorldRuntime | undefined,x:number,z:number){
  if(!world){out.set([.59,.8,.94,.91]);return;}
  const biome=ecotoneAt(world,world.world.regions,x,z);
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

function angularSpeed(speed:number,hero:boolean,id:string){
  if(hero)return Math.min(18.7,3.64*speed);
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

const enemySize=(e:EnemyState)=> Math.max(.75,Math.min(2.25,e.radius*2.48));

export class FolioActors {
  private readonly workshop:Workshop;
  private readonly lamps:Lanterns;
  private hero:Actor;
  private readonly enemies=new Map<number,Actor>();
  private readonly shadows:ShadowTarget[]=[];
  private readonly active=new Set<number>();
  private readonly recent=new Map<number,{force:number;strike:boolean;element?:string}>();
  private footing=new Footing();
  private pointerYaw?:number;
  private skillYaw?:number;
  private skillLeft=0;
  private nextMob = 0;
  private lastPoint?:V;
  private spell="fire";
  private phase=0;
  private alive=true;
  private power=1;
  private close=false;
  private hadAction=false;
  private pendingAim:number | null | undefined;
  private manualAim=false;
  private specialYaw?:number;
  private previousYaw=0;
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
  }

  private spawn(id:string,tag:string,key:number):Actor{
    const handle=this.workshop.join(id,tag);
    const phase=key*2.39996323 % 6.283185;
    const motion: Motion={time:phase,dt:0,stride:phase,move:0,cast:0,special:0,hurt:0,dash:0,
      attack:0,windup:0,fall:0,victory:0,steer:0};
    return {id,handle,motion,initial:true,rx:0,rz:0,yaw:Math.PI,direction:0,dashLeft:0,recovery:0,
      actionLeft:0,specialLeft:0,attackLeft:0,contact:new ContactResponse(),dying:false,arrival:0,weight:1};
  }

  get debug(){
    const h=this.hero;
    return {character:h.id,heroTris:h.handle.triangles,heroBones:h.handle.rig.size,
      subjects:this.enemies.size,shapes:this.workshop.shapes,draws:this.workshop.draws,
      tip:this.lastPoint,yaw:h.yaw,motion:{...h.motion},traces:this.shotTrace.slice(-8),
      activeLights:this.lamps.active,lights:this.lamps.points,
      tint:Array.from(h.handle.light),shadows:this.shadows.length,
      roster:Array.from(this.enemies,([index,u])=>({index,id:u.id,yaw:u.yaw,position:[u.rx,u.rz],
        triangles:u.handle.triangles,death:u.dying,phase:u.motion.stride,hit:u.motion.hurt,cast:u.motion.attack,
        windup:u.motion.windup,rebound:u.motion.rebound,compression:u.handle.mesh.scaling.y,
        gather:u.motion.gather,unfurl:u.motion.unfurl,arrival:u.arrival,visible:u.handle.mesh.isEnabled()}))};
  }

  setQuality(level:number){this.power=level;}
  setCharacter(id:string){
    if(id===this.oldHero)return;
    const next=this.spawn(id,"folio.hero",0);
    this.workshop.release(this.oldHero,this.hero.handle);
    this.hero=next;
    this.oldHero=id;
    this.clearMovement();
  }

  private clearMovement(){
    this.hadAction=false;this.pendingAim=undefined;this.manualAim=false;
    this.specialYaw=undefined;this.previousYaw=0;this.lastPoint=undefined;
    this.skillYaw=undefined;this.skillLeft=0;this.pointerYaw=undefined;
    this.footing=new Footing();
  }

  /** 只读当前瞄准方向。实际出杖始终等待成功施法的事件。 */
  setAimIntent(intent:CastIntent | null) {
    const aim=intent?.aimSource==="manual"?intent.aimDirection:null;
    this.pointerYaw=aim&&Math.hypot(aim.x,aim.z)>.001?Math.atan2(aim.x,aim.z):undefined;
  }

  notifySkillCast(slot:"E"|"Q", yaw?:number){
    if(slot==="Q"){
      this.hero.specialLeft=.62;
      this.specialYaw=yaw;
    }
    else {
      this.hero.actionLeft=.32;
      this.skillYaw=yaw;
      this.skillLeft=.165;
    }
    this.spell=this.hero.id.includes("frost")?"ice":this.hero.id.includes("storm")?"lightning":"fire";
    this.hadAction=true;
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
        this.hero.actionLeft=.32;
        this.pendingAim=e.targetId;
        this.manualAim=e.aimSource==="manual";
        this.hadAction=true;
        this.spell=e.element??"arcane";
        this.trace("cast");
      }else if(e.type==="player-hit")this.hero.contact.strike(contactWeight(e));
      else if(e.type==="projectile-hit"||e.type==="enemy-fired"||e.type==="enemy-attack-missed"){
        const v=this.recent.get(e.enemyId)??{force:0,strike:false};
        if(e.type==="projectile-hit"){
          const force=contactWeight(e);
          if(force>=v.force){v.force=force;v.element=e.element;}
        }else v.strike=true;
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
    if(a.initial||dt>0)warmth(a.handle.light,this.world?.(),a.rx,a.rz);
    a.initial=false;
  }

  private walk(a:Actor,vx:number,vz:number,dt:number,hero:boolean){
    const m=a.motion;
    const speed=Math.hypot(vx,vz);
    const moving=clip(speed/(hero?3.8:1.78));
    if(speed>.18)a.direction=Math.atan2(vx,vz);
    const factor=a.initial?1:walk(dt,hero?(moving>m.move?21:17):13);
    m.move+=(moving-m.move)*factor;
    m.steer+=wrap(wrap(a.direction-a.yaw)-m.steer)*factor;
    m.time+=dt;
    m.dt=dt;
    m.stride+=angularSpeed(speed,hero,a.id)*dt;
    m.stride%=2*Math.PI;
  }

  private player(state:CombatState,dt:number){
    const player=state.player,h=this.hero,m=h.motion;
    this.footing.sample(player,state.time,dt);
    const {vx,vz}=this.footing;
    const speed=Math.hypot(vx,vz);
    // 续局只恢复当前冲刺，不因冷却尚未结束而重放起手。
    if(h.initial)h.recovery=player.dashCooldown;
    if(player.dashTimer>0&&h.dashLeft<=0 || player.dashCooldown>h.recovery+.01){
      h.dashLeft=h.initial?Math.min(.28,player.dashTimer+.12):.28;this.trace("dash");
    }
    h.dashLeft=Math.max(0,h.dashLeft-dt);
    h.recovery=player.dashCooldown;
    m.dash=smooth(clip(h.dashLeft/.26));
    if(speed>.17||Math.abs(player.yaw)>.001||this.pointerYaw!==undefined)this.hadAction=true;
    const moving=Math.atan2(vx,vz);
    // 玩家可以一边后退一边瞄准，方向在释放后短暂保持，减少自动施法时的来回抽动。
    const turned=player.yaw!==this.previousYaw;
    this.previousYaw=player.yaw;
    if(h.initial)h.weight=player.yaw;
    if(h.specialLeft>=.24&&this.specialYaw!==undefined){
      h.weight=this.specialYaw;
      this.pendingAim=undefined;
    }else if(this.skillLeft>0&&this.skillYaw!==undefined){
      h.weight=this.skillYaw;
      this.pendingAim=undefined;
    }else if(this.pointerYaw!==undefined){
      h.weight=this.pointerYaw;
      this.pendingAim=undefined;
    }else if(this.pendingAim!==undefined){
      const aim=this.manualAim?undefined:state.enemies.find(e=>e.id===this.pendingAim);
      if(aim)h.weight=Math.atan2(aim.position.x-player.position.x,aim.position.z-player.position.z);
      else if(this.manualAim)h.weight=player.yaw;
      else {
        for(let i=state.projectiles.length-1;i>=0;i--){
          const shot=state.projectiles[i];
          if(shot.owner!=="player"||shot.age>.19||shot.spellId.startsWith("gift."))continue;
          h.weight=Math.atan2(shot.velocity.x,shot.velocity.z);break;
        }
      }
      this.pendingAim=undefined;
    }else if(h.specialLeft>.57)h.weight=player.yaw;
    const aiming=this.pointerYaw!==undefined||h.actionLeft>=.1||h.specialLeft>=.24;
    const target=!this.hadAction?Math.PI-.35:m.dash>.32&&speed>.3?moving:
      aiming?h.weight:speed>.3?moving:turned?player.yaw:h.yaw;
    drift(h,player.position.x,player.position.z,target,dt,true,aiming);
    this.walk(h,vx,vz,dt,true);
    this.footing.project(m,h.yaw,target,dt);
    this.skillLeft=Math.max(0,this.skillLeft-dt);
    impact(m,h,dt);
    const release=.32-h.actionLeft;
    const special=.62-h.specialLeft;
    m.follow=Math.max(pulse(release,0,.064,.16),pulse(special,0,.107,.255));
    m.recoil=Math.max(pulse(release,.09,.194,.316),pulse(special,.191,.345,.551));
    const victory=state.run.phase==="victory";
    this.alive=player.alive||victory;
    m.victory=clip(m.victory+(victory?dt*2.2:-dt*6));
    m.fall=clip(m.fall+(this.alive?-dt*5:dt*1.7));
    const goal=this.world?1.1:1.07;
    this.draw(h,dt,goal);
    this.lastPoint=this.workshop.pin(h.handle,"tip");
    this.lamps.trackTip(this.alive?this.lastPoint:undefined,this.spell,
      Math.max(m.cast*.87,m.special,m.dash*.29));
    if(this.alive)this.shadows.push({x:h.rx,z:h.rz,size:1.54,strength:.99,rise:2.1});
  }

  private mob(e:EnemyState,state:CombatState,dt:number) {
    const p=e.position;
    const k=this.enemies.get(e.id);
    if(k&&(k.id!==e.definitionId||k.dying)){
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
    a.arrival=Math.max(0,a.arrival-dt);
    const m=a.motion;
    m.attackKind=e.ai.attackKind;
    const winding=e.windupTimer>0;
    const lunging=e.ai.lungeLeft>0;
    m.dash=lunging?1:Math.max(0,m.dash-dt*8);
    const hit=this.recent.get(e.id);
    if(hit?.force){a.contact.strike(hit.force);a.handle.edge=auraColour(hit.element);}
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
      u.dying=true;
      const finalHit=this.recent.get(id);
      if(finalHit?.force){
        u.contact.strike(finalHit.force);
        u.handle.edge=auraColour(finalHit.element);
      }
      const m=u.motion;
      m.dt=dt;m.time+=dt;
      m.fall=clip(m.fall+dt*1.99);m.move*=1-walk(dt,12);
      m.windup=m.dash=0;
      impact(m,u,dt);
      if(m.fall>=1){
        this.workshop.release(u.id,u.handle);this.enemies.delete(id);continue;
      }
      if(!u.handle.mesh.isEnabled())continue;
      const fade=smooth(clip((m.fall-.45)/.55));
      this.draw(u,dt,1-.36*fade);u.handle.vanish=fade;
      this.shadows.push({x:u.rx,z:u.rz,size:u.weight,strength:.8*(1-fade),rise:.6});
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
    this.shotTrace.length=0;this.signals.length=0;this.recent.clear();
    this.nextMob=0;this.lamps.clear();
  }
  dispose(){
    if(this.disposed)return;this.disposed=true;
    this.workshop.dispose();this.enemies.clear();this.recent.clear();this.lamps.clear();
  }
}
