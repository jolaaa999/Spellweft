import { describe, expect, it } from "vitest";
import { ParticleField } from "../src/vfx/kinetics/ParticleField";
import type { VfxEvent } from "../src/vfx/types";
import type { InkBatch } from "../src/vfx/weave/InkBatch";

const position = { x: 0, y: .4, z: 0 };
const hit: Extract<VfxEvent, { type: "projectile-hit" }> = {
  type: "projectile-hit", source: "direct", projectileId: 1, enemyId: 1, damage: 64,
  spellId: "r70-fire", element: "fire", position,
};
const wall: VfxEvent = {
  type: "terrain-hit", normalX: 1, normalZ: 0, owner: "player", position,
  projectileId: 1, blockedByUnloaded: false,
};

function sample(field: ParticleField, capacity: number, reduced = false) {
  const points: { x: number; y: number; z: number; radius: number; alpha: number }[] = [];
  const ink = {
    quads: 0, capacity, upY: .8, upZ: -.6, reduced,
    stamp(_shape: number, x: number, y: number, z: number, radius: number,
          _width: number, _rotation: number, _color: number, alpha: number) {
      this.quads++;
      points.push({ x,y,z,radius,alpha });
    },
    line() { this.quads++; },
  };
  field.draw(ink as unknown as InkBatch, capacity);
  expect(ink.quads).toBeLessThanOrEqual(capacity);
  return points;
}

describe("R70 · 击破实体碎片", () => {
  it.each([1, .4])("直击与墙面满载后十二个实际落点和末位精英仍可见，档位 %s", q => {
    const f = new ParticleField();
    for (let i = 0; i < 90; i++) f.emit(hit, 0, q);
    expect(f.active).toBeGreaterThanOrEqual(Math.floor(104 * q));
    const direct = f.active;
    for (let i = 0; i < 32; i++) f.emit(wall, 0, q);
    expect(f.active).toBeGreaterThan(direct);
    for (let i = 1; i <= 11; i++) f.dissolve(i * 3, 0, 0, "fire", q, false, undefined, 0);
    const regular = f.active;
    f.dissolve(36, 0, 0, "ice", q, true, undefined, 0, true);
    expect(f.active - regular).toBeGreaterThan(1);
    expect(f.active).toBeLessThanOrEqual(Math.floor(224 * q));
    f.advance(1 / 120, q);
    const points = sample(f, 12, q < .45);
    expect(new Set(points.map(p => Math.round(p.x / 3)))).toEqual(new Set(Array.from({length:12}, (_,i) => i+1)));
  });

  it("跨帧直击占用超过 416 仍留击杀位，单帧、总量和额外几何都受限", () => {
    const f = new ParticleField();
    for (let frame = 0; frame < 5; frame++) {
      for (let i = 0; i < 90; i++) f.emit(hit, 0, 1);
      f.advance(1 / 120, 1);
    }
    const before = f.active;
    expect(before).toBeGreaterThan(416);
    for (let i = 0; i < 32; i++) f.dissolve(i, 0, 0, "ice", 1, i === 31);
    expect(f.active).toBeGreaterThan(before);
    expect(f.active).toBeLessThanOrEqual(640);
    sample(f, f.active + 3);
  });

  it("真实入射方向控制破片，暴击首片更长，缺失方向可确定性回退", () => {
    function lead(heading?: number, critical = false) {
      const f = new ParticleField();
      f.dissolve(0,0,0,"fire",1,false,undefined,heading,critical);
      f.advance(1 / 30, 1);
      return sample(f,1)[0];
    }
    const normal = lead(0), crit = lead(0,true);
    expect(normal.x).toBeGreaterThan(.2);
    expect(lead(Math.PI).x).toBeLessThan(-.2);
    expect(lead(Math.PI / 2).z).toBeGreaterThan(.2);
    expect(crit.radius).toBeGreaterThan(normal.radius);
    expect(lead(NaN)).toEqual(lead());
  });

  it("冰片触地弹起，单纯绘制不推进时间，重置及零预算不保留旧状态", () => {
    const f = new ParticleField();
    f.dissolve(0,0,0,"ice",1,false);
    const initial = sample(f,1);
    expect(sample(f,1)).toEqual(initial);
    f.advance(.2,1);
    expect(f.bounces).toBeGreaterThan(0);
    f.advance(1,1);
    expect(f.active).toBe(0);
    f.reset();
    f.dissolve(0,0,0,"fire",0,true);
    for (const damage of [0,-1,NaN,Infinity]) f.emit({ ...hit, damage },0,1);
    expect([f.emitted,f.active,f.bounces]).toEqual([0,0,0]);
  });
});
