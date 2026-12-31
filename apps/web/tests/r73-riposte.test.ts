import { describe, expect, it } from "vitest";
import { MAX_ACTIVE_PROJECTILES, createCombatState, pauseRun, resumeRun, spawnEnemy,
  spawnSkillProjectile, vec3, type CombatState } from "@spellweft/combat-core";
import { stepAdventure, attachAdventure } from "../src/game/draft/adventure";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { Riposte, ripostePlan } from "../src/game/draft/riposte";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";
import { FIXED_DT, makeWeapon } from "./support";

function arena(){
  const s=createCombatState({weapon:makeWeapon(["spell.icicle","spell.spark","spell.thorn"]),
    playerPosition:vec3(),arenaHalfSize:38,spawn:null,run:{seed:12,progressionEnabled:true},upgradePool:ADVENTURE_REWARDS});
  attachAdventure(s,[],"character.frostbell");
  return s;
}
function arrow(s:CombatState,x=4,z=0) {
  const p=spawnSkillProjectile(s,{spellId:"enemy.bolt",element:"arcane",origin:vec3(x,.8,z),
    direction:vec3(-1,0,0),speed:14,damage:12,radius:.28,lifetime:1.6,explosion:null});
  p.owner="enemy";
  return p;
}
function advance(s:CombatState,r:Riposte,dash=false,moveZ=1,moveX=0){
  const offset=s.events.length;
  if(dash)r.prepare(s);
  stepAdventure(s,{dash,moveX,moveZ,cast:{wantsToFire:false,aimDirection:vec3(1,0,0),targetId:null,
    mode:"manual",aimSource:"manual"}},FIXED_DT);
  return r.advance(s,offset);
}
const answers=(s:CombatState)=>s.projectiles.filter(p=>p.spellId==="skill.riposte");

