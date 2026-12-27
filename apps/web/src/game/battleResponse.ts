import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import { isExpeditionElite } from "./expedition/elites";

export interface FrameOffset { x:number; z:number; scale:number }
const clamp=(n:number,max:number)=>Math.max(-max,Math.min(max,n));
/** 只给镜头一个短促的位移包络。击中时不暂停输入、AI、弹道或真实碰撞。 */
export class BattleResponse {
  private readonly movement=typeof window==="undefined"?undefined:window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private pulse=0;
  private injury=0;
  private cool=0;
  private age=0;
  private duration=.16;
  private vx=0;
  private vz=0;
  private previous?:{x:number;z:number};
  private leadX=0;
  private leadZ=0;
  private readonly result:FrameOffset={x:0,z:0,scale:1};
  reset(){
    this.pulse=this.injury=this.cool=this.age=this.leadX=this.leadZ=0;
    this.previous=undefined;
    this.result.x=this.result.z=0;this.result.scale=1;
  }
  kick(force:number,dx=0,dz=1) {
    if(this.movement?.matches||this.injury>0||force<=0||!Number.isFinite(force+dx+dz))return;
    // 只取一组冲击中最重的一下。飞弹群、高频地表与连锁不会不停地重置镜头。
    if(this.cool>0&&force<=this.pulse+.08)return;
    const len=Math.hypot(dx,dz)||1;
    this.vx=dx/len;this.vz=dz/len;
    this.pulse=Math.min(1,force);
    this.cool=.2+.17*this.pulse;
    this.duration=.145+.16*this.pulse;
    this.age=0;
  }
  consume(events:readonly CombatEvent[],s:CombatState) {
    if(this.movement?.matches)return;
    const p=s.player;
    // 玩家受击抢占同帧的清场、冲刺或首领提示。只产生一次收势，群杀反馈留给局部碎片。
    let injury=0;
    for(const e of events) {
      if (e.type==="player-hit" && e.damage>0 && Number.isFinite(e.damage)) {
        const fraction=e.damage / Math.max(1,p.maxHp);
        injury=Math.max(injury,e.critical ? .94 : .55 + .24*Math.min(1,fraction/.18));
      }
    }
    if (injury>0) {
      if (this.injury<=0 || injury>this.pulse+.08) {
        this.cool=this.injury=0;
        this.kick(injury,0,-1);
        this.injury=.185;
      }
      return;
    }
    for(const e of events){
      if(e.type==="player-dash")this.kick(.41,p.velocity.x,p.velocity.z);
      else if(e.type==="enemy-died"&&isExpeditionElite(e.definitionId)) this.kick(.89,e.position.x-p.position.x,e.position.z-p.position.z);
      else if(e.type==="boss-spawned"||e.type==="boss-phase")this.kick(.84,0,-1);
      else if(e.type==="projectile-hit"&&e.critical&&e.source==="direct"&&e.damage>=18){
        const x=e.position.x-p.position.x,z=e.position.z-p.position.z;
        if (x*x+z*z<144)this.kick(Math.min(.265,.12+e.damage*.0016),x,z);
      }
    }
  }
  frame(s:CombatState,dt:number,near:boolean,manual:boolean):FrameOffset {
    if(this.movement?.matches){this.reset();return this.result;}
    if(!(dt>0))return this.result;
    const t=Math.min(dt,.09),p=s.player.position;
    this.injury=Math.max(0,this.injury-t);
    if(!this.previous)this.previous={x:p.x,z:p.z};
    const dx=p.x-this.previous.x,dz=p.z-this.previous.z;
    this.previous.x=p.x;this.previous.z=p.z;
    if(Math.abs(dx)+Math.abs(dz)>5){this.reset();return this.result;}
    // 向前多看约八分之一秒。按住瞄准时降低偏移，贴墙停下则自然回正。
    const seconds=(near ? .088 : .123)*(manual ? .34 : 1);
    const a=1-Math.exp(-t*(manual || Math.abs(dx)+Math.abs(dz)<.0001 ? 16 : 9));
    this.leadX+=a*(clamp(dx/t,8)*seconds-this.leadX);
    this.leadZ+=a*(clamp(dz/t,8)*seconds-this.leadZ);
    this.age+=t;
    this.cool=Math.max(0,this.cool-t);
    const u=Math.min(1,this.age/this.duration);
    const k=manual ? 0 : this.pulse*(near ? .72 : 1);
    const push=.13*k*Math.sin(2*Math.PI*u)*(1-u)*(1-u);
    this.result.x=this.leadX-push*this.vx;
    this.result.z=this.leadZ-push*this.vz;
    this.result.scale=1+.029*k*Math.sin(Math.PI*u)*(1-u);
    return this.result;
  }
}
