import { describe, it, expect } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { NullEngine, Scene, Vector3, DirectionalLight, HemisphericLight, VertexBuffer } from "@babylonjs/core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { createRig } from "./support";
import { Airborne } from "../src/game/airborne";
import { RealmClimate } from "../src/game/passage/climate";
import { guideMode, spellFlair, spellLight } from "../src/game/fieldPreferences";
import { allowsLights, guideFlight } from "../src/game/passage/guide";
import { canCross, curtainStep, FOLD_MS, type CurtainFrame } from "../src/game/passage/route";
import { SKIES, isRealm } from "../src/game/passage/skies";
import { land } from "../src/game/passage/settle";
import { gateStars } from "../src/game/passage/gateStars";
import { paveSite } from "../src/game/passage/paving";
import { Batch } from "../src/game/expedition/scenery/workshop";
import { ExpeditionScenery } from "../src/game/expedition/scenery";
import { areas } from "../src/game/expedition/layout";
import { eliteName } from "../src/game/expedition/elites";
import { beginExpedition } from "../src/game/expedition/progress";
import { readJourney } from "../src/game/expedition/readout";
import type { ExpeditionBiome, SiteView } from "../src/game/expedition/types";
import { InkBatch } from "../src/vfx/weave/InkBatch";
import { ridges, silhouettes } from "../src/hub/components/passage/horizon";
import WorldCurtain from "../src/hub/components/WorldCurtain.vue";

const realms = Object.keys(SKIES) as ExpeditionBiome[];
const frame:CurtainFrame = {transit:true,pending:false,magicReady:true,readyFrames:2,waiting:950,reduced:false};
const simpleWorld = {
  world: { chunkSizeTiles: 32, regions:[
    {biomeId:"forest",chunkBounds:{minChunkX:0,maxChunkX:0,minChunkZ:0,maxChunkZ:0}},
    {biomeId:"mine",chunkBounds:{minChunkX:1,maxChunkX:1,minChunkZ:0,maxChunkZ:0}},
  ] },
  cellToWorldX:(i:number)=>i+.5, cellToWorldZ:(i:number)=>i+.5,
  isInsideWorld:(i:number,j:number)=>i>=0&&i<2&&j===0,
} as unknown as WorldRuntime;
function sceneOf() {
  const engine = new NullEngine(), scene=new Scene(engine);
  return { scene, drop:()=>{ scene.dispose(); engine.dispose(); } };
}

function site(area: ExpeditionBiome, x=4): SiteView {
  return { id:"gate."+area,name:areas[area],x,z:4,kind:"gate",rank:1,biome:"forest",
    destination:area,prompt:"G",status:"ready" };
}

describe("区域衔接与受光",()=>{
  it("实际地图就绪才展开，传送时遮住旧世界，冷读和减少动态尊重独立时序",()=>{
    expect(canCross(1,10000,false)).toBe(false);
    expect(canCross(10,FOLD_MS-1,false)).toBe(false);
    expect(canCross(3,FOLD_MS,false)).toBe(true);
    expect(canCross(3,22,true)).toBe(true);
    expect(curtainStep({...frame,transit:false,waiting:50})).toBe("done");
    expect(curtainStep({...frame,waiting:515})).toBe("hold");
    expect(curtainStep(frame)).toBe("reveal");
    expect(curtainStep({...frame,openingFor:200})).toBe("hold");
    expect(curtainStep({...frame,openingFor:300})).toBe("done");
    expect(curtainStep({...frame,pending:true,openingFor:300,waiting:16000})).toBe("hold");
    expect(curtainStep({...frame,magicReady:false,waiting:16000})).toBe("hold");
    expect(curtainStep({...frame,readyFrames:1,waiting:3500})).toBe("hold");
    expect(curtainStep({...frame,readyFrames:1,waiting:8000})).toBe("reveal");
    expect(curtainStep({...frame,reduced:true,waiting:550})).toBe("done");
  });

  it("六域各有轮廓，始发、到达、双猎的两位精英和当前印数都来自真实路线",async()=>{
    expect(new Set(realms.map(a=>ridges(a).join("-"))).size).toBe(6);
    for (let i=0;i<realms.length;i++) {
      const area=realms[i],from=realms[(i+1)%realms.length];
      expect(ridges(area)).toEqual(ridges(area));
      expect(silhouettes(area).every(s=>Number.isFinite(s.x+s.y))).toBe(true);
      const html=await renderToString(createSSRApp(WorldCurtain,{transfer:{area,from,rank:3,dual:true}}));
      for(const name of [areas[area],areas[from],eliteName(area),eliteName(from),"猎印 2/3"]) expect(html).toContain(name);
      expect(html).not.toMatch(/undefined|NaN|data:image/);
    }
    const failed=await renderToString(createSSRApp(WorldCurtain,{error:new Error("internal"),transfer:{area:"mine",rank:3}}));
    expect(failed).toContain("遗迹加载失败");
    expect(failed).not.toContain("internal");
    expect(failed).not.toContain("passage");
    expect(isRealm("constructor")).toBe(false);
  });

  it("光照跟随同一地表分界平滑换色，暂停不变，跨站直接落入目的域",()=>{
    const {scene,drop}=sceneOf();
    try {
      const sky=new HemisphericLight("ambient",Vector3.Up(),scene);
      const sun=new DirectionalLight("key",new Vector3(.5,-1,-.45),scene);
      const climate=new RealmClimate(scene,sky,sun);
      climate.update(simpleWorld,{x:19,z:12},0);
      expect(sky.diffuse.asArray()).toEqual([...SKIES.forest.sky]);
      climate.update(simpleWorld,{x:27,z:12},.016);
      const before=sky.diffuse.asArray();
      climate.update(simpleWorld,{x:36,z:12},0);
      expect(sky.diffuse.asArray()).toEqual(before);
      climate.update(simpleWorld,{x:36,z:12},.021);
      expect(sky.diffuse.g).toBeGreaterThan(SKIES.mine.sky[1]);
      expect(sky.diffuse.g).toBeLessThan(before[1]);
      climate.reset();
      climate.update(simpleWorld,{x:52,z:12},0);
      expect(sky.diffuse.asArray()).toEqual([...SKIES.mine.sky]);
      expect(sun.direction.asArray()).toEqual([.5,-1,-.45]);
      expect(scene.fogDensity).toBeCloseTo(SKIES.mine.density,7);
    } finally {drop();}
  });
});

