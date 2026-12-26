import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  CHAIN_MAX_TARGETS,
  MAX_BURN_DPS,
  MAX_REACTIONS_PER_STEP,
  MAX_STEAM_DAMAGE,
  REACTION_COOLDOWN_SECONDS,
  applyBurn,
  applyWet,
  createCombatState,
  createStatus,
  drainEvents,
  resolveElementReaction,
  spawnEnemy,
  stepCombat,
  vec3,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type InputCommand,
  type WeaponContext,
} from "../src/index";

const catalog: SpellCatalog = {
  "s.fire": {
    id: "s.fire",
    name: "测试火球",
    kind: "projectile",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 20,
    speed: 30,
    radius: 0.6,
    lifetime: 3,
  },
  "s.ice": {
    id: "s.ice",
    name: "测试冰锥",
    kind: "projectile",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "ice",
    damage: 12,
    speed: 30,
    radius: 0.6,
    lifetime: 3,
  },
  "s.bolt": {
    id: "s.bolt",
    name: "测试闪电",
    kind: "projectile",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "lightning",
    damage: 16,
    speed: 30,
    radius: 0.6,
    lifetime: 3,
  },
};

const wand: WandDefinition = {
  id: "wand.test",
  name: "测试法杖",
  capacity: 3,
  shuffle: false,
  spellsPerCast: 1,
  castDelay: 0.2,
  rechargeTime: 0.1,
  manaMax: 500,
  manaRegen: 200,
  spread: 0,
};

const enemyDef: EnemyDefinition = {
  id: "enemy.dummy",
  name: "木桩",
  maxHp: 100,
  radius: 0.5,
  speed: 0,
  attackDamage: 0,
  attackRange: 0,
  attackCooldown: 99,
  behavior: "melee",
  xp: 1,
  color: "#ffffff",
};

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false };

function makeState(slots: (string | null)[]): CombatState {
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots },
    state: createWandState(wand),
  };
  return createCombatState({ weapon, arenaHalfSize: 20 });
}

function run(state: CombatState, steps: number, command: InputCommand = idle): CombatEvent[] {
  const collected: CombatEvent[] = [];
  for (let i = 0; i < steps; i += 1) {
    stepCombat(state, command, 1 / 60);
    collected.push(...drainEvents(state));
  }
  return collected;
}

