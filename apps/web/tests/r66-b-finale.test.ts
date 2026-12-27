import { NullEngine, Scene, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FinaleFrame } from "../src/game/finale/types";
import { FinaleArt } from "../src/game/finale/art";
import { chipMotion } from "../src/game/finale/art/impact";
import { flight } from "../src/game/finale/art/returns";
import { InkBatch, Shape } from "../src/vfx/weave/InkBatch";
import { RELICS } from "../src/game/relics/catalog";

function frame(t: number, extra: Partial<FinaleFrame> = {}): FinaleFrame {
  const duration = extra.kind === "gameover" ? .92 : 1.85;
  return {
    kind: "victory", origin: {x:6, z:-4}, hero: {x:0,z:1},
    route: ["forest","mine","ice"], progress:t, time:t*duration,
    seed:20261227, duration, reduced:false, ...extra,
  };
}

let engine:NullEngine, scene:Scene, art:FinaleArt;
beforeEach(()=>{
  engine = new NullEngine();
  scene = new Scene(engine);
  art = new FinaleArt(scene);
});
afterEach(()=>{
  vi.restoreAllMocks();
  art.dispose();
  scene.dispose();
  engine.dispose();
});

const mesh = () => scene.getMeshByName("scenery.finale") as Mesh;
const count = () => mesh().subMeshes[0].indexCount/6;
const positions = () => Array.from(mesh().getVerticesData("position")!.slice(0,count()*12));

function samples() {
  const uv = mesh().getVerticesData("uv")!, color = mesh().getVerticesData("color")!;
  return Array.from({length:count()},(_,i)=>{
    const c = i*16;
    return {
      kind:uv[i*12+2],
      rgb: Math.round(color[c]*255)*65536+Math.round(color[c+1]*255)*256+Math.round(color[c+2]*255),
    };
  });
}

