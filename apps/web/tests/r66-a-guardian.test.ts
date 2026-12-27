import { describe, expect, it, vi } from "vitest";
import { NullEngine, Scene, VertexBuffer, type AbstractMesh, type StandardMaterial } from "@babylonjs/core";
import type { CombatState } from "@spellweft/combat-core";
import { BossView } from "../src/game/bossView";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { startWards, type DefenceCycle } from "../src/game/expedition/wards/director";

const trip: ExpeditionBiome[] = ["forest", "abyss", "ice"];

function prepare() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const enemy = {
    id: 3, isBoss: true, alive: true, position: { x: 2.5, y: 0, z: -3.5 }, speed: 4,
    velocity: { x: 0, y: 0, z: 0 }, hp: 100, maxHp: 100, windupTimer: 0, windupDuration: 2,
    ai: { phase: 1, aimX: 1, aimZ: 0, attackSpecId:"", attackKind:"barrage", lungeLeft:0, recoveryLeft:0 },
  };
  const state = { enemies: [enemy], time: 1, player: {position:{x:2.5,y:0,z:-5}} } as unknown as CombatState;
  const view = new BossView(scene);
  const root = scene.getTransformNodeByName("boss.root")!;
  const torso = scene.getTransformNodeByName("boss.body")!;
  const part = (name: string) => scene.getMeshByName("boss." + name)!;
  const armour = part("armor");
  const geometry = () => Array.from(armour.getVerticesData(VertexBuffer.PositionKind)!);
  const paint = () => Array.from(armour.getVerticesData(VertexBuffer.ColorKind)!);
  const extent = (index:number) => Math.max(...geometry().filter((_,i)=>i%3===index));
  const phase = (n:number) => {
    enemy.ai.phase = n;
    for (let i=0;i<30;i++) view.update(state,1/30);
  };
  const dispose = () => { view.dispose(); scene.dispose(); engine.dispose(); };
  return { scene, state, enemy, view, root, torso, part, armour, geometry, paint, extent, phase, dispose };
}

function lowest(part:AbstractMesh): number {
  const w=part.computeWorldMatrix(true).m;
  const positions=part.getVerticesData(VertexBuffer.PositionKind)!;
  let low=Infinity;
  for (let i=0;i<positions.length;i+=3)
    low=Math.min(low,positions[i]*w[1]+positions[i+1]*w[5]+positions[i+2]*w[9]+w[13]);
  return low;
}

function ward(phase: DefenceCycle["phase"]): DefenceCycle {
  return {id:3, home:"ice", phase, rotation:1,start:1,seconds:1,
    barrier:0,capacity:80,restored:0,totalRestored:0,anchor:null,yaw:0,focus:0,boosted:false,retry:1};
}

describe("守卫的三域冠轮",()=>{
  it("六个原批次内先开外翼，再抬中央冠叶，换相不重分配索引",()=>{
    const f=prepare();
    try {
      startWards(f.state,trip);
      f.view.update(f.state,0);
      const base=f.extent(0),first=f.paint(),original=f.scene.meshes.slice();
      const faces=original.reduce((n,m)=>n+m.getTotalIndices()/3,0);
      expect(original).toHaveLength(6);
      expect(faces).toBeLessThanOrEqual(5920);
      expect(faces).toBeGreaterThan(5000);
      console.log("R66-A 守卫三角形", faces);
      f.phase(2);
      const mid=f.extent(1),second=f.paint();
      expect(f.extent(0)).toBeGreaterThan(base+.04);
      expect(second).not.toEqual(first);
      f.phase(3);
      expect(f.extent(1)).toBeGreaterThan(mid+.34);
      expect(f.extent(2)).toBeGreaterThan(1.04);
      expect(f.paint()).not.toEqual(second);
      for(const mesh of original){
        expect(mesh.isPickable).toBe(false);
        const vertices=mesh.getTotalVertices();
        expect(vertices).toBeLessThan(65536);
        expect(Array.from(mesh.getIndices()!).every(v=>v>=0&&v<vertices)).toBe(true);
        expect(Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!).every(Number.isFinite)).toBe(true);
        expect(f.scene.getMeshByName(mesh.name)).toBe(mesh);
      }
    } finally { f.dispose(); }
  });

  it("路线变化和真实借招只改对应镶座，静止重绘不重传或累积扭转",()=>{
    const f=prepare();
    try {
      f.enemy.ai.phase=3;
      startWards(f.state,trip);
      f.view.update(f.state,0);
      const initial=f.geometry(),palette=f.paint();
      f.phase(3);
      expect(f.geometry()).toEqual(initial);
      startWards(f.state,["fungal","mine","ruins"]);
      f.view.update(f.state,0);
      expect(f.paint()).not.toEqual(palette);
      startWards(f.state,trip);
      f.enemy.ai.attackSpecId="guardian.echo.abyss";
      f.enemy.windupTimer=1;
      f.view.update(f.state,1/60);
      expect(f.extent(1)).toBeGreaterThan(Math.max(...initial.filter((_,i)=>i%3===1)));
      expect(f.root.rotation.y).toBeCloseTo(-Math.PI/2);
      expect(f.paint()).not.toEqual(palette);
      const rotated=f.geometry(),arm=f.part("gauntlet.1").position.clone();
      const changed=vi.spyOn(f.armour,"updateVerticesData");
      f.view.update(f.state,0);
      f.view.update(f.state,Number.NaN);
      expect(changed).not.toHaveBeenCalled();
      expect(f.geometry()).toEqual(rotated);
      expect(f.part("gauntlet.1").position.asArray()).toEqual(arm.asArray());
      f.enemy.windupTimer=0;
      f.view.update(f.state,1/60);
      expect(f.paint()).toEqual(palette);
      expect(f.geometry()).toEqual(initial);
    } finally { f.dispose(); }
  });

  it("借来的护盾破裂时双侧护甲松开下垂，冷接管的冠尖回到正确相位",()=>{
    const f=prepare();
    try {
      f.enemy.ai.phase=3;
      startWards(f.state,trip,[ward("active")]);
      f.view.update(f.state,0);
      const held=f.part("gauntlet.1").position.clone(), crowned=f.geometry();
      startWards(f.state,trip,[ward("broken")]);
      f.view.update(f.state,0);
      const loose=f.part("gauntlet.1").position;
      expect(loose.x).toBeGreaterThan(held.x);
      expect(loose.y).toBeLessThan(held.y);
      expect(f.geometry()).not.toEqual(crowned);
      f.view.reset();
      startWards(f.state,trip,[ward("active")]);
      f.view.update(f.state,0);
      expect(f.geometry()).toEqual(crowned);
    } finally { f.dispose(); }
  });
});

