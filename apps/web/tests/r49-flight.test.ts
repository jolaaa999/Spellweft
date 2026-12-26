import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { SPELLS } from "@spellweft/game-data";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SpellTrial, STEP, trialSetup } from "../src/hub/trial/trial";
import { toVfxEvents } from "../src/vfx/combatCompat";
import { DEFAULT_BUDGET } from "../src/vfx/VfxBudget";
import type { VfxEvent, VfxProjectileState } from "../src/vfx/types";
import { Shape } from "../src/vfx/weave/InkBatch";
import { SpellLayer } from "../src/vfx/weave/SpellLayer";

const pt = (x = 0, y = 1, z = 0) => ({ x, y, z });
const shot = (id = 1, x = 0): VfxProjectileState => ({
  id, spellId: "spell.bolt", owner: "player", alive: true, homing: false,
  age: 0, position: pt(x), velocity: pt(30, 0), radius: .34, element: "arcane",
});
const hit = (id: number, x = 0): Extract<VfxEvent,{ type:"projectile-hit" }> => ({
  type: "projectile-hit", source: "direct", projectileId: id, enemyId: 1,
  damage: 10, spellId: "spell.bolt", element: "arcane", position: pt(x),
});

let engine: NullEngine, scene: Scene, layer: SpellLayer, mesh: Mesh;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("eye", new Vector3(0, 24, -14), scene).setTarget(Vector3.Zero());
  layer = new SpellLayer(scene, DEFAULT_BUDGET);
  mesh = scene.getMeshByName("vfx.weave") as Mesh;
});
afterEach(() => { layer.dispose(); engine.dispose(); });

/** 只取真正送绘的四边形，避免读到上次长帧留下的缓存。 */
function frame() {
  const uv = mesh.getVerticesData("uv")!, colors = mesh.getVerticesData("color")!;
  const pos = mesh.getVerticesData("position")!;
  return Array.from({ length: mesh.subMeshes[0].indexCount / 6 }, (_, i) => {
    const j = i * 12;
    const raw = uv[j+2];
    return {
      shape: Math.floor(raw), phase: raw - Math.floor(raw), alpha: colors[i*16+3],
      color: Array.from(colors.slice(i*16, i*16+3)),
      x: (pos[j]+pos[j+9])*.5, y: (pos[j+1]+pos[j+10])*.5,
      length: Math.hypot(...[0,1,2].map(k => pos[j+k+3]-pos[j+k])),
    };
  });
}

function sample(p: VfxProjectileState, now: number, quality = 1) {
  layer.sync([p], now, quality);
  layer.update(now+STEP, quality);
  return frame();
}

