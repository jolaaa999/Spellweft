import { describe, expect, it } from "vitest";
import { ParticleField } from "../src/vfx/kinetics/ParticleField";
import type { VfxEvent } from "../src/vfx/types";
import type { InkBatch } from "../src/vfx/weave/InkBatch";

const hit: VfxEvent = {
  type: "projectile-hit", source: "direct", projectileId: 3, enemyId: 5, damage: 64,
  spellId: "spell.icicle", element: "ice", position: { x: 0, y: .6, z: 0 },
};
const wall: VfxEvent = {
  type: "terrain-hit", normalX: 1, normalZ: 0, owner: "player", projectileId: 1,
  position: { x: 99, y: .4, z: -45 }, blockedByUnloaded: false,
};

function draw(field: ParticleField, q: number, capacity = 12) {
  const marks: { x: number; z: number }[] = [];
  const ink = {
    reduced: q <= .45, upY: .81, upZ: .65, capacity, quads: 0,
    stamp(_kind: number, x: number, _y: number, z: number) {
      this.quads++;
      marks.push({ x, z });
    },
    line() { this.quads++; },
  };
  field.draw(ink as unknown as InkBatch, capacity);
  expect(ink.quads).toBeLessThanOrEqual(capacity);
  return marks;
}

function barrage(field: ParticleField, q: number) {
  for (let i = 0; i < 45; i++) field.emit(hit, i * .13, q);
}

function wave(field: ParticleField, q: number, frame: number) {
  const before = field.emitted;
  let sites = 0;
  for (let j = 0; j < 12; j++) {
    const elite = frame % 3 === 0 || j === (frame % 3 === 1 ? 0 : 11);
    const start = field.emitted;
    field.dissolve(j * 4, .1, frame * 7, "ice", q, elite, undefined, j % 2 ? Math.PI : 0, elite);
    if (field.emitted > start) sites++;
  }
  expect(sites).toBe(12);
  expect(field.emitted - before).toBeLessThanOrEqual(Math.floor(104 * q));
}

function expectCurrent(field: ParticleField, q: number, frame: number) {
  const points = draw(field, q);
  const sites = new Set<number>();
  for (const p of points) {
    const j = Math.round(p.x / 4);
    // 同时排除旧帧、同点多片和方向丢失。
    if (Math.abs(p.z - frame * 7) < 1 && (p.x - j * 4) * (j % 2 ? -1 : 1) > 0) sites.add(j);
  }
  expect([...sites].sort((a,b) => a-b)).toEqual([0,1,2,3,4,5,6,7,8,9,10,11]);
  return points;
}

describe("R71 · 满池连续击破", () => {
  it.each([1, .4, .15])("连续六十批，首位、末位和整批精英逐处保留主片，画质 %s", q => {
    const field = new ParticleField();
    for (let frame = 1; frame <= 60; frame++) {
      const start = field.emitted;
      barrage(field, q);
      wave(field, q, frame);
      expect(field.emitted - start).toBeLessThanOrEqual(Math.floor(224 * q));
      expect(field.active).toBeLessThanOrEqual(Math.ceil(128 + 512 * q));
      let probes = 0;
      field.advance(1/60, q, () => { probes++; return false; });
      expect(probes).toBeLessThanOrEqual(32 + Math.floor(128 * q));
      expectCurrent(field, q, frame);
    }
  });

  it("高档存量降至最低档时只原位换入首片，无步进重绘和重开稳定", () => {
    const f = new ParticleField();
    for (let frame = 1; frame <= 12; frame++) {
      barrage(f, 1);
      wave(f, 1, frame);
      f.advance(0, 1);
    }
    expect(f.active).toBe(640);
    const start = f.emitted;
    wave(f, .15, 13);
    expect(f.emitted - start).toBe(12);
    expect(f.active).toBe(640);
    const marks = expectCurrent(f, .15, 13);
    f.advance(0, .15);
    expect(draw(f, .15)).toEqual(marks);
    expect(draw(f, .15)).toEqual(marks);
    wave(f, 1, 14);
    f.advance(1/60, 1);
    expectCurrent(f, 1, 14);
    f.reset();
    expect([f.active, f.emitted, f.bounces]).toEqual([0,0,0]);
    expect(draw(f, 1)).toEqual([]);
    wave(f, .4, 15);
    const clean = new ParticleField();
    wave(clean, .4, 15);
    expect(expectCurrent(f, .4, 15)).toEqual(draw(clean, .4));
    f.advance(1, .4);
    expect(f.active).toBe(0);
  });

  it("同帧地形索引与降档击破互不覆盖，不挪用地形查询额度", () => {
    const f = new ParticleField();
    barrage(f, 1);
    const previous = f.emitted;
    for (let i = 0; i < 8; i++) f.emit(wall, 0, 1);
    const rocks = f.emitted - previous;
    expect(rocks).toBeGreaterThan(0);
    wave(f, .15, 6);
    let probes = 0;
    f.advance(0, .15, (x,z) => {
      probes++;
      return Math.abs(x - 99) < .02 && z === -45;
    });
    expect(probes).toBeGreaterThan(0);
    expect(probes).toBeLessThanOrEqual(51);
    const faces = draw(f, .15, f.active).filter(p => p.z === -45);
    expect(faces).toHaveLength(rocks);
    for (const p of faces) expect(p.x).toBeCloseTo(99.135, 6);
    expectCurrent(f, .15, 6);
  });
});
