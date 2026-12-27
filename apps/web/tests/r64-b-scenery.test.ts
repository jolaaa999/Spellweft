import { NullEngine, Scene, VertexBuffer } from "@babylonjs/core";
import type { RuntimeLocation } from "@spellweft/world-runtime";
import { describe, expect, it } from "vitest";
import { surfaceFor } from "../src/game/biomeSurface";
import { crestUv } from "../src/game/biomes/escarpment";
import { vergeBlossoms } from "../src/game/forest/understory";
import type { ForestBatch, Point } from "../src/game/forestGrowth";
import type { MarkerClearance } from "../src/game/forestLantern";
import { placeForm, type Builder } from "../src/game/landmarks/realmScenery";
import { hash2 } from "../src/game/noise";
import { bankAt } from "../src/game/scenery/bank";
import { ledgeAt } from "../src/game/scenery/ledge";
import { bordersRidgeSite } from "../src/game/scenicSites";
import { createDetailMaterial, TerrainDetails } from "../src/game/terrainDetails";

const stone = ["ruins", "mine", "fungal", "ice", "abyss"];
const realms = [...stone, "forest"];

class Sample implements ForestBatch {
  readonly indices: number[] = [];
  readonly uvs: number[] = [];
  readonly points: Point[] = [];
  readonly colors: number[] = [];

  vertex(x: number, y: number, z: number, color: number, tone: number) {
    this.uvs.push(0, 0);
    this.colors.push(color, tone);
    return this.points.push([x, y, z]) - 1;
  }
}

function check(sample: Sample, limit: number) {
  const { points, colors, uvs, indices } = sample;
  expect(points.length).toBeGreaterThan(0);
  expect(points.length).toBeLessThan(limit);
  expect(uvs).toHaveLength(points.length * 2);
  expect([...points.flat(), ...colors, ...uvs].every(Number.isFinite)).toBe(true);
  expect(indices.length % 3).toBe(0);
  expect(indices.every(i => Number.isInteger(i) && i >= 0 && i < points.length)).toBe(true);
}

describe("六域墙沿与墙脚", () => {
  it("以世界格争取轮廓空间，跨过原点、16 格与 32 格边界也不相邻，每域有两种独立造型", () => {
    const all = new Set<Builder>();
    for (const biome of realms) {
      let count = 0;
      const models = new Set<Builder>();
      for (let x = -33.5; x < 34; x++) for (let z = -3.5; z < 4; z++) {
        const plan = ledgeAt(biome, x, z, 0, -1);
        if (!plan) continue;
        count++;
        models.add(plan.build);
        expect(ledgeAt(biome, x, z, 1, 0)?.build).toBe(plan.build);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          if (dx || dz) expect(ledgeAt(biome, x + dx, z + dz, -1, 0)).toBeUndefined();
        }
      }
      expect(count).toBeGreaterThan(14);
      expect(count).toBeLessThan(100);
      expect(models.size).toBe(2);
      for (const build of models) {
        all.add(build);
        for (const edition of [0, 1] as const) {
          const batch = new Sample();
          placeForm(batch, [0, 0, 0], build, .4, 1, edition);
          check(batch, 256);
          expect(Math.min(...batch.points.map(p => p[1]))).toBeLessThan(-.19);
          expect(Math.max(...batch.points.map(p => p[1]))).toBeGreaterThan(.45);
          expect(Math.max(...batch.points.map(p => p[1]))).toBeLessThan(1.17);
          expect(Math.max(...batch.points.map(([x, , z]) => Math.hypot(x, z)))).toBeLessThan(.64);
        }
      }
    }
    expect(all.size).toBe(12);
    expect(ledgeAt("unknown", .5, .5, 0, -1)).toBeUndefined();
  });

  it.each(realms)("%s 的小簇沿实际墙面展开，转角不越界，前后不高过脚踝", biome => {
    let count = 0;
    for (let x = -8.5; x < 9; x++) for (const [dx, dz] of [[1, 0], [0, -1], [-1, 1], [0, 0]]) {
      const bank = bankAt(biome, x, .5, dx, dz);
      if (!bank) continue;
      count++;
      if (dx || dz) expect((bank.x - x) * dx + (bank.z - .5) * dz).toBeGreaterThan(.2);
      const sample = new Sample();
      placeForm(sample, [bank.x, .047, bank.z], bank.build, bank.yaw, bank.scale);
      check(sample, 90);
      expect(sample.points.every(([a, b, c]) => Math.abs(a - x) <= .5 && b < .27 && Math.abs(c - .5) <= .5)).toBe(true);
    }
    expect(count).toBeGreaterThan(0);
  });

  it("林地花带和倒木旁的羽蕨有不同的层高和轮廓", () => {
    const fern = new Sample(), poppy = new Sample();
    vergeBlossoms(fern, 5, -3, 71, 9, 1, true);
    vergeBlossoms(poppy, 5, -3, 71, 0, 1, true);
    check(fern, 64);
    check(poppy, 160);
    const high = (sample: Sample) => Math.max(...sample.points.map(p => p[1]));
    expect(high(fern)).toBeLessThan(.39);
    expect(high(poppy)).toBeGreaterThan(high(fern));
    expect(fern.indices).not.toEqual(poppy.indices);
  });

  it.each(stone)("%s 顶面色层不影响原 UV、透明度和两种分辨率间的共用端点", biome => {
    const style = surfaceFor(biome)!;
    const tints = new Set<number>();
    for (let x = -18; x < 18; x++) {
      const original = [0, 0, 0, 0], uv = [...original];
      const top = [x - 1, 0, 12, x, 0, 12], colors = [1, 1, 1, .25, 1, 1, 1, .5];
      const second = [1, 1, 1, .5, 1, 1, 1, .25];
      crestUv(top, original, style);
      crestUv(top, uv, style, colors);
      crestUv([x, 0, 12, x + .25, 0, 12], [0, 0, 0, 0], style, second);
      expect(uv).toEqual(original);
      expect(colors.slice(-4)).toEqual(second.slice(0, 4));
      expect([colors[3], colors[7]]).toEqual([.25, .5]);
      tints.add(colors[4]);
    }
    expect(tints.size).toBeGreaterThan(2);
  });
});

