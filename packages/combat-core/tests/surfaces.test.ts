import { describe, expect, it } from "vitest";
import {
  createWandState, type ElementId, type ProjectileSpellDefinition, type SpellMedium, type WandDefinition,
} from "@spellweft/spell-core";
import {
  createCombatState, drainEvents, spawnEnemy, stepCombat, vec3, MAX_SURFACE_CELLS, surfaceCenter,
  surfaceKey, type CombatEvent, type CombatState, type InputCommand, type SurfaceCell, type SurfaceProduct,
  type TerrainService, type ProjectileState,
} from "../src";
import { catalyzeArea, depositSurface, surfaceSpeed, sweepSurfaces } from "../src/surfaces";

const wand: WandDefinition = {
  id: "spring", name: "泉眼", capacity: 1, shuffle: false, spellsPerCast: 1, castDelay: 2,
  rechargeTime: 2, manaMax: 120, manaRegen: 0, spread: 0,
};
const cast: InputCommand = {
  moveX: 0, moveZ: 0, dash: false,
  cast: { wantsToFire: true, aimDirection: vec3(1, 0, 0), targetId: null, aimSource: "manual", mode: "manual" },
};
const idle = { ...cast, cast: { ...cast.cast!, wantsToFire: false } };

function setup(medium: SpellMedium = "water", element: ElementId = "arcane") {
  const drop: ProjectileSpellDefinition = {
    id: "drop", name: "飞泉", kind: "projectile", element, damage: 9, weave: { medium },
    manaCost: 9, castDelayDelta: 0, rechargeDelta: 0, speed: 24, radius: 0.14, lifetime: 0.25,
  };
  return createCombatState({
    weapon: {
      catalog: { drop }, build: { wandId: wand.id, slots: ["drop"] },
      wand, state: createWandState(wand),
    },
    arenaHalfSize: 60, spawn: null,
  });
}

function dummy(state: CombatState, x: number, hp = 250, boss = false) {
  return spawnEnemy(state, {
    id: boss ? "enemy.guardian" : "post", name: "标靶", maxHp: hp, speed: 0, radius: 0.32, attackDamage: 0,
    attackCooldown: 100, attackRange: 0.1, color: "#fff", behavior: "melee", xp: 12, isBoss: boss,
    attacks: [], ai: { knockbackResist: 1 },
  }, vec3(x, 0, 0));
}

function samples(state: CombatState, ticks: number, shoot = false) {
  const events: CombatEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    stepCombat(state, shoot && i === 0 ? cast : idle, 1 / 60);
    events.push(...drainEvents(state));
  }
  return events;
}

function pour(s: CombatState, x: number, z: number, medium: SpellMedium = "water", element: ElementId = "arcane") {
  const shot: ProjectileState = {
    id: s.nextProjectileId++, owner: "player", position: vec3(x, 0, z), velocity: vec3(1, 0, 0),
    damage: 18, radius: 0.1, lifetime: 1, age: 0, alive: false, spellId: "drop", element, weave: { medium },
    homing: false, payload: null, triggered: false, chain: 0, explosion: null,
  };
  depositSurface(s, shot);
}
function divider(x: number, unloaded: boolean, width = .25): TerrainService {
  return {
    solidityAt: px => px >= x && px < x + width ? unloaded ? "unloaded" : "solid" : "empty",
    queryCircle: () => ({ blocked: false, contacts: [], touchesUnloaded: false }),
    castRay: (o, d, length) => {
      if (!d.x) return null;
      const border = d.x > 0 ? x : x + width;
      const distance = (border - o.x) * Math.hypot(d.x, d.z) / d.x;
      if (distance > length + 1e-8 || distance < 0) return null;
      return { distance, x: border, z: o.z + d.z / d.x * (border - o.x),
        normalX: -Math.sign(d.x), normalZ: 0, crossedUnloaded: unloaded };
    },
    damageCell: () => ({ remaining: 500, removed: false }),
    explode: () => ({ cellsRemoved: 0, incomplete: false }),
  };
}
const cells = (s: CombatState): SurfaceCell[] => Array.from(s.surfaces.values());
const volume = (s: CombatState) => cells(s).reduce((n, cell) => n + cell.volume, 0);

