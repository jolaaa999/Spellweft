import {
  MAX_ACTIVE_PROJECTILES, MAX_SPELL_FIELDS, sweepTerrain,
  type CombatEvent, type CombatState, type SpellField, type Vec3,
} from "@spellweft/combat-core";
import type { ProjectileWeave } from "@spellweft/spell-core";
import { angle, field, nearest, shoot, type Shot } from "../shot";
import { announce, type Score } from "./score";
import { fired } from "./beat";
import type { LinkId } from "./patterns";

const TAU=2*Math.PI;
const ice:Shot={element:"ice", speed:13.5, life:1.4, damage:9, radius:.205, weave:{pierce:2}};
const forks:Shot={element:"lightning", speed:25, life:.62, damage:11, radius:.22, weave:{motion:"beam",pierce:2}};
const star:Shot={element:"arcane", speed:14, life:1.15, damage:8, radius:.2, home:true};
const shield:Shot={element:"lightning", speed:11, life:2.15, damage:9, radius:.28, weave:{motion:"orbit",pierce:7}};

/** 预留基本施法、敌弹和技能的空间。投影和子弹都没有触发载荷，不写施法或击杀事件。 */
function room(s: CombatState, headline=false) {
  let limit=headline ? 58 : 42;
  for (const p of s.projectiles) if (p.alive && p.spellId.startsWith("weft.")) limit--;
  return Math.max(0, Math.min(limit,MAX_ACTIVE_PROJECTILES-26-s.projectiles.length));
}

function volley(s:CombatState, score:Score, id:LinkId, at:Vec3, yaw:number, count:number,
    arc:number, spec:Shot, radius:number) {
  const n=Math.min(count,room(s));
  if (!n) return;
  const circle=arc===TAU;
  for (let i=0;i<n;i++) {
    const offset=circle ? i*TAU/n : n===1 ? 0 : (i/(n-1)-.5)*arc;
    shoot(s,"weft."+id,at,yaw+offset,spec);
  }
  announce(s,score,id,at,radius,yaw,spec.element);
}

function plot(s:CombatState, score:Score, id:LinkId, at:Vec3, kind:SpellField["kind"], life:number) {
  // 共鸣不挤掉满载的原法术。高频击杀同一位置不叠一片相同的场。
  if (s.fields.length>=MAX_SPELL_FIELDS-2 || s.fields.some(f=>f.spellId==="weft."+id &&
      f.kind===kind && Math.hypot(f.position.x-at.x,f.position.z-at.z)<1.25 && f.age<.6)) return;
  field(s,"weft."+id,at,kind,life,19);
  announce(s,score,id,at,s.fields[s.fields.length-1].radius);
}

function image(form:Score["forms"][number]): Shot {
  return {element:form.element, speed:13, life:1.65, damage:11, radius:.255,
    home:true, weave:form.weave};
}

/** 十二芒的元素取自当前法杖上能真实完成的施法。职业重写其轨迹，法术目录保持只读。 */
function flourish(s:CombatState, score:Score, at:Vec3, yaw:number) {
  const n=Math.min(12,room(s,true));
  if (!n) return;
  const profile:ProjectileWeave = score.element==="ice" ? {motion:"return",pierce:3} :
    score.element==="lightning" ? {chain:2} : {motion:"helix",pierce:2};
  const rotation= fired(s)/score.goal * .37;
  for (let i=0;i<n;i++) {
    const color=score.colors[i%score.colors.length] ?? score.element;
    shoot(s,"weft.finale."+score.element,at,yaw+rotation+i*TAU/n,
      { element:color,speed:i%2 ? 10.5 : 13.4,life:score.element==="ice" ? 1.95 : 1.46,
        damage:13,radius:i%2 ? .265 : .315, home:score.element==="lightning",weave:profile });
  }
  announce(s,score,"finale",at,4.85,yaw+rotation);
  if (score.active.has("overture") && score.forms.length) {
    volley(s,score,"overture",at,yaw+rotation+Math.PI/4,4,TAU,image(score.forms[0]),3.65);
  }
}

