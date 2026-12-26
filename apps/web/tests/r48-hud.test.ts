import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { bearingTo } from "@spellweft/world-runtime";
import { createHudState, hud, type HudMapPoi, type HudRegionCell } from "../src/ui/hud";
import { Matrix, NullEngine, Scene, Vector3, Viewport } from "@babylonjs/core";
import { CameraRig } from "../src/game/cameraRig";
import Hud from "../src/ui/Hud.vue";
import { placeMarkers } from "../src/ui/battleHud/placeMarkers";
import ResultOverlay from "../src/ui/ResultOverlay.vue";

vi.mock("../src/hub/state/hubStore", () => ({ hub: { lastSettlement: null, session: { finalized: true }, closing: false, closeError: "" } }));

const render = () => renderToString(createSSRApp(Hud));
const area = (gx: number, gz: number): HudRegionCell => ({
  gx, gz, biome: "forest", label: "低语森林", visited: true, current: gx === 1, discovered: 1, cleared: 0,
});
const point = (gx: number, gz: number, id: string): HudMapPoi => ({
  id, gx, gz, fx: 0.25, fz: 0.75, kind: "ore_vein", label: "星矿", regionId: "forest",
  done: false, known: true, distance: 12,
});

beforeEach(() => {
  Object.assign(hud, createHudState(), { phase: "playing" });
});

describe("大小地图共用屏幕坐标", () => {
  it("两种实际相机均将正 z 投到屏幕上方、正 x 投到右侧", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const rig = new CameraRig(scene);
      const viewport = new Viewport(0, 0, 1280, 720);
      for (let mode = 0; mode < 2; ++mode) {
        rig.update({ x: 0, y: 0, z: 0 });
        const camera = scene.activeCamera!;
        const transform = camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true));
        const project = (x: number, z: number) =>
          Vector3.Project(new Vector3(x, 0, z), Matrix.Identity(), transform, viewport);
        expect(project(0, 1).y).toBeLessThan(project(0, 0).y);
        expect(project(1, 0).x).toBeGreaterThan(project(0, 0).x);
        rig.toggle();
      }
    } finally {
      engine.dispose();
    }
  });

  it("出生区与稀疏区域按真实列、行布格，两张地图都保留空隙", async () => {
    hud.regionMapWidth = 3;
    hud.regionMap = [area(1, 1), area(0, 0), area(2, 2)];
    hud.map.open = true;
    const html = await render();
    for (const [column, row] of [[2, 2], [1, 3], [3, 1]]) {
      const tags = [...html.matchAll(/<div\b[^>]*\bclass="(?:region-cell|map-cell)[^>]+>/g)]
        .map(([tag]) => tag)
        .filter(tag => tag.includes("grid-column:" + column + ";") && tag.includes("grid-row:" + row + ";"));
      expect(tags).toHaveLength(2);
      // 格子必须自己建立包含块，否则 POI 的百分比会相对整张图定位。
      expect(tags.every(tag => tag.includes("position:relative;"))).toBe(true);
    }
  });

  it("正 z 在屏幕上方，已知点可键盘追踪，未探明点不暴露类型或名称", async () => {
    hud.regionMapWidth = 3;
    hud.regionMap = [area(1, 1)];
    hud.map.open = true;
    hud.map.pois = [point(1, 1, "one"), { ...point(1, 1, "two"), fx: 0.5, fz: 0.25, known: false, label: "未公开的宝物", kind: "hidden_vault" }];
    const html = await render();
    const tags = [...html.matchAll(/<(?:span|button)\b[^>]*>/g)]
      .map(([tag]) => tag).filter(tag => /\bclass="[^"]*\b(?:poi-dot|map-poi)\b/.test(tag));
    expect(tags.filter(t => t.includes("left:25%;") && t.includes("top:25%;")), tags.join("\n")).toHaveLength(2);
    expect(tags).toHaveLength(2);
    expect(html).toContain("未探明 1 · 下");
    expect(html).not.toContain("top:75%;");
    expect(tags.some(t => t.startsWith("<button") && t.includes('aria-label="追踪星矿"'))).toBe(true);
    expect(tags.every(t => !t.includes("poi-vault"))).toBe(true);
    expect(html).not.toContain("未公开的宝物");
  });

  it.each([
    [0, 6, 0], [5, 5, 45], [6, 0, 90], [5, -5, 135],
    [0, -6, 180], [-5, -5, 225], [-6, 0, 270], [-5, 5, 315],
  ])("世界偏移 (%d, %d) 追踪箭头的屏幕角度为 %d 度", async (x, z, expected) => {
    hud.tracked = {
      id: "obj.one", kind: "gather", title: "采集", state: "open", main: false,
      regionLabel: "雾林", ...bearingTo(0, 0, x, z),
    };
    const html = await render();
    expect(html).toContain("rotate(" + expected + "deg)");
    expect(html).toContain('aria-keyshortcuts="T"');
  });
});

