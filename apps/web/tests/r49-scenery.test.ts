import { NullEngine, Scene, Vector3, type Sprite } from "@babylonjs/core";
import { describe, expect, it } from "vitest";
import { sceneryAt, SCENERY_CROPS, sceneryAtlas } from "../src/game/biomeArt";
import { propThemeFor, type SceneryPage } from "../src/game/propBiomes";
import { PropScatter } from "../src/game/propScatter";
import { CameraRig } from "../src/game/cameraRig";
import type { ForestMaterials } from "../src/game/forestMaterials";
import type { WorldRuntime } from "@spellweft/world-runtime";

const regions = ["ruins", "mine", "fungal", "ice", "abyss", "frontier"];
const pages: SceneryPage[] = ["botanical", "observatory", "solstice"];
const skin = {
  propsUrl: "props.png", propsCell: 132, propsBottomMargin: 4, propById: () => ({ cell: 0, contentH: 115 }),
} as unknown as ForestMaterials;

function mockWorld(biome: string, stone: boolean, refined = () => false): WorldRuntime {
  return {
    world: { regions: [{ biomeId: biome, chunkBounds: { minChunkX: -100, maxChunkX: 100, minChunkZ: -100, maxChunkZ: 100 } }] },
    grid: {
      getChunk: () => ({ size: 32, getMaterial: () => Number(stone) }),
      getCellAtCell: () => ({ material: Number(stone) }),
      isMicroRefinedAtCell: refined,
    },
    cellToWorldX: (x: number) => x + 0.5, cellToWorldZ: (z: number) => z + 0.5,
    chunkOf: (x: number, z: number) => ({ chunkX: Math.floor(x / 32), chunkZ: Math.floor(z / 32) }),
  } as unknown as WorldRuntime;
}

