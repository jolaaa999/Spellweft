import { NullEngine, Scene, type Mesh } from "@babylonjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpeditionBiome } from "../src/game/expedition/types";
import { MAX_VIGIL_OMENS, VIGIL_RADIUS, type Omen, type VigilFrame } from "../src/game/expedition/vigil/types";
import { VigilArt } from "../src/game/expedition/vigilArt";
import { paintCrown } from "../src/game/expedition/vigilArt/crown";
import { InkBatch } from "../src/vfx/weave/InkBatch";

const regions: ExpeditionBiome[] = ["forest", "mine", "ice", "fungal", "abyss", "ruins"];
const old = { x: 7, z: 9 };
const disc: Omen = { kind: "disc", x: 6, z: 8, radius: 1.75 };
const ring: Omen = { kind: "ring", ...old, outer: 4.5, inner: 3.25 };
const bar: Omen = { kind: "bar", ...old, length: 5, width: 2, yaw: Math.PI/2 };

function snapshot(changes: Partial<VigilFrame> = {}): VigilFrame {
  return {
    ...old, biome:"ruins", rank:2, radius:VIGIL_RADIUS, inside:true,
    beats:1, progress:.83, remaining:1.02, omens:[], warning:0, flash:0,
    name:"暮钟三叩", hint:"避开钟摆与金环", ...changes,
  };
}

let engine: NullEngine, scene: Scene, art: VigilArt;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  art = new VigilArt(scene);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  art.dispose();
  scene.dispose();
  engine.dispose();
});

const mesh = (part:"floor"|"crown") => scene.getMeshByName("scenery.vigil." + part) as Mesh;
const quads = (part:"floor"|"crown") => mesh(part).subMeshes[0].indexCount / 6;

function corners(slot:number) {
  const p = mesh("floor").getVerticesData("position")!;
  return Array.from({length:4}, (_,i) => {
    const j = slot * 12 + i * 3;
    return [p[j], p[j+2]];
  });
}

function dimensions(slot:number) {
  const d = mesh("floor").getVerticesData("dimensions")!;
  return Array.from(d.slice(slot*16, slot*16 + 4));
}