describe("咒织飞行轮廓、余迹与释放", () => {
  it("慢弹帧间位移只有 0.02 时也能留下轨迹，地雷停稳后不再拖着旧线段", () => {
    const p = { ...shot(), weave: { motion: "mine" as const }, velocity: pt(1.2,0) };
    for (let i=0; i<10; i++) {
      p.position.x += .02;
      p.age += STEP;
      layer.sync([p], p.age, 1);
      layer.update(p.age+STEP, 1);
    }
    expect(frame().some(s => s.shape === Shape.Thread && s.length > .01)).toBe(true);
    p.velocity.x = 0;
    for (let i=0; i<25; i++) {
      p.age += STEP;
      layer.sync([p], p.age, 1);
      layer.update(p.age+STEP, 1);
    }
    expect(frame().map(s => s.shape)).toContain(Shape.Seal);
    expect(frame().some(s => s.shape === Shape.Thread)).toBe(false);
    expect(layer.liveParticles).toBe(0);
  });

  it.each([1, .3])("三种触发壳跟随实际载荷，定时释放后与池复用时撤去，品质 %s", q => {
    const payload = (kind: string) => Object.freeze({ conditions: [{ kind, atSeconds: .5 }] });
    const p = { ...shot(), payload: payload("timer"), lifetime: 1, triggered: false };
    const read = (age: number) => sample({ ...p, age }, age, q);
    const fuse = (age: number) => read(age).find(s => s.shape === Shape.Fuse);
    expect(fuse(.125)?.phase).toBeCloseTo(.25);
    expect(fuse(.375)?.phase).toBeCloseTo(.75);
    p.triggered = true;
    expect(fuse(.51)).toBeUndefined();
    p.triggered = false;
    p.payload = payload("expire");
    expect(read(.6).find(s => s.shape === Shape.Husk)?.phase).toBeCloseTo(.6);
    p.payload = payload("hit");
    expect(read(.7).map(s => s.shape)).toContain(Shape.Clasp);
    layer.sync([], 1, q);
    layer.update(1.5, q);
    const clean = sample(shot(2), 2, q);
    layer.reset();
    expect(clean).toEqual(sample(shot(2), 2, q));
  });

  it("同元素的起始短弹、弹珠、重击和一般奥术弹在最低预算仍能按轮廓区分", () => {
    layer.dispose();
    layer = new SpellLayer(scene, { ...DEFAULT_BUDGET, particleBudget: 0 });
    mesh = scene.getMeshByName("vfx.weave") as Mesh;
    const shots = ["spitter","rubber","heavy","bolt"].map((name, i) => ({
      ...shot(i, i*3), spellId: "spell."+name,
    }));
    layer.sync(shots, 0, .3);
    layer.update(STEP, .3);
    expect(frame().map(s => s.shape)).toEqual([Shape.Drop, Shape.Wheel, Shape.Hammer, Shape.Pearl]);
    expect(layer.liveParticles).toBe(0);
  });

  it("加速时针锋拉长，折返和环行保留不同的轮廓，核心固定在当前弹位", () => {
    const read = (motion: "return" | "orbit" | "accelerate", speed: number) => {
      layer.reset();
      return sample({ ...shot(1, 4), velocity: pt(speed,0), weave: { motion } }, 0);
    };
    const needle = (speed: number) => read("accelerate", speed).find(s => s.shape === Shape.Needle)!;
    expect(needle(75).length).toBeGreaterThan(needle(16).length*1.25);
    expect(needle(75).x).toBeCloseTo(4);
    expect(read("return",-27).map(s => s.shape)).toContain(Shape.Kite);
    expect(read("orbit",14).map(s => s.shape)).toContain(Shape.Wheel);
  });

  it("低帧高速跨越靠历史插值补齐色阶与火星，不从端点向外预测轨迹", () => {
    const p = { ...shot(), velocity: pt(270,0), element:"fire", spellId:"spell.kiln_pin", weave:{pierce:1} };
    sample(p,0);
    const trace = sample({ ...p, position: pt(27), age:.1 }, .1);
    const lines = trace.filter(s => s.shape === Shape.Thread);
    expect(lines.length).toBeGreaterThanOrEqual(8);
    expect(lines.every(s => s.x >= 20.6 && s.x < 27)).toBe(true);
    expect(trace.some(s => s.shape === Shape.Flame && s.x < 25)).toBe(true);
    expect(layer.liveParticles).toBeGreaterThan(2);
    expect(layer.liveParticles).toBeLessThanOrEqual(14);
  });

  it("轻量档宽尾在转角共用两侧顶点，起步处收成尖端", () => {
    const p = { ...shot(), element:"ice", radius:.48 };
    sample(p,0,.3);
    sample({ ...p, position:pt(.45), age:STEP },STEP,.3);
    const quads = sample({ ...p, position:pt(.45,1,.48), age:2*STEP },2*STEP,.3);
    const lines = quads.flatMap((s,i) => s.shape === Shape.Thread ? [i*12] : []);
    expect(lines).toHaveLength(2);
    const xyz = mesh.getVerticesData("position")!;
    const point = (offset: number) => Array.from(xyz.slice(offset,offset+3));
    expect(point(lines[0]+6)).toEqual(point(lines[1]));
    expect(point(lines[0]+9)).toEqual(point(lines[1]+3));
    expect(point(lines[1]+6)).toEqual(point(lines[1]+9));
  });

  it("闪烁芯按试法庭实际第 9 步激活，保留的 payload 不再显示计时壳", () => {
    const { wand, slots, mode } = trialSetup({ slots: ["spell.flash_wick"] });
    const trial = new SpellTrial(mode,wand,slots);
    for (let step=1; step<=9; step++) {
      const events = trial.step(pt(1,0),step===1);
      for (const e of toVfxEvents(events)) layer.event(e);
      layer.sync(trial.state.projectiles,(step-1)*STEP,.3);
      layer.update(step*STEP,.3);
      const carrier = trial.state.projectiles.find(p => p.spellId === "spell.flash_wick")!;
      expect(carrier.alive && !!carrier.payload).toBe(true);
      expect(carrier.triggered).toBe(step===9);
      expect(frame().some(s => s.shape === Shape.Fuse)).toBe(step<9);
    }
    expect(trial.read().triggers).toBe(1);
  });

  it("介质的形与色从弹头延续至尾流和命中，原本的元素仍可辨认", () => {
    const colors = new Set<string>();
    const forms = new Set<number>();
    for (const medium of ["water","oil","venom","resin"] as const) {
      layer.reset();
      for (let i=0; i<12; i++) {
        const p = { ...shot(8, i*.5), age: i*STEP, weave: Object.freeze({ medium }) };
        layer.sync([Object.freeze(p)], i*STEP, 1);
        layer.update((i+1)*STEP, 1);
      }
      const pick = (min: number, max: number) => frame().filter(s => s.x > min && s.x < max);
      const ink = pick(4.5,6.5).find(s => s.shape === Shape.Drop)!;
      expect(ink).toBeDefined();
      const tone = ink.color.join(",");
      colors.add(tone);
      const speck = pick(.1,4.5).find(s => s.shape !== Shape.Thread && s.color.join(",") === tone)!;
      expect(speck).toBeDefined();
      forms.add(speck.shape);
      layer.event(hit(8, 8));
      layer.sync([], .2,1);
      layer.update(.2,1);
      layer.update(.33,1);
      const fragments = pick(6.6,10);
      expect(fragments.some(s => s.color.join(",") === tone && s.shape === speck.shape)).toBe(true);
      expect(fragments.some(s => s.shape === Shape.Crescent)).toBe(true);
    }
    expect(colors.size).toBe(4);
    expect(forms.size).toBe(4);
  });
});

