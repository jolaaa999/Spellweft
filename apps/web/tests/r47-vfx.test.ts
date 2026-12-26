import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VfxManager } from "../src/vfx/VfxManager";
import { Shape } from "../src/vfx/weave/InkBatch";
import { toVfxEvents } from "../src/vfx/combatCompat";
import type { VfxEvent, VfxProjectileState, VfxField } from "../src/vfx/types";
import type { CombatEvent } from "@spellweft/combat-core";

const pt = (x = 0, z = 0) => ({ x, y: 1, z });
const shot = (id: number, element = "arcane", x = 0): VfxProjectileState => ({
  id, position: pt(x), velocity: pt(30), age: x / 30, element, alive: true,
  radius: 0.32, homing: false, spellId: "spell.test." + element, owner: "player",
});
const hit = (id: number): Extract<VfxEvent, {type:"projectile-hit"}> => ({
  type: "projectile-hit", projectileId: id, enemyId: 8, damage: 3, position: pt(2),
  element: "ice", spellId: "spell.test", source: "direct",
});
let scene: Scene, engine: NullEngine, manager: VfxManager;
const batch = () => scene.getMeshByName("vfx.weave") as Mesh;
const snapshot = (kind = "position") => Array.from(batch().getVerticesData(kind)!)
  .slice(0, batch().subMeshes[0].indexCount / 6 * 4 * (kind === "color" ? 4 : 3));
function move(element: string, id = 1) {
  for (let step = 0; step < 12; step++) {
    manager.syncProjectiles([shot(id, element, step * 0.5)]);
    manager.update(1/60);
  }
}

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("test", new Vector3(0, 12, -10), scene).setTarget(Vector3.Zero());
  manager = new VfxManager(scene, { spellweft: true });
});
afterEach(() => {
  manager.dispose();
  engine.dispose();
});

