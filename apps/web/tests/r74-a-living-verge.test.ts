import { NullEngine, Scene } from "@babylonjs/core";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService, type WorldRuntime } from "@spellweft/world-runtime";
import type { CombatState } from "@spellweft/combat-core";
import { describe, expect, it } from "vitest";
import { LivingVerge } from "../src/game/biomes/livingVerge";
import { makeIndices, POINTS, INDICES } from "../src/game/biomes/verge/geometry";
import { VERGE_LIMIT, VergeLayout, type Tuft } from "../src/game/biomes/verge/layout";
import { partGrass } from "../src/game/biomes/verge/motion";
import { reserveSites, zonesFor } from "../src/game/expedition/reservations";
import { woodlandRoute } from "../src/game/forest/route";

function meadow(biomeId="forest") {
  const grid=new WorldGrid({chunkSize:32,cellSize:1});
  grid.ensureChunk(0,0);
  const world={
    grid,terrain:createTerrainService(grid),locations:{all:()=>[]},
    worldToCell:(x:number,z:number)=>({cellX:Math.floor(x),cellZ:Math.floor(z)}),
    cellToWorldX:(x:number)=>x+.5,cellToWorldZ:(z:number)=>z+.5,
    isInsideWorld:()=>true,
    world:{
      seed:391,chunkSizeTiles:32,
      regions:[{biomeId,chunkBounds:{minChunkX:-4,minChunkZ:-4,maxChunkX:4,maxChunkZ:4}}],
      layout:{corridors:[{radiusTiles:2.5,points:[{x:0,z:6},{x:30,z:6}]}]},
    },
  };
  return world as unknown as WorldRuntime;
}

const key=(root:Tuft)=>[root.x,root.z,root.height,root.facing].join(":");
const dt=1/60;

