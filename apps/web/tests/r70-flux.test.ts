import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VfxEvent, VfxProjectileState } from "../src/vfx/types";
import { VfxManager } from "../src/vfx/VfxManager";
import { Shape } from "../src/vfx/weave/InkBatch";
import { ParticleField } from "../src/vfx/kinetics/ParticleField";

const pt = (x=4,z=0) => ({ x,y:.72,z });
const bolt = (age=0):VfxProjectileState => ({
  id:7,spellId:"spell.icicle",element:"ice",owner:"player",alive:true,homing:false,
  position:pt(4,age*20),velocity:{x:0,y:0,z:20},radius:.33,age,
});
type Hit = Extract<VfxEvent,{type:"projectile-hit"}>;
const hit = (source:Hit["source"]="direct"):Hit => ({
  type:"projectile-hit",projectileId:7,enemyId:21,damage:40,element:"ice",
  spellId:"spell.icicle",position:pt(),critical:true,source,
});
const death = ():VfxEvent => ({
  type:"enemy-died",enemyId:21,definitionId:"enemy.slime",position:pt(),xp:4,
});

let engine:NullEngine, scene:Scene, vfx:VfxManager;
beforeEach(()=>{
  engine=new NullEngine();
  scene=new Scene(engine);
  new FreeCamera("battle",new Vector3(0,12,-12),scene).setTarget(Vector3.Zero());
  vfx=new VfxManager(scene);
});
afterEach(()=>{vi.restoreAllMocks();vfx.dispose();engine.dispose()});

function strokes() {
  const mesh=scene.getMeshByName("vfx.weave") as Mesh;
  const uv=mesh.getVerticesData("uv")!;
  return Array.from({length:mesh.subMeshes[0].indexCount/6},(_,q)=>({
    head:uv[12*q]===-2,kind:Math.floor(uv[12*q+2]),flow:Math.abs(uv[12*q+1]),
  }));
}
describe("弹身光流与致命击穿",()=>{
  it("流动相位只由弹龄推进，暂停与柔和档冻结相位，装饰不能冒充实体",()=>{
    const paint=(t:number) => {
      vfx.syncProjectiles([bolt(t)]);
      vfx.update(1/60);
      const layer=strokes();
      expect(layer.filter(s=>s.head)).toHaveLength(1);
      expect(layer.filter(s=>!s.head).every(s=>s.flow===1)).toBe(true);
      return layer.find(s=>s.head)!.flow;
    };
    const first=paint(.02);
    expect(Math.floor(first)).toBe(2);
    const next=paint(.06);
    expect(next).not.toBe(first);
    vfx.setPaused(true);
    expect(paint(.1)).toBe(next);
    vfx.setPaused(false);
    vfx.setFlair("soft");
    expect(paint(.12)).toBe(paint(.16));
  });
  it("同批先死亡再命中只触发一次，沿实际速度击穿并接续专属元素",()=>{
    const dissolve=vi.spyOn(ParticleField.prototype,"dissolve");
    vfx.syncProjectiles([bolt()]);
    vfx.consumeEvents([death(),hit(),death()]);
    expect(dissolve).toHaveBeenCalledTimes(1);
    const call=dissolve.mock.calls[0];
    expect(call[3]).toBe("ice");
    expect(call[6]).toBe(Shape.RimeLance);
    expect(call[7]).toBeCloseTo(Math.PI/2);
    expect(call[8]).toBe(true);
    vfx.update(1/60);
    const kinds=strokes().map(s=>s.kind);
    expect(kinds).toContain(Shape.ImpactFan);
    expect(kinds).toContain(Shape.BreakFan);
    vfx.setPaused(true);
    vfx.update(.1);
    expect(strokes().map(s=>s.kind)).toEqual(kinds);
    vfx.reset();
    expect(vfx.getStats().kinetics!.active).toBe(0);
  });
  it("爆炸事件迟到时按爆心重建径向，连锁按上一跳，跨帧仅保留元素",()=>{
    const dissolve=vi.spyOn(ParticleField.prototype,"dissolve");
    vfx.consumeEvents([hit("explosion"),death(),{type:"explosion",projectileId:7,
      position:pt(4,2),radius:3,affected:1,element:"ice"}]);
    expect(dissolve.mock.calls[0][7]).toBeCloseTo(-Math.PI/2);
    vfx.reset();
    vfx.consumeEvents([{...hit("chain"),from:pt(7,0)},death()]);
    expect(dissolve.mock.calls[1][7]).toBeCloseTo(Math.PI);
    vfx.reset();
    vfx.syncProjectiles([bolt()]);
    vfx.consumeEvents([hit()]);
    vfx.update(1/60);
    vfx.consumeEvents([death()]);
    expect(dissolve.mock.calls[2][3]).toBe("ice");
    expect(dissolve.mock.calls[2][7]).toBeUndefined();
    expect(dissolve.mock.calls[2][8]).toBeFalsy();
  });
  it("自然系改成回旋刃或液滴，运动只改剪影不改材质",()=>{
    const entries:VfxProjectileState[] = [
      {...bolt(),id:10,element:"poison",spellId:"spell.leaf_satchel",weave:{motion:"return",split:3}},
      {...bolt(),id:11,element:"poison",spellId:"spell.venom_pod",weave:{medium:"venom"}},
    ];
    vfx.syncProjectiles(entries);
    vfx.update(1/60);
    const heads=strokes().filter(s=>s.head);
    expect(heads.map(s=>s.kind)).toEqual([Shape.Kite,Shape.Drop]);
    expect(heads.map(s=>Math.floor(s.flow))).toEqual([4,4]);
  });
  it("清群占满十二个落点时，晚到的精英击破有独立名额且不会重复",()=>{
    const dissolve=vi.spyOn(ParticleField.prototype,"dissolve");
    const pack=Array.from({length:12},(_,i)=>({...death(),enemyId:i+1,position:pt(i,0)}));
    const elite={...death(),definitionId:"enemy.fungal_queen",enemyId:70,position:pt(2,1)};
    vfx.consumeEvents([...pack,elite,elite]);
    expect(dissolve).toHaveBeenCalledTimes(12);
    expect(dissolve.mock.calls.filter(c=>c[5])).toHaveLength(1);
    expect(vfx.getStats().kinetics!.emitted).toBeLessThanOrEqual(104);
  });
  it("无效伤害不产生裂隙，柔和模式保留击破亮点但没有放射扇",()=>{
    vfx.consumeEvents([{...hit(),damage:0}]);
    vfx.update(1/60);
    expect(strokes()).toHaveLength(0);
    vfx.reset();
    vfx.setFlair("soft");
    vfx.consumeEvents([hit(),death()]);
    vfx.update(1/60);
    const ids=strokes().map(s=>s.kind);
    expect(ids).toContain(Shape.Bloom);
    expect(ids).not.toContain(Shape.ImpactFan);
    expect(ids).not.toContain(Shape.BreakFan);
  });
});