describe("六域景物", () => {
  it("三页的 48 幅插图均可达，裁切有效且互不相交", () => {
    const ids = new Set<string>();
    for (const name of regions) {
      const s = propThemeFor(name).scenery!;
      for (const p of [...s.crowns, ...s.verge]) {
        expect(p.id.startsWith(name + ".")).toBe(true);
        expect(p.height).toBeGreaterThan(0);
        expect(p.height).toBeLessThanOrEqual(1.85);
        ids.add(s.page + p.cell);
      }
      expect(s.verge.every(p => p.height < 0.8)).toBe(true);
    }
    const grove = propThemeFor("forest").scenery!;
    for (const plant of grove.verge) {
      expect(plant.id.startsWith("grove.")).toBe(true);
      expect(plant.height).toBeGreaterThan(0);
      expect(plant.height).toBeLessThanOrEqual(1.25);
      ids.add(grove.page + plant.cell);
    }
    expect(ids.size).toBe(48);
    for (const page of pages) {
      const crops = SCENERY_CROPS[page];
      expect(crops).toHaveLength(16);
      const frames = JSON.parse(sceneryAtlas(page)).frames;
      for (const [i,[x,y,w,h]] of crops.entries()) {
        expect(ids.has(page+i)).toBe(true);
        expect(frames["site" + i].frame).toEqual({x, y, w, h});
        expect(x > 0 && y > 0 && x+w < 1254 && y+h < 1254).toBe(true);
        for (const [u,v,a,b] of crops.slice(i+1)) {
          expect(x+w <= u || u+a <= x || y+h <= v || v+b <= y).toBe(true);
        }
      }
    }
    // R51 林下使用独立页面，不混入遗迹或冰域的岩顶大件。
    expect(propThemeFor("forest").scenery).toMatchObject({ page: "botanical", crowns: [] });
  });

  it.each(regions)("%s 的大件只落在完整岩台，不挤在一起，释放后不留悬空物", biome => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const rig = new CameraRig(scene);
    rig.update({ x: 16, y: 1, z: 16 });
    let refined = false;
    const props = new PropScatter(scene, mockWorld(biome, true, () => refined), null, skin);
    try {
      props.setFocus(16, 16);
      props.syncChunk(0, 0);
      const palette = propThemeFor(biome).scenery!;
      const manager = scene.spriteManagers!.find(m => m.name === "sm.props." + palette.page)!;
      expect(manager).toBeDefined();
      expect(manager.texture.hasAlpha && !manager.texture.getAlphaFromRGB).toBe(true);
      expect(manager.sprites.length).toBeGreaterThan(12);
      expect(manager.sprites.length).toBeLessThanOrEqual(52);
      const coords = manager.sprites.map(s => {
        const [,,w,h] = SCENERY_CROPS[palette.page][s.cellIndex];
        expect(s.cellRef).toBe("site" + s.cellIndex);
        expect(s.width / s.height).toBeCloseTo(w / h, 4);
        expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(1.85001);
        return s.position.clone();
      });
      for (let i = 0; i < coords.length; i++) for (const other of coords.slice(i + 1)) {
        expect(Vector3.Distance(coords[i], other)).toBeGreaterThan(1.3);
      }
      const footprint = (p: Sprite) => {
        const m = scene.activeCamera!.getViewMatrix().m;
        const h = SCENERY_CROPS[palette.page][p.cellIndex][3];
        const lift = p.height * (0.5 - 4 / h);
        return p.position.subtract(new Vector3(0, m[5] * lift, m[9] * lift));
      };
      scene.onBeforeRenderObservable.notifyObservers(scene);
      const feet = manager.sprites.map(footprint);
      rig.toggle();
      rig.update({ x: 16, y: 1, z: 16 });
      scene.onBeforeRenderObservable.notifyObservers(scene);
      manager.sprites.forEach((s,i) => expect(Vector3.Distance(footprint(s),feet[i])).toBeLessThan(1e-5));
      refined = true;
      props.syncChunk(0, 0);
      expect(manager.sprites).toHaveLength(0);
      props.dispose();
      expect(scene.spriteManagers!).toHaveLength(0);
    } finally { props.dispose(); engine.dispose(); }
  });

  it("各区地面比岩顶稀疏，站点间距跨块保持，不靠访问顺序挑选", () => {
    const palette = propThemeFor("ruins").scenery!;
    const points = new Set<string>();
    let trail = 0;
    for (let i = -50; i < 50; i++) for (let j = -50; j < 50; j++) {
      if (sceneryAt(palette, i, j, "trail")) trail++;
      const p = sceneryAt(palette, i, j, "crown");
      if (!p) continue;
      for (let x=i-1; x<=i; x++) for (let z=j-1; z<=j+1; z++) expect(points.has(x+","+z)).toBe(false);
      points.add(i+","+j);
      expect(sceneryAt(palette, i, j, "crown")).toBe(p);
    }
    expect(points.size).toBeGreaterThan(400);
    expect(trail).toBeLessThan(points.size / 2);
  });

  it("预取四十个远块后，当前块与返回点仍保持原景物和预算", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const props = new PropScatter(scene, mockWorld("ruins", false), null, skin);
    const read = () => scene.spriteManagers!.flatMap(m => m.sprites.map(s =>
      [s.cellIndex, s.position.x, s.position.z, s.width]));
    try {
      props.setFocus(1,1);
      props.syncChunk(0,0);
      const home = read();
      expect(home.length).toBeGreaterThan(4);
      for (let i=6; i<46; i++) props.syncChunk(i,0);
      expect(read()).toEqual(home);
      props.setFocus(45*32+1,1);
      expect(read().some(([,x])=>x>45*32)).toBe(true);
      expect(read().every(([,x])=>x>42*32)).toBe(true);
      props.setFocus(1,1);
      expect(read()).toEqual(home);
      props.releaseChunk(0,0);
      props.setFocus(32*10,1);
      props.setFocus(1,1);
      expect(props.count).toBe(0);
      props.reset();
      expect(props.debugStats().plannedChunks).toBe(0);
    } finally { props.dispose(); engine.dispose(); }
  });

  it("独立场景图集不依赖两套备用资源，预取未绘制块不记为可见", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const props = new PropScatter(scene, mockWorld("ruins", false), null, null);
    try {
      props.setFocus(0, 0);
      props.syncChunk(9, 0);
      expect(props.count).toBe(0);
      expect(props.debugStats().sprites).toEqual({});
      props.setFocus(9 * 32, 0);
      expect(props.count).toBeGreaterThan(4);
      const first = props.debugStats().sprites;
      expect(Object.keys(first as object).length).toBeGreaterThan(0);
      props.setFocus(0, 0);
      props.setFocus(9 * 32, 0);
      expect(props.debugStats().sprites).toEqual(first);
    } finally { props.dispose(); engine.dispose(); }
  });
});
