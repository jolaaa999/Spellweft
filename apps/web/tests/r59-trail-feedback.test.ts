import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { createCombatState, drainEvents, stepCombat, vec3, type CombatState, type CombatEvent } from "@spellweft/combat-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TrailFeedback, type TrailContact, type TrailSignal } from "../src/game/expedition/feedback";
import { Shape } from "../src/vfx/weave/InkBatch";
import { FIXED_DT, makeWeapon } from "./support";

let engine:NullEngine, scene:Scene, mesh:Mesh, s:CombatState, trail:TrailFeedback;
const count = () => mesh.subMeshes[0].indexCount / 6;
const data = (name:string) => Array.from(mesh.getVerticesData(name)!).slice(0,count()*(name === "color" ? 16 : 12));
const centres = (shape:Shape) => {
  const uv = data("uv"), xyz = data("position"), out:number[] = [];
  for (let i = 0; i < count(); i++) {
    if (Math.floor(uv[i*12+2]) === shape) out.push((xyz[i*12]+xyz[i*12+9])*.5);
  }
  return out;
};

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("eye",new Vector3(0,13,-10),scene).setTarget(Vector3.Zero());
  s = createCombatState({weapon:makeWeapon(["spell.spark_bolt"]),arenaHalfSize:128,spawn:null,
    run:{seed:59,durationSeconds:300,progressionEnabled:true}});
  trail = new TrailFeedback(scene);
  mesh = scene.getMeshByName("scenery.trail") as Mesh;
  trail.update(s,FIXED_DT,1,"forest");
});
afterEach(() => {
  trail.dispose();
  engine.dispose();
});

function walk(moveX:number, moveZ:number, dash = false, biome = "forest"):TrailContact|undefined {
  stepCombat(s,{moveX,moveZ,dash},FIXED_DT);
  trail.consume(drainEvents(s),s.player.position);
  trail.update(s,FIXED_DT,1,biome);
  return trail.contact;
}

