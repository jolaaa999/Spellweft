import {FreeCamera, Mesh, NullEngine, Scene, Vector3} from "@babylonjs/core";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {InkBatch, Shape} from "../src/vfx/weave/InkBatch";
import {VfxManager} from "../src/vfx/VfxManager";
import type {VfxProjectileState} from "../src/vfx/types";
let engine:NullEngine,scene:Scene,vfx:VfxManager;
const pt=(x=0)=>({x,y:.95,z:2});
const shot=(id:number,age:number,x:number,element="fire"):VfxProjectileState=>({
  id,element,spellId:"spell.ember",owner:"player",alive:true,homing:false,
  position:pt(x),velocity:{x:20,y:0,z:0},radius:.33,age,weave:{push:3},
});
function read() {
  const mesh=scene.getMeshByName("vfx.weave") as Mesh;
  const uv=mesh.getVerticesData("uv")!,color=mesh.getVerticesData("color")!,position=mesh.getVerticesData("position")!;
  return Array.from({length:mesh.subMeshes[0].indexCount/6},(_,i)=>({
    marker:Math.abs(uv[12*i]),surface:Math.abs(uv[12*i+1]),kind:Math.floor(uv[12*i+2]),
    alpha:color[16*i+3],x:(position[i*12]+position[i*12+9])/2,
  }));
}
beforeEach(()=>{
  engine=new NullEngine();
  scene=new Scene(engine);
  new FreeCamera("study",new Vector3(0,10,-12),scene).setTarget(Vector3.Zero());
  vfx=new VfxManager(scene);
});
afterEach(()=>{vfx.dispose();engine.dispose()});