describe("营地、路径与表现档位",()=>{
  it("老档或未知选项使用自动指路与绚丽，识别三档且不影响弹体规则",()=>{
    expect(["soft", "full", "vivid", null].map(spellLight)).toEqual([.55, .8, 1, 1]);
    expect([guideMode("none"),guideMode("tracked"),guideMode(null)]).toEqual(["none","tracked","auto"]);
    expect([spellFlair("soft"),spellFlair("full"),spellFlair("extra")]).toEqual(["soft","full","vivid"]);
  });
  it("原地图走格的光点在未开放的猎场、双猎、选宝箱或警示期间全部退让",()=>{
    const {world,combat:s}=createRig({runSeed:20261027,radius:2}).target;
    s.critical={outgoing:0,incoming:0,peak:0};
    const j=beginExpedition(s,world);
    const track=readJourney(s,world)!;
    expect(track.path.length).toBeGreaterThan(3);
    expect(allowsLights(track,"auto",false)).toBe(true);
    expect(allowsLights(track,"tracked",false)).toBe(false);
    const chosen={...track,tracker:track.targetId};
    expect(allowsLights(chosen,"tracked",false)).toBe(true);
    expect(allowsLights({...chosen,tracker:"else"},"tracked",false)).toBe(false);
    for(const block of [{mode:"duel" as const},{mode:"boss" as const},{choosing:true},{hazard:.3},{metres:1}]) {
      expect(allowsLights({...track,...block},"auto",false)).toBe(false);
    }
    expect(allowsLights(track,"auto",true)).toBe(false);
    expect(allowsLights(chosen,"none",false)).toBe(false);
    expect(allowsLights({...track,targetId:j.camp.sites.find(t=>t.kind==="hunt")!.id},"auto",false)).toBe(false);
    const {scene,drop}=sceneOf();
    try {
      const before=JSON.stringify(track);
      const ink=new InkBatch(scene,304,"scenery.test.route");
      const at=s.player.position;
      const saved=s.run.rng;
      ink.begin();
      guideFlight(ink,track,at,1,true,false);
      expect(ink.quads).toBeGreaterThan(0);
      expect(ink.quads).toBeLessThanOrEqual(44);
      expect(JSON.stringify(track)).toBe(before);
      const air=new Airborne(scene);
      for(const area of realms) {
        const sites=[site(area),site(area,-3)];
        const f={time:1,player:at,sites,seals:1,required:3};
        air.arrival({x:at.x,z:at.z,time:.8,area});
        air.update(at,area,1,1,track,false,f);
        const batch=(air as unknown as {brush:InkBatch}).brush;
        expect(batch.dropped).toBe(0);
        expect(batch.quads).toBeLessThan(304);
      }
      expect(s.run.rng).toBe(saved);
      air.dispose();
      ink.dispose();
    } finally {drop();}
  });

  it("只有已开启的中继门带目的域光点，抵达短效不在旧档或超时后滞留",()=>{
    const {scene,drop}=sceneOf();
    try {
      const ink=new InkBatch(scene,304,"scenery.test.portal");
      const player={x:0,z:0};
      const frame={time:2,player,sites:[site("ruins"),site("abyss")],seals:1,required:3};
      ink.begin();
      gateStars(ink,frame,false);
      expect(ink.quads).toBe(30);
      ink.begin(); gateStars(ink,frame,true);
      expect(ink.quads).toBe(6);
      ink.begin(); gateStars(ink,{...frame,sites:frame.sites.map(g=>({...g,status:"locked" as const}))},false);
      expect(ink.quads).toBe(0);
      const arrival={x:0,z:0,time:1,area:"abyss" as const};
      land(ink,arrival,0,true,false);
      land(ink,arrival,2.1,true,false);
      expect(ink.quads).toBe(0);
      land(ink,arrival,1.4,true,false);
      expect(ink.quads).toBe(30);
      ink.dispose();
    } finally {drop();}
  });
  it("静态铺装共用旧网格。同一营地不重建，reset 与 dispose 清空所有新元素",()=>{
    const {scene,drop}=sceneOf();
    try {
      const frame={time:2,player:{x:2,z:1},sites:[site("ice"),site("mine",-6)],seals:1,required:3};
      const floor=new Batch();
      paveSite(floor,frame.sites[0],true);
      expect(floor.indices.length).toBeGreaterThan(60);
      const scenery=new ExpeditionScenery(scene);
      scenery.update(frame,.05,1);
      const marker=scene.getMeshByName("expedition.gate.gate.ice.floor")!;
      const coords=marker.getVerticesData(VertexBuffer.PositionKind)!;
      expect(coords.every(Number.isFinite)).toBe(true);
      scenery.update({...frame,time:4},.05,1);
      expect(scene.getMeshByName(marker.name)).toBe(marker);
      scenery.reset();expect(marker.isDisposed()).toBe(true);
      scenery.dispose();scenery.update(frame,.05,1);
      expect(scene.meshes.length).toBe(0);
    }finally{drop();}
  });
});
