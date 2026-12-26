import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { WardView } from "../src/game/expedition/wards/view";
import type { GuardCue, GuardKind, WardFrame } from "../src/game/expedition/wards/types";
import { InkBatch, Shape } from "../src/vfx/weave/InkBatch";

const biomes = {
  roots: "forest", carapace: "mine", spores: "fungal", ice: "ice", bell: "ruins", tide: "abyss",
} as const;

function guard(kind: GuardKind, patch: Partial<GuardCue> = {}): GuardCue {
  return {
    enemyId: 1, biome: biomes[kind], kind, phase: "active", name: "", hint: "",
    shield: 20, maxShield: 30, remaining: .9, duration: 1.5, healed: 0, boosted: false,
    boss: false, center: { x: 0, z: 0 }, radius: .8,
    anchor: kind === "carapace" || kind === "ice" ? null : { x: 7, z: 0 },
    anchorRadius: kind === "tide" ? 3.6 : 1.5, yaw: Math.PI / 2, halfAngle: 1, interference: 0,
    ...patch,
  };
}

const frame = (...cues: GuardCue[]): WardFrame => ({ time: 2.4, player: { x: 4, z: -2 }, cues });

let engine: NullEngine;
function setup() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("lens", new Vector3(0, 24, -14), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  return { scene, view: new WardView(scene) };
}
afterEach(() => {
  vi.restoreAllMocks();
  engine.dispose();
});