describe("星冕 · 守印边界与飞屑", () => {
  it("预警第一帧即按原始世界坐标画出全长、全宽、环孔与圆盘，低档不缩边", () => {
    const f = snapshot({ omens:[bar,ring,disc] });
    const original = structuredClone(f);
    for (const quality of [.3,.65,1]) {
      art.update(f, 21, quality);
      expect(quads("floor")).toBe(4);
      expect(dimensions(0)).toEqual([4.5,4.5,0,0]);
      expect(corners(0)).toEqual([[2.5,4.5],[11.5,4.5],[2.5,13.5],[11.5,13.5]]);
      expect(corners(1)).toEqual([[8,6.5],[8,11.5],[6,6.5],[6,11.5]]);
      expect(dimensions(1)).toEqual([2.5,1,0,3]);
      expect(dimensions(2)).toEqual([4.5,4.5,3.25,2]);
      expect(dimensions(3)).toEqual([1.75,1.75,0,1]);
      expect(corners(3)[0]).toEqual([4.25,6.25]);
    }
    expect(f).toEqual(original);
  });

  it("暂停和同值新快照都不重传。原地替换旋转角后只重传地面，落地立即收回判定色", () => {
    const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
    const f = snapshot({ omens:[{ ...bar }], warning:.15 });
    art.update(f, 10, 1);
    expect(uploads).toHaveBeenCalledTimes(2);
    uploads.mockClear();
    art.update(structuredClone(f), 10, 1);
    expect(uploads).not.toHaveBeenCalled();
    f.omens[0] = { ...bar, yaw:0 };
    art.update(f, 10, 1);
    expect(uploads).toHaveBeenCalledTimes(1);
    expect(corners(1)).toEqual([[4.5,8],[9.5,8],[4.5,10],[9.5,10]]);
    f.omens.length = 0;
    art.update(f, 10.1, 1);
    expect(quads("floor")).toBe(1);
    f.omens.push({ ...bar, yaw:Math.PI/4 });
    art.update(f, 10.2, 1);
    expect(quads("floor")).toBe(2);
    expect(corners(1)[3][0]).toBeCloseTo(7 + 1.5 * Math.SQRT1_2, 5);
    expect(corners(1)[3][1]).toBeCloseTo(9 + 3.5 * Math.SQRT1_2, 5);
  });

  it("第三拍保留开放动画，结束、离场和销毁不残留旧阵地或孤立材质", () => {
    art.update(undefined, 0, 1);
    expect(scene.meshes).toHaveLength(0);
    const omens = Array.from({length:MAX_VIGIL_OMENS}, (_,i) => ({ ...disc, x:4+i }));
    art.update(snapshot({beats:2,omens}), 3, 1);
    const originalFloor = mesh("floor"), crown = mesh("crown");
    expect(quads("floor")).toBe(1 + MAX_VIGIL_OMENS);
    const completed = snapshot({ beats:3, progress:1, flash:.94, result:"evaded" });
    art.update(completed, 4, 1);
    expect(quads("floor")).toBe(1);
    expect(crown.isVisible).toBe(true);
    expect(quads("crown")).toBeGreaterThan(0);
    art.update({...completed, flash:0}, 5, 1);
    expect(quads("floor") + quads("crown")).toBe(0);
    expect(crown.isVisible || originalFloor.isVisible).toBe(false);
    art.update(snapshot({x:-17, z:-4, biome:"forest"}), 5, .3);
    expect(mesh("floor")).toBe(originalFloor);
    expect(mesh("crown")).toBe(crown);
    expect(corners(0)[0]).toEqual([-21.5,-8.5]);
    art.update(undefined, 5, .3);
    expect(originalFloor.isVisible).toBe(false);
    art.reset();
    art.dispose();
    art.dispose();
    art.update(snapshot(), 6, 1);
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials.some(m => m.name.includes("vigil"))).toBe(false);
  });

  it("减少动态时保留预警与真实蓄积，战斗秒数本身不改变装饰", () => {
    const preference = {matches:true};
    vi.stubGlobal("window", { matchMedia: () => preference });
    art.dispose();
    art = new VigilArt(scene);
    vi.unstubAllGlobals();
    const uploads = vi.spyOn(engine, "updateDynamicVertexBuffer");
    const f = snapshot({ omens:[ring] });
    art.update(f, 2, 1);
    expect(quads("floor")).toBe(2);
    const shape = dimensions(1);
    uploads.mockClear();
    art.update(f, 3, 1);
    expect(uploads).not.toHaveBeenCalled();
    f.progress = .93;
    art.update(f, 3, 1);
    expect(uploads).toHaveBeenCalledTimes(1);
    uploads.mockClear();
    preference.matches = false;
    art.update(f, 3, 1);
    expect(uploads).toHaveBeenCalledTimes(1);
    expect(dimensions(1)).toEqual(shape);
  });

  it("六域保留各自的飞屑剪影。三个档位的末拍都有余量，图元数量不随运行时长增长", () => {
    const ink = new InkBatch(scene, 272, "test.crown");
    const shapes = new Set<number>();
    const peaks:number[] = [];
    try {
      for (const quality of [.3,.65,1]) {
        let max = 0;
        for (const biome of regions) {
          const frame = snapshot({biome, beats:3, progress:1, result:"evaded", flash:.82});
          for (const time of [2.3, 2.6, 7200]) {
            paintCrown({ ink, frame, quality, time, opacity:1, reduced:false });
            expect(ink.dropped).toBe(0);
            expect(ink.quads).toBeGreaterThan(30);
            max = Math.max(max, ink.quads);
            const batch = scene.getMeshByName("test.crown") as Mesh;
            const p = batch.getVerticesData("position")!;
            expect(p.slice(0, ink.quads*12).every(Number.isFinite)).toBe(true);
            shapes.add(batch.getVerticesData("uv")![2]);
          }
        }
        peaks.push(max);
      }
      expect(shapes.size).toBe(6);
      expect(peaks[0]).toBeLessThan(90);
      expect(peaks[1]).toBeLessThan(190);
      expect(peaks[2]).toBeLessThan(272);
      expect(peaks[0]).toBeLessThan(peaks[1]);
      expect(peaks[1]).toBeLessThan(peaks[2]);
      expect(scene.textures.length + scene.particleSystems.length).toBe(0);
      console.info("R65-C 守印冕尖峰值", peaks);
    } finally {
      ink.dispose();
    }
  });
});
