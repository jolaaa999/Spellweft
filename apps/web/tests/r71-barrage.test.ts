import {describe,expect,it} from "vitest";
import {FreeCamera, NullEngine, Scene, Vector3, type Mesh} from "@babylonjs/core";
import {VfxManager} from "../src/vfx/VfxManager";
import {VfxEventStream} from "../src/vfx/VfxEventStream";
import {SpellFlight} from "../src/vfx/weave/SpellFlight";
import {FlightDensity} from "../src/vfx/weave/FlightDensity";
import {Shape} from "../src/vfx/weave/InkBatch";
import type {VfxEvent, VfxEventIdentity} from "../src/vfx/types";

const pt=(x=0)=>({x,y:.8,z:0});
function hit(id:number,serial:number):Extract<VfxEvent,{type:"projectile-hit"}> {
  return { type:"projectile-hit", enemyId:id+1, projectileId:serial+10, element:"ice", damage:14,
    position:pt(id*3), source:"direct", spellId:"spell.icicle" };
}

class Events extends VfxEventStream {
  accepted=0;
  consumeEvent(e:VfxEvent) { if(!this.isDuplicateEvent(e))this.accepted++; }
  frame(t:number) { this.renderFrame=t; }
  has(id:string) { return this.seenKeys.has("event|"+id); }
  reset() { this.resetEventHistory(); }
  fill() {
    this.consumeEvents(Array.from({length:525},(_,i)=>event("seed"+i,1000)));
  }
}
const event = (eventId:string,simulationTick?:number):VfxEvent & VfxEventIdentity =>
  ({...hit(1,1),eventId,simulationTick});

describe("持续战斗的命中与去重",()=>{
  it("集中弹幕不驱逐尚未绘制的其他 11 个敌人的命中，装饰也不覆盖新落点",()=>{
    const engine=new NullEngine(), scene=new Scene(engine);
    new FreeCamera("view",new Vector3(0,11,-10),scene).setTarget(Vector3.Zero());
    const vfx=new VfxManager(scene);
    try{
      const pack=Array.from({length:12},(_,i)=>hit(i,i));
      vfx.consumeEvents([...pack,...Array.from({length:45},(_,i)=>hit(11,i+12))]);
      for(let i=0;i<16;i++)vfx.consumeEvent({type:"cast",position:pt(),manaCost:1,element:"fire",projectileCount:5});
      vfx.update(1/60);
      const mesh=scene.getMeshByName("vfx.weave") as Mesh;
      const uv=mesh.getVerticesData("uv")!,pos=mesh.getVerticesData("position")!;
      const landing=new Set<number>();
      for(let i=0;i<mesh.subMeshes[0].indexCount/6;i++)
        if(Math.floor(uv[12*i+2])===Shape.ImpactFan)
          landing.add(Math.round((pos[i*12]+pos[i*12+9])/6));
      expect([...landing].sort((a,b)=>a-b)).toEqual(Array.from({length:12},(_,i)=>i));
      expect(vfx.getStats().impacts).toBe(12);
      expect(vfx.getStats().events?.["projectile-hit"]).toBe(57);
      vfx.consumeEvents([hit(17,100)]);
      vfx.update(1/60);
      expect(vfx.getStats().weave!.dropped).toBe(0);
    }finally{vfx.dispose();engine.dispose()}
  });
  it("低档同轨飞弹保留全部位置和方向，不让相同底色反复盖满，分离后恢复各自主色",()=>{
    const engine=new NullEngine(),scene=new Scene(engine);
    new FreeCamera("wave",new Vector3(0,12,-9),scene).setTarget(Vector3.Zero());
    const vfx=new VfxManager(scene,{quality:.15});
    const group=Array.from({length:75},(_,id)=>({
      id:id+1,position:pt(),velocity:{x:30,y:0,z:0},age:0,owner:"player" as const,
      element:"ice",spellId:"spell.icicle",alive:true,homing:false,radius:.34,
    }));
    const read=()=>{
      vfx.syncProjectiles(group);
      vfx.update(1/60);
      const mesh=scene.getMeshByName("vfx.weave") as Mesh;
      const uv=mesh.getVerticesData("uv")!,colors=mesh.getVerticesData("color")!;
      const heads:number[]=[];
      for(let i=0;i<mesh.subMeshes[0].indexCount/6;i++)
        if(uv[i*12]===-2)heads.push(colors[16*i+3]);
      return heads;
    };
    try {
      const stack=read();
      expect(stack).toHaveLength(75);
      expect(stack[0]).toBeGreaterThan(.95);
      expect(stack.every(alpha=>alpha>0)).toBe(true);
      expect(stack.reduce((a,b)=>a+b,0)).toBeLessThan(2);
      for(const p of group){p.position.x+=p.id*.008;p.age+=1/60;}
      const free=read();
      expect(free).toHaveLength(75);
      expect(Math.min(...free)).toBeGreaterThan(.95);
    } finally {vfx.dispose();engine.dispose()}
  });
  it("延迟到达的旧事件仍会过期，刚好 600 步时保持判重，渲染帧不驱逐模拟事件",()=>{
    const q=new Events();
    q.fill();
    q.consumeEvents([event("now",1100),event("late",1),event("edge",500),event("render"),event("keep",1100)]);
    expect(q.has("late")).toBe(false);
    expect(q.has("edge")).toBe(true);
    expect(q.has("now")).toBe(true);
    q.frame(601);q.consumeEvents([]);
    expect(q.has("render")).toBe(false);
    expect(q.has("edge")).toBe(true);
    q.consumeEvents([event("next",1101)]);
    expect(q.has("edge")).toBe(false);
    const before=q.accepted;
    q.consumeEvents([event("keep",1102),event("edge",1102)]);
    expect(q.accepted-before).toBe(1);
    q.reset();
    expect(q.has("keep")).toBe(false);
    q.consumeEvents([event("again",0)]);
    expect(q.has("again")).toBe(true);
  });
  it("覆盖内容指纹时旧桶失去所有权，跨域同名及序号不混淆",()=>{
    const q=new Events();
    q.fill();
    const one=(t?:number,sequence=0)=>({...hit(1,1),simulationTick:t,sequence});
    const sample=one(1000);
    q.consumeEvents([sample,sample,one(1000),one(1000,1)]);
    expect(q.accepted).toBe(527);
    q.frame(1000);
    q.consumeEvents([one(),one(),one(1000),one(1000)]);
    expect(q.accepted).toBe(529);
    q.frame(1700);
    q.consumeEvents([]);
    q.consumeEvents([one(1000)]);
    expect(q.accepted).toBe(529);
    q.consumeEvents([one(NaN),one(Infinity)]);
    expect(q.accepted).toBe(530);
  });
  it("同一时钟内稳定编号重复投递不因长局或渲染帧推进而重播",()=>{
    const q=new Events();q.fill();
    const start=q.accepted;
    for(let i=0;i<700;i++){
      q.frame(i*2);
      q.consumeEvents([event("event"+i,1001+i),event("event"+i,1001+i)]);
    }
    expect(q.accepted-start).toBe(700);
    expect(q.has("event98")).toBe(false);
    expect(q.has("event99")).toBe(true);
    expect(q.has("event699")).toBe(true);
  });
});

