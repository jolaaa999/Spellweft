import { FreeCamera, NullEngine, Scene, Vector3, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SpellTrial, STEP, trialSetup } from "../src/hub/trial/trial";
import { eliteBiomes, eliteId } from "../src/game/expedition/elites";
import type { LinkFrame } from "../src/game/draft/resonance/types";
import { VfxManager } from "../src/vfx/VfxManager";
import { toVfxEvents } from "../src/vfx/combatCompat";
import { Shape } from "../src/vfx/weave/InkBatch";
import type { VfxEvent, VfxProjectileState } from "../src/vfx/types";

const starters = [
  { id: "spell.spark_bolt", element: "lightning", head: Shape.Sunburst, shade: 0xff9414 },
  { id: "spell.spark", element: "lightning", head: Shape.Thunderhead, shade: 0x7642fb },
  { id: "spell.icicle", element: "ice", head: Shape.RimeLance, shade: 0x2089ff },
] as const;
const styles = ["soft","full","vivid"] as const;
const pt = (x = 0, y = .92, z = 0) => ({ x,y,z });
const frame: LinkFrame = { tier:3, at:pt(0,0), element:"ice", accent:"fire", yaw:0, charge:.85 };
const shot = (id: number, card = 0, x = 0): VfxProjectileState => ({
  id, spellId:starters[card].id, element:starters[card].element, owner:"player", alive:true,
  radius:.3, age:0, homing:false, position:pt(x), velocity:pt(21,0),
});
const death = (definitionId: string): VfxEvent => ({
  type:"enemy-died", enemyId:4, definitionId, xp:6, position:pt(2,.1),
});

let engine: NullEngine, scene: Scene, vfx: VfxManager;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera("eye",new Vector3(0,14,-11),scene).setTarget(Vector3.Zero());
  vfx = new VfxManager(scene);
});
afterEach(() => { vfx.dispose(); engine.dispose(); });

/** 只读取提交的索引区间。颜色从实际顶点解出，避免只比对画笔配置。 */
function visible() {
  const mesh = scene.getMeshByName("vfx.weave") as Mesh;
  const uv = mesh.getVerticesData("uv")!, pos = mesh.getVerticesData("position")!, rgb = mesh.getVerticesData("color")!;
  return Array.from({length:mesh.subMeshes[0].indexCount/6},(_,i) => {
    const k = i*12, c = i*16;
    return {
      kind: Math.floor(uv[k+2])%64, alpha:rgb[c+3],
      color: Math.round(255*rgb[c])*65536+Math.round(255*rgb[c+1])*256+Math.round(255*rgb[c+2]),
      x:(pos[k]+pos[k+9])*.5, y:(pos[k+1]+pos[k+10])*.5, z:(pos[k+2]+pos[k+11])*.5,
      length:Math.hypot(pos[k+3]-pos[k],pos[k+4]-pos[k+1],pos[k+5]-pos[k+2]),
    };
  });
}

function move(index: number) {
  const p = shot(8,index);
  for (let i=0; i<11; i++) {
    p.age = STEP*i;
    p.position.x = p.age*p.velocity.x;
    vfx.syncProjectiles([p]);
    vfx.update(STEP);
  }
  return visible();
}

