import { beforeAll, describe, expect, it } from "vitest";
import { spawnEnemy, vec3 } from "@spellweft/combat-core";
import { SKELETON_ARCHER } from "@spellweft/game-data";
import { createCombatProvider, type CombatSnapshot } from "../src/game/save/providers/combatEntities";
import { createRig, tick } from "./support";

describe("载入前的战斗快照检查", () => {
  const rig = createRig({ slots: ["spell.black_tide", "spell.cloud_nail"] });
  const { target } = rig;
  const provider = createCombatProvider(target);
  let good: CombatSnapshot;
  beforeAll(async () => {
    const state = target.combat;
    tick(rig, 1, { cast: { wantsToFire: true, aimDirection: vec3(1, 0, 0), targetId: null, aimSource: "manual", mode: "manual" } });
    const projectile = structuredClone(state.projectiles[0]!);
    state.projectiles[0]!.lifetime = state.projectiles[0]!.age + .02;
    tick(rig, 3);
    projectile.id = state.nextProjectileId++;
    state.projectiles.push(projectile);
    const at = { ...state.player.position };
    spawnEnemy(state, SKELETON_ARCHER, at);
    state.pickups.push({ id: state.nextOrbId++, position: at, value: 1, alive: true, age: .2 });
    good = await provider.capture({} as never) as CombatSnapshot;
    expect(good.fields?.length).toBeGreaterThan(0);
    expect(good.enemies.at(-1)?.attacks.length).toBeGreaterThan(0);
    expect(provider.validate!(good)).toEqual({ ok: true });
  });

  const set = (item: object, key: string, value: unknown) => { Reflect.set(item, key, value); };
  const cases: [string, (s: CombatSnapshot) => void][] = [
    ["玩家存活标记", s => set(s.player, "alive", "false")],
    ["玩家生命上限", s => s.player.maxHp = 0],
    ["零生命仍存活", s => s.player.hp = 0],
    ["生命低于零", s => s.player.hp = -10],
    ["生命超过上限", s => s.player.hp = s.player.maxHp + 1],
    ["满血但阵亡", s => s.player.alive = false],
    ["负攻击伤害", s => s.enemies.at(-1)!.attacks[0]!.damage = -7],
    ["负基础伤害", s => s.enemies.at(-1)!.attackDamage = -1],
    ["负模板伤害", s => s.spawn!.boss!.definition.attacks![0]!.damage = -3],
    ["玩家无敌计时", s => s.player.invulnerableTimer = Infinity],
    ["敌人速度方向", s => s.enemies.at(-1)!.velocity.x = NaN],
    ["敌人状态", s => set(s.enemies.at(-1)!, "ai", {})],
    ["敌人冷却表缺失", s => set(s.enemies.at(-1)!.ai, "cooldowns", null)],
    ["冷却稀疏数组", s => { const a = s.enemies.at(-1)!.ai; a.cooldowns = new Array(a.cooldowns.length); }],
    ["攻击与冷却不匹配", s => s.enemies.at(-1)!.attacks.pop()],
    ["散射弹幕数量", s => s.enemies.at(-1)!.attacks[0]!.count = 1e9],
    ["受击状态", s => set(s.enemies.at(-1)!, "status", { burnSeconds: 1 })],
    ["行为参数", s => set(s.enemies.at(-1)!, "params", null)],
    ["弹体存活", s => set(s.projectiles.at(-1)!, "alive", 0)],
    ["弹体触发", s => set(s.projectiles.at(-1)!, "triggered", "false")],
    ["弹体触发深度", s => s.projectiles.at(-1)!.chain = -1],
    ["场类型伪装成数组", s => set(s.fields![0]!, "kind", [s.fields![0]!.kind])],
    ["经验球重复", s => s.pickups.push({ ...s.pickups[0]! })],
    ["经验球坐标", s => s.pickups[0]!.position.z = Infinity],
    ["经验球 ID", s => s.pickups[0]!.id = 0],
    ["经验值", s => s.pickups[0]!.value = NaN],
    ["刷怪时钟", s => s.spawnTimer = NaN],
    ["刷怪阶段空表", s => s.spawn!.stages = []],
    ["名册空条目", s => set(s.spawn!, "roster", [null])],
    ["刷怪攻击表", s => set(s.spawn!.roster![0]!.definition, "attacks", [null])],
    ["爆炸预算", s => s.maxExplosionsPerStep = NaN],
    ["事件空洞", s => s.events = new Array(1)],
    ["事件位置缺失", s => set(s, "events", [{ type: "cast" }])],
    ["未知升级", s => s.upgradePool.push("missing.upgrade")],
  ];
  it.each(cases)("拒绝 %s 且保留现有战局", (_, apply) => {
    const state = target.combat;
    const data = structuredClone(good);
    apply(data);
    const input = structuredClone(data);
    const restore = () => {
      target.scratch.world = target.world;
      target.scratch.weapon = state.weapon;
      provider.restore!({ data } as never, { simulationTick: data.tick, warnings: [] } as never);
    };
    expect(provider.validate!(data)).toMatchObject({ ok: false });
    expect(restore).toThrow();
    expect(data).toStrictEqual(input);
    expect(target.scratch.combat).toBeFalsy();
    expect(target.combat).toBe(state);
  });
  it("死亡瞬间与合法满血均可记录，零伤害的交互仍有效", () => {
    const data = structuredClone(good);
    data.enemies.at(-1)!.attacks[0]!.damage = 0;
    data.player.hp = data.player.maxHp;
    expect(provider.validate!(data)).toEqual({ ok: true });
    data.player.hp = 0;
    data.player.alive = false;
    expect(provider.validate!(data)).toEqual({ ok: true });
  });

  it("旧档缺省可选状态仍兼容，空名册可走双类型分支", () => {
    const snapshot = structuredClone(good);
    delete snapshot.fields;
    delete snapshot.surfaces;
    delete snapshot.skills;
    delete snapshot.boss;
    delete snapshot.encounter;
    delete snapshot.spawn!.roster;
    for (const enemy of snapshot.enemies) delete enemy.status;
    expect(provider.validate!(snapshot)).toEqual({ ok: true });
  });
});

