import { describe, it, expect, vi, afterEach } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine.js";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { Vector3, Matrix, Scene, MeshBuilder, FreeCamera } from "../src/render/runtime";
import { prepareRenderer } from "../src/render/prepare";
import WorldCurtain from "../src/hub/components/WorldCurtain.vue";

import type { WorldRuntime } from "@spellweft/world-runtime";
import { GameApp } from "../src/game/GameApp";
import { TerrainSight } from "../src/game/terrainSight";
import { WorldTerrainView } from "../src/game/worldScene";
import { ArtLibrary } from "../src/game/artAssets";
import { ForestMaterials } from "../src/game/forestMaterials";
import { CharacterAnimLibrary } from "../src/game/visual/assets/characterAnimAssets";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));

afterEach(()=>vi.unstubAllGlobals());

describe("进入遗迹 · 浏览器准备",()=>{
  it("手动瞄准仍注册了世界射线，地表和角色构造器使用同一个场景",()=>{
    const device=new NullEngine();
    const scene=new Scene(device);
    try{
      const camera=new FreeCamera("view",new Vector3(0,7,-8),scene);
      camera.setTarget(Vector3.Zero());
      camera.getViewMatrix(true);
      camera.getProjectionMatrix(true);
      const ray=scene.createPickingRay(device.getRenderWidth()/2,device.getRenderHeight()/2,Matrix.Identity(),camera);
      expect(ray.direction.y).toBeLessThan(-.5);
      expect(ray.direction.z).toBeGreaterThan(.5);
      const floor=MeshBuilder.CreateGround("floor",{width:8,height:8},scene);
      const heart=MeshBuilder.CreateIcoSphere("heart",{radius:.2},scene);
      const dot=ray.intersectsMesh(floor);
      expect(dot.hit).toBe(true);
      expect(dot.pickedPoint?.x).toBeCloseTo(0,3);
      expect(dot.pickedPoint?.z).toBeCloseTo(0,3);
      expect(heart.getScene()).toBe(scene);
    }finally{scene.dispose();device.dispose()}
  });
  it("选杖时预备引擎，取消、后台与节流模式不消耗下载",()=>{
    let start:(()=>void) | undefined;
    const execute=vi.fn(async()=>{});
    const cancelIdleCallback=vi.fn();
    vi.stubGlobal("window",{requestIdleCallback:(fn:()=>void)=>{start=fn;return 11},cancelIdleCallback});
    vi.stubGlobal("document",{visibilityState:"visible"});
    vi.stubGlobal("navigator",{connection:{saveData:false}});
    const exit=prepareRenderer(execute);
    expect(execute).not.toHaveBeenCalled();
    exit();
    start?.();
    expect(cancelIdleCallback).toHaveBeenCalledWith(11);
    expect(execute).not.toHaveBeenCalled();
    prepareRenderer(execute);
    start?.();
    expect(execute).toHaveBeenCalledOnce();
    prepareRenderer(execute);
    vi.stubGlobal("document",{visibilityState:"hidden"});
    start?.();
    expect(execute).toHaveBeenCalledOnce();
    start=undefined;
    vi.stubGlobal("document",{visibilityState:"visible"});
    vi.stubGlobal("navigator",{connection:{saveData:true}});
    prepareRenderer(execute);
    expect(start).toBeUndefined();
  });
  it("加载界面只标识一个实际阶段，错误时不伪造进度",async()=>{
    for(const stage of ["gate","terrain","spells"] as const){
      const html=await renderToString(createSSRApp(WorldCurtain,{stage}));
      expect(html).toContain('data-arrival="'+stage+'"');
      expect(html.match(/aria-current="step"/g)).toHaveLength(1);
      expect(html).toContain("三枚猎印");
    }
    const html=await renderToString(createSSRApp(WorldCurtain,{error:new Error("stack")}));
    expect(html).toContain("加载失败");
    expect(html).not.toContain("stack");
    expect(html).not.toContain('aria-current');
  });
});

