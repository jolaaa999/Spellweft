import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { VfxManager } from "../src/vfx/VfxManager";
import { InkBatch, Shape } from "../src/vfx/weave/InkBatch";
import type { VfxProjectileState } from "../src/vfx/types";
import { reflowLabels } from "../src/game/critical/header";

let scene:Scene, engine:NullEngine;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("field",new Vector3(0,10,-10),scene).setTarget(Vector3.Zero());
});
afterEach(()=>{scene.dispose();engine.dispose()});

describe("密集施法时的轮廓与遮挡",()=>{
  it("相同形状的弹体跳过局部装饰降档，装饰与线条继续衰减，近身仍有让位",()=>{
    const batch=new InkBatch(scene);
    batch.begin({x:0,y:0,z:0});
    batch.cover=.38;
    batch.gain=.18;
    batch.stamp(Shape.Kite,4,.92,0,1,.6,0,0xffbb33,.99,false,0,true);
    batch.stamp(Shape.Kite,4,.92,0,1,.6,0,0xffbb33,.99);
    batch.stamp(Shape.Kite,0,.92,0,1,.6,0,0xffbb33,.99,false,0,true);
    batch.line(5,1,0,6,1,0,.1,.1,0xaaaaaa,.5);
    batch.flush();
    const mesh=scene.getMeshByName("vfx.weave") as Mesh;
    const uv=mesh.getVerticesData("uv")!,color=mesh.getVerticesData("color")!;
    expect([0,3,6,9].map(i=>uv[i])).toEqual([-2,2,-2,2]);
    expect([12,15,18,21].map(i=>uv[i])).toEqual([-1,1,-1,1]);
    expect(color[3]).toBeCloseTo(.99);
    expect(color[19]).toBeCloseTo(.99*.18);
    expect(color[35]).toBeCloseTo(.99*.62);
    expect(color[51]).toBeCloseTo(.09);
    batch.dispose();
  });
  it("扇射重叠时每发恰有一层实色，包围角色的地纹和微粒不能冒充弹芯",()=>{
    const vfx = new VfxManager(scene,{ spellweft:true });
    const shots:VfxProjectileState[]=Array.from({length:32},(_,i)=>({
      position:{x:4+i*.012,y:1,z:1},velocity:{x:21,y:0,z:2},
      id:i+1,age:.18,element:i%2?"ice":"arcane",spellId:i%2?"skill.frost.shard":"spell.heavy",
      radius:.34,alive:true,owner:"player",homing:false,
    }));
    vfx.syncProjectiles(shots);
    vfx.update(1/60);
    const mesh=scene.getMeshByName("vfx.weave") as Mesh;
    const uv=mesh.getVerticesData("uv")!,colors=mesh.getVerticesData("color")!;
    const quads=mesh.subMeshes[0].indexCount/6;
    const solid=Array.from({length:quads},(_,i)=>i).filter(i=>uv[12*i]===-2);
    expect(solid.length).toBe(32);
    expect(Math.min(...solid.map(i=>colors[16*i+3]))).toBeGreaterThan(.96);
    expect(solid.filter(i=>uv[12*i+2]===Shape.Kite)).toHaveLength(16);
    vfx.dispose();
  });
  it("同帧顶栏增高时只移落进新边界的数字，原投影和其他浮字不变",()=>{
    const labels=[{x:590,y:145,incoming:false,count:1,damage:34},{x:933,y:150,incoming:false,count:2,damage:63}];
    const boxes=[{left:470,right:802,top:10,bottom:186}];
    const out=reflowLabels(labels,boxes,1366,768);
    expect(out[0].y).toBeGreaterThan(206);
    expect(labels[0].y).toBe(145);
    expect(out[1]).toBe(labels[1]);
    expect(reflowLabels(out,boxes,1366,768)).toBe(out);
  });
});
