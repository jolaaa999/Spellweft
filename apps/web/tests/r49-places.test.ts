import { NullEngine, Scene, VertexBuffer, type AbstractMesh } from "@babylonjs/core";
import { INTERACT_RADIUS, WorldRuntime, type RuntimeLocation } from "@spellweft/world-runtime";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExplorationLedger } from "../src/game/explorationRuntime";
import { markerClearance } from "../src/game/forestLantern";
import { LocationMarkers } from "../src/game/locationMarkers";
import { TerrainDetails, createDetailMaterial } from "../src/game/terrainDetails";

const engine = new NullEngine();
const world = new WorldRuntime({ seedInput: "spellweft-20261027" });
const locations = world.locations.all();
const site = (kind: RuntimeLocation["kind"]) => world.locations.byKind(kind)[0];
const xyz = (m: AbstractMesh) => Array.from(m.getVerticesData(VertexBuffer.PositionKind)!);
const rgba = (m: AbstractMesh) => Array.from(m.getVerticesData(VertexBuffer.ColorKind)!);
let scene: Scene, markers: LocationMarkers;
let progress = world.createLocationProgress();
const relief = (l: RuntimeLocation) => scene.getMeshByName("loc.relief." + l.locationId)!;
const seal = (l: RuntimeLocation) => scene.getMeshByName("loc.seal." + l.locationId)!;
const sync = (player = site("spawn").anchorWorld, encounterId?: string, bossDefeated = false) =>
  markers.sync({ progress, player, encounterId, bossDefeated });

beforeEach(() => {
  scene = new Scene(engine);
  markers = new LocationMarkers(scene, world);
  progress = world.createLocationProgress();
  for (const l of locations) world.ensureChunk(l.chunk.chunkX, l.chunk.chunkZ);
});

afterEach(() => {
  markers.dispose();
  scene.dispose();
});

afterAll(() => engine.dispose());