describe("终幕飞屑、回印和冷光",()=>{
  it("触地位置连续，反弹更低，摩擦滑停后坐标不再变化",()=>{
    const at = (t:number)=>chipMotion(1.94,4,3.2,t);
    const {hit} = at(0);
    expect(at(0)).toMatchObject({y:1.94,reach:0,landed:false});
    expect(at(hit).y).toBeCloseTo(0,7);
    expect(at(hit-1e-5).reach).toBeCloseTo(at(hit+1e-5).reach,3);
    expect(at(hit+.06).y).toBeGreaterThan(0);
    expect(at(hit+.06).y).toBeLessThan(at(.18).y);
    expect(at(hit+.06).reach-at(hit).reach).toBeLessThan(3.2*.06);
    expect(at(hit+1)).toMatchObject({y:0,landed:true});
    expect(at(hit+1)).toEqual(at(hit+2));
    for(let i=0;i<200;i++) expect(at(i/100).y).toBeGreaterThanOrEqual(0);
  });

  it("从真实击败点发出，角色重合与守卫出画时三条路径仍分开并回到肩侧和头顶",()=>{
    for(const x of [0,5,90]){
      const f=frame(.67,{origin:{x,z:1}});
      const paths=[0,1,2].map(slot=>flight(f,slot,.62,.78));
      const mids: number[]=[];
      for(const [i,path] of paths.entries()){
        expect(path(0)).toEqual({x,y:1.94,z:1});
        const hit=path(1);
        expect(hit.x).toBeCloseTo((i-1)*1.22,6);
        expect(hit.y).toBeCloseTo(i===1?3.24:2.53,6);
        expect(hit.z).toBeCloseTo(i===1?1.88:1.61,6);
        const mid=path(.54);
        expect(mid.y).toBeGreaterThan(1.8);
        mids.push(mid.x + .5*mid.y);
        if (x===90) expect(Math.abs(mid.x)).toBeLessThan(12);
      }
      expect(new Set(mids).size).toBe(3);
    }
  });

  it("胸甲裂光与触地震波分拍。各域猎印沿用六域真实颜色，缺站不冒充",()=>{
    const groups: FinaleFrame["route"][]=[["forest","mine","ice"],["ruins","abyss","fungal"],["ice"]];
    for(const route of groups) {
      art.update(frame(.39,{route}),1);
      expect(samples().some(s=>s.kind===Shape.Dust)).toBe(false);
      art.update(frame(.5,{route}),1);
      expect(samples().some(s=>s.kind===Shape.Dust)).toBe(true);
      for(const quality of [.3,.65,1]){
        art.update(frame(.845,{route}),quality);
        const colors=new Set(samples().map(s=>s.rgb));
        for(const item of RELICS)expect(colors.has(parseInt(item.color.slice(1),16))).toBe(route.includes(item.id));
      }
    }
  });

  it("同帧缓存不受调用方原地修改影响，跳帧直达与逐帧推进的实际顶点一致",()=>{
    const f=frame(.31);
    const input=structuredClone(f);
    const uploads=vi.spyOn(engine,"updateDynamicVertexBuffer");
    art.update(f,1);
    expect(f).toEqual(input);
    const first=positions();
    expect(uploads).toHaveBeenCalledTimes(1);
    art.update(structuredClone(f),1);
    expect(uploads).toHaveBeenCalledTimes(1);
    f.hero.x=3;
    art.update(f,1);
    expect(uploads).toHaveBeenCalledTimes(2);
    expect(positions()).not.toEqual(first);
    art.reset();
    for(let i=0;i<31;i++)art.update(frame(i/100),1);
    art.update(input,1);
    expect(positions()).toEqual(first);
    art.update({...input,seed:117},1);
    expect(positions()).not.toEqual(first);
  });

  it("阵亡不触发胜利冲击。减少动态时位置固定，只有亮度变化",()=>{
    for (const kind of ["victory","gameover"] as const) {
      art.update(frame(.27,{kind,reduced:true}),1);
      const hold=positions();
      expect(hold.length).toBeGreaterThan(0);
      art.update(frame(.81,{kind,reduced:true}),1);
      expect(positions()).toEqual(hold);
      expect(samples().some(s=>s.kind===Shape.Dust)).toBe(false);
      if (kind==="gameover") {
        art.update(frame(.49,{kind}),1);
        const allowed = new Set([Shape.Glow,Shape.Thread,Shape.Pearl]);
        expect(samples().every(s=>allowed.has(s.kind))).toBe(true);
      }
    }
  });

  it("六域、三挡、两个终局，在同一批次中有界绘制，完成、跳过和销毁全部清场",()=>{
    art.update(undefined,1);
    expect(scene.meshes).toHaveLength(0);
    const flush=vi.spyOn(InkBatch.prototype,"flush");
    const peaks:number[]=[];
    for (const quality of [.3,.65,1]) {
      let max=0;
      for (let i=0;i<80;i++) {
        const route:FinaleFrame["route"]=i%2 ? ["ruins","abyss","fungal"] : ["forest","mine","ice"];
        art.update(frame(i/80,{route}),quality);
        max=Math.max(max,count());
        expect(positions().every(Number.isFinite)).toBe(true);
        const ink=flush.mock.contexts.at(-1)! as InkBatch;
        expect(ink.dropped).toBe(0);
        expect(count()).toBe(ink.quads);
      }
      peaks.push(max);
    }
    expect(peaks[0]).toBeLessThan(150);
    expect(peaks[1]).toBeGreaterThan(peaks[0]);
    expect(peaks[2]).toBeGreaterThan(peaks[1]);
    expect(peaks[2]).toBeLessThanOrEqual(577);
    console.info("R66-B 终幕单批峰值",peaks);
    const original=mesh();
    expect(scene.meshes).toHaveLength(1);
    expect(scene.textures.length + scene.particleSystems.length).toBe(0);
    art.update(frame(1),1);
    expect(count()).toBe(0);
    expect(original.isVisible).toBe(false);
    art.update(frame(.63,{kind:"gameover"}),.3);
    expect(original.isVisible).toBe(true);
    art.update(undefined,1);
    expect(count()).toBe(0);
    art.update(frame(.62),1);
    expect(mesh()).toBe(original);
    art.update(frame(NaN),1);
    expect(count()).toBe(0);
    art.reset();
    art.dispose();
    art.dispose();
    art.update(frame(.76),1);
    expect(scene.getMeshByName("scenery.finale")).toBeNull();
    expect(scene.getMaterialByName("scenery.finale")).toBeNull();
  });
});