describe("相机投影下飞弹局部密度",()=>{
  it("完全同轨只保留一层主色，改变方向或位置立即恢复独立的弹头",()=>{
    const density=new FlightDensity(),view={upY:.8,upZ:.6};
    const shots=Array.from({length:4},(_,i)=>{
      const state={id:i,spellId:"spell.bolt",element:"arcane",position:pt(i===2 ? .01 : 0),
        radius:.3,velocity:{x:i===3?-30:30,y:0,z:0},age:0,
        homing:false,owner:"player" as const,alive:true};
      const p=new SpellFlight();p.reset(state);p.sample(state,0);return p;
    });
    density.measure(view,shots);
    expect(shots.map(p=>p.headCopies)).toEqual([0,1,0,0]);
    density.measure(view,shots.slice(1));
    expect(shots[1].headCopies).toBe(0);
  });
  it.each([[12,.2],[45,16],[220,0],[220,1.9],[220,30],[220,156]])(
    "%i 枚飞弹，散布 %f，穿过负格线与重复桶的结果等同逐对测距",(count,span)=>{
      const density=new FlightDensity();
      for(const upY of [.82,.36]){
        const view={upY,upZ:Math.sqrt(1-upY*upY)};
        const shots=Array.from({length:count},(_,i)=>{
          const position={x:i%5===0?-.5:Math.sin(i*3.86)*span,
            y:Math.sin(i*.21),z:Math.cos(i*.137)*span};
          const state={id:i,spellId:"spell.bolt",element:"arcane",position,
            radius:.21+(i%11)*.047,velocity:{x:30,y:0,z:0},age:0,
            homing:false,owner:"player" as const,alive:true};
          const flight=new SpellFlight();
          flight.reset(state);flight.sample(state,0);
          return flight;
        });
        density.measure(view,shots);
        for(const a of shots){
          let sum=0;
          for (const b of shots) {
            if(a===b)continue;
            const dx=b.x-a.x,dy=(b.y-a.y)*view.upY+(b.z-a.z)*view.upZ;
            sum+=Math.max(0,1-(dx*dx+dy*dy)/((a.reach+b.reach)**2))**2;
          }
          expect(a.overlap).toBeCloseTo(sum,8);
        }
        density.measure(view,shots.slice(0,1));
        expect(shots[0].overlap).toBe(0);
      }
    });
});
