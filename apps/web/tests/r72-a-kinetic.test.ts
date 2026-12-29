import { describe, expect, it } from "vitest";
import { Shape, type InkBatch } from "../src/vfx/weave/InkBatch";
import { Grain, cinder, frost, fork, glint, venom, pollen, vapor, stone, shale, silt, veil,
  fallProfile, profileFor, wakeProfile, type GrainProfile } from "../src/vfx/kinetics/grains";
import { ParticleField } from "../src/vfx/kinetics/ParticleField";

interface Mark {
  shape: Shape;
  x: number; y: number; z: number;
  rx: number; ry: number; angle: number;
  color: number; alpha: number;
}
function capture(reduced=false, capacity=2) {
  const marks: Mark[] = [];
  const batch = {
    reduced, capacity, stage: 0, upY: .8, upZ: -.6, quads: 0,
    stamp(shape: Shape, x: number, y: number, z: number, rx: number, ry: number,
          angle: number, color: number, alpha: number) {
      this.quads++;
      marks.push({shape,x,y,z,rx,ry,angle,color,alpha});
    },
    line() { throw new Error("物理细屑不应叠加连续光带"); },
  };
  return { marks, ink: batch as unknown as InkBatch };
}

function visible(profile: GrainProfile, patch: Partial<Grain>={}, reduced=false) {
  const g = Object.assign(new Grain(), {profile,life:1,age:.1,x:3,y:.5,z:1,
    vx:8,vy:0,vz:0,size:profile.size}, patch);
  const {marks,ink} = capture(reduced);
  g.draw(ink, .85, true);
  return marks;
}

describe("R72 · 击破颗粒", () => {
  it("飞行、命中与死亡只产生方粒和短碎丝，地形保留其原有轮廓", () => {
    const forms = new Set<Shape>([Shape.Speck,Shape.Splinter]);
    for (const element of ["fire","ice","lightning","poison","mend","arcane"]) {
      for (const signature of [undefined,Shape.Sunburst,Shape.Thunderhead,Shape.RimeLance] as const) {
        for (let i=0;i<6;i++) {
          const materials = [profileFor(element,signature),wakeProfile(element,i,false,signature),
            fallProfile(element,i,i%3!==1,signature)];
          for (const material of materials) {
            const sample = visible(material);
            expect(sample.length>=1 && sample.length<=2).toBe(true);
            expect(sample.every(m=>forms.has(m.shape))).toBe(true);
          }
        }
      }
    }
    for(const p of [stone,shale,silt,veil]){
      expect(visible(p).map(m=>m.shape)).toEqual([p.shape]);
    }
  });

  it("高温到余烬保留本色，低速粒子不再变成发光球", () => {
    const samples = [cinder,frost,fork,glint,venom,pollen,vapor];
    const colors = new Set<number>();
    for (const profile of samples) {
      const newborn=visible(profile,{age:0,vx:0})[0];
      const dying=visible(profile,{age:.91,vx:0})[0];
      expect(newborn.color).toBe(profile.hot);
      expect(dying.color).not.toBe(newborn.color);
      expect(dying.alpha).toBeLessThan(newborn.alpha);
      colors.add(dying.color);
    }
    expect(colors.size).toBe(samples.length);
    expect(visible(frost,{age:.29,vx:0})[0].color).toBe(frost.middle);
    const motes=visible(cinder,{vx:0});
    expect(motes).toHaveLength(1);
    expect(motes[0].rx).toBe(motes[0].ry);
    expect(motes[0].angle).toBe(0);
    expect(motes[0].rx).toBeLessThan(.07);
  });

  it("高速碎丝沿投影动量伸长，只在后方留一粒余火，反弹后与柔和档均不补绘",()=>{
    const [lag,head]=visible(fork,{vx:0,vy:4,vz:-8});
    expect(lag.shape).toBe(Shape.Speck);
    expect(lag.y).toBeLessThan(head.y);
    expect(lag.z).toBeGreaterThan(head.z);
    expect(head.shape).toBe(Shape.Splinter);
    expect(head.angle).toBeCloseTo(Math.PI/2);
    expect(head.rx).toBeGreaterThan(head.ry);
    expect(lag.alpha).toBeLessThan(head.alpha);
    expect(visible(fork,{bounce:1})).toHaveLength(1);
    expect(visible(fork,{},true)).toHaveLength(1);
    expect(visible(fork,{vx:-7}).at(-1)?.angle).toBeCloseTo(Math.PI);
  });

  it("命中与击破受既有面片额度约束，重复绘制不改变粒子自身状态",()=>{
    const field=new ParticleField();
    field.emit({type:"projectile-hit",source:"direct",projectileId:2,enemyId:1,damage:22,
      spellId:"spell.icicle",element:"ice",position:{x:0,y:.7,z:0}},0,1);
    field.dissolve(0,0,0,"fire",1,false,undefined,0,true);
    field.advance(1/60,1);
    const draw=(cap:number)=>{
      const {marks,ink}=capture(false,cap);
      const drawn=field.draw(ink,cap);
      expect(ink.quads).toBeLessThanOrEqual(cap);
      expect(drawn).toBeLessThanOrEqual(field.active);
      return marks;
    };
    expect(draw(0)).toHaveLength(0);
    expect(draw(1)).toHaveLength(1);
    const cap=field.active+2;
    expect(draw(cap)).toEqual(draw(cap));
    expect(draw(cap).length).toBeGreaterThanOrEqual(field.active);
  });
});