describe("叠加与实战入口", () => {
  it("爆破碎片分批发出，单次不超上限，大半径只扩大地面边界", () => {
    const burst = (radius: number) => {
      layer.reset();
      layer.event({ type:"explosion", projectileId:1, element:"fire", position:pt(), radius, affected:0 });
      layer.update(0,1);
      const first = layer.liveParticles;
      const initial = frame();
      layer.update(.19,1);
      expect(first).toBeGreaterThan(0);
      expect(first).toBeLessThan(layer.liveParticles/2);
      expect(layer.liveParticles).toBeLessThanOrEqual(DEFAULT_BUDGET.maxExplosionDebris);
      expect(initial.find(s => s.shape===Shape.Circle)?.length).toBeCloseTo(radius*2);
      return initial.find(s => s.shape===Shape.Glow && s.y>.7)!.length;
    };
    expect(burst(7)).toBeCloseTo(burst(3));
  });

  it("仅对有长度的光束发出五枚元素亮片，低配保留双层束线和终点", () => {
    const read = (x: number, q: number) => {
      layer.reset();
      layer.beam(pt(0),pt(x),"fire");
      layer.update(.01,q);
      return frame();
    };
    const sparks = read(12,1).filter(s => s.shape===Shape.Flame);
    expect(sparks).toHaveLength(5);
    expect(sparks.every(s => s.x>s.length/2 && s.x+s.length/2 < 12)).toBe(true);
    const low = read(12,.3);
    expect(low.filter(s => s.shape===Shape.Thread)).toHaveLength(2);
    expect(low.find(s => s.shape===Shape.Glow)?.x).toBeCloseTo(12);
    expect(read(0,1).some(s => s.shape===Shape.Thread)).toBe(false);
    expect(layer.liveParticles).toBe(0);
  });

  it("每帧更换 4 枚长尾弹，220 弹、24 场和 18 个短命效果仍留有合批余量", () => {
    const make = (id: number) => ({
      ...shot(id), position: pt(0,1,id*2), weave: { motion:"helix" as const, medium:"water" as const },
      payload:{ conditions:[{kind:"timer", atSeconds:1}] },
    });
    const shots = Array.from({length:220}, (_,i)=>make(i));
    layer.syncFields(Array.from({length:24},(_,i)=>({
      position:pt(i*6),id:i,age:.4,lifetime:3,radius:2,kind:"mend",element:"arcane",
    })));
    for (let n=0; n<55; n++) {
      if (n>=30) {
        shots.splice(0,4);
        for (let i=0; i<4; i++) shots.push(make(220+4*n+i));
      }
      if (n===37) {
        for (let i=0; i<12; i++) layer.event({ ...hit(i,i*6), source:"chain", from:pt(i*6-7) });
        for (let i=0; i<6; i++) layer.event({
          type:"explosion", projectileId:900+i, element:"lightning", position:pt(i*6,1,-4), radius:3, affected:1,
        });
      }
      for (const p of shots) { p.position.x+=.15; p.age+=STEP/2; }
      layer.sync(shots,n*STEP/2,1);
      layer.update((n+1)*STEP/2,1);
      expect(mesh.subMeshes[0].indexCount).toBeLessThan(mesh.getTotalIndices());
    }
    expect(layer.impacts).toBe(12);
    expect(layer.blasts).toBe(6);
    expect(frame().filter(s => s.shape===Shape.Fuse)).toHaveLength(220);
  });

  it("同屏连发仅压低重合部分的弹芯和命中亮度，远端光晕强度不变", () => {
    const read = (count: number, impacts: boolean) => {
      layer.reset();
      if (impacts) {
        for (let i=0; i<count; i++) layer.event(hit(i));
        layer.event(hit(40,12));
      } else {
        layer.sync([...Array.from({ length: count }, (_,i) => shot(i)), shot(40,12)],0,1);
      }
      layer.update(STEP,1);
      const quads = frame().filter(s => s.shape === (impacts ? Shape.Glow : Shape.Pearl) && s.y > .5);
      return [0,12].map(x => quads.filter(s => Math.abs(s.x-x)<.01).reduce((sum,s) => sum+s.alpha,0));
    };
    for (const impacts of [false,true]) {
      const alone = read(1, impacts), volley = read(10, impacts);
      expect(alone[0]).toBeGreaterThan(.4);
      expect(volley[0]).toBeGreaterThanOrEqual(alone[0]*.85);
      expect(volley[0]).toBeLessThan(alone[0]*2);
      expect(volley[1]).toBeCloseTo(alone[1]);
    }
  });

  it("160 张单卡都走试法庭真实首发，合批不丢失核心或光束，退场能清空", () => {
    const catalog = Object.keys(SPELLS);
    expect(catalog).toHaveLength(160);
    for (const id of catalog) {
      layer.reset();
      const { wand, slots, mode } = trialSetup({ slots: [id] });
      const trial = new SpellTrial(mode,wand,slots);
      const events = trial.step(pt(1,0),true);
      const beams = events.filter(e => e.type === "weave-beam");
      for (const e of toVfxEvents(events)) layer.event(e);
      // 光束由上面的真实事件入口入队，不再在测试里手工追加。
      const shots = trial.state.projectiles.filter(p => p.alive);
      layer.sync(shots, 0, 1);
      layer.update(STEP,1);
      const quads = frame();
      expect(shots.length+beams.length,id).toBeGreaterThan(0);
      expect(quads.every(s => Number.isFinite(s.x+s.y+s.alpha+s.shape+s.length)),id).toBe(true);
      for (const p of shots) {
        expect(quads.some(s => Math.hypot(s.x-p.position.x,s.y-p.position.y)<.001 && s.alpha>.4),id).toBe(true);
      }
      for (const e of beams) {
        expect(quads.some(s => s.shape === Shape.Thread && Math.abs(s.x-(e.from.x+e.position.x)/2)<.001),id).toBe(true);
      }
      layer.sync([], STEP, 1);
      layer.update(1,1);
      expect(mesh.isVisible,id).toBe(false);
    }
    expect(scene.meshes).toHaveLength(1);
  });
});