describe("地面反馈和行进节奏",() => {
  it("真实位移交替左右脚，转弯和停步各只触发一次，原地推墙不扬尘",() => {
    expect(count()).toBe(0);
    const steps:number[] = [];
    for (let i = 0; i < 28; i++) {
      if (walk(0,1) === "step") steps.push(centres(Shape.Mist)[0]);
    }
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps[0]).toBeGreaterThan(0);
    expect(steps[1]).toBeLessThan(0);
    expect(walk(1,0)).toBe("turn");
    trail.update(s,FIXED_DT/2,1,"forest");
    expect(trail.contact).toBeUndefined();
    for (let i = 0; i < 10; i++) walk(1,0);
    expect(walk(0,0)).toBe("stop");
    for (let i = 0; i < 27; i++) expect(walk(0,0)).toBeUndefined();
    expect(mesh.isVisible).toBe(false);
    s.player.position.x = s.arenaHalfSize;
    for (let i = 0; i < 27; i++) expect(walk(1,0)).toBeUndefined();
    expect(s.player.velocity.x).toBeGreaterThan(0);
    expect(s.player.position.x).toBe(s.arenaHalfSize);
    expect(count()).toBe(0);
  });

  it("冲刺只报一次起落。暂停冻结原顶点，长距挪位后无跨屏连线",() => {
    expect(walk(1,0,true)).toBe("launch");
    expect(centres(Shape.Thread).length).toBeGreaterThan(0);
    const start = data("position");
    for (const dt of [0,-1,0]) {
      trail.update(s,dt,1,"mine");
      expect(data("position")).toEqual(start);
      expect(trail.contact).toBeUndefined();
    }
    s.run.phase = "paused";
    trail.update(s,.21,1,"forest");
    expect(data("position")).toEqual(start);
    expect(trail.contact).toBeUndefined();
    s.run.phase = "playing";
    const contacts = Array.from({length:15},() => walk(1,0)).filter(Boolean);
    expect(contacts.filter(c => c === "launch")).toHaveLength(0);
    expect(contacts.filter(c => c === "land")).toHaveLength(1);
    s.player.position.x += 72;
    s.time += FIXED_DT;
    trail.update(s,FIXED_DT,1,"ice");
    expect(count()).toBe(0);
    expect(trail.contact).toBeUndefined();
  });

  it("落脚材质取当前群系，未知场地也有有限的顶点色",() => {
    const pigments = new Set<string>();
    for (const biome of ["forest","mine","ice","ruins","abyss","fungal","practice"]) {
      trail.reset();
      trail.update(s,FIXED_DT,1,biome);
      for (let i = 0; i < 7; i++) walk(0,1,false,biome);
      expect(count()).toBeGreaterThan(0);
      const rgba = data("color");
      expect(rgba.every(Number.isFinite)).toBe(true);
      pigments.add(rgba.slice(0,3).join(","));
    }
    expect(pigments.size).toBe(7);
  });

  it("同批经验合为一颗收束光点，暂停中收到的事件在恢复后显示，击杀本身不重画",() => {
    const xp:CombatEvent = {type:"xp-picked",amount:4,position:vec3(.92,.75,.1)};
    trail.consume([{type:"enemy-died",definitionId:"enemy.slime",enemyId:32,xp:4,position:vec3()}],s.player.position);
    trail.update(s,FIXED_DT,1,"ice");
    expect(count()).toBe(0);
    trail.consume(Array<CombatEvent>(240).fill(xp),s.player.position);
    trail.update(s,0,1,"ice");
    expect(count()).toBe(0);
    trail.update(s,FIXED_DT,1,"ice");
    expect(centres(Shape.Star)).toHaveLength(1);
    const x = centres(Shape.Star)[0];
    trail.update(s,.14,1,"ice");
    expect(centres(Shape.Star)[0]).toBeLessThan(x);
    trail.update(s,.25,1,"ice");
    expect(count()).toBe(0);
    expect(xp.position).toEqual(vec3(.92,.75,.1));
  });

  it("八种交互有各自的几何形状，低档保留响应，单批次不压过危险边界",() => {
    const kinds:TrailSignal[] = ["cache","reward","trial","seal","gate","arrive","boss","mistake"];
    const signatures = new Set<string>();
    for (const kind of kinds) {
      trail.reset();
      trail.signal(kind,{x:1,z:1});
      trail.update(s,FIXED_DT,1,"ice");
      const high = count();
      expect(high).toBeGreaterThan(0);
      expect(data("position").every(Number.isFinite)).toBe(true);
      signatures.add(JSON.stringify(data("position")));
      trail.update(s,FIXED_DT,.3,"ice");
      expect(count()).toBeGreaterThan(0);
      expect(count()).toBeLessThan(high);
      trail.update(s,.7,.3,"ice");
      expect(count()).toBe(0);
    }
    expect(signatures.size).toBe(kinds.length);
    expect(scene.meshes).toHaveLength(1);
    expect(mesh.isPickable).toBe(false);
    expect(mesh.alphaIndex).toBeLessThan(3.18);
    expect(mesh.material!.disableDepthWrite).toBe(true);
    expect(mesh.material!.getActiveTextures()).toHaveLength(0);
  });

  it("远处取得猎印，角色肩侧有回响，但没有贯穿画面的连线",() => {
    trail.signal("seal",{x:18,z:3});
    trail.update(s,FIXED_DT,1,"forest");
    trail.update(s,.29,1,"forest");
    const gems = centres(Shape.Crystal);
    expect(gems.some(x => x > 17)).toBe(true);
    expect(gems.some(x => Math.abs(x) < 1)).toBe(true);
    const xs = data("position").filter((_,i) => i%3 === 0);
    expect(xs.every(x => x < 2 || x > 16)).toBe(true);
  });

  it("同帧穿门不拖出旧区痕迹，大量交互不扩容，重开和销毁释放干净",() => {
    walk(0,1,true);
    trail.signal("gate",s.player.position);
    s.player.position = vec3(93,0,61);
    s.player.dashTimer = 0;
    trail.signal("arrive",s.player.position);
    trail.consume([{type:"player-dash",position:vec3()}],s.player.position);
    trail.update(s,FIXED_DT,1,"mine");
    const x = data("position").filter((_,i) => i%3 === 0);
    expect(x.length).toBeGreaterThan(0);
    expect(Math.min(...x)).toBeGreaterThan(91);
    expect(Math.max(...x)).toBeLessThan(95);
    expect(trail.contact).toBeUndefined();
    const capacity = mesh.getTotalIndices();
    for (let i = 0; i < 400; i++) trail.signal("gate",{x:90+i%12,z:61});
    trail.update(s,FIXED_DT,1,"mine");
    expect(count()).toBeGreaterThan(0);
    expect(count()*6).toBeLessThan(capacity);
    expect(scene.meshes).toHaveLength(1);
    expect(mesh.getTotalIndices()).toBe(capacity);
    trail.reset();
    expect(count()).toBe(0);
    expect(mesh.isVisible).toBe(false);
    expect(trail.contact).toBeUndefined();
    trail.dispose();
    trail.dispose();
    trail.update(s,FIXED_DT,1,"ice");
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials.some(m => m.name === "scenery.trail")).toBe(false);
  });
});