describe("元素反应规则（纯函数）", () => {
  it("火命中潮湿目标 → 蒸汽爆发，并覆盖范围内其它敌人", () => {
    const state = makeState(["s.fire"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const bystander = spawnEnemy(state, enemyDef, vec3(7, 0, 0));
    const status = createStatus();
    applyWet(status);
    const plan = resolveElementReaction(state.enemies, target, "fire", 20, status);
    expect(plan?.kind).toBe("steam-burst");
    expect(plan?.targets.map((hit) => hit.enemy.id)).toEqual([target.id, bystander.id]);
    expect(plan?.clearsWet).toBe(true);
    expect(plan?.clearsBurn).toBe(true);
  });

  it("火命中干燥目标 → 不产生反应（只叠燃烧）", () => {
    const state = makeState(["s.fire"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    expect(resolveElementReaction(state.enemies, target, "fire", 20, createStatus())).toBe(null);
  });

  it("雷命中潮湿目标 → 导电连锁，目标数受上限约束且按距离排序", () => {
    const state = makeState(["s.bolt"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const near = spawnEnemy(state, enemyDef, vec3(7, 0, 0));
    spawnEnemy(state, enemyDef, vec3(9, 0, 0));
    spawnEnemy(state, enemyDef, vec3(11, 0, 0));
    spawnEnemy(state, enemyDef, vec3(30, 0, 0)); // 超出连锁半径
    const status = createStatus();
    applyWet(status);
    const plan = resolveElementReaction(state.enemies, target, "lightning", 16, status);
    expect(plan?.kind).toBe("conductive-chain");
    expect(plan!.targets.length).toBeLessThanOrEqual(CHAIN_MAX_TARGETS);
    expect(plan!.targets[0].enemy.id).toBe(near.id);
  });

  it("雷命中干燥目标 → 不产生反应", () => {
    const state = makeState(["s.bolt"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    spawnEnemy(state, enemyDef, vec3(7, 0, 0));
    expect(resolveElementReaction(state.enemies, target, "lightning", 16, createStatus())).toBe(null);
  });

  it("冰命中燃烧目标 → 温差冲击；冰命中未燃烧目标 → 无反应", () => {
    const state = makeState(["s.ice"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const burning = createStatus();
    applyBurn(burning, 20);
    const plan = resolveElementReaction(state.enemies, target, "ice", 12, burning);
    expect(plan?.kind).toBe("thermal-shock");
    expect(plan?.clearsBurn).toBe(true);
    expect(resolveElementReaction(state.enemies, target, "ice", 12, createStatus())).toBe(null);
  });

  it("反应冷却期内不再结算反应（防同帧多弹重复反应）", () => {
    const state = makeState(["s.fire"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const status = createStatus();
    applyWet(status);
    status.reactionCooldown = REACTION_COOLDOWN_SECONDS;
    expect(resolveElementReaction(state.enemies, target, "fire", 20, status)).toBe(null);
  });

  it("反应伤害有上限，且燃烧 dps 不会无限叠加", () => {
    const state = makeState(["s.fire"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const status = createStatus();
    applyWet(status);
    const plan = resolveElementReaction(state.enemies, target, "fire", 10000, status);
    expect(plan!.targets[0].amount).toBeLessThanOrEqual(MAX_STEAM_DAMAGE);
    const burn = createStatus();
    for (let i = 0; i < 20; i += 1) applyBurn(burn, 10000);
    expect(burn.burnDps).toBeLessThanOrEqual(MAX_BURN_DPS);
  });
});

describe("元素反应在真实战斗步进里生效", () => {
  it("冰锥命中后敌人进入潮湿状态", () => {
    const state = makeState(["s.ice"]);
    const enemy = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    run(state, 40);
    expect(enemy.status?.wetSeconds ?? 0).toBeGreaterThan(0);
  });

  it("潮湿目标被火球命中 → 触发蒸汽爆发，伤害高于单发火球", () => {
    const state = makeState(["s.fire"]);
    const enemy = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    // 直接给目标挂潮湿，模拟「上一发冰锥」的效果，避免依赖两发弹丸的飞行时序
    enemy.status = createStatus();
    applyWet(enemy.status);
    const events = run(state, 60);
    const reaction = events.find((event) => event.type === "element-reaction");
    expect(reaction).toBeTruthy();
    if (reaction?.type === "element-reaction") {
      expect(reaction.kind).toBe("steam-burst");
      expect(reaction.damage).toBeGreaterThan(0);
      expect(reaction.damage).toBeLessThanOrEqual(MAX_STEAM_DAMAGE * 4);
    }
    // 100 hp 的靶子：单发 20 伤害打不死；蒸汽补刀后应明显低于 80
    expect(enemy.hp).toBeLessThan(80);
  });

  it("燃烧是持续伤害：停火后血量仍会下降，且不会无限叠加", () => {
    const state = makeState(["s.fire"]);
    const enemy = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    run(state, 30); // 先吃一发火球叠燃烧
    expect(enemy.status?.burnSeconds ?? 0).toBeGreaterThan(0);
    const hpAfterHit = enemy.hp;
    // 把法杖清空，确保后面掉血只能来自燃烧 dot
    state.weapon.build.slots[0] = null;
    run(state, 60);
    expect(enemy.hp).toBeLessThan(hpAfterHit);
    // 燃烧 3 秒：先跑到烧完，再确认之后完全不再掉血
    run(state, 240);
    const hpBurnedOut = enemy.hp;
    run(state, 120);
    expect(enemy.hp).toBe(hpBurnedOut);
  });

  it("反应不会递归触发：一次蒸汽之后不会连环爆炸", () => {
    const state = makeState(["s.fire"]);
    const enemy = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    enemy.status = createStatus();
    applyWet(enemy.status);
    const events = run(state, 120);
    const reactions = events.filter((event) => event.type === "element-reaction");
    // 潮湿只挂一次 → 最多一次反应；后续火球只叠燃烧
    expect(reactions.length).toBeLessThanOrEqual(1);
    // 每步反应预算也必须被遵守
    expect(reactions.length).toBeLessThanOrEqual(MAX_REACTIONS_PER_STEP * 120);
  });

  it("导电连锁会打到附近目标，但不会打到半径外的敌人", () => {
    const state = makeState(["s.bolt"]);
    const target = spawnEnemy(state, enemyDef, vec3(6, 0, 0));
    const near = spawnEnemy(state, enemyDef, vec3(8, 0, 0));
    const far = spawnEnemy(state, enemyDef, vec3(18, 0, 0));
    target.status = createStatus();
    applyWet(target.status);
    run(state, 60);
    expect(near.hp).toBeLessThan(100);
    expect(far.hp).toBe(100);
  });
});
