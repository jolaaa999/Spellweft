import { describe, expect, it } from "vitest";
import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import {
  createCombatState, drainEvents, enemyCriticalAt, pauseRun, pendingTelegraphs, playerCriticalFactor,
  registerCriticalBonus, resumeRun, spawnEnemy, stepCombat, vec3,
  type CombatEvent, type CombatState, type EnemyAttackKind, type EnemyDefinition, type InputCommand,
} from "../src";

const wand:WandDefinition={
  id:"wand.test",name:"星",capacity:1,spellsPerCast:1,shuffle:false,castDelay:1,rechargeTime:1,
  manaMax:100,manaRegen:100,spread:0,
};
const shot={
  id:"spell.sun",name:"日光",kind:"projectile" as const,manaCost:1,castDelayDelta:0,rechargeDelta:0,
  element:"arcane" as const,damage:10,speed:25,radius:.24,lifetime:1.7,explosion:{radius:2,damage:23,falloff:1},
};
const idle:InputCommand={moveX:0,moveZ:0,dash:false,cast:{
  wantsToFire:false,aimDirection:vec3(1,0,0),targetId:null,mode:"manual",aimSource:"manual",
}};
const aim:InputCommand={...idle,cast:{...idle.cast!,wantsToFire:true}};
const target:EnemyDefinition={id:"test",name:"靶",maxHp:400,speed:0,radius:.5,attackDamage:10,
  attackRange:1.6,attackCooldown:3,color:"#fff"};
function game(critical=true) {
  return createCombatState({critical,arenaHalfSize:30,run:{seed:99173},spawn:null,
    weapon:{wand,catalog:{[shot.id]:shot},build:{wandId:wand.id,slots:[shot.id]},state:createWandState(wand)}});
}
function advance(s:CombatState,n:number,cmd=idle) {
  const events:CombatEvent[]=[];
  for(let i=0;i<n;i++){
    stepCombat(s,cmd,1/60);
    events.push(...drainEvents(s));
  }
  return events;
}
function ambush(kind:EnemyAttackKind,want=true,enabled=true) {
  const s=game(enabled);
  const dash=kind==="charge"||kind==="rush";
  const fan=kind==="barrage";
  const missile=kind==="bolt"||kind==="shoot"||fan;
  const ranged=missile||kind==="aoe";
  const distance=kind==="melee"?1.4:dash?4.5:6;
  spawnEnemy(s,{...target,archetype:fan||kind==="charge"?"guardian":kind==="shoot"?"archer":ranged?"mage":"slime",
    behavior:ranged?"ranged":"melee",preferredRange:6,attackRange:10,speed:2,
    attacks:[{id:"enemy."+kind,kind,damage:10,windup:.23,cooldown:3,minRange:0,maxRange:10,
      shape:fan?"fan":missile||dash?"line":"circle",telegraphRadius:2,radius:1.8,recovery:.15,
      ...(dash && {dashSpeed:19,dashDuration:.28}),
      ...(fan && {count:5,spread:.18}),
      ...(missile && {projectile:{damage:10,speed:18,radius:.35,lifetime:1.5}})}]},vec3(distance,0,0));
  const foe=s.enemies[0];
  for(let seed=1;seed<4096;seed++)if(enemyCriticalAt(seed,foe.id,1)===want){s.run.seed=seed;break;}
  // 首招冷却由实体编号决定。等实际前摇开始，再推进两步检验读档所需的剩余时长。
  const opening:CombatEvent[]=[];
  for(let step=0;step<90 && !foe.windupTimer;step++)opening.push(...advance(s,1));
  expect(foe.windupTimer).toBeGreaterThan(0);
  opening.push(...advance(s,2));
  const warning=opening.find(e=>e.type==="enemy-telegraph");
  expect(warning?.attack).toBe(kind);
  expect(!!warning?.critical).toBe(want&&enabled);
  expect(opening.some(e=>e.type==="player-hit")).toBe(false);
  return s;
}