/** 盛放之后的第二拍多一个职业招式。只选施法范围内的活目标，投射物照常扫墙。 */
function reprise(s:CombatState,score:Score,at:Vec3,yaw:number) {
  if (score.active.has("sunfall")) {
    volley(s,score,"sunfall",at,yaw,3,1.86,
      {element:"fire",speed:12.4,radius:.29,life:1.22,home:true,damage:10,blast:2.2,weave:{field:"burn"}},3.05);
    return;
  }
  if (!score.active.has("floe") && !score.active.has("ripple")) return;
  const close=s.enemies.filter(e=>{
    if (!e.alive || Math.hypot(e.position.x-at.x,e.position.z-at.z)>15) return false;
    const to={x:e.position.x-at.x,y:0,z:e.position.z-at.z};
    return !s.terrain || !sweepTerrain(s.terrain,at,to,1);
  });
  const range=(pos:Vec3)=>(pos.x-at.x)**2+(pos.z-at.z)**2;
  close.sort((a,b)=>range(a.position)-range(b.position)||a.id-b.id);
  if (score.active.has("floe")) {
    const dir={x:3.25*Math.sin(yaw),y:0,z:3.25*Math.cos(yaw)};
    const center=close[0]?.position ?? (s.terrain && sweepTerrain(s.terrain,at,dir,1) ? at :
      {x:at.x+dir.x,y:.75,z:at.z+dir.z});
    plot(s,score,"floe",center,"frost",2.15);
    volley(s,score,"floe",center,yaw,6,TAU,{...ice,weave:{motion:"return",pierce:3}},2.91);
    return;
  }
  const n=Math.min(3,close.length,room(s));
  for (let i=0;i<n;i++) {
    const point=close[i].position, direction=angle(at,point,yaw);
    shoot(s,"weft.ripple",at,direction,{...forks,weave:{motion:"beam",chain:2,field:"storm"}});
    announce(s,score,"ripple",point,2.45,direction);
  }
  if (!n) volley(s,score,"ripple",at,yaw,3,1.57,{...forks,weave:{motion:"beam",chain:2,field:"storm"}},2.45);
}

/** 法杖时钟随该杖保存。没有出弹的空施法、技能、子弹和联动不执行此入口。 */
export function onBeat(s:CombatState, score:Score, at:Vec3, yaw:number, echo:boolean) {
  const links=score.active, beat=fired(s);
  if (beat>0 && score.goal && beat%score.goal===0) flourish(s,score,at,yaw);
  if (score.goal && beat%score.goal===2) reprise(s,score,at,yaw);
  if (echo && links.has("tuning")) volley(s,score,"tuning",at,yaw,2,.62,forks,2.45);
  if (links.has("imprint") && beat%4===0 && score.forms.length) {
    const form=score.forms[(beat/4-1+score.forms.length)%score.forms.length];
    volley(s,score,"imprint",at,yaw,1,0,image(form),1.85);
  }
  if (links.has("afterimage") && beat%6===0) {
    const dual=score.forms.find(f=>f.branches===2);
    if (dual) volley(s,score,"afterimage",at,yaw,2,1.64,image(dual),2.7);
  }
  if (links.has("circuit") && beat%5===0) {
    const direction=angle(at,nearest(s,at),yaw);
    volley(s,score,"circuit",at,direction,1,0,{...star,element:"lightning",damage:13,weave:{chain:4}},2.25);
  }
  if (links.has("dew")) volley(s,score,"dew",at,yaw+Math.PI,5,2.25,{...ice,weave:{motion:"return",pierce:2}},1.75);
}

