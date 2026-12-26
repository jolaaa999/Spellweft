import { describe,it,expect,vi,afterEach } from "vitest";
import {createCombatState,drainEvents,stepCombat,vec3, type CombatEvent} from "@spellweft/combat-core";
import {GameApp} from "../src/game/GameApp";
import {hud} from "../src/ui/hud";
import {Input} from "../src/game/input";
import {BattleResponse} from "../src/game/battleResponse";
import {TrialScene} from "../src/hub/trial/trialScene";
import {makeWeapon,FIXED_DT} from "./support";
import {criticalDamage} from "../src/ui/battleHud/criticalDamage";
import {trialDamageText} from "../src/hub/trial/damageLabels";

vi.mock("../src/audio/GameAudioService",()=>({gameAudio:{}}));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

function controls() {
  const win=new EventTarget(),canvas=new EventTarget();
  vi.stubGlobal("window",win);
  let time=1000;
  vi.spyOn(performance,"now").mockImplementation(()=>time);
  const input=new Input();
  input.bindPointer(canvas as HTMLCanvasElement);
  function key(code:string,down=true){
    win.dispatchEvent(Object.assign(new Event(down?"keydown":"keyup",{cancelable:true}),{code}));
  }
  function tap(){
    canvas.dispatchEvent(Object.assign(new Event("pointerdown"),{button:0,clientX:336,clientY:271}));
    win.dispatchEvent(Object.assign(new Event("pointerup"),{button:0}));
  }
  return {input,key,tap,win,canvas,after:(t:number)=>{time+=t}};
}
function game(){
  return createCombatState({weapon:makeWeapon(["spell.icicle","spell.spark"]),critical:true,arenaHalfSize:32,spawn:null});
}

