import { afterEach, expect, it, vi } from "vitest";
import type { Scene } from "@babylonjs/core";
import { ArtLibrary } from "../src/game/artAssets";

const slots = vi.hoisted(()=>new Map<string,{ready:()=>void;fail:()=>void;dispose:ReturnType<typeof vi.fn>}>());
vi.mock("../src/render/runtime", ()=>({
  Texture:class {
    static readonly WRAP_ADDRESSMODE=1;
    static readonly CLAMP_ADDRESSMODE=0;
    static readonly TRILINEAR_SAMPLINGMODE=3;
    readonly dispose=vi.fn();
    constructor(url:string, _scene:unknown, _mip:boolean, _inverted:boolean, _samplingMode:number, ready:()=>void, fail:()=>void) {
      slots.set(url.split("/").at(-1)!.split("?")[0],{ready,fail,dispose:this.dispose});
    }
  }
}));

afterEach(()=>{ slots.clear();vi.unstubAllGlobals(); });
async function start() {
  vi.stubGlobal("fetch",async()=>({ok:true,json:async()=>({
    atlases:{terrain:{file:"world.png"}},
    ui:{"groundfile:grass":"grass.png","groundfile:lake":"lake.png",star:"star.png"}
  })}));
  const promise=ArtLibrary.load({} as Scene);
  await vi.waitFor(()=>expect([...slots.keys()]).toEqual(["world.png","grass.png","lake.png"]));
  return {promise};
}
it("地形与两张地表同时开始。关键图集失败时，已完成和仍在路上的纹理均能回收",async()=>{
  const {promise}=await start();
  slots.get("grass.png")!.ready();
  slots.get("world.png")!.fail();
  await Promise.resolve();
  slots.get("lake.png")!.ready();
  expect(await promise).toBeNull();
  for (const t of slots.values())expect(t.dispose).toHaveBeenCalledTimes(1);
});
it("可选底图失败只移除自己的资源，其他地表可用到场景结束",async()=>{
  const {promise}=await start();
  slots.get("lake.png")!.fail();
  slots.get("world.png")!.ready();
  slots.get("grass.png")!.ready();
  const art=await promise;
  expect(art?.ground("grass")?.wrapU).toBe(1);
  expect(art?.ground("lake")).toBeUndefined();
  expect(art?.atlas("terrain")?.wrapV).toBe(0);
  expect(slots.get("lake.png")!.dispose).toHaveBeenCalledOnce();
  expect(slots.get("grass.png")!.dispose).not.toHaveBeenCalled();
  art!.dispose();
  for (const t of slots.values())expect(t.dispose).toHaveBeenCalledTimes(1);
});