export function onDash(s:CombatState, score:Score, at:Vec3) {
  const links=score.active;
  const v=s.player.velocity;
  const yaw=(v.x || v.z) ? Math.atan2(v.x,v.z) : s.player.yaw;
  if (links.has("tread")) volley(s,score,"tread",at,yaw,2,Math.PI,
    {...star,element:score.colors[0] ?? score.element, weave:{motion:"wave",pierce:1}},2.12);
  if (links.has("stair")) volley(s,score,"stair",at,yaw,6,TAU,ice,2.33);
  if (links.has("phoenix")) volley(s,score,"phoenix",at,yaw,6,2.33,
    {element:"fire", speed:13,life:1.1,damage:11,radius:.27,weave:{motion:"helix",pierce:2}},2.72);
  if (links.has("chime")) {
    plot(s,score,"chime",at,"frost",2.1);
    volley(s,score,"chime",at,yaw,3,TAU,{...shield,element:"ice"},2.42);
  }
  if (links.has("tempest")) volley(s,score,"tempest",at,angle(at,nearest(s,at),yaw),2,.082,
    {...forks,weave:{motion:"beam",chain:3}},2.51);
}

/** 守卫击败、阵亡与统计仍由核心裁定。一次击杀只交给这些时钟一次。 */
export function onHarvest(s:CombatState, score:Score, at:Vec3, bloom:boolean, collect:boolean, ward:boolean) {
  const links=score.active;
  if (bloom && links.has("vine")) plot(s,score,"vine",at,"gravity",1.85);
  if (bloom && links.has("venom")) plot(s,score,"venom",at,"venom",2.15);
  if (collect && links.has("swallow")) volley(s,score,"swallow",at,angle(at,s.player.position),5,TAU,
    {element:"arcane",speed:12.5,life:1.85,damage:9,radius:.21,weave:{motion:"return",pierce:3}},2.4);
  if (ward && links.has("choir")) volley(s,score,"choir",s.player.position,s.player.yaw,3,TAU,shield,2.62);
}

export function onWell(s:CombatState, score:Score, at:Vec3) {
  if (score.active.has("vortex")) plot(s,score,"vortex",at,"storm",2.1);
}

export function onSkill(s:CombatState, score:Score, origin:Vec3, slot:"E"|"Q", point?:Vec3) {
  const links=score.active, yaw=s.player.yaw;
  if (slot==="Q" && links.has("sun")) {
    plot(s,score,"sun",point ?? origin,"gravity",2.1);
    plot(s,score,"sun",point ?? origin,"burn",2.4);
  }
  if (links.has("twilight") && score.forms.length) {
    volley(s,score,"twilight",origin,yaw,2,2.08,image(score.forms[0]),2.33);
  }
  if (links.has("heir")) {
    const target=nearest(s,origin,14) ?? point ?? origin;
    const heading=angle(origin,target,yaw);
    const n=Math.min(room(s),3);
    for (let i=0;i<n;i++) {
      const side=heading+TAU*i/3;
      const at={x:target.x+Math.sin(side)*3.25,y:1.25,z:target.z+Math.cos(side)*3.25};
      const v={x:at.x-origin.x,y:0,z:at.z-origin.z};
      // 不把流星投放在视线被墙或未加载区块切断的另一侧。
      const safe=s.terrain && sweepTerrain(s.terrain,origin,v,1) ? origin : at;
      shoot(s,"weft.heir",safe,angle(safe,target,heading),{...star,element:score.element,damage:12,blast:1.23});
    }
    if (n) announce(s,score,"heir",target,3.25,heading,score.element);
  }
}

type Secondary=Extract<CombatEvent,{type:"terrain-hit"|"trigger-activated"}>;
export function handoff(s:CombatState, score:Score, e:Secondary) {
  if (e.type==="trigger-activated") {
    if (e.projectileCount && score.active.has("relay"))
      volley(s,score,"relay",e.position,angle(e.position,nearest(s,e.position),s.player.yaw),2,1.42,star,1.85);
    return;
  }
  if (!score.active.has("flint") || e.blockedByUnloaded || e.owner!=="player") return;
  // 仅反弹后仍存活的原法杖投射物。派生冰晶、被挡住的普通弹和技能均不可接力。
  const p=s.projectiles.find(x=>x.id===e.projectileId);
  if (!p?.alive || p.owner!=="player" || !p.spellId.startsWith("spell.") || p.weave?.bounces===undefined) return;
  volley(s,score,"flint",p.position,Math.atan2(p.velocity.x,p.velocity.z),3,.95,{...ice,home:true},2);
}