describe("固定步输入与即时响应",()=>{
  it("240Hz 的空渲染帧不吃冲刺，短按在真实固定步只结算一次，松开后保留冲刺收势",()=>{
    const {input,key,after}=controls();
    const s=game();
    key("KeyW");key("Space");key("Space",false);key("KeyW",false);
    for(let i=0;i<3;i++) {expect(input.readCommand(false).dash).toBe(true);after(4)}
    for(let i=0;i<21;i++){
      const cmd=input.forStep(s.player.dashCooldown,s.player.dashTimer,FIXED_DT);
      stepCombat(s,cmd,FIXED_DT);
      after(16);
    }
    expect(drainEvents(s).filter(e=>e.type==="player-dash")).toHaveLength(1);
    expect(s.player.position.z).toBeGreaterThan(1.1);
    expect(input.forStep(0,0,FIXED_DT)).toEqual({moveX:0,moveZ:0,dash:false});
    input.dispose();
  });
  it("允许先按冲刺再接方向，冷却未归零不偷跑，过期和离场清除剩余意图",()=>{
    const {input,key,after,win}=controls();
    key("ShiftLeft");expect(input.forStep(0,0,FIXED_DT).dash).toBe(false);
    key("KeyD");after(60);
    expect(input.forStep(.032,0,FIXED_DT).dash).toBe(false);
    expect(input.forStep(.01,0,FIXED_DT)).toEqual({dash:true,moveX:1,moveZ:0});
    key("ShiftRight");after(141);expect(input.forStep(0,0,FIXED_DT).dash).toBe(false);
    key("Space");win.dispatchEvent(new Event("blur"));expect(input.forStep(0,0,FIXED_DT).dash).toBe(false);
    expect(input.queueSkill("E",.2)).toBe(false);
    expect(input.queueSkill("E",.12)).toBe(true);
    expect(input.queueSkill("Q",.03)).toBe(true);
    const skill={E:{readyAt:1.12},Q:{readyAt:1.03}};
    expect(input.readySkill(1,skill)).toBeUndefined();
    expect(input.readySkill(1.04,skill)).toBe("Q");
    expect(input.readySkill(1.12,skill)).toBe("E");
    expect(input.readySkill(1.13,skill)).toBeUndefined();
    input.queueSkill("E",.10);input.setSuspended(true);input.setSuspended(false);
    expect(input.readySkill(2,skill)).toBeUndefined();
    input.dispose();
  });
  it("鼠标轻点只保留落点到第一次实际施放，取消、失焦和超时均不会误开火",()=>{
    const {input,tap,win,after}=controls();
    tap();
    expect(input.isFiring()).toBe(false);
    expect(input.readPointer(true)).toMatchObject({clientX:336,clientY:271,firing:true});
    input.confirmShot();
    expect(input.readPointer(true).firing).toBe(false);
    tap();after(141);expect(input.readPointer(true).firing).toBe(false);
    for(const type of ["pointercancel","blur"]){
      tap();win.dispatchEvent(new Event(type));
      expect(input.readPointer(true)).toMatchObject({valid:false,firing:false});
    }
    input.dispose();
  });
  it("试法庭同一帧操作保留顺序，重复动作合并",()=>{
    const order:string[]=[];
    const scene=Object.assign(Object.create(TrialScene.prototype),{actions:order,
      trial:{state:game()},unlockAudio:()=>{},keys:new Set(),blur(){order.length=0;}});
    for(const action of ["E","Q","Q","dash"])scene.use(action);
    expect(order).toEqual(["E","Q","dash"]);
    scene.paused=true;
    expect(order).toEqual([]);
    scene.use("dash");
    expect(order).toHaveLength(0);
  });
  it("使用实际槽位回执，多次命中不改变镜头之外的战斗状态，冷却时没有假回执",()=>{
    const s=game();
    const cmd={moveX:0,moveZ:0,dash:false,cast:{mode:"manual" as const,wantsToFire:true,aimSource:"manual" as const,
      aimDirection:vec3(1,0,0),targetId:null}};
    stepCombat(s,cmd,FIXED_DT);stepCombat(s,cmd,FIXED_DT);
    const casts=drainEvents(s).filter(e=>e.type==="cast");
    expect(casts.map(e=>e.drawnSlots)).toEqual([[0]]);
    const event:CombatEvent={type:"player-hit",critical:true,sourceKind:"area",damage:10.5,sourceId:1};
    const response=new BattleResponse();
    const digest=JSON.stringify(s);
    response.consume(Array.from({length:80},()=>event),s);
    const motion=response.frame(s,FIXED_DT,false,false);
    expect(motion.scale).toBeGreaterThan(1);
    expect(motion.scale).toBeLessThan(1.03);
    const frozen={...motion};
    expect(response.frame(s,0,false,false)).toEqual(frozen);
    for(let i=0;i<40;i++)response.frame(s,FIXED_DT,false,false);
    expect(motion.scale).toBe(1);
    expect(JSON.stringify(s)).toBe(digest);
    expect(criticalDamage(10.5)).toBe("10.5");
    expect(trialDamageText({critical:true,damage:10.5})).toBe("10.5");
  });
  it("同一帧连续打开和关闭普通暂停，不得带出轻点、技能和冲刺",()=>{
    const {input,key,tap}=controls();
    const fake=Object.assign(Object.create(GameApp.prototype),{combat:game(),input,deferInput:()=>false});
    const menu=hud.menu;
    try {
      hud.menu="none";
      key("KeyW");key("Space");tap();input.queueSkill("E",.12);
      fake.togglePause();
      expect(fake.combat.run.phase).toBe("paused");
      key("ShiftLeft");tap();input.queueSkill("Q",.12);
      fake.togglePause();
      expect(fake.combat.run.phase).toBe("playing");
      expect(input.forStep(0,0,FIXED_DT)).toEqual({dash:false,moveX:0,moveZ:0});
      expect(input.readySkill(2)).toBeUndefined();
      expect(input.readPointer(true).firing).toBe(false);
    }finally{hud.menu=menu;input.dispose();}
  });
  it("存档等待期间失焦会作废之前的按键，回到游戏后的新操作仍然有效",()=>{
    const {win,input}=controls(),callback=vi.fn();
    const fake=Object.assign(Object.create(GameApp.prototype),{combat:game(),input,delayedInputs:[],renderRunning:true,
      saveGate:{capturesState:true,reasons:["autosave"]}});
    const opening=hud.entering;
    hud.entering=false;
    try{
      expect(fake.deferInput(callback)).toBe(true);
      win.dispatchEvent(new Event("blur"));
      fake.delayedInputs.shift()();
      expect(callback).not.toHaveBeenCalled();
      fake.deferInput(callback);fake.delayedInputs.shift()();
      expect(callback).toHaveBeenCalledTimes(1);
    }finally{hud.entering=opening;input.dispose();}
  });
  it("减少动态偏好禁用位移与冲击，不改动响应事件",()=>{
    const s=game();
    vi.stubGlobal("window",{matchMedia:()=>({matches:true})});
    const response=new BattleResponse();
    response.kick(1,1,1);
    s.player.position=vec3(2,0,2);
    expect(response.frame(s,FIXED_DT,false,false)).toEqual({x:0,z:0,scale:1});
  });
});