describe("R72 · 程序化法术颗粒",()=>{
  it("主形与崩解笔触共用顶点缓冲，碎片保留密度衰减，地面边界不进入颗粒通道",()=>{
    const ink = new InkBatch(scene,6,"probe");
    ink.gain=.25;
    ink.stamp(Shape.Kite,4,1,1,1,1,0,0xffddaa,.96,false,.4,true,4);
    ink.stamp(Shape.Kite,4,1,1,1,1,0,0xffddaa,.96,false,.4,"chips");
    ink.stamp(Shape.Seal,4,.08,1,1,1,0,0xffddaa,.96,true);
    ink.flush();
    const mesh=scene.getMeshByName("probe") as Mesh;
    const uv=mesh.getVerticesData("uv")!,colors=mesh.getVerticesData("color")!;
    expect([uv[0],uv[12],uv[24]]).toEqual([-2,-3,-1]);
    expect([uv[15],uv[18],uv[21]]).toEqual([3,-3,3]);
    expect(Math.abs(uv[1])).toBeCloseTo(4.4);
    expect(colors[3]).toBeCloseTo(.96);
    expect(colors[19]).toBeCloseTo(.24);
    expect(colors[35]).toBeCloseTo(.24);
    ink.dispose();
  });
  it("飞行的火弹不在弹心加白色反光贴片，散射颗粒留在真实行程上",()=>{
    for(let i=0;i<9;i++){
      vfx.syncProjectiles([shot(1,.05+i/60,i/3)]);
      vfx.update(1/60);
    }
    const marks=read(),center=marks.filter(m=>m.marker===2);
    expect(center).toHaveLength(1);
    expect(center[0].kind).toBe(Shape.Hammer);
    expect(Math.floor(center[0].surface)).toBe(1);
    expect(marks.some(m=>m.kind===Shape.Speck&&m.x<center[0].x)).toBe(true);
    expect(marks.some(m=>m.kind===Shape.Splinter)).toBe(true);
    expect(marks.some(m=>m.kind===Shape.Flare&&Math.abs(m.x-center[0].x)<.05)).toBe(false);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.textures).toHaveLength(0);
  });
  it("击穿、击破和爆炸的崩解不是全屏滤镜，暂停保持，切场不带走残影",()=>{
    vfx.setFlair("vivid");
    vfx.syncProjectiles([shot(7,.13,2)]);
    vfx.consumeEvents([
      {type:"projectile-hit",projectileId:7,enemyId:4,damage:25,position:pt(2),
        element:"fire",spellId:"spell.ember",source:"direct"},
      {type:"enemy-died",enemyId:4,position:pt(2),definitionId:"enemy.slime",xp:2},
      {type:"explosion",projectileId:8,radius:2,affected:1,position:pt(5),element:"ice"},
    ]);
    vfx.syncProjectiles([]);vfx.update(.036);
    const visible=read();
    expect(visible.some(m=>m.kind===Shape.ImpactFan)).toBe(true);
    expect(visible.some(m=>m.kind===Shape.BreakFan)).toBe(true);
    expect(visible.some(m=>m.kind===Shape.Bloom&&m.marker===3)).toBe(true);
    expect(visible.some(m=>m.kind===Shape.Circle&&m.marker===1)).toBe(true);
    expect(visible.some(m=>m.kind===Shape.Speck||m.kind===Shape.Splinter)).toBe(true);
    vfx.setPaused(true);
    vfx.update(.1);
    expect(read()).toEqual(visible);
    vfx.reset();
    expect(vfx.getStats().kinetics!.active).toBe(0);
    expect(vfx.getStats().weave!.quads).toBe(0);
  });
  it("六种持续场各用一张地面片，低档和高档都只覆盖真实直径",()=>{
    const fields=(["burn","frost","venom","storm","gravity","mend"] as const).map((kind,id)=>({
      id,kind,radius:2.75,age:.35,lifetime:4,element:"fire",position:pt(9*id),
    }));
    for (const quality of [1,.15]){
      vfx.setQuality(quality);
      vfx.syncFields(fields);
      vfx.update(1/60);
      const mesh=scene.getMeshByName("vfx.weave") as Mesh;
      const xy=mesh.getVerticesData("position")!, uv=mesh.getVerticesData("uv")!;
      // 单个角点可能来自下落的雪片或余烬。四角都要贴地，且处于同一高度。
      const surfaces=read().map((m,i)=>({...m,i})).filter(m=>{
        const h=xy[12*m.i+1];
        return Math.abs(h-.074)<.01 && [4,7,10].every(k=>xy[12*m.i+k]===h);
      });
      expect(surfaces.map(m=>m.kind)).toEqual([Shape.Circle,Shape.Seal,Shape.Venom,Shape.Storm,Shape.Vortex,Shape.Blossom]);
      expect(surfaces.map(m=>Math.floor(m.surface))).toEqual([Shape.Hearth,Shape.Floe,Shape.Toxin,Shape.Thunder,Shape.Sink,Shape.Remedy]);
      for (const [j,m] of surfaces.entries()){
        const n=m.i*12;
        expect(m.marker).toBeGreaterThan(4);
        expect(m.marker).toBeLessThanOrEqual(5);
        expect([0,3,6,9].map(k=>uv[n+k])).toEqual([-m.marker,m.marker,-m.marker,m.marker]);
        expect([1,4,7,10].map(k=>uv[n+k])).toEqual([-m.surface,-m.surface,m.surface,m.surface]);
        expect([2,5,8,11].map(k=>uv[n+k])).toEqual([m.kind,m.kind,m.kind,m.kind]);
        expect(xy[n+3]-xy[n]).toBeCloseTo(5.5);
        expect(xy[n+8]-xy[n+2]).toBeCloseTo(5.5);
        expect(m.x).toBeCloseTo(j*9);
      }
    }
  });
  it("叠场时地纹与外沿分开衰减，减少动态固定纹路，临近消失的半径不变",()=>{
    const frame=(age:number,overlap=false)=>{
      const field={id:3,age,kind:"gravity" as const,element:"arcane",position:pt(),radius:2.72,lifetime:3};
      vfx.syncFields(overlap?[field,{...field,id:4}]:[field]);
      vfx.update(1/60);
      const mesh=scene.getMeshByName("vfx.weave") as Mesh;
      const points=mesh.getVerticesData("position")!;
      return {...read()[0],phase:Math.abs(mesh.getVerticesData("uv")![1]),span:points[3]-points[0]};
    };
    const one=frame(.15),two=frame(.15,true);
    expect(two.marker-4).toBeLessThan(one.marker-4);
    expect(two.alpha).toBeLessThan(one.alpha);
    expect(two.alpha).toBeGreaterThan(.48);
    expect(frame(.46).phase).not.toBeCloseTo(one.phase);
    vfx.setFlair("soft");
    const early=frame(.52),late=frame(2.91);
    expect(late.phase).toBeCloseTo(early.phase);
    expect(late.span).toBeCloseTo(5.44);
    expect(late.alpha).toBeLessThan(early.alpha);
    frame(3);
    expect(vfx.getStats().weave!.fields).toBe(0);
  });
  it("极简与柔和档仍能辨认火、冰、雷、毒、奥术，每发仅有一个真实核心",()=>{
    vfx.setFlair("soft");vfx.setQuality(.15);
    const elements=["fire","ice","lightning","poison","arcane"];
    const swarm=Array.from({length:220},(_,i)=>shot(i+1,.3,(i-110)*.19,elements[i%5]));
    vfx.syncProjectiles(swarm);vfx.update(1/60);
    const heads=read().filter(m=>m.marker===2);
    expect(heads).toHaveLength(220);
    expect(heads.slice(0,5).map(m=>Math.floor(m.surface))).toEqual([1,2,3,4,5]);
    expect(vfx.getStats().weave!.dropped).toBe(0);
    expect(scene.meshes).toHaveLength(1);
  });
});