describe("驻留地形与视野", () => {
  it("首帧仅准备附近的地形。跨区、加宽、逐出与无相机全量同步不漏块", () => {
    const device = new NullEngine(), scene = new Scene(device);
    const grid = {
      drainDirtyChunks: () => [], drainDirtyMicroBlocks: () => [], micro: { layout: null },
    };
    const runtime = {
      world: { chunkSizeTiles: 32, regions: [] }, grid,
      worldToCell: (x: number, z: number) => ({ cellX: Math.floor(x + 80), cellZ: Math.floor(z + 80) }),
    } as unknown as WorldRuntime;
    const view = new WorldTerrainView(scene, runtime);
    try {
      const built: string[] = [];
      vi.spyOn(view as unknown as { rebuildChunk(x:number,z:number):void }, "rebuildChunk")
        .mockImplementation((x, z) => { built.push(x + "," + z); });
      const focus = {x:0,z:0};
      view.markChunk(2,2);
      view.markChunk(4,2);
      view.markChunk(7,2);
      view.markChunk(8,2);
      view.markChunk(2,6);
      expect(view.sync(focus,1)).toBe(1);
      expect(built).toEqual(["2,2"]);
      expect(view.stats).toMatchObject({distant:4,pending:0});
      view.markChunk(4,2);
      expect(view.sync(focus,3)).toBe(1);
      expect(built).toEqual(["2,2","4,2"]);
      view.releaseChunk(7,2);
      expect(view.sync({x:176,z:0},1)).toBe(1);
      expect(built).toEqual(["2,2","4,2","8,2"]);
      expect(view.sync()).toBe(1);
      expect(built.at(-1)).toBe("2,6");
      expect(view.stats).toMatchObject({distant:0,pending:0});
    } finally {
      view.dispose(); scene.dispose(); device.dispose();
    }
  });
  it("两种镜头在普通和首领最远构图下的地面角点都在预建范围内", () => {
    const window = new TerrainSight();
    for (const ratio of [.62,1,16/9,21/9,32/9]) for (const duel of [false,true]) {
      for (const [h,back,scale] of [[13.2,10.2,duel?1.31:1],[5.2,7.6,duel?1.83:1]]) {
        const tilt = Math.atan(h/back);
        for (const edge of [-.45,.45]) {
          const ray = (h*scale+1.05)/Math.sin(tilt+edge);
          const z = Math.cos(tilt+edge)*ray - back*scale;
          const x = ray * Math.sin(.45)*ratio;
          for (const i of [-1,1]) for (const anchor of [-32,0,15,31]) {
            window.update(anchor,anchor,ratio,duel);
            expect(window.includes(Math.floor((anchor+i*x)/32),Math.floor((anchor+z)/32),32)).toBe(true);
          }
        }
      }
    }
  });
});

describe("冷续局的贴图归属", () => {
  it.each(["ready","failed","closed"])("提交到接管后的地图或释放未采用的贴图 · %s", async outcome => {
    let resume!: () => void;
    const handover = new Promise<void>(resolve => { resume = resolve; });
    const atlas = { dispose: vi.fn() }, forest = { dispose: vi.fn() };
    const game = Object.assign(Object.create(GameApp.prototype), {
      disposed:false, awaitingResume:true, scene:{}, applyArt:vi.fn(),
    });
    try {
      vi.spyOn(ArtLibrary, "load").mockResolvedValue(atlas as unknown as ArtLibrary);
      vi.spyOn(ForestMaterials, "load").mockResolvedValue(forest as unknown as ForestMaterials);
      vi.spyOn(CharacterAnimLibrary, "load").mockResolvedValue(null);
      const completion = game.loadArt(handover);
      expect(ArtLibrary.load).toHaveBeenCalledOnce();
      await new Promise<void>(resolve => setTimeout(resolve,0));
      expect(game.applyArt).not.toHaveBeenCalled();
      expect(atlas.dispose).not.toHaveBeenCalled();
      game.disposed = outcome === "closed";
      game.awaitingResume = outcome !== "ready";
      resume();
      await completion;
      expect(game.artLoading).toBe(false);
      expect(game.applyArt).toHaveBeenCalledTimes(outcome === "ready"?1:0);
      expect(atlas.dispose).toHaveBeenCalledTimes(outcome === "ready"?0:1);
      expect(forest.dispose).toHaveBeenCalledTimes(outcome === "ready"?0:1);
    } finally { resume();vi.restoreAllMocks(); }
  });
});