describe("相邻地点避让", () => {
  it.each([true, false])("同位置落在不同命中区且保持锚点，缩略图=%s", mini => {
    for (const side of [9, 14, 23, 41, 79, 135, 224]) {
      for (const n of [2, 3, 4, 7, 9]) {
        const points = Array.from({ length: n }, (_, id) => ({ id: String(id), fx: .94, fz: .06 }));
        const placed = placeMarkers(points, side, mini, true);
        const reordered = placeMarkers([...points].reverse(), side, mini, true);
        expect(placed).toEqual(reordered);
        expect(placed.size).toBe(n);
        for (const [id, p] of placed) {
          expect(p.anchorX).toBeCloseTo(side * .94);
          expect(p.anchorY).toBeCloseTo(side * .94);
          expect(p.diameter).toBeGreaterThan(0);
          const radius = p.diameter / 2;
          expect(Math.min(p.x, p.y, side - p.x, side - p.y)).toBeGreaterThanOrEqual(radius);
          for (const [other, q] of placed) {
            if (id === other) continue;
            expect(Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y))).toBeGreaterThanOrEqual(radius + q.diameter / 2);
          }
        }
      }
    }
  });

  it("出生与撤离点仅差半个图标时，两枚地图按钮可独立追踪，大小地图各有引线", async () => {
    hud.regionMapWidth = 3;
    hud.regionMap = [area(1, 1)];
    hud.map.open = true;
    hud.map.pois = [
      { ...point(1, 1, "camp"), label: "营地", kind: "spawn", fx: .57, fz: .57 },
      { ...point(1, 1, "exit"), label: "撤离", kind: "extraction", fx: .625, fz: .57 },
    ];
    const html = await render();
    expect(html).toContain('aria-label="追踪营地"');
    expect(html).toContain('aria-label="追踪撤离"');
    expect(html.match(/class="leaders"/g)).toHaveLength(2);
    expect(html.match(/<line x1=/g)).toHaveLength(4);
    expect(html.match(/--dx:-[0-9.]+px/g)).toHaveLength(2);
  });

  it("从未到过的区域不泄露标签、群系、线索或地点", async () => {
    hud.regionMapWidth = 3;
    hud.regionMap = [{ ...area(1, 1), visited: false, current: false, label: "隐藏区域" }];
    hud.map.open = true;
    hud.map.pois = [point(1, 1, "ignored"), { ...point(1, 1, "unseen"), known: false }];
    const html = await render();
    expect(html).not.toContain("隐藏区域");
    expect(html).not.toContain("星矿");
    expect(html).not.toContain("未探明 1 ·");
    expect(html).not.toContain("--biome:");
  });
});