describe("林地介质与元素的固定步模拟", () => {
  it("正反八个方向的实际穿格与独立的线段矩形裁剪结果一致", () => {
    const directions = [[1, 1], [1, .433], [1, -.155], [1, -1], [-.34, -1], [-1, -.7], [-1, 1], [.3, 1], [0, 1], [1, 0]];
    for (const [dx, dz] of directions) {
      for (const offset of [0, .125, .499, .5, -.301]) {
        const a = vec3(.125 - 4 * dx, 0, offset - 4 * dz);
        const b = vec3(.125 + 4 * dx, 0, offset + 4 * dz);
        const s = setup();
        for (let x = -6; x < 6; x++) for (let z = -6; z < 6; z++) {
          s.surfaces.set(surfaceKey(x, z), { x, z, id: s.nextProjectileId++, spellId: "drop", kind: "water",
            volume: 1, power: 1, bornAt: 0, expiresAt: 5 });
        }
        const interval = (i: number, start: number, end: number) => {
          if (start === end) return Math.floor(start * 2) === i ? [0, 1] : [2, 2];
          return [(i * .5 - start) / (end - start), ((i + 1) * .5 - start) / (end - start)].sort((m, n) => m - n);
        };
        sweepSurfaces(s, "lightning", a, b);
        for (const c of s.surfaces.values()) {
          const u = interval(c.x, a.x, b.x), v = interval(c.z, a.z, b.z);
          const width = Math.min(1, u[1], v[1]) - Math.max(0, u[0], v[0]);
          expect(c.kind, [dx, dz, offset, c.x, c.z].join(",")).toBe(width > 1e-10 ? "current" : "water");
        }
      }
    }
  });

  it("负向出发不误触起点外一格，落点不跨界，非法坐标不污染，驻留时可反应", () => {
    const s = setup();
    pour(s, .1, .1);
    sweepSurfaces(s, "lightning", vec3(Infinity, 0, 0), vec3(0, 0, 0));
    sweepSurfaces(s, "lightning", vec3(0, 0, .1), vec3(-.5, 0, .1));
    expect(cells(s).filter(c => c.kind === "current").map(c => c.x)).toEqual([-1]);
    sweepSurfaces(s, "lightning", vec3(.1, 0, .1), vec3(.1, 0, .1));
    expect(s.surfaces.get(surfaceKey(0, 0))?.kind).toBe("current");
  });

  it.each([false, true])("采样点之间仍需检查地形射线。未加载 %s", (unloaded) => {
    // 两侧格心和四个落点都在空气中，只有相邻格之间的短射线命中边界。
    const scene = (kind: "water" | "current", volume: number) => {
      const s = setup();
      s.terrain = divider(.50, unloaded, .05);
      const cell: SurfaceCell = { x: 0, z: 0, volume, power: 1, kind,
        bornAt: 0, expiresAt: 5, id: s.nextProjectileId++, spellId: "drop" };
      s.surfaces.set(surfaceKey(0, 0), cell);
      return s;
    };
    const water = scene("water", 12);
    samples(water, 48);
    expect(cells(water).every(c => c.x < 1)).toBe(true);
    const reaction = scene("current", 1);
    const other: SurfaceCell = { ...cells(reaction)[0]!, kind: "water", x: 1 };
    reaction.surfaces.set(surfaceKey(1, 0), other);
    samples(reaction, 9);
    expect(other.kind).toBe("water");
    reaction.terrain = null;
    samples(reaction, 7);
    expect(other.kind).toBe("current");
  });

  it.each([
    ["oil", "fire", "blaze"], ["water", "ice", "rime"], ["venom", "fire", "fume"],
    ["water", "fire", "steam"], ["water", "lightning", "current"], ["resin", "ice", "crystal"],
  ] as [SpellMedium, ElementId, SurfaceProduct][])("%s 接触 %s 后形成 %s，落地和脉冲伤害分开", (medium, element, product) => {
    const s = setup(medium, element);
    const enemy = dummy(s, 3);
    const events = samples(s, 14, true);
    expect(events.filter(e => e.type === "surface-reaction").map(e => e.kind)).toEqual([product]);
    expect(cells(s).length).toBeGreaterThan(4);
    expect(cells(s).every(c => c.kind === product)).toBe(true);
    const hp = enemy.hp;
    const hits = samples(s, 1).filter(e => e.type === "projectile-hit" && e.source === "surface");
    expect(hits).toHaveLength(1);
    expect(enemy.hp).toBeLessThan(hp);
    expect(s.weapon.state.mana).toBe(111);
  });

  it("铺展守恒且使用模拟时钟，暂停后不变，消散不污染下一局或随机数", () => {
    const s = setup();
    const rng = s.run.rng;
    samples(s, 15, true);
    expect(s.surfaces.size).toBe(9);
    const volumeAtRest = volume(s);
    samples(s, 60);
    expect(volume(s)).toBe(volumeAtRest);
    expect(s.surfaces.size).toBeGreaterThan(20);
    const frozen = structuredClone(cells(s));
    s.run.phase = "paused";
    samples(s, 400);
    expect(cells(s)).toEqual(frozen);
    expect(setup().surfaces.size).toBe(0);
    s.run.phase = "playing";
    samples(s, 300);
    expect(s.surfaces.size).toBe(0);
    expect(s.run.rng).toBe(rng);
  });

  it("扫掠引起逐层传导，无须命中敌人。中断的液面不传电", () => {
    const s = setup();
    pour(s, 0.1, 0.1);
    pour(s, 1.6, 0.1);
    pour(s, 15.1, 0.1);
    sweepSurfaces(s, "lightning", vec3(0, 0, -10), vec3(0, 0, 11));
    expect(s.surfaces.get(surfaceKey(0, 0))?.kind).toBe("current");
    expect(s.surfaces.get(surfaceKey(3, 0))?.kind).toBe("water");
    samples(s, 5);
    expect(s.surfaces.get(surfaceKey(1, 0))?.kind).toBe("current");
    expect(s.surfaces.get(surfaceKey(3, 0))?.kind).toBe("water");
    samples(s, 20);
    expect(s.surfaces.get(surfaceKey(3, 0))?.kind).toBe("current");
    expect(s.surfaces.get(surfaceKey(30, 0))?.kind).toBe("water");
  });

  it("清水令目标潮湿，树脂减速离开即复原，守卫保留行动力", () => {
    const s = setup();
    const target = dummy(s, 3);
    pour(s, 3, 0);
    samples(s, 15);
    expect(target.status?.wetSeconds).toBeGreaterThan(0);
    pour(s, 3, 0, "resin");
    expect(surfaceSpeed(s, target)).toBeCloseTo(0.58);
    expect(surfaceSpeed(s, { ...target, isBoss: true })).toBeCloseTo(0.82);
    target.position.z = 5;
    expect(surfaceSpeed(s, target)).toBe(1);
  });

  it.each([false, true])("微墙和未知区域都能截住载体、流动、扩散与区域催化，未知为 %s", unloaded => {
    const s = setup();
    s.terrain = divider(3.25, unloaded);
    const target = dummy(s, 4.15);
    samples(s, 30, true);
    expect(s.surfaces.size > 0).toBe(!unloaded);
    if (unloaded) pour(s, 2.95, 0);
    samples(s, 60);
    expect(cells(s).every(c => surfaceCenter(c.x) < 3.25)).toBe(true);
    pour(s, 4.1, 0);
    catalyzeArea(s, "lightning", vec3(2.75, 0, 0), 4);
    samples(s, 30);
    expect(cells(s).some(c => c.kind === "current")).toBe(true);
    expect(cells(s).filter(c => surfaceCenter(c.x) > 3.25).every(c => c.kind === "water")).toBe(true);
    expect(target.hp).toBe(target.maxHp);
  });

  it("边界预算优先保留新的释放，不丢失物质的唯一坐标", () => {
    const s = setup();
    for (let wave = 0; wave < 5; wave++) {
      for (let i = 0; i < 30; i++) pour(s, i * 3 - 34, wave * 4);
      expect(s.surfaceDepositsThisStep).toBe(16);
      expect(s.surfaces.size).toBeLessThanOrEqual(MAX_SURFACE_CELLS);
      samples(s, 6);
    }
    expect(s.surfaces.size).toBe(MAX_SURFACE_CELLS);
    expect(cells(s).every(c => c.volume > 0 && c.volume <= 12)).toBe(true);
    expect(s.surfaces.get(surfaceKey(-68, 32))?.kind).toBe("water");
    expect(s.surfaces.has(surfaceKey(-68, 0))).toBe(false);
  });

  it("由地面伤害打掉最后一点生命仍通过真实击杀进入唯一胜利", () => {
    const s = setup();
    const boss = dummy(s, 3, 1, true);
    pour(s, 3, 0, "oil", "fire");
    const events = samples(s, 90);
    expect(boss.alive).toBe(false);
    expect(s.run.phase).toBe("victory");
    expect(s.run.bossDefeated).toBe(true);
    expect(events.filter(e => e.type === "enemy-died")).toHaveLength(1);
    expect(events.filter(e => e.type === "victory")).toHaveLength(1);
    expect(s.pickups).toHaveLength(0);
  });
});
