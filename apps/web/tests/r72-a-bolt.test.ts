import { Constants, Mesh, NullEngine, Scene } from "@babylonjs/core";
import type { ProjectileState } from "@spellweft/combat-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boltStyle, createBoltInk } from "../src/game/battleArt/bolt";

const enemy: ProjectileState = {
  id: 7, owner: "enemy", spellId: "enemy.bolt", element: "arcane",
  position: { x: 2, y: 1, z: 4 }, velocity: { x: 0, y: 0, z: -14 },
  radius: .35, lifetime: 3, age: 0, damage: 12, alive: true, homing: false,
  payload: null, triggered: false, chain: 0, explosion: null,
};

let engine: NullEngine;
let scene: Scene;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});

describe("R72 · 敌弹与兜底弹", () => {
  it("敌弹只看真实暴击，玩家暴击仍用自身元素颜色", () => {
    const elements = ["fire", "ice", "lightning", "poison", "arcane"] as const;
    expect(elements.map(element => boltStyle({...enemy, element}))).toEqual([0,0,0,0,0]);
    expect(elements.map(element => boltStyle({...enemy, element, critical:true}))).toEqual([-1,-1,-1,-1,-1]);
    for (const critical of [false, true]) {
      expect(elements.map(element => boltStyle({...enemy, owner:"player", element, critical})))
        .toEqual([1,2,3,4,5]);
    }
  });

  it("普通和暴击交错绘制时每枚都读取自己的速度、弹龄和箭数标记", () => {
    const ink = createBoltInk(scene);
    const a = new Mesh("a",scene), b = new Mesh("b",scene);
    const send = vi.fn();
    const effect = {setFloat4:send} as unknown as ReturnType<typeof ink.material.getEffect>;
    vi.spyOn(ink.material,"getEffect").mockReturnValue(effect);
    ink.set(a,0,-14,0,boltStyle(enemy));
    ink.set(b,11,5,.105,boltStyle({...enemy,critical:true}));
    for(const mesh of [b,a,b])ink.material.onBindObservable.notifyObservers(mesh);
    expect(send.mock.calls).toEqual([
      ["mark",11,5,.105,-1], ["mark",0,-14,0,0], ["mark",11,5,.105,-1],
    ]);
    ink.set(b,0,0,0,boltStyle(enemy));
    ink.material.onBindObservable.notifyObservers(b);
    expect(send).toHaveBeenLastCalledWith("mark",0,0,0,0);
    vi.restoreAllMocks();
    ink.dispose();
  });

  it("同一个预乘程序绘制危险核和离散尾屑，不加载纹理", () => {
    const ink = createBoltInk(scene);
    expect(ink.material.alphaMode).toBe(Constants.ALPHA_PREMULTIPLIED_PORTERDUFF);
    expect(ink.material.disableDepthWrite).toBe(true);
    expect(ink.material.getActiveTextures()).toHaveLength(0);
    const shader = ink.material.shaderPath;
    if (typeof shader === "string") throw Error("需要内联程序");
    expect(shader.vertexSource).toContain("min(.105, mark.z)");
    expect(shader.vertexSource).toContain("min(3.15, distanceTravelled)");
    expect(shader.fragmentSource).toMatch(/step\(0\.,back\)/);
    expect(shader.fragmentSource).toMatch(/smoothstep\(\.92,1\.02,r\)/);
    expect(shader.fragmentSource).not.toMatch(/sampler2D|texture2D|\b(?:spec|rim|ribbons)\b/);
    ink.dispose();
  });
});