describe("追踪和地图层级", () => {
  it("出生区没有任务条目，已追踪时仍有距离和取消入口", async () => {
    hud.map.trackedId = "obj.spawn";
    hud.map.pois = [{ ...point(1, 1, "spawn"), kind: "spawn", label: "出生区" }];
    const html = await render();
    expect(html).toContain("出生区");
    expect(html).toContain('aria-keyshortcuts="T"');
    expect(html).not.toContain("objective-arrow");
  });

  it.each(["gameover", "victory"] as const)("%s 同层显示结算，地图不得拦截结算交互", async phase => {
    hud.phase = phase;
    hud.map.open = true;
    hud.stats = { kills: 1, level: 1, survivedSeconds: 42, finalWand: [] };
    const html = await renderToString(createSSRApp({
      render: () => h("div", { class: "game-frame" }, [h(Hud), h(ResultOverlay)]),
    }));
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("返回遗迹大厅");
    expect(html).not.toMatch(/<button[^>]*\bdisabled\b[^>]*>返回遗迹大厅/);
    expect(html).not.toContain('class="map-overlay"');
  });
});

describe("战斗读数与提示", () => {
  it("剩余一帧仍为冷却，未解锁技能不会套用就绪样式", async () => {
    hud.skillE = { slot: "E", name: "烈焰冲击", ready: false, unlocked: true, cooldown: 5, readyIn: 1 / 60 };
    hud.skillQ = { slot: "Q", name: "熔核爆发", ready: true, unlocked: false, cooldown: 0, readyIn: 0 };
    const html = await render();
    expect(html).toContain("0.1s");
    expect(html).not.toContain("0.0s");
    expect(html).toContain("未解锁");
    expect(html).not.toContain("skill ready");
    expect(html.match(/class="skill-sweep"/g)).toHaveLength(1);
  });

  it("真实生命、法力、经验和守卫进度在无图环境下可读", async () => {
    Object.assign(hud, {
      hp: 1, maxHp: 200, mana: 0, manaMax: 100, level: 4, xp: 16, xpToNext: 32,
      boss: { name: "门卫", hp: 75, maxHp: 100, phase: 2 },
      elapsedSeconds: 425, saveStatus: "自动保存失败 · Tick 400", perfVisible: false,
    });
    const html = await render();
    expect(html).toContain("7:05");
    expect(html).toContain("自动保存失败");
    expect(html).not.toContain("Tick 400");
    expect(html).not.toContain("暂无追踪目标");
    expect(html).not.toContain("暂无地图数据");
    expect(html.match(/role="progressbar"/g)).toHaveLength(4);
    for (const pct of [0.5, 0, 50, 75]) expect(html).toContain("width:" + pct + "%;");
  });

  it.each([8, 9, 10])("%d 槽长杖向布局同时提供总数和双排宽度", async count => {
    hud.slots = Array.from({ length: count }, (_, index) => ({
      index, spellId: "spell.spark", name: "雷弧", kind: "projectile", manaCost: 7,
    }));
    const html = await render();
    expect(html.match(/role="listitem"/g)).toHaveLength(count);
    expect(html).toContain("--capacity:" + count + ";");
    expect(html).toContain("--balanced:" + Math.ceil(count / 2) + ";");
    const attrs = html.match(/<div\b[^>]*role="list"[^>]*>/)?.[0] ?? "";
    const classes = attrs.match(/class="([^"]+)"/)?.[1].split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["slots", "dense"]));
  });

  it("法杖槽序、空槽、常驻和洗牌全部来自本局状态", async () => {
    hud.wandTags = ["洗牌", "Always Cast ×1"];
    hud.wandName = "缚星杖";
    hud.alwaysCast = [{ kind: "projectile", spellId: "spell.icicle", name: "冰锥", manaCost: 10 }];
    hud.slots = [
      { index: 0, spellId: "spell.spark", name: "雷弧", kind: "projectile", manaCost: 7 },
      { index: 1, spellId: null, name: "", kind: "empty", manaCost: 0 },
    ];
    const html = await render();
    for (const text of ["缚星杖", "洗牌", "雷弧", "冰锥", "常驻", "slot-icon-empty"]) expect(html).toContain(text);
  });
});
