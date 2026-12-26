import { describe, expect, it } from "vitest";
import { vec3, drainEvents, MAX_SURFACE_CELLS, stepCombat, surfaceKey, SURFACE_PROFILES, type CombatState } from "@spellweft/combat-core";
import { collectSimulationDigest, dumpSimulationState } from "../src/game/save";
import { resolveCombatSounds } from "../src/audio/combatAudio";
import { adopt, createRig, tick } from "./support";
import { createCombatProvider, type CombatSnapshot } from "../src/game/save/providers/combatEntities";
import { demoSlots, PRACTICE_WAND, SpellTrial, trialSetup, TRIAL_PATTERNS } from "../src/hub/trial/trial";
import { weaveNotes } from "../src/game/spellReadout";

const right = vec3(1, 0, 0);
const cast = { wantsToFire: true, aimDirection: right, targetId: null, aimSource: "manual", mode: "manual" } as const;

async function ready() {
  const rig = createRig({ slots: ["spell.black_tide", "spell.cloud_nail"] });
  const { target } = rig;
  const s = target.combat;
  s.spawn = null;
  tick(rig, 1, { cast });
  const active = s.projectiles[0]!;
  active.lifetime = active.age + 0.02;
  tick(rig, 3, { cast: { ...cast, wantsToFire: false } });
  expect(s.surfaces.size).toBeGreaterThan(0);
  expect(s.fields.length).toBe(1);
  drainEvents(s);
  const provider = createCombatProvider(target);
  const data = await provider.capture({} as never) as CombatSnapshot;
  const restore = (snap = data) => {
    target.scratch.world = target.world;
    target.scratch.weapon = structuredClone(s.weapon);
    provider.restore!({ data: snap } as never, { simulationTick: snap.tick, warnings: [] } as never);
    return target.scratch.combat!;
  };
  return { rig, s, provider, data, restore };
}
describe("真实法杖的地表催化", () => {
  it("斜向光束穿行一个角落也能导电，纯角点没有接触面积", () => {
    for (const offset of [0, .30, .35, .4, .45, .499, .5, .51, .6]) {
      const s = new SpellTrial("rank", PRACTICE_WAND, ["spell.flash_shear"]).state;
      s.enemies = [];
      s.player.position = vec3(-.94, 0, -.94 - offset);
      const id = s.nextProjectileId++;
      for (const x of [-2, -1, 0]) for (const z of [0, 1, 2]) {
        s.surfaces.set(surfaceKey(x, z), { x, z, kind: "water", volume: 1, power: 1, bornAt: 0,
          expiresAt: SURFACE_PROFILES.water.lifetime, id, spellId: "spell.spring_vial" });
      }
      const cell = s.surfaces.get(surfaceKey(0, 0))!;
      expect(cell.kind).toBe("water");
      stepCombat(s, { moveX: 0, moveZ: 0, dash: false, cast: { ...cast,
        aimDirection: vec3(Math.SQRT1_2, 0, Math.SQRT1_2) } }, 1 / 60);
      const events = drainEvents(s);
      expect(events.some(e => e.type === "weave-beam")).toBe(true);
      expect(cell.kind, "offset " + offset).toBe(offset < .5 ? "current" : "water");
      expect(events.some(e => e.type === "surface-reaction")).toBe(offset < .5);
    }
  });

  it("岩壁边的油火蔓延至水面时提示蒸汽，不为每个同类格子重复提示", () => {
    for (const slope of [.2, .25, .28, .3, .31, .32, .33, .35, .37, .4, .45]) {
      const trial = new SpellTrial("wall", PRACTICE_WAND, ["spell.spring_vial", "spell.oil_coat", "spell.ember_skein"]);
      const sounds: string[] = [];
      for (let frame = 0; frame < 110; frame++) {
        const events = trial.step(vec3(1, 0, frame < 20 ? -.13 : slope), frame === 0 || frame === 20);
        for (const event of events) if (event.type === "surface-reaction") {
          sounds.push(...resolveCombatSounds(event).map(cue => cue.id));
        }
        if (Array.from(trial.state.surfaces.values()).some(c => c.kind === "steam")) break;
      }
      expect(sounds, String(slope)).toContain("surface.steam");
      expect(sounds.filter(id => id === "surface.steam")).toHaveLength(1);
      if (slope === .33) {
        expect(trial.read().surface).toBe("steam");
        expect(trial.read().reactions).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it.each([.4, .45])("普通火球撞墙时从交点外侧催化水洼，爆炸仍在原格心 %s", slope => {
    const trial = new SpellTrial("wall", PRACTICE_WAND, ["spell.spring_vial", "spell.fireball"]);
    const id = trial.state.nextProjectileId++;
    // 在背面也留一格水。完整岩壁必须隔绝爆心的射线。
    const far = surfaceKey(3, 0);
    trial.state.surfaces.set(far, { x: 3, z: 0, kind: "water", volume: 1, power: 1, bornAt: 0,
      expiresAt: SURFACE_PROFILES.water.lifetime, id, spellId: "spell.spring_vial" });
    for (let frame = 0; frame < 100; frame++) {
      const events = trial.step(vec3(1, 0, frame < 20 ? slope : 0), frame === 0 || frame === 20);
      const boom = events.find(e => e.type === "explosion");
      if (!boom) continue;
      expect(boom.position.x).toBeCloseTo(.125);
      expect(boom.position.z).toBeCloseTo(.125);
      expect(boom.radius).toBe(2.4);
      const steam = Array.from(trial.state.surfaces.values()).filter(c => c.kind === "steam" && c.x < 0);
      expect(steam.length).toBeGreaterThan(0);
      expect(events.some(e => e.type === "surface-reaction" && e.kind === "steam")).toBe(true);
      expect(trial.state.surfaces.get(far)?.kind).toBe("water");
      return;
    }
    throw Error("没有火球爆炸");
  });

  it.each([
    ["tide_lock", "current"], ["lamp_fuse", "blaze"], ["viper_seal", "fume"], ["amber_case", "crystal"],
    ["water_coat", "current"], ["oil_coat", "blaze"], ["venom_coat", "fume"], ["resin_coat", "crystal"],
    ["cloud_nail", "current"], ["mist_kettle", "steam"], ["frost_lily", "rime"], ["wick_wheel", "blaze"],
    ["serpent_torch", "fume"], ["pine_glass", "crystal"],
  ])("%s 第一发落地开启 %s，试法庭读数同步", (name, kind) => {
    const id = "spell." + name;
    const { mode, wand, slots } = trialSetup({ slots: [id] });
    expect(slots.filter(Boolean)).toEqual(demoSlots(id));
    const trial = new SpellTrial(mode, wand, slots);
    for (let i = 0; i < 210 && !trial.read().surface; i++) trial.step(right, i === 0);
    expect(trial.read().surface).toBe(kind);
    expect(trial.read().reactions).toBeGreaterThan(0);
    expect(Array.from(trial.state.surfaces.values()).some(c => c.kind === kind)).toBe(true);
    if (name.endsWith("_coat")) expect(slots[1]).toBeTruthy();
    const manual = trialSetup({ wand, slots: [id] });
    expect(manual.slots.filter(Boolean)).toEqual([id]);
  });

  it("预览说明与五个组合的实战反应相符", () => {
    expect(weaveNotes({ medium: "water" })).toContain("落点铺开清水");
    const cases = { 潮生引雷: ["current"], 油灯长街: ["blaze"], 松脂琉璃: ["crystal"],
      蛇影流萤: ["fume"], 霜林雾汐: ["rime", "steam"] };
    for (const [title, expected] of Object.entries(cases)) {
      const combo = TRIAL_PATTERNS.find(p => p.name === title)!;
      const config = trialSetup({ slots: combo.slots });
      const trial = new SpellTrial(config.mode, config.wand, config.slots);
      const got = new Set<string>();
      for (let i = 0; i < 300; i++) {
        const events = trial.step(right, true);
        for (const e of events) if (e.type === "surface-reaction") got.add(e.kind);
        expect(trial.state.surfaces.size).toBeLessThanOrEqual(MAX_SURFACE_CELLS);
      }
      expect([...got], title).toEqual(expect.arrayContaining(expected));
      expect(trial.read().damage).toBeGreaterThan(0);
    }
  });
});

describe("地表的恢复与拒收", () => {
  it("摘要与转储能区分地表的内容、位置、推进时钟与铺设先后", async () => {
    const { rig, s } = await ready();
    const target = rig.target;
    const read = () => {
      const { hash, sections } = collectSimulationDigest(target);
      const dump = dumpSimulationState(target);
      return { hash, combat: sections.find(part => part.name === "combat")?.hash,
        other: sections.filter(part => part.name !== "combat"), dump };
    };
    const before = read();
    const pristine = structuredClone(s.surfaces);
    expect(pristine.size).toBeGreaterThan(1);
    expect(JSON.parse(before.dump).combat.surfaces).toEqual(Array.from(pristine.values()));
    const first = [...pristine.values()][0]!;
    for (const changes of [
      { power: first.power + .01 }, { x: first.x + 45 }, { volume: first.volume + 1 },
      { expiresAt: first.expiresAt + .1 }, { kind: first.kind === "water" ? "oil" : "water" } as const,
      { id: first.id + 1 },
    ]) {
      s.surfaces = structuredClone(pristine);
      Object.assign([...s.surfaces.values()][0]!, changes);
      const changed = read();
      expect(changed.combat).not.toBe(before.combat);
      expect(changed.hash).not.toBe(before.hash);
      expect(changed.other).toEqual(before.other);
      expect(changed.dump).not.toBe(before.dump);
    }
    s.surfaces = new Map([...pristine].reverse());
    expect(read().hash).not.toBe(before.hash);
    s.surfaces.clear();
    expect(read().hash).not.toBe(before.hash);
    s.surfaces = pristine;
    expect(read()).toEqual(before);
  });

  it("共享来源的持续场与地表都能恢复，随后 120 步的每帧与直接运行一致", async () => {
    const { rig, s, provider, data, restore } = await ready();
    expect(provider.validate!(data)).toMatchObject({ ok: true });
    const pristine = structuredClone(data);
    const run = (state: CombatState) => {
      rig.target.combat = state;
      return Array.from({ length: 120 }, () => {
        tick(rig, 1, { cast });
        // 存档规范化会排序对象属性，数值、格子插入顺序和事件先后才是回放契约。
        return structuredClone([Array.from(state.surfaces.values()), state.fields, state.projectiles, drainEvents(state),
          state.time, state.run.rng, state.weapon.state.mana]);
      });
    };
    // 直线光束会损伤地形。经过完整服务生成新世界，避免两个回放共享同一堵墙。
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const expected = run(s);
    const result = await rig.service.loadLatest();
    if (!result.ok || !result.restored) throw Error("缺少完整世界");
    adopt(rig, result.restored);
    const loaded = rig.target.combat;
    expect(loaded.terrain).not.toBe(s.terrain);
    expect([...loaded.surfaces.values()]).toEqual(data.surfaces);
    const actual = run(loaded);
    for (let i = 0; i < 120; i++) expect(actual[i], "frame " + i).toEqual(expected[i]);
    expect(data).toEqual(pristine);
    delete data.surfaces;
    expect(restore().surfaces.size).toBe(0);
  });

  it("破损格、失效时间、重复来源位置和超预算一律拒绝，不污染正在玩的局", async () => {
    const { rig, s, data, provider, restore } = await ready();
    const copy = structuredClone(s.surfaces);
    for (const change of [
      { kind: "fire" }, { kind: "__proto__" }, { x: 0.5 }, { z: Infinity }, { x: 10000000 },
      { power: -1 }, { power: 3.01 }, { volume: 0 }, { volume: 13 }, { volume: 2.2 },
      { id: 0 }, { id: data.nextProjectileId }, { spellId: null }, { bornAt: data.time + 0.1 },
      { expiresAt: data.time }, { expiresAt: 1e8 }, { expiresAt: NaN },
    ]) {
      const bad = structuredClone(data);
      Object.assign(bad.surfaces![0]!, change);
      expect(provider.validate!(bad), JSON.stringify(change)).toMatchObject({ ok: false });
      expect(() => restore(bad)).toThrow(/地表/);
    }
    for (const value of [false, 0, "", null, Array(257).fill(data.surfaces![0]), [...data.surfaces!, data.surfaces![0]]]) {
      const bad = { ...data, surfaces: value as CombatSnapshot["surfaces"] };
      expect(provider.validate!(bad)).toMatchObject({ ok: false });
      expect(() => restore(bad)).toThrow(/地表/);
    }
    expect(rig.target.combat).toBe(s);
    expect(s.surfaces).toEqual(copy);
  });

  it("飞行中不存在的介质拒收，旧弹无介质仍然可读", async () => {
    const rig = createRig({ slots: ["spell.resin_pearl"] });
    tick(rig, 1, { cast });
    const provider = createCombatProvider(rig.target);
    const data = await provider.capture({} as never) as CombatSnapshot;
    const weave = data.projectiles[0]!.weave!;
    expect(weave.medium).toBe("resin");
    for (const value of [0, false, null, ["water"], "current", ""]) {
      weave.medium = value as never;
      expect(provider.validate!(data)).toMatchObject({ ok: false });
    }
    delete weave.medium;
    expect(provider.validate!(data)).toMatchObject({ ok: true });
  });
});