describe("实战咒织光流", () => {
  it("只画玩家已知弹体，不依赖旧演示描述符。五种元素的色板、形状及运行顶点各异", () => {
    const colors = new Set<string>(), shapes = new Set<string>();
    for (const element of ["fire", "ice", "lightning", "arcane", "poison"]) {
      manager.reset();
      manager.syncProjectiles([shot(12, "unknown"), { ...shot(3), owner: "enemy" }]);
      expect(manager.getStats().bundles).toBe(0);
      move(element);
      const stats = manager.getStats();
      expect(stats).toMatchObject({ bundles: 1, trails: 1, descriptorBundles: 0, materialRequests: 0 });
      expect(stats.spells["spell.test." + element]).toBe(1);
      expect(snapshot().every(Number.isFinite)).toBe(true);
      expect(snapshot().length).toBeGreaterThan(12 * 10);
      colors.add(JSON.stringify(snapshot("color").slice(0,4)));
      shapes.add(JSON.stringify(snapshot("uv")));
    }
    expect(colors.size).toBe(5);
    expect(shapes.size).toBe(5);
    expect(scene.meshes.filter(m => m.name === "vfx.weave")).toHaveLength(1);
  });

  it("低档省略装饰，法力弹幕仍定位到每个核心。清空重开不遗留尾迹", () => {
    move("fire");
    const high = snapshot().length;
    manager.setQuality(0.3);
    manager.update(0.01);
    expect(snapshot().length).toBeLessThan(high);
    manager.syncProjectiles(Array.from({length: 75}, (_, i) => shot(i + 1, "ice", 0)));
    manager.update(0.02);
    const stats = manager.getStats();
    expect(stats.bundles).toBe(75);
    expect(stats.minimalBundles).toBeGreaterThan(65);
    expect(stats.particles).toBeLessThanOrEqual(stats.particleBudget);
    expect(snapshot().length).toBeGreaterThanOrEqual(75 * 12);
    manager.reset();
    expect(batch().isVisible).toBe(false);
    expect(manager.getStats()).toMatchObject({bundles:0, particles:0, impacts:0, explosions:0});
    manager.dispose();
    expect(scene.meshes.some(mesh => mesh.name === "vfx.weave")).toBe(false);
    expect(scene.materials.some(material => material.name === "vfx.weave")).toBe(false);
  });

  it("冻结时不推进，长距离跳变不穿屏连线，消失后余韵自行退场并复用", () => {
    move("poison");
    const before = snapshot();
    manager.setPaused(true);
    manager.syncProjectiles([shot(1, "poison", 71)]);
    manager.update(0.08);
    expect(snapshot()).toEqual(before);
    manager.setPaused(false);
    manager.syncProjectiles([shot(1, "poison", 71)]);
    manager.update(0.016);
    // 6.4 米的长度截断也能挡住跨屏线，因此要检查独立于截断的 1.5 米核心外边界。
    expect(Math.min(...snapshot().filter((_, i) => i % 3 === 0))).toBeGreaterThan(69.5);
    move("arcane", 2);
    manager.syncProjectiles([]);
    manager.update(0.02);
    expect(batch().isVisible).toBe(true);
    for(let i=0; i<12; i++) manager.update(0.1);
    expect(batch().isVisible).toBe(false);
    move("ice", 3);
    expect(manager.getStats().bundleReuses).toBeGreaterThan(0);
  });

  it("实战链击、光束由真实两端驱动，忽略爆炸溅射，场伤不重复直击，跨帧重复事件只演一次", () => {
    const chain = { ...hit(4), source: "chain" as const, from: pt(-5) };
    const events = toVfxEvents([chain,chain] as unknown as CombatEvent[]);
    manager.consumeEvents(events);
    manager.consumeEvent({ ...hit(5), source: "explosion" });
    manager.consumeEvent({ ...hit(6), source: "field" });
    manager.update(0.016);
    expect(manager.getStats()).toMatchObject({impacts: 1, dedupedEvents: 1});
    const xs = snapshot().filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeLessThan(-4.8);
    expect(Math.max(...xs)).toBeGreaterThan(1.8);
    manager.emitBeam(pt(4),pt(11),"fire");
    manager.update(0.016);
    expect(Math.max(...snapshot().filter((_,i) => i % 3 === 0))).toBeGreaterThan(10.8);
    manager.emitBeam(pt(0),pt(0),"ice");
    manager.update(0.016);
    expect(snapshot().every(Number.isFinite)).toBe(true);
    for (let frame = 0; frame < 12; frame++) manager.update(0.1);
    expect(batch().isVisible).toBe(false);
  });

  it("法阵范围随规则层，六类场有实物，暂停保留，清场立刻撤掉", () => {
    const kinds: VfxField["kind"][] = ["burn","frost","storm","gravity","mend","venom"];
    const fields = kinds.map((kind,id) => Object.freeze({
      id, kind, radius: 1.5, position: pt(id * 5), lifetime: 4, age: 1, element: "fire",
    }));
    manager.syncFields(fields);
    manager.update(0.016);
    const points = snapshot();
    for (const field of fields) {
      const x = field.position.x;
      const xs = points.filter((coord,i) => i % 3 === 0 && Math.abs(coord - x) < 2.45);
      expect(Math.max(...xs) - x).toBeGreaterThanOrEqual(1.48);
      expect(x - Math.min(...xs)).toBeGreaterThanOrEqual(1.48);
    }
    manager.setPaused(true);
    manager.syncFields([]);
    manager.update(0.1);
    expect(snapshot()).toEqual(points);
    manager.setPaused(false);
    manager.syncFields([]);
    manager.update(0.016);
    expect(batch().isVisible).toBe(false);
  });

  it("触发、施法与爆破有出场和收尾，高压下不会超限或逐发增建资源", () => {
    manager.consumeEvent({type:"cast", projectileCount:0, manaCost:1, position:pt()});
    manager.consumeEvent({type:"trigger-activated", projectileCount:0, projectileId:6, position:pt()});
    manager.update(0.016);
    expect(batch().isVisible).toBe(false);
    manager.consumeEvent({type:"cast", projectileCount:1, manaCost:1, position:pt(), element:"ice"});
    manager.consumeEvent({type:"trigger-activated", projectileCount:2, projectileId:7, position:pt()});
    manager.update(0.016);
    expect(manager.getStats().impacts).toBe(2);
    const resources = [batch(), batch().material];
    for(let i=0; i<100; i++){
      manager.consumeEvent(hit(i));
      manager.consumeEvent({type:"explosion", projectileId:i, position:pt(), radius:3, affected:1, element:"poison"});
    }
    manager.update(0.016);
    const stats = manager.getStats();
    expect(stats.impacts).toBeLessThanOrEqual(12);
    expect(stats.explosions).toBeLessThanOrEqual(6);
    expect(stats.impactParticles).toBeGreaterThan(0);
    expect(batch().subMeshes[0].indexCount).toBeLessThanOrEqual(batch().getTotalIndices());
    expect(snapshot().every(Number.isFinite)).toBe(true);
    for(let i=0; i<4; i++) manager.update(0.1);
    expect(batch().isVisible).toBe(true);
    expect(batch()).toBe(resources[0]);
    expect(batch().material).toBe(resources[1]);
    for(let i=0; i<8; i++) manager.update(0.1);
    expect(batch().isVisible).toBe(false);
  });

  it("零装饰预算保留每发核心，不会因上一帧的更高档位遗留粒子", () => {
    manager.dispose();
    manager = new VfxManager(scene, {spellweft:true, budget:{particleBudget:0}});
    move("fire");
    expect(manager.getStats()).toMatchObject({ minimalBundles: 1, trails: 0, particles: 0 });
    expect(batch().subMeshes[0].indexCount).toBe(6);
    expect(manager.getActiveParticleCount()).toBe(0);
  });

  it("飞行路径可重放，螺旋与蓄能壳遵循真实坐标，原始数据保持不变", () => {
    function replay(shell: boolean) {
      manager.reset();
      for(let n=0; n<15; n++) {
        const p = shot(7,"poison",n*.5);
        p.position.z = Math.sin(n*.24);
        if (shell) p.weave = Object.freeze({motion:"helix",split:2});
        Object.freeze(p.position);
        manager.syncProjectiles([Object.freeze(p)]);
        manager.update(1/60);
      }
      const points = snapshot();
      expect(points.slice(0,12).filter((_,i)=>i%3===0).reduce((a,v)=>a+v,0)/4).toBeCloseTo(7);
      return points;
    }
    const simple = replay(false), charged = replay(true);
    expect(charged).toEqual(replay(true));
    expect(charged.length).toBeGreaterThan(simple.length);
  });

  it("真实高速弹在低帧率下不断线，尾迹按距离截断，静止地雷不生成错误方向", () => {
    for (let n=0; n<3; n++) {
      const p = shot(8,"lightning",n*27);
      p.age = n*.1;
      p.velocity.x = 270;
      manager.syncProjectiles([p]);
      manager.update(.1);
    }
    const xs = snapshot().filter((_,i)=>i%3===0);
    expect(Math.min(...xs)).toBeLessThan(49);
    expect(Math.min(...xs)).toBeGreaterThan(46);
    manager.reset();
    manager.syncProjectiles([{...shot(9),velocity:{x:0,y:0,z:0},weave:{motion:"mine"}}]);
    manager.update(1/60);
    expect(snapshot().every(Number.isFinite)).toBe(true);
    expect(snapshot("uv").filter((_,i)=>i%3===2)).toContain(7);
  });

  it("链击和直击使用不同判重键，入队去重跨渲染帧有效，场效果按模拟退出", () => {
    const h = hit(3);
    manager.consumeEvent(h);
    manager.consumeEvent({...h, source:"chain", from:pt(-6)});
    manager.update(1/60);
    manager.consumeEvent(h);
    expect(manager.getStats()).toMatchObject({impacts:2, dedupedEvents:1});
    manager.syncFields([{id:2,kind:"storm",element:"lightning",position:pt(),age:1,lifetime:1,radius:2}]);
    manager.update(1/60);
    expect(manager.getStats().weave?.fields).toBe(0);
  });

  it("敌人脚底坐标发出的连锁不会因折线扰动沉入地板", () => {
    manager.consumeEvent({...hit(8),source:"chain",from:{x:-3,y:0,z:-1},position:{x:2,y:0,z:1}});
    manager.update(1/60);
    const vertices = snapshot();
    const strokes = snapshot("uv");
    const ys = vertices.filter((_,i)=>i%3===1 && strokes[i+1]===1);
    expect(Math.min(...ys)).toBeGreaterThan(.12);
  });

  it("220 发弹丸、24 个场、12 次链击与 6 次爆破同屏时仍在单批额度内", () => {
    const shots = Array.from({length:220}, (_,i)=>shot(i,"ice"));
    const fields = Array.from({length:24}, (_,i):VfxField=>({
      id:i,element:"lightning",kind:"storm",position:pt(i),radius:3.35,age:.9,lifetime:2.1,
    }));
    manager.syncFields(fields);
    for(let n=0;n<25;n++){
      for(const p of shots){p.position.x+=.5;p.age+=1/60;}
      manager.syncProjectiles(shots);
      manager.update(1/60);
    }
    for(let i=0;i<12;i++)manager.consumeEvent({...hit(i),source:"chain",from:pt(-3)});
    for(let i=0;i<6;i++)manager.consumeEvent({type:"explosion",projectileId:i,element:"lightning",position:pt(),affected:1,radius:2});
    manager.update(.016);
    expect(manager.getStats()).toMatchObject({
      bundles:220, impacts:12, explosions:6, weave:{fields:24,dropped:0},
    });
    expect(batch().subMeshes[0].indexCount).toBeLessThan(batch().getTotalIndices());
    expect(scene.particleSystems.length).toBe(0);
  });

  it("引擎只提交活跃顶点前缀和一批索引。回收后空帧不绘制，保持深度测试", () => {
    const draw = vi.spyOn(engine,"drawElementsType");
    const upload = vi.spyOn(engine,"updateDynamicVertexBuffer");
    move("arcane");
    const n = manager.getStats().weave!.quads;
    expect(upload.mock.calls.at(-1)?.[3]).toBe(n*4*10*4);
    expect(batch().material?.disableDepthWrite).toBe(true);
    scene.render();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls[0][2]).toBe(n*6);
    manager.reset();
    scene.render();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("无装饰配额时每个元素仍有独特弹芯轮廓", () => {
    manager.dispose();
    manager = new VfxManager(scene,{ spellweft:true, budget:{particleBudget:0} });
    const shots = ["fire","ice","poison","arcane","lightning"].map((e,i)=>shot(i,e,i));
    manager.syncProjectiles(shots);
    manager.update(1/60);
    const shapes = snapshot("uv").filter((_,i)=>i%12===2);
    expect(shapes).toHaveLength(5);
    expect(new Set(shapes).size).toBe(5);
  });

  it("普通命中 0.24 秒仍有各系专属碎片，低配保留形状并减少数量", () => {
    const pens = {fire:Shape.Flame, ice:Shape.Snow, lightning:Shape.Bolt, poison:Shape.Petal, arcane:Shape.Crescent};
    for (const [element,shape] of Object.entries(pens)){
      const count = (quality:number) => {
        manager.reset();
        manager.setQuality(quality);
        manager.consumeEvent({...hit(11),element});
        for(let i=0;i<4;i++) manager.update(.08);
        const uv = snapshot("uv"), points = snapshot(), colors = snapshot("color");
        const index = uv.findIndex((kind,i)=>i%12===2 && kind===shape);
        expect(index,element).toBeGreaterThanOrEqual(0);
        const first = index-2;
        const size = Math.hypot(...points.slice(first,first+3).map((p,j)=>points[first+j+3]-p));
        expect(size,element).toBeGreaterThan(.26);
        expect(colors[first/3*4+3],element).toBeGreaterThan(.3);
        return manager.getStats().impactParticles;
      };
      expect(count(.3)).toBeLessThan(count(1));
    }
  });

  it("碎片沿入射方向散出，真实命中中心不移动", () => {
    const fire = (direction:number)=>{
      manager.reset();
      manager.syncProjectiles([{...shot(42,"fire"),velocity:pt(30*direction)}]);
      manager.consumeEvent({...hit(42),element:"fire"});
      manager.syncProjectiles([]);
      manager.update(.016);
      manager.update(.1);
      const uv = snapshot("uv"), positions = snapshot();
      const xs = positions.filter((_,i)=>i%3===0 && uv[i+2]===Shape.Flame);
      return xs.reduce((a,v)=>a+v,0) / xs.length;
    };
    expect(fire(1)).toBeGreaterThan(2.12);
    expect(fire(-1)).toBeLessThan(1.88);
  });

  it("多重场叠放保留边界并降低亮度，远处独立法阵不变暗", () => {
    const base:VfxField={kind:"gravity",id:1,age:1,lifetime:2.4,element:"arcane",radius:3.85,position:pt()};
    const read = (offset:number)=>{
      manager.syncFields([base,{...base,id:2,position:pt(offset)}]);
      manager.update(1/60);
      expect(manager.getStats().weave?.fields).toBe(2);
      return snapshot("color")[3];
    };
    expect(read(.12)).toBeLessThan(.8*read(12));
  });

  it("爆破的作用边界和扩散尘迹始终贴地，尘迹向外推进且不超过真实半径", () => {
    manager.consumeEvent({type:"explosion",projectileId:1,element:"fire",position:pt(),radius:3,affected:1});
    function sample(){
      const uv = snapshot("uv"), xyz = snapshot();
      const indices = [Shape.Circle,Shape.Seal,Shape.Dust].flatMap(shape=>
        uv.flatMap((v,i)=>i%12===2 && v===shape ? [i-2] : []));
      for (const index of indices) {
        const heights = [1,4,7,10].map(i=>xyz[index+i]);
        expect(Math.max(...heights)).toBeLessThan(.12);
        expect(Math.min(...heights)).toBeGreaterThan(0);
      }
      const index = uv.findIndex((v,i)=>i%12===2 && v===Shape.Dust)-2;
      expect(index).toBeGreaterThanOrEqual(0);
      return Math.hypot(xyz[index]-xyz[index+3],xyz[index+2]-xyz[index+5])/2;
    }
    manager.update(.016);
    const before = sample();
    manager.update(.1);
    manager.update(.1);
    expect(sample()).toBeGreaterThan(before+.9);
    expect(sample()).toBeLessThan(3);
  });

  it("六种场在低档保留独立地纹，雷场落下折线，毒场出现浮雾，治愈亮点向上", () => {
    const kinds: VfxField["kind"][] = ["burn","frost","venom","storm","gravity","mend"];
    function field(kind:VfxField["kind"],age=.21) {
      manager.syncFields([{id:0,kind,position:pt(),radius:2.8,age,lifetime:2.4,element:"arcane"}]);
      manager.update(1/60);
      return snapshot("uv").filter((_,i)=>i%12===2);
    }
    manager.setQuality(.3);
    expect(new Set(kinds.map(k=>field(k)[0])).size).toBe(6);
    expect(field("venom")).toContain(Shape.Mist);
    manager.setQuality(1);
    expect(field("storm")).toContain(Shape.Thread);
    function height(age:number) {
      const i = field("mend",age).indexOf(Shape.Petal);
      expect(i).toBeGreaterThan(0);
      return snapshot().slice(i*12,(i+1)*12).filter((_,j)=>j%3===1).reduce((a,v)=>a+v)/4;
    }
    expect(height(.52)).toBeGreaterThan(height(.21));
  });

  it("爆炸后期保留冷却火屑和冰霰，低档不突破单次碎片上限", () => {
    manager.setQuality(.3);
    for (const [element,shape] of [["fire",Shape.Flame],["ice",Shape.Snow]] as const){
      manager.reset();
      manager.consumeEvent({type:"explosion",projectileId:1,element,position:pt(),radius:2.2,affected:0});
      for(let i=0;i<7;i++) manager.update(.1);
      expect(snapshot("uv").filter((_,i)=>i%3===2)).toContain(shape);
      expect(manager.getStats().impactParticles).toBeLessThanOrEqual(10);
    }
  });
});