describe("敌我暴击只经正式命中路径生效",()=>{
  it("直击与爆心各加成一次，暴击不推进其他随机序列，也不加倍冲量",()=>{
    const cast=(critical:boolean,guaranteed:boolean)=>{
      const s=game(critical);
      registerCriticalBonus(s,()=>({chance:guaranteed?1:-1,multiplier:0,areas:false}));
      spawnEnemy(s,target,vec3(4,0,0));
      const hits=advance(s,30,aim).filter(e=>e.type==="projectile-hit");
      return {s,hits};
    };
    const legacy=cast(false,true),normal=cast(true,false),strong=cast(true,true);
    expect(legacy.s.critical).toBeUndefined();
    expect(legacy.hits).toEqual(normal.hits);
    expect(normal.hits.map(e=>e.damage)).toEqual([10,23]);
    expect(strong.hits.map(e=>[e.critical,e.source,e.damage])).toEqual([[true,"direct",20],[true,"explosion",46]]);
    expect(strong.s.critical).toEqual({outgoing:2,peak:46,incoming:0});
    expect(strong.s.enemies[0].hp).toBe(target.maxHp-66);
    expect(strong.s.enemies[0].position).toEqual(normal.s.enemies[0].position);
    expect(strong.s.weapon.state).toEqual(normal.s.weapon.state);
    expect(strong.s.run).toEqual(normal.s.run);
  });
  it("同一种子复现每个目标的判定，独立抽样分布在预期区间，地面脉冲默认不暴击",()=>{
    const s=game(),other=game();
    let outgoing=0,incoming=0,same=true;
    for(let i=1;i<=10000;i++){
      const hit=playerCriticalFactor(s,i,271,9);
      same &&= hit===playerCriticalFactor(other,i,271,9);
      if(hit===2)outgoing++;
      if(enemyCriticalAt(s.run.seed,i,4))incoming++;
    }
    expect(same).toBe(true);
    expect(outgoing).toBeGreaterThan(1350);expect(outgoing).toBeLessThan(1650);
    expect(incoming).toBeGreaterThan(690);expect(incoming).toBeLessThan(910);
    registerCriticalBonus(s,()=>({chance:1,multiplier:0,areas:false}));
    expect(playerCriticalFactor(s,8,9,4,true)).toBe(1);
    registerCriticalBonus(s,()=>({chance:1,multiplier:0,areas:true}));
    expect(playerCriticalFactor(s,8,9,4,true)).toBe(2);
    expect(playerCriticalFactor(s,8,9,0,true)).toBe(1);
    expect(s.critical?.outgoing).toBe(outgoing+1);
  });
  it.each(["melee","rush","charge","shoot","bolt","barrage","aoe"] as const)("%s 的暴击在前摇已锁定，整组命中只扣一次血",kind=>{
    const s=ambush(kind);
    const [cue]=pendingTelegraphs(s);
    expect(cue.event.critical).toBe(true);
    expect(cue.age).toBeGreaterThan(0);
    const hp=s.player.hp;
    s.playerMods={damageTakenMultiplier:.8};
    pauseRun(s);
    advance(s,6);
    expect(pendingTelegraphs(s)[0].remaining).toBe(cue.remaining);
    resumeRun(s);
    const events:CombatEvent[]=[];
    let observed=false;
    for(let i=0;i<75;i++){
      events.push(...advance(s,1));
      const shots=s.projectiles.filter(p=>p.owner==="enemy");
      if(shots.length && !observed){
        observed=true;
        expect(shots).toHaveLength(kind==="barrage"?5:1);
        expect(shots.every(p=>p.critical && p.damage===10)).toBe(true);
      }
    }
    expect(observed).toBe(["barrage","shoot","bolt"].includes(kind));
    const hits=events.filter(e=>e.type==="player-hit");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({critical:true,damage:12,position:vec3()});
    expect(s.player.hp).toBe(hp-12);
    expect(s.critical?.incoming).toBe(1);
    expect(s.enemies[0].critical).toBeUndefined();
  });
  it("闪避、离圈和无敌帧均不增加承伤计数，旧档敌人不补抽暴击",()=>{
    const immune=ambush("shoot"),escape=ambush("aoe");
    immune.player.invulnerableTimer=2;
    escape.player.position=vec3(-5,0,0);
    for(const s of [immune,escape]){
      const hp=s.player.hp;
      expect(advance(s,66).some(e=>e.type==="player-hit")).toBe(false);
      expect(s.player.hp).toBe(hp);
      expect(s.critical?.incoming).toBe(0);
    }
    for(const s of [ambush("melee",false),ambush("melee",true,false)]){
      const hit=advance(s,42).find(e=>e.type==="player-hit");
      expect(hit?.damage).toBe(10);
      expect(hit?.critical).toBeUndefined();
    }
  });
});