describe("掠影反击 · 只认实际起跳和已经落空的威胁",()=>{
  it("并排多弹触发同一次回击，弹体走正常命中管线，不扣法力或改变法杖拍数",()=>{
    const s=arena(),r=new Riposte();
    const target=spawnEnemy(s,{id:"test.stone",name:"石靶",maxHp:700,speed:0,radius:.78,
      attackDamage:0,attackRange:0,attackCooldown:60,color:"#eee",attacks:[]},vec3(9,0,0));
    const mana=s.weapon.state.mana;
    arrow(s);arrow(s,4.5);arrow(s,4.5,.18);
    let successes=0;
    for(let i=0;i<24;i++){
      if (advance(s,r,i===0)) {
        successes++;
        expect(r.advance(s,0)).toBe(false);
      }
    }
    expect(successes).toBe(1);
    expect(s.player.hp).toBe(s.player.maxHp);
    expect(s.weapon.state.castCount).toBe(0);
    expect(s.weapon.state.mana).toBe(mana);
    expect(r.cue?.count).toBe(3);
    expect(answers(s)).toHaveLength(3);
    expect(answers(s).every(p=>p.element==="ice"&&p.weave?.pierce===2&&p.payload===null)).toBe(true);
    for(let i=0;i<42;i++)advance(s,r,false,0);
    expect(target.hp).toBeLessThan(target.maxHp);
    expect(s.events.some(e=>e.type==="projectile-hit" && e.spellId==="skill.riposte")).toBe(true);
  });

  it("起跳时没有这枚弹，即使它随后穿过原点也不补发",()=>{
    const s=arena(),r=new Riposte();
    advance(s,r,true);
    arrow(s,2.9);
    for(let i=0;i<21;i++)advance(s,r);
    expect(r.cue).toBeUndefined();
    expect(answers(s)).toHaveLength(0);
    const a=arena(),b=new Riposte();
    const gone=arrow(a);
    advance(a,b,true);
    gone.alive=false;
    arrow(a,3.45);
    for(let i=0;i<22;i++)advance(a,b);
    expect(b.cue).toBeUndefined();
    expect(answers(a)).toHaveLength(0);
  });

  it("原地冲刺、冷却、顺势后退、硬吃伤害和主动放弃窗口都没有回击",()=>{
    for(const kind of ["idle","cooldown","back","hit","change","far"]){
      const s=arena(),r=new Riposte();
      if(kind==="cooldown")s.player.dashCooldown=.6;
      if(kind==="hit")arrow(s,.54,.44);
      arrow(s,kind==="far"?9:4);
      for(let i=0;i<37;i++){
        advance(s,r,i===0,kind==="idle"||kind==="back"?0:1,kind==="back"?-1:0);
        if (kind==="change"&&i===2)r.clear();
      }
      expect(r.cue,kind).toBeUndefined();
      expect(answers(s),kind).toHaveLength(0);
      if(kind==="hit"||kind==="idle")expect(s.player.hp).toBeLessThan(s.player.maxHp);
    }
  });

  it("暂停不消耗反击窗口，离场清理后没有残留，满载时为本体和敌弹保留额度",()=>{
    const s=arena(),r=new Riposte();
    arrow(s);advance(s,r,true);
    const now=s.time;
    pauseRun(s);
    for(let i=0;i<23;i++)expect(r.advance(s,s.events.length)).toBe(false);
    expect(s.time).toBe(now);
    resumeRun(s);
    for(let i=0;i<21;i++)advance(s,r);
    expect(r.cue?.count).toBe(3);
    r.clear();
    expect([r.cue,r.signal]).toEqual([undefined,undefined]);
    const full=arena();
    arrow(full);
    while(full.projectiles.length<MAX_ACTIVE_PROJECTILES-20)arrow(full,19,14);
    for(let i=0;i<21;i++)advance(full,r,i===0);
    expect(answers(full)).toHaveLength(0);
    expect(r.cue).toBeUndefined();
  });

  it("把冲锋的蓄力末段计入判定，提示的是横向键位轴，出招被取消不会得到回击",()=>{
    for (const axis of ["A/D","W/S","cancel"]){
      const s=arena(),r=new Riposte();
      const enemy=spawnEnemy(s,{
        id:"enemy.slime",name:"冲锋训练",maxHp:350,speed:2,radius:.5,attackDamage:14,
        attackRange:8,attackCooldown:3,color:"#78d882",attacks:[{
          id:"rush",kind:"rush",shape:"line",minRange:0,maxRange:9,telegraphRadius:6.5,
          damage:14,radius:.9,cooldown:3,windup:.7,dashDuration:.34,dashSpeed:11,
        }],
      },axis==="A/D"?vec3(0,0,2.9):vec3(2.9,0,0));
      // 敌人先按编号错峰，再开始 0.7 秒前摇。观察窗口以本次真实前摇为界。
      for(let i=0; i<60&&enemy.windupTimer<=0; i++)advance(s,r,false,0);
      expect(enemy.windupTimer).toBeGreaterThan(.5);
      expect(r.signal).toBeUndefined();
      for(let i=0; i<45&&enemy.windupTimer>0&&!r.signal; i++)advance(s,r,false,0);
      expect(r.signal).toBe("side");
      expect(r.axis).toBe(axis==="A/D" ? "A/D":"W/S");
      expect(enemy.windupTimer).toBeGreaterThan(.1);
      expect(enemy.ai.lungeLeft).toBe(0);
      advance(s,r,true,axis==="A/D"?0:1,axis==="A/D"?1:0);
      if (axis==="cancel") enemy.alive=false;
      for (let i=0;i<25;i++)advance(s,r,false,axis==="A/D"?0:1,axis==="A/D"?1:0);
      expect(s.player.hp).toBe(s.player.maxHp);
      expect(r.cue?.count).toBe(axis==="cancel" ? undefined : 3);
    }
  });

  it("试法庭由真实攻击依次点亮直箭、落圈和扇射；单纯等待与提前横移不能集印",()=>{
    const trial=new SpellTrial("evade",PRACTICE_WAND,["spell.icicle","spell.spark"],[],"character.emberwright");
    const passive=new SpellTrial("evade",PRACTICE_WAND,["spell.icicle"]);
    const aim=vec3(1,0,0);
    const signals=new Set<string>();
    for(let i=0;i<690;i++){
      const signal=trial.read().drill?.signal;
      if(signal) signals.add(signal);
      trial.step(aim,false,0,0,signal?"dash":undefined);
      passive.step(aim,false,0,0,i===1?"dash":undefined);
    }
    expect(signals).toEqual(new Set(["side","leave"]));
    expect(trial.read().drill?.marked.slice().sort()).toEqual(["area","fan","line"]);
    expect(trial.read().drill?.count).toBeGreaterThanOrEqual(3);
    expect(trial.read().hits).toBeGreaterThan(0);
    expect(trial.read().casts).toBe(0);
    expect(passive.read().drill?.count).toBe(0);
    expect(passive.read().hp).toBeLessThan(passive.read().maxHp);
  });

  it("真实共鸣决定五弹和职业侧翼；空杖不虚报回击",()=>{
    const trial=new SpellTrial("evade",PRACTICE_WAND,["spell.icicle","spell.spark","spell.thorn"],
      ["gift.hero.dash","gift.wand.prism","gift.talent.arc","gift.evolution.split.icicle"],"character.emberwright",13);
    const plan=ripostePlan(trial.state);
    expect(plan?.outer).toBeTruthy();
    expect(plan?.flank).toBe("fire");
    for(let i=0;i<180&&!trial.response;i++){
      trial.step(vec3(1,0,0),false,0,0,trial.read().drill?.signal?"dash":undefined);
    }
    expect(trial.response?.count).toBe(5);
    expect(answers(trial.state).map(p=>p.element)).toEqual([plan?.element,plan?.flank,plan?.outer,plan?.flank,plan?.outer]);
    const empty=new SpellTrial("evade",PRACTICE_WAND,[]);
    expect(ripostePlan(empty.state)).toBeUndefined();
    for(let i=0;i<180;i++)empty.step(vec3(1,0,0),false,0,0,empty.read().drill?.signal?"dash":undefined);
    expect(empty.read().drill?.count).toBe(0);
  });
});