describe("远征防御反馈", () => {
  it("空场不分配，暂停不上传，重置复用网格并独立销毁", () => {
    const { scene, view } = setup();
    view.update(frame(), 1 / 60, 1);
    expect(scene.meshes).toHaveLength(0);
    const sibling = new InkBatch(scene, 8, "another.effect");
    const upload = vi.spyOn(engine, "updateDynamicVertexBuffer");
    const input = frame(guard("roots"));
    view.update(input, 0, 1);
    const mesh = scene.getMeshByName("scenery.wards")!;
    const material = mesh.material!;
    expect(mesh.isVisible).toBe(true);
    expect(mesh.isPickable).toBe(false);
    expect(upload).toHaveBeenCalled();
    upload.mockClear();
    view.update(input, 0, 1);
    expect(upload).not.toHaveBeenCalled();
    view.update(frame(), 1 / 60, 1);
    expect(mesh.isVisible).toBe(false);
    expect(mesh.subMeshes[0].indexCount).toBe(0);
    view.update(input, 1 / 60, .3);
    expect(scene.getMeshByName("scenery.wards")).toBe(mesh);
    view.reset();
    expect(mesh.isVisible).toBe(false);
    view.dispose();
    view.dispose();
    view.update(input, 1 / 60, 1);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.materials).not.toContain(material);
    sibling.begin();
    sibling.stamp(Shape.Star, 1, 1, 1, .1, .1, 0, 0xffffff, 1);
    sibling.flush();
    expect(scene.meshes[0].isVisible).toBe(true);
    sibling.dispose();
  });

  it.each(["roots", "spores", "bell", "tide"] as const)("%s 在前摇就显示真实边界和进退方向", kind => {
    const { view } = setup();
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    const lines = vi.spyOn(InkBatch.prototype, "line");
    const cue = guard(kind, { phase: "windup", remaining: 1.5 });
    const at = cue.anchor!;
    const r = cue.anchorRadius;
    view.update(frame(cue), 1 / 60, .3);
    const rim = stamps.mock.calls.find(args => args[0] === Shape.Circle);
    expect(rim).toBeDefined();
    expect([rim![1], rim![3], rim![4], rim![5], rim![9]]).toEqual([at.x, at.z, r, r, true]);
    // 正北箭头的尖端位于同一条子午线上，不借助颜色判断走位。
    const arrow = lines.mock.calls.find(([x, , z, bx, , bz]) =>
      Math.abs(x - at.x) > .05 && bx === at.x && z > at.z + r * .42 && bz > at.z + r * .42);
    expect(arrow).toBeDefined();
    expect(arrow![5] > arrow![2]).toBe(kind === "tide");
    expect(arrow![5] - at.z).toBeLessThan(r);
    view.dispose();
  });

  it("干扰只延长内侧刻度，不缩放判定边界；首领与锚点重合时顶点保持有限", () => {
    const { view } = setup();
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    const lines = vi.spyOn(InkBatch.prototype, "line");
    const draw = (interference: number) => {
      stamps.mockClear();
      lines.mockClear();
      const cue = guard("roots", { interference, anchor: { x: 0, z: 0 } });
      view.update(frame(cue), 1 / 60, 1);
      const rim = stamps.mock.calls.find(args => args[0] === Shape.Circle)!;
      expect(rim[4]).toBe(cue.anchorRadius);
      expect(lines.mock.calls.every(line => line.every(Number.isFinite))).toBe(true);
      return lines.mock.calls.length;
    };
    const empty = draw(0);
    const half = draw(.5);
    const full = draw(1);
    expect(half).toBeGreaterThan(empty);
    expect(full).toBeGreaterThan(half);
    view.dispose();
  });

  it("首领继承的护盾仍会按环境强化出现额外纹路", () => {
    const { scene, view } = setup();
    const budget = (boosted: boolean) => {
      view.update(frame(guard("ice", { boss: true, boosted })), 1 / 60, 1);
      return scene.meshes[0].subMeshes[0].indexCount;
    };
    const base = budget(false);
    expect(budget(true)).toBeGreaterThan(base);
    expect(budget(false)).toBe(base);
    view.dispose();
  });

  it("甲壳分别沿真实朝向的两个端点收边，后方不封口", () => {
    const { view } = setup();
    const lines = vi.spyOn(InkBatch.prototype, "line");
    const cue = guard("carapace");
    view.update(frame(cue), 1 / 60, 1);
    const angles = lines.mock.calls.flatMap(([x, , z, bx, , bz]) => [Math.atan2(z, x), Math.atan2(bz, bx)]);
    expect(Math.min(...angles)).toBeCloseTo(-cue.halfAngle);
    expect(Math.max(...angles)).toBeCloseTo(cue.halfAngle);
    view.dispose();
  });

  it("六类护体纹样不同，群体场景和低画质保持一张网格", () => {
    const { scene, view } = setup();
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    const signatures = new Set<string>();
    for (const kind of Object.keys(biomes) as GuardKind[]) {
      stamps.mockClear();
      const cue = guard(kind, { interference: .8, boosted: true, boss: true });
      view.update(frame(cue), 1 / 60, 1);
      const high = scene.meshes[0].subMeshes[0].indexCount;
      signatures.add(stamps.mock.calls.map(args => args[0]).join(","));
      view.update(frame(cue), 1 / 60, .3);
      const low = scene.meshes[0].subMeshes[0].indexCount;
      expect(low).toBeGreaterThan(0);
      expect(low).toBeLessThan(high);
    }
    expect(signatures.size).toBe(6);
    view.update(frame(guard("roots"), guard("carapace"), guard("bell"), guard("ice")), 1 / 60, 1);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.meshes[0].subMeshes[0].indexCount).toBeLessThan(512 * 6);
    view.dispose();
  });

  it("破防、汲取成功与自然消退会清除可站入标记，且反馈各不相同", () => {
    const { view } = setup();
    const stamps = vi.spyOn(InkBatch.prototype, "stamp");
    const shapes = (phase: GuardCue["phase"], healed = 0) => {
      stamps.mockClear();
      view.update(frame(guard("bell", { phase, healed })), 1 / 60, 1);
      return stamps.mock.calls.map(args => args[0]);
    };
    expect(shapes("active")).toContain(Shape.Circle);
    const broken = shapes("broken");
    expect(broken).toContain(Shape.Crystal);
    expect(broken).not.toContain(Shape.Circle);
    const healed = shapes("healed", 7);
    expect(healed).toContain(Shape.Petal);
    expect(healed).not.toContain(Shape.Circle);
    const faded = shapes("faded");
    expect(faded).toContain(Shape.Pearl);
    expect(faded).not.toContain(Shape.Circle);
    expect(shapes("healed", 0)).toEqual(faded);
    view.dispose();
  });
});