describe("R49 真实地点与立体地标", () => {
  it("保留地面印章，只为已发现地点挂载立体件，七类投影互异且正中无三角面", () => {
    sync();
    expect(markers.nearest(0, 0, Infinity)).toBeNull();
    expect(scene.meshes).toHaveLength(0);
    for (const l of locations) progress.discover(l.locationId);
    const before = progress.snapshot();
    sync();
    const silhouettes = new Set<string>();
    const kinds = new Set<string>();
    for (const l of locations) {
      const m = relief(l);
      expect(m, l.locationId).toBeTruthy();
      expect(m.isPickable).toBe(false);
      expect(m.checkCollisions).toBe(false);
      expect(m.position.x).toBe(l.anchorWorld.x);
      expect(m.position.z).toBe(l.anchorWorld.z);
      expect(seal(l).position.y).toBeCloseTo(.06);
      const p = xyz(m), indices = m.getIndices()!;
      expect(p.every(Number.isFinite) && rgba(m).every(Number.isFinite)).toBe(true);
      expect(rgba(m).length).toBe(p.length / 3 * 4);
      expect(indices.length).toBeLessThan(3000);
      expect(indices.every(i => Number.isInteger(i) && i >= 0 && i * 3 < p.length)).toBe(true);
      const columns = new Map<number, number>();
      let gap = Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        const a = p[indices[i] * 3], b = p[indices[i + 1] * 3], c = p[indices[i + 2] * 3];
        gap = Math.min(gap, Math.max(Math.min(a, b, c), -Math.max(a, b, c)));
      }
      expect(gap, l.locationId).toBeGreaterThan(.92);
      for (let i = 0; i < p.length; i += 3) {
        const column = Math.round(p[i] * 8);
        const y = Math.round((p[i + 1] * .6 + p[i + 2] * .8) * 8);
        columns.set(column, Math.max(y, columns.get(column) ?? -100));
      }
      if (!kinds.has(l.kind)) {
        const left = Math.min(...columns.keys()), base = Math.min(...columns.values());
        silhouettes.add(JSON.stringify([...columns].sort(([a], [b]) => a - b).map(([x, y]) => [x - left, y - base])));
      }
      kinds.add(l.kind);
    }
    expect(silhouettes.size).toBe(7);
    expect(scene.meshes).toHaveLength(2 * locations.length);
    expect(new Set(locations.map(l => relief(l).material)).size).toBe(1);
    expect(progress.snapshot()).toEqual(before);
  });

  it("同屏罗盘不盖两枚横向宝石，绣旗立起，月弧和巢穴不藏在相邻高墙背后", () => {
    for (const l of locations) progress.discover(l.locationId);
    sync();
    const dial = xyz(relief(site("spawn")));
    for (let i = 0; i < dial.length; i += 3) {
      expect(Math.hypot(Math.abs(dial[i]) - 2.56, dial[i + 2])).toBeGreaterThan(.29);
    }
    expect(relief(site("extraction")).getBoundingInfo().boundingBox.maximum.y).toBeGreaterThan(1.5);
    for (const kind of ["arcane_ruin", "elite_nest"] as const) {
      const inWall = world.locations.byKind(kind).filter(l =>
        [-2, 2].some(dx => world.terrain.solidityAt(l.anchorWorld.x + dx, l.anchorWorld.z) === "solid"));
      expect(inWall.length).toBeGreaterThan(0);
      for (const l of inWall) expect(relief(l).getBoundingInfo().boundingBox.minimum.y).toBeGreaterThan(.4);
    }
  });

  it("地面装饰的低位外缘不侵入相邻实心格，双角与卵壳都留在可见侧", () => {
    for (const l of locations) progress.discover(l.locationId);
    sync();
    const clipping = new Set<string>();
    for (const l of locations) {
      const mesh = relief(l);
      // 岩顶的嵌入式底座有意压入自身支撑面，单独由挖掘用例校验。
      if (mesh.getBoundingInfo().boundingBox.minimum.y > .2) continue;
      const p = xyz(mesh);
      for (let i = 0; i < p.length; i += 3) {
        const status = world.terrain.solidityAt(l.anchorWorld.x + p[i], l.anchorWorld.z + p[i + 2]);
        if (p[i + 1] < .95 && status !== "empty") clipping.add(l.locationId);
      }
    }
    expect([...clipping]).toEqual([]);
  });

  it("投影随立体件并入原石印，用同页同象限的纹素且落在石印上方，网格更新不累积", () => {
    const l = site("hidden_vault");
    progress.discover(l.locationId);
    sync();
    const m = seal(l);
    const uv = Array.from(m.getVerticesData(VertexBuffer.UVKind)!);
    const colors = rgba(m), p = xyz(m), index = m.getIndices()!;
    expect(uv.length).toBeGreaterThan(8);
    expect(uv.length).toBe(m.getTotalVertices() * 2);
    expect(colors.length).toBe(m.getTotalVertices() * 4);
    expect(index.every(i => i >= 0 && i < m.getTotalVertices())).toBe(true);
    expect(m.hasVertexAlpha).toBe(true);
    expect(colors[19]).toBeGreaterThan(.65);
    for (let n = 4; n < m.getTotalVertices(); n++) {
      expect(uv[n * 2]).toBeGreaterThan(uv[0]);
      expect(uv[n * 2]).toBeLessThan(uv[2]);
      expect(uv[n * 2 + 1]).toBeGreaterThan(uv[5]);
      expect(uv[n * 2 + 1]).toBeLessThan(uv[1]);
      expect(p[n * 3 + 1] + m.position.y).toBeGreaterThan(.06);
      expect(p[n * 3 + 1] + m.position.y).toBeLessThan(.064);
    }
    progress.markCleared(l.locationId);
    sync();
    expect(seal(l)).toBe(m);
    expect(xyz(m)).toEqual(p);
  });

  it("旅者营地和相邻信标的孤柱实际顶形不同，非森林群系同样让出法阵", () => {
    const start = site("spawn"), beacon = site("extraction");
    const { chunkX, chunkZ } = start.chunk;
    const reserved = markerClearance(world, "forest", chunkX * 32, chunkZ * 32, 32)!;
    const { x, z } = start.anchorWorld;
    const p = { x: x - 2, z: z + 2 }, q = { x: beacon.anchorWorld.x - 2, z: beacon.anchorWorld.z + 1 };
    expect(reserved.siteAt!(p.x, p.z)).toBe(start);
    expect(reserved.siteAt!(q.x, q.z)).toBe(beacon);
    expect(reserved(x + 4, z + 1)).toBe(true);
    expect(reserved.siteAt!(x + 4.25, z + 1)).toBeUndefined();
    const top = (a: number, b: number) => {
      const details = new TerrainDetails(reserved);
      details.ridgeAt(a, b, "forest", 0, 0, () => false);
      const mesh = details.build("pillar", createDetailMaterial(scene))[0];
      // 林冠材质中白色区域的 u < .11 才会让出前景。只数顶点无法验证遮挡。
      const uv = Array.from(mesh.getVerticesData(VertexBuffer.UVKind)!);
      expect(uv.every((v, i) => i % 2 || v < .11)).toBe(true);
      return mesh.getTotalVertices();
    };
    expect(top(p.x, p.z)).not.toBe(top(q.x, q.z));
    for (const biome of ["forest", "ice", "mine", "abyss", "fungal", "ruins", "frontier"]) {
      const clear = markerClearance(world, biome, chunkX * 32, chunkZ * 32, 32);
      expect(clear?.(x, z), biome).toBe(true);
      expect(clear?.(x, z - 9), biome).toBe(false);
    }
  });

  it("矿岩挖去一个微单元，原矿簇随支撑销毁，隔壁格受损不重建", () => {
    const terrain = new WorldRuntime({ seedInput: "spellweft-20261027" });
    const l = terrain.locations.byKind("ore_vein")[0];
    const { x, z } = l.anchor;
    terrain.ensureChunk(l.chunk.chunkX, l.chunk.chunkZ);
    markers.setWorld(terrain);
    progress = terrain.createLocationProgress();
    progress.discover(l.locationId);
    sync();
    const m = relief(l);
    const minY = (mesh: AbstractMesh) => mesh.getBoundingInfo().boundingBox.minimum.y;
    expect(minY(m)).toBeGreaterThan(.45);
    expect(seal(l).getTotalVertices()).toBe(4);
    expect(terrain.grid.damageMicroCell(x + .125, z + .125, 999).removed).toBe(true);
    sync();
    expect(relief(l)).toBe(m);
    expect(terrain.grid.damageMicroCell(x - 2 + .125, z + .125, 999).removed).toBe(true);
    expect(terrain.grid.getCellAtCell(x - 2, z).solid).toBe(true);
    sync();
    expect(m.isDisposed()).toBe(true);
    expect(minY(relief(l))).toBeCloseTo(.064);
    expect(seal(l).getTotalVertices()).toBeGreaterThan(4);
    expect(progress.isCleared(l.locationId)).toBe(false);
  });

  it("按交互半径点亮，矿石采空、遗迹解析后移除晶体，逐出再驻留不复亮", () => {
    const ledger = new ExplorationLedger(world.world, progress, world.locations, { toTile: (x, z) => ({ x, z }) });
    for (const l of [site("ore_vein"), site("arcane_ruin")]) {
      const { x, z } = l.anchorWorld;
      progress.discover(l.locationId);
      sync({ x: x + INTERACT_RADIUS + .01, z });
      const before = relief(l), distanceAlpha = seal(l).visibility;
      sync({ x: x + INTERACT_RADIUS - .01, z });
      expect(seal(l).visibility).toBeGreaterThan(distanceAlpha);
      expect(relief(l)).toBe(before);
      const oldCount = before.getTotalIndices();
      expect(ledger.interact(x, z).ok).toBe(true);
      sync({ x, z });
      expect(before.isDisposed()).toBe(true);
      const spent = relief(l), after = xyz(spent);
      expect(spent.getTotalIndices()).toBeLessThan(oldCount);
      expect(seal(l).visibility).toBeLessThan(distanceAlpha);
      const { chunkX, chunkZ } = l.chunk;
      expect(world.evictRegenerableChunk(chunkX, chunkZ)).toBe(true);
      expect(markers.releaseChunk(chunkX, chunkZ)).toBeGreaterThan(0);
      sync();
      expect(spent.isDisposed()).toBe(true);
      expect(seal(l)).toBeNull();
      expect(markers.residentViolations()).toEqual([]);
      world.ensureChunk(chunkX, chunkZ);
      sync();
      expect(xyz(relief(l))).toEqual(after);
    }
  });

  it("惊动守卫、结算、开箱、Boss 败退分别改变物件，额外法杖领取不等于清剿", () => {
    const nest = site("elite_nest"), vault = site("hidden_vault"), boss = site("boss_lair");
    for (const l of [nest, vault, boss]) progress.discover(l.locationId);
    sync();
    const lid = xyz(relief(vault)), ember = rgba(relief(nest)), crown = xyz(relief(boss));
    progress.claimReward(nest.locationId, "loot.wand");
    sync();
    expect(rgba(relief(nest))).toEqual(ember);
    progress.claimReward(nest.locationId, "nest.wake");
    sync(vault.anchorWorld, vault.locationId);
    expect(rgba(relief(nest))).not.toEqual(ember);
    expect(xyz(relief(vault))).toEqual(lid);
    const warmed = rgba(relief(nest)), locked = rgba(relief(vault));
    progress.markCleared(nest.locationId);
    progress.markCleared(vault.locationId);
    sync(vault.anchorWorld, undefined, true);
    expect(rgba(relief(nest))).not.toEqual(warmed);
    expect(xyz(relief(vault))).not.toEqual(lid);
    expect(rgba(relief(vault))).not.toEqual(locked);
    expect(xyz(relief(boss))).not.toEqual(crown);
  });

  it("角色从立体件后方经过时透明，移开恢复，重同步、换局与释放不累积", () => {
    const start = site("spawn");
    progress.discover(start.locationId);
    sync();
    const m = relief(start), p = xyz(m);
    expect(m.visibility).toBe(1);
    sync({ x: start.anchorWorld.x + p[0], z: start.anchorWorld.z + p[2] + .1 });
    expect(m.visibility).toBeLessThan(.5);
    sync();
    expect(relief(start)).toBe(m);
    expect(m.visibility).toBe(1);
    expect(scene.meshes).toHaveLength(2);
    const material = m.material;
    markers.setWorld(world);
    expect(scene.meshes).toHaveLength(0);
    expect(scene.materials).not.toContain(material);
    expect(scene.textures.filter(t => t.name.includes("forest-"))).toHaveLength(0);
    sync();
    expect(scene.meshes).toHaveLength(2);
  });
});