describe("守卫终幕与退场",()=>{
  it.each(["charge","aoe","barrage"])("%s 姿势下受击，触地时两拳与两脚都贴地，结算不改战斗对象",kind=>{
    const f=prepare();
    try {
      f.enemy.ai.phase=3;
      f.enemy.ai.attackKind=kind;
      f.enemy.windupTimer=.2;
      f.view.update(f.state,.05);
      f.enemy.alive=false;
      const raw=JSON.stringify(f.state),yaw=f.root.rotation.y,anchor=f.root.position.clone();
      const limbs=["gauntlet.-1","gauntlet.1","greave.-1","greave.1"].map(f.part);
      for(const step of [0,.1,.2,.33,.46,.5,.54,.63,.72,.84,.91]) {
        f.view.defeat(step);
        expect(f.view.state.visible).toBe(true);
        expect(f.root.rotation.y).toBe(yaw);
        expect(f.root.position.asArray()).toEqual(anchor.asArray());
        const height=f.torso.position.y;
        f.view.defeat(step);
        expect(f.torso.position.y).toBe(height);
        for(const limb of limbs){
          const low=lowest(limb);
          expect(low).toBeGreaterThanOrEqual(-.0001);
          if(step>=.54&&step<=.63)expect(low).toBeCloseTo(.043,3);
        }
      }
      expect((f.armour.material as StandardMaterial).emissiveColor.r).toBeLessThan(.1);
      expect(f.root.scaling.y).toBeLessThan(.02);
      f.view.defeat(.92);
      expect(f.view.state.visible).toBe(false);
      expect(f.root.isEnabled()).toBe(false);
      expect(f.root.scaling.x).toBe(1);
      expect(JSON.stringify(f.state)).toBe(raw);
    } finally { f.dispose(); }
  });

  it("切换减少动态或失去有效进度时直接收场，再启不受影响",()=>{
    const f=prepare();
    try {
      const preference={matches:false};
      Object.assign(f.view,{motion:preference});
      f.view.update(f.state,0);
      f.view.defeat(.3);
      preference.matches=true;
      f.view.defeat(.4);
      expect(f.root.isEnabled()).toBe(false);
      f.view.update(f.state,0);
      f.enemy.ai.phase=3;
      f.view.update(f.state,0);
      expect(f.extent(1)).toBeGreaterThan(2.6);
      preference.matches=false;
      f.view.defeat(Number.NaN);
      expect(f.root.isEnabled()).toBe(false);
      f.view.update(f.state,.016);
      expect(f.view.state).toEqual({visible:true,phase:3});
    } finally { f.dispose(); }
  });

  it("重复进度、跳帧、换局与主动离场不重播或留下缩放",()=>{
    const f=prepare();
    try {
      f.view.update(f.state,.016);
      const start=f.geometry();
      f.view.defeat(.4);
      f.view.defeat(.8);
      const pose=f.part("gauntlet.-1").position.asArray();
      f.view.reset();
      f.view.update(f.state,.016);
      f.view.defeat(.8);
      expect(f.part("gauntlet.-1").position.asArray()).toEqual(pose);
      f.view.defeat(2);
      f.view.update(f.state,.016);
      expect(f.geometry()).toEqual(start);
      expect(f.root.scaling.asArray()).toEqual([1,1,1]);
      expect(f.part("greave.-1").scaling.asArray()).toEqual([1,1,1]);
      f.enemy.alive=false;
      f.view.update(f.state,.016);
      f.view.defeat(.45);
      expect(f.view.state.visible).toBe(false);
      f.view.dispose();f.view.dispose();
      expect(f.scene.meshes).toHaveLength(0);
      expect(f.scene.transformNodes).toHaveLength(0);
    } finally { f.dispose(); }
  });
});