describe("R74 · 林间近景地被",()=>{
  it("草根世界锚定，进出取样区位置相同，中档只抽稀不重新排布",()=>{
    const world=meadow(), field=new VergeLayout();
    field.update(world,13.2,13,true,dt);
    const before=field.roots.map(key);
    expect(before.length).toBeGreaterThan(12);
    expect(before.length).toBeLessThanOrEqual(VERGE_LIMIT);
    const shared=field.roots.filter(p=>Math.hypot(p.x-13,p.z-13)<8);
    expect(shared.length).toBeGreaterThan(2);
    expect(field.update(world,13.6,13,true,dt)).toBe(false);
    field.update(world,16.4,13,true,dt);
    expect(shared.every(p=>field.roots.includes(p))).toBe(true);
    field.update(world,13.2,13,true,dt);
    expect(field.roots.map(key)).toEqual(before);
    field.update(world,13.2,13,false,dt);
    expect(field.roots.length).toBeGreaterThan(0);
    expect(field.roots.length).toBeLessThan(before.length);
    expect(field.roots.every(p=>before.includes(key(p)))).toBe(true);
    field.update(meadow("mine"),13.2,13,true,dt);
    expect(field.roots).toHaveLength(0);
  });

  it("只读已加载地面，避开实际道路、踏盘、宝箱及墙体，局部地形修订不带走相邻弯折",()=>{
    const world=meadow(), field=new VergeLayout(),trail=woodlandRoute(world);
    const revision=world.grid.worldRevision;
    field.update(world,4,5,true,dt);
    expect(world.grid.worldRevision).toBe(revision);
    expect(world.grid.getChunk(-1,-1)).toBeUndefined();
    expect(field.roots.every(p=>p.x>=0 && p.z>=0 && trail(p.x,p.z)<=.12)).toBe(true);
    const spot=field.roots.find(p=>p.x>4 && p.z>4)!;
    expect(spot).toBeDefined();
    const cache=field.roots.find(p=>Math.hypot(p.x-spot.x,p.z-spot.z)>6)!;
    expect(cache).toBeDefined();
    reserveSites(world,{biome:"forest",rank:1,landing:{x:4,z:5},regionId:"sample",sites:[
      {id:"t",kind:"trial",name:"回响踏盘",biome:"forest",rank:1,x:spot.x,z:spot.z},
      {id:"c",kind:"cache",name:"机关宝箱",biome:"forest",rank:1,x:cache.x,z:cache.z},
    ]});
    field.update(world,4,5,true,dt);
    const zones=zonesFor(world)!;
    expect(zones.length).toBeGreaterThan(5);
    expect(field.roots.length).toBeGreaterThan(4);
    expect(field.roots.every(p=>zones.every(q=>(p.x-q.x)**2+(p.z-q.z)**2>q.radius2))).toBe(true);
    const stone=field.roots[0];
    const other=field.roots.find(p=>Math.hypot(p.x-stone.x,p.z-stone.z)>3)!;
    other.bendX=.42;
    world.grid.setMaterial(stone.x,stone.z,DEFAULT_MATERIAL_IDS.rock);
    field.update(world,4,5,true,.28);
    expect(field.roots.map(key)).not.toContain(key(stone));
    expect(field.roots.find(p=>key(p)===key(other))?.bendX).toBe(.42);
    expect(field.roots.every(p=>world.terrain.solidityAt(p.x,p.z)==="empty")).toBe(true);
  });

  it("冲刺沿真实走过的线段拨开两侧叶尖，不推根。暂停冻结，回弹和减少动态都能归零",()=>{
    const field=new VergeLayout();
    field.update(meadow(),10,10,true,dt);
    const south={...field.roots[0],x:0,z:-.48},north={...south,z:.48},far={...north,z:2};
    const samples=[south,north,far],original=samples.map(key);
    partGrass(samples,-1.42,0,1.42,0,true,1/30,false);
    expect(north.bendX).toBeGreaterThan(.01);
    expect(north.bendZ).toBeGreaterThan(.04);
    expect(south.bendZ).toBeLessThan(-.04);
    expect([far.bendX,far.bendZ]).toEqual([0,0]);
    expect(samples.map(key)).toEqual(original);
    const compressed=structuredClone(samples);
    expect(partGrass(samples,4,0,5,0,false,0,false)).toBe(false);
    expect(samples).toEqual(compressed);
    for(let n=0;n<100;n++)partGrass(samples,4,0,5,0,false,dt,false);
    expect(samples.every(p=>p.bendX===0&&p.bendZ===0)).toBe(true);
    partGrass(compressed,0,0,1,0,true,dt,true);
    expect(compressed.every(p=>p.bendX===0&&p.bendZ===0&&p.vx===0&&p.vz===0)).toBe(true);
  });

  it("高档一张可见网格，无新纹理，低档停绘，过门与显存释放不留上一次状态",()=>{
    const engine=new NullEngine(),scene=new Scene(engine),world=meadow();
    const state={run:{phase:"playing"},player:{position:{x:13,y:0,z:13},dashTimer:0}} as unknown as CombatState;
    const view=new LivingVerge(scene,false);
    try{
      const materials=scene.materials.length,textures=scene.textures.length;
      view.update(state,world,dt,.3);
      expect(scene.meshes.length).toBe(0);
      view.update(state,world,dt,1);
      expect(scene.meshes.length).toBe(1);
      const mesh=scene.meshes[0];
      expect(mesh.alphaIndex).toBeLessThan(0);
      expect(mesh.material?.disableDepthWrite).toBe(true);
      expect(mesh.isPickable).toBe(false);
      expect(mesh.getTotalVertices()).toBe(VERGE_LIMIT*POINTS);
      expect(Math.max(...makeIndices(VERGE_LIMIT))).toBeLessThan(VERGE_LIMIT*POINTS);
      const visible=mesh.subMeshes[0].indexCount/INDICES;
      expect(visible).toBeGreaterThan(0);
      expect(visible).toBeLessThanOrEqual(VERGE_LIMIT);
      const p=mesh.getVerticesData("position")!.slice(0,visible*POINTS*3);
      const y=p.filter((_,i)=>i%3===1);
      expect(Math.min(...y)).toBeGreaterThan(.05);
      expect(Math.max(...y)).toBeLessThan(.65);
      const uv=mesh.getVerticesData("uv")!;
      state.player.position.x=uv[0]+.24;
      state.player.position.z=uv[1];
      view.update(state,world,dt,1);
      const bends=()=>Array.from(mesh.getVerticesData("pressure")!.slice(0,mesh.subMeshes[0].indexCount/INDICES*POINTS*2));
      const pressed=bends();
      expect(pressed.some(v=>Math.abs(v)>.001)).toBe(true);
      state.run.phase="paused";
      view.update(state,world,.25,1);
      expect(bends()).toEqual(pressed);
      state.run.phase="playing";
      view.reducedMotion=true;
      view.update(state,world,dt,1);
      expect(bends().every(v=>v===0)).toBe(true);
      view.reset();
      expect(mesh.isVisible).toBe(false);
      expect(mesh.subMeshes[0].indexCount).toBe(0);
      view.update(state,world,dt,.65);
      expect(mesh.subMeshes[0].indexCount).toBeGreaterThan(0);
      view.update(state,world,dt,.3);
      expect(mesh.isVisible).toBe(false);
      expect(scene.textures.length).toBe(textures);
      view.dispose();
      expect(scene.materials.length).toBe(materials);
      expect(scene.meshes.length).toBe(0);
    }finally{view.dispose();scene.dispose();engine.dispose();}
  });
});
