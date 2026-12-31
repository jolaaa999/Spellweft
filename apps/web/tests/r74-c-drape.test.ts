import { NullEngine, Scene } from "@babylonjs/core";
import { describe, expect, it } from "vitest";
import { craftHero } from "../src/game/visual/folio/heroes";
import { HeroCadence, type FabricMotion } from "../src/game/visual/folio/heroes/cadence";
import { Articulation, MAX_BONES, Sculpt, type V } from "../src/game/visual/folio/sculpt";
import { Workshop } from "../src/game/visual/folio/workshop";

const heroes = ["character.emberwright", "character.frostbell", "character.stormcaller"];
const distance = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function rest(): FabricMotion {
  return { time:.7, dt:1/60, stride:0, move:0, cast:0, special:0, hurt:0, dash:0,
    attack:0, windup:0, fall:0, victory:0, steer:0 };
}

describe("R74 · 织者披风与收势", () => {
  it.each(heroes)("%s 的下摆取自真实布面，改变衣角角度不能带偏杖尖、帽冠与支撑脚", id => {
    const shape = new Sculpt(), paint = craftHero(shape, id);
    const clasp = shape.pins.get("clasp")!, hem = shape.pins.get("hem")!;
    expect(shape.joints.length).toBeLessThanOrEqual(MAX_BONES);
    expect(shape.joints[hem.id].parent).toBe(clasp.id);
    expect(hem.at[1]).toBeLessThan(.46);
    let top = false, blend = false, edge = false;
    for (let i = 0; i < shape.xyz.length; i += 3) {
      if (shape.weights[i] !== clasp.id) continue;
      const y = shape.xyz[i+1];
      if (y >= .89) top = true;
      if (y > .46 && y < .89) blend = true;
      if (distance(hem.at, [shape.xyz[i], y, shape.xyz[i+2]]) < 1e-6) edge = true;
    }
    expect({top,blend,edge}).toEqual({top:true,blend:true,edge:true});

    const rig = new Articulation(shape.joints, shape.pins);
    function sample(extra: Partial<FabricMotion>) {
      rig.begin();
      paint(rig, {...rest(), ...extra});
      rig.finish();
      expect(rig.data.every(Number.isFinite)).toBe(true);
      return {
        edge:rig.readMark("hem")!,
        rigid:["clasp","tip","crown","leftSole","rightSole"].map(key => rig.readMark(key)),
      };
    }
    const tail = {hemPitch:.83, hemTwist:.86};
    const stable = sample({}), moved = sample(tail), soft = sample({...tail, reducedMotion:true});
    const travel = distance(stable.edge, moved.edge);
    expect(travel).toBeGreaterThan(.085);
    expect(travel).toBeLessThan(.51);
    expect(moved.rigid).toEqual(stable.rigid);
    expect(distance(stable.edge, soft.edge)).toBeLessThan(.45 * travel);
    for (const end of [{fall:1}, {victory:1}]) {
      expect(sample({...tail, ...end})).toEqual(sample(end));
    }
  });

  it("转向先牵动肩褶，随后衣角跟上。停手和暂停不会重放冲刺", () => {
    const behind: number[] = [];
    for (const id of heroes) {
      const cadence = new HeroCadence(id), m = rest();
      cadence.advance(m, 0, 0, false);
      m.dash = 1;
      for (let i = 1; i <= 13; i++) cadence.advance(m, i * .15, 0, false);
      expect(m.hemTwist!).toBeLessThan(0);
      expect(Math.abs(m.hemTwist!)).toBeLessThan(Math.abs(m.clothTwist!));
      expect(m.hemPitch!).toBeGreaterThan(.05);
      expect(m.hemPitch!).toBeLessThan(m.clothPitch!);
      behind.push(m.hemPitch!);
      m.dt=0;
      const freeze={...m};
      cadence.advance(m, -2.9, .08, true);
      expect(m).toEqual(freeze);
      m.dt=1/60;
      m.dash=0;
      for (let i=0; i<20; i++) cadence.advance(m, 13*.15, 0, false);
      expect(Math.abs(m.hemTwist!)).toBeGreaterThan(Math.abs(m.clothTwist!));
      for (let i=0; i<96; i++) cadence.advance(m, 13*.15, 0, false);
      expect(Math.abs(m.hemPitch!)+Math.abs(m.hemTwist!)).toBeLessThan(.001);
    }
    // 厚绒慢于普通披风，双尾薄带最快。
    expect(behind[1]).toBeLessThan(behind[0]);
    expect(behind[0]).toBeLessThan(behind[2]);
  });

  it("共用材质切换到敌人时不借用披风关节，重用模型不会再分出衣角网格", () => {
    const engine = new NullEngine(), scene = new Scene(engine), shop = new Workshop(scene);
    try {
      const hero = shop.join(heroes[0], "weaver"), enemy = shop.join("enemy.slime", "stone");
      const all = scene.meshes.length;
      const [clasp, hem] = hero.drape;
      expect(clasp).toBeGreaterThan(0);
      expect(hem).toBeGreaterThan(clasp);
      expect(hem).toBeLessThan(hero.rig.size);
      expect(enemy.drape).toEqual([-1,0]);
      expect(hero.mesh.material).toBe(enemy.mesh.material);
      const data = hero.mesh.getVerticesData("hinge")!;
      expect(data.some((n,i) => !(i%3) && n===clasp)).toBe(true);
      shop.release(heroes[0],hero);
      const again=shop.join(heroes[0],"weaver-again");
      expect(again.mesh).toBe(hero.mesh);
      expect(scene.meshes.length).toBe(all);
    } finally {
      shop.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