describe("R64 · 从实际出手到余光", () => {
  it("试法庭真实首发在两档质量下均有不同主形，主形仍严格落在弹心", () => {
    for (const quality of [1,.3]) for (const card of starters) {
      vfx.reset();
      vfx.setQuality(quality);
      const {mode,wand,slots} = trialSetup({slots:[card.id]});
      const trial = new SpellTrial(mode,wand,slots);
      const events = trial.step(pt(1,0),true);
      const p = trial.state.projectiles.find(p => p.spellId === card.id && p.alive)!;
      expect(p,card.id).toBeDefined();
      const before = JSON.stringify(p);
      vfx.consumeEvents(toVfxEvents(events));
      vfx.syncProjectiles([p]);
      vfx.update(STEP);
      const mark = visible().find(s => s.kind === card.head && s.color === card.shade)!;
      expect(mark,card.id).toBeDefined();
      expect(Math.hypot(mark.x-p.position.x,mark.y-p.position.y,mark.z-p.position.z)).toBeLessThan(.001);
      expect(mark.alpha).toBeGreaterThan(.85);
      expect(JSON.stringify(p)).toBe(before);
    }
  });

  it("杖尖亮丝只追真实杖弹，排除更近的同元素遗物和共鸣弹，且不长期引用弹位", () => {
    const grip = {tip:[0,.92,0] as const,elements:"lightning",flare:1,attackSignals:[]};
    const echoes = [
      {...shot(1,0,.24),spellId:"weft.finale.lightning"},
      {...shot(2,0,.31),spellId:"relic.ruins"},
    ];
    vfx.syncGesture(grip,echoes);
    vfx.update(STEP);
    expect(visible().some(s=>s.kind===Shape.Thread)).toBe(false);
    const primary = shot(3,0,1.25);
    vfx.syncGesture(grip,[...echoes,primary]);
    primary.position.x = .21;
    vfx.update(STEP);
    const marks = visible();
    expect(marks.find(s=>s.kind===Shape.Glow)?.color).toBe(starters[0].shade);
    expect(marks.some(s=>s.kind===Shape.Thread && s.x>1)).toBe(true);
  });

  it("装饰为零时每弹一片，近身只降遮挡，介质、折返和换属性保留实际语义", () => {
    vfx.dispose();
    vfx = new VfxManager(scene,{budget:{particleBudget:0}});
    vfx.setFlair("vivid");
    vfx.syncResonance(frame,[]);
    vfx.syncProjectiles([shot(1),shot(2,0,4),shot(3,1,8),shot(4,2,12)]);
    vfx.update(STEP);
    const cores = visible();
    expect(cores.map(c=>c.kind)).toEqual([Shape.Sunburst,Shape.Sunburst,Shape.Thunderhead,Shape.RimeLance]);
    expect(cores[0].alpha).toBeLessThan(cores[1].alpha);
    expect(cores[0].alpha).toBeGreaterThan(.48);
    expect(vfx.getStats()).toMatchObject({particles:0,trails:0,kinetics:{active:0},resonance:{quads:0}});
    vfx.reset();
    vfx.syncProjectiles([
      {...shot(1),element:"fire"}, {...shot(2,1,4),weave:{motion:"return"}},
      {...shot(3,2,8),weave:{medium:"water"}},
    ]);
    vfx.update(STEP);
    const forms = visible().map(c=>c.kind);
    expect(forms).toContain(Shape.Cinder);
    expect(forms).toContain(Shape.Kite);
    expect(forms).toContain(Shape.Drop);
    expect(forms).not.toContain(Shape.Sunburst);
    expect(forms).not.toContain(Shape.Thunderhead);
  });

  it("实测轨迹分为金丝、分叉和冰片，同帧生灭仍识别母弹且按最后一击着色", () => {
    for (let i=0; i<starters.length; i++) {
      const card = starters[i];
      vfx.reset();
      const marks = move(i);
      expect(marks.some(s=>s.kind===Shape.Thread && s.x<2.4)).toBe(true);
      expect(marks.some(s=>s.kind===Shape.Fork && s.x<2.4)).toBe(i===1);
      if (i===2) expect(marks.filter(s=>s.kind===Shape.RimeLance).length).toBeGreaterThan(1);
      vfx.reset();
      vfx.consumeEvents([death("enemy.slime"),{
        type:"projectile-hit", source:"direct", position:pt(2,.1), projectileId:i+1, enemyId:4,
        damage:16, spellId:card.id, element:card.element,
      }]);
      vfx.update(STEP);
      const hit = visible();
      const imprint = hit.find(s=>s.kind===card.head && s.color===card.shade);
      expect(imprint?.x).toBeCloseTo(2,3);
      expect(hit.filter(s=>s.kind===Shape.Bloom).map(s=>s.color)).toEqual([[0xffde4f,0x72dfff,0x65f5ff][i]]);
      vfx.setPaused(true);
      vfx.update(.1);
      expect(visible()).toEqual(hit);
      vfx.setPaused(false);
      for (let k=0; k<13; k++) vfx.update(.1);
      expect(visible()).toEqual([]);
    }
  });

  it("六域精英和最终守卫使用加强消散，未知同前缀名称不触发", () => {
    const read = (id:string) => {
      vfx.reset();
      vfx.consumeEvents([death(id)]);
      vfx.update(STEP);
      return { count:vfx.getStats().kinetics!.emitted, width:visible().find(s=>s.kind===Shape.Bloom)!.length };
    };
    const plain = read("enemy.slime"), boss = read("enemy.guardian");
    expect(boss.count).toBeGreaterThan(plain.count);
    expect(boss.width).toBeGreaterThan(plain.width);
    for (const biome of eliteBiomes) expect(read(eliteId(biome))).toEqual(boss);
    for (const keeper of ["enemy.crystal_brute","enemy.fungal_queen"]) expect(read(keeper)).toEqual(boss);
    expect(read("enemy.elite_unknown")).toEqual(plain);
  });

  it("表现选择跨重开保留，改变亮丝和弧光，地面边界和七个进攻信号逐项相同", () => {
    const readings = styles.map(style => {
      vfx.setFlair(style);
      vfx.reset();
      const streaks = move(0);
      vfx.reset();
      vfx.syncGesture({tip:undefined,elements:"ice",flare:0,
        attackSignals:Array.from({length:7},(_,i)=>({position:[i,.82,0] as const,power:.94}))},[]);
      vfx.syncFields([{id:4,age:.39,lifetime:2.3,radius:3,position:pt(),kind:"burn",element:"fire"}]);
      vfx.update(STEP);
      return {
        arcs:streaks.filter(s=>s.kind===Shape.AirCut).length,
        threads:streaks.filter(s=>s.kind===Shape.Thread).length,
        guard:visible().filter(s=>s.kind===Shape.Circle || s.color===0xff4325 || s.color===0xffdd87),
      };
    });
    const [soft,normal,vivid] = readings;
    expect(soft.threads).toBeLessThan(normal.threads);
    expect(vivid.arcs).toBeGreaterThan(normal.arcs);
    expect(soft.guard).toHaveLength(15);
    expect(soft.guard).toEqual(normal.guard);
    expect(vivid.guard).toEqual(normal.guard);
  });

  it("盛放从分层双翼走到交替的六道外弧，退场后不重复", () => {
    vfx.setFlair("vivid");
    vfx.syncResonance(frame,[{...frame,kind:"finale",radius:4.1,seed:22}]);
    const count = () => visible().filter(s=>s.kind===Shape.AirCut).length;
    vfx.update(.1);
    expect(count()).toBe(0);
    for (let i=0; i<7; i++) vfx.update(.1);
    expect(count()).toBe(6);
    expect(vfx.getStats().resonance!.quads).toBeLessThanOrEqual(360);
    vfx.syncResonance(null,[]);
    for (let i=0; i<7; i++) vfx.update(.1);
    expect(visible()).toEqual([]);
  });

  it("三种表现与两档画质同批承载 220 弹、24 场、12 链、6 爆和盛放，记录峰值", () => {
    const peaks = [];
    const fields = ["mend","burn","frost","venom","gravity","storm"] as const;
    for (const style of styles) for (const quality of [1,.3]) {
      vfx.reset();
      vfx.setQuality(quality);
      vfx.setFlair(style);
      const group = Array.from({length:220},(_,i)=>{
        const p = shot(i+1,i%3,(i%20)*1.4);
        p.position.z = Math.floor(i/20)*1.4;
        p.payload = {conditions:[{kind:"timer",atSeconds:2}]};
        return p;
      });
      vfx.syncFields(Array.from({length:24},(_,i)=>({
        id:i,position:pt(i*4,0,4),kind:fields[i%fields.length],radius:1.67,element:"arcane",age:.47,lifetime:2,
      })));
      let quads = 0, particles = 0, resonance = 0;
      for (let n=0; n<47; n++) {
        for (const p of group) {
          p.age+=STEP;
          p.position.x+=p.velocity.x*STEP;
        }
        if (n===17) {
          for (let i=0; i<12; i++) vfx.consumeEvent({
            type:"projectile-hit",source:"chain",projectileId:i+600,enemyId:i,spellId:"spell.spark",
            element:"lightning",damage:19,position:pt(i*6),from:pt(i*6-7),
          });
          for (let i=0; i<6; i++) vfx.consumeEvent({
            type:"explosion",projectileId:i+700,position:pt(i*6,1,-4),affected:1,element:"lightning",radius:3,
          });
        }
        vfx.syncProjectiles(group);
        vfx.syncResonance(frame,n===1 ? [{...frame,kind:"finale",radius:4.2,seed:n}] : []);
        vfx.update(STEP);
        const s = vfx.getStats();
        expect(s.weave!.dropped).toBe(0);
        expect(s.bundles).toBe(group.length);
        expect(s.kinetics!.drawn).toBeLessThanOrEqual(s.kinetics!.active);
        quads = Math.max(quads,s.weave!.quads);
        particles = Math.max(particles,s.kinetics!.active);
        resonance = Math.max(resonance,s.resonance!.quads);
        if (n===21) {
          expect(visible().filter(mark=>mark.kind===Shape.Fuse)).toHaveLength(group.length);
          expect(s).toMatchObject({impacts:12,explosions:6,weave:{fields:24,capacity:4096}});
        }
      }
      expect(quads).toBeLessThan(4096);
      expect(particles).toBeLessThanOrEqual(640);
      expect(resonance).toBeGreaterThan(0);
      expect(resonance).toBeLessThanOrEqual(360*quality);
      expect(scene.textures.length+scene.particleSystems.length).toBe(0);
      expect(scene.meshes).toHaveLength(1);
      peaks.push({style,quality,quads,particles,resonance});
    }
    console.info("R64-C",peaks);
  },30_000);
});