describe("实际地形细节接线", () => {
  it("地点装饰只落在真实的孤柱，近侧比远侧矮，预留区和其他地点不长柱帽", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const material = createDetailMaterial(scene);
      function post(biome: string, kind?: RuntimeLocation["kind"], rear = true, covered = false) {
        const reserved: MarkerClearance = () => true;
        if (kind) reserved.siteAt = () => ({ kind, anchorWorld: { x: 2.5, z: rear ? -1.5 : 2.5 } }) as RuntimeLocation;
        const details = new TerrainDetails(reserved);
        details.ridgeAt(.5, .5, biome, 0, 0, (i, j) => !j && (!i || (covered && i === 1)));
        const meshes = details.build("post", material);
        if (!meshes.length) return 0;
        expect(meshes).toHaveLength(2);
        expect(meshes[0].isPickable).toBe(false);
        expect(meshes[1].getTotalVertices()).toBe(9);
        const top = meshes[0].getBoundingInfo().boundingBox.maximum.y;
        for (const mesh of meshes) mesh.dispose();
        return top;
      }
      for (const biome of stone) {
        expect(post(biome)).toBe(0);
        expect(post(biome, "boss_lair")).toBe(0);
        for (const kind of ["spawn", "extraction"] as const) {
          expect(post(biome, kind, true, true)).toBe(0);
          const front = post(biome, kind, false);
          expect(front).toBeGreaterThan(1.23);
          expect(post(biome, kind)).toBeGreaterThan(front);
        }
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("墙沿与走道相间的 32 格区块沿用原有两批和 16 位索引，道路和机关留空", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const material = createDetailMaterial(scene);
      const solid = (_i: number, j: number) => j % 2 === 0;
      for (const biome of realms) {
        const details = new TerrainDetails();
        const route = new TerrainDetails();
        const marker = new TerrainDetails(() => true);
        for (let i = -16; i < 16; i++) for (let j = -16; j < 16; j++) {
          const x = i + .5, z = j + .5;
          if (solid(i, j)) {
            details.ridgeAt(x, z, biome, i, j, solid);
          } else {
            details.clearing(x, z, biome, true, () => 0);
            const chance = hash2(x, z, 1021);
            if (chance > .14 && chance < .327) {
              route.clearing(x, z, biome, true, () => 1, 0, 1);
              marker.clearing(x, z, biome, true, () => 0, 1, 0);
            }
          }
        }
        expect(route.build("route", material)).toHaveLength(0);
        expect(marker.build("marker", material)).toHaveLength(0);
        const meshes = details.build("dense", material);
        expect(meshes).toHaveLength(2);
        for (const mesh of meshes) {
          const n = mesh.getTotalVertices();
          expect(n).toBeLessThan(65536);
          expect(mesh.getIndices()!.every(i => i >= 0 && i < n)).toBe(true);
          mesh.dispose();
        }
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("同一点从整块切成微块不漂移，切去两面相邻支撑后不会留下悬空小景", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    try {
      const material = createDetailMaterial(scene);
      let seen = 0;
      for (let x = -95.5; x < 96 && seen < 3; x++) {
        const z = 4.5;
        if (!ledgeAt("mine", x, z, 0, -1) || hash2(x, z, 991) < .2 || bordersRidgeSite("mine", x, z)) continue;
        function paint(i: number, j: number, corner: boolean) {
          const details = new TerrainDetails();
          details.ridgeAt(x, z, "mine", i, j, (a, b) => b >= j && (!corner || a >= i));
          const meshes = details.build("wall", material);
          const points = meshes.length ? [...meshes[0].getVerticesData(VertexBuffer.PositionKind)!] : [];
          for (const mesh of meshes) mesh.dispose();
          return points;
        }
        const before = paint(32, 4, false);
        expect(before.length).toBeGreaterThan(0);
        expect(paint(0, 0, false)).toEqual(before);
        expect(paint(0, 0, true)).toEqual([]);
        seen++;
      }
      expect(seen).toBeGreaterThan(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