describe("已展开的嵌套触发器", () => {
  it.each(["稀疏条件", "稀疏子修正", "弹体数值为空", "偏移量为空"])("拒绝 %s，保留原存档", async fault => {
    const rig = createRig({ slots: ["spell.bud_watch", "spell.bud_watch", "spell.star_purse"] });
    const { target } = rig;
    tick(rig, 1, { cast: { wantsToFire: true, aimDirection: vec3(1, 0, 0), targetId: null, aimSource: "manual", mode: "manual" } });
    const provider = createCombatProvider(target);
    const good = await provider.capture({} as never) as CombatSnapshot;
    expect(provider.validate!(good)).toEqual({ ok: true });
    const data = structuredClone(good);
    const inner = data.projectiles[0]!.payload!.projectiles[0]!.onHit!;
    const child = inner.projectiles[0]!;
    if (fault === "稀疏条件") delete inner.conditions[0];
    else if (fault === "稀疏子修正") child.appliedModifiers = new Array(1);
    else if (fault === "弹体数值为空") Reflect.set(child.weave!, "leech", null);
    else Reflect.set(child.weave!, "angleOffset", null);
    const broken = structuredClone(data);
    expect(provider.validate!(broken)).toMatchObject({ ok: false });
    target.scratch.world = target.world;
    target.scratch.weapon = target.combat.weapon;
    expect(() => provider.restore!({ data: broken } as never, { simulationTick: data.tick, warnings: [] } as never)).toThrow();
    expect(target.scratch.combat).toBeFalsy();
    expect(provider.validate!(good)).toEqual({ ok: true });
  });
});
