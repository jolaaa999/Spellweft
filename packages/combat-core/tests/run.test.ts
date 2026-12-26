import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  applyUpgrade,
  clearSlot,
  createCombatState,
  currentStage,
  drainEvents,
  equipSpell,
  moveFromInventory,
  moveAlwaysCastToSlot,
  moveSlotToAlwaysCast,
  setAlwaysCast,
  findAutoTarget,
  findSpawnPosition,
  grantXp,
  pauseRun,
  resumeRun,
  castOriginOf,
  spawnEnemy,
  spawnSkillProjectile,
  stepCombat,
  swapSlots,
  vec3,
  vec3Distance,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type InputCommand,
  type SpawnConfig,
  type UpgradeDefinition,
  type WeaponContext,
} from "../src/index";

const catalog: SpellCatalog = {
  "s.fire": {
    id: "s.fire",
    name: "测试火球",
    kind: "projectile",
    manaCost: 10,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "fire",
    damage: 20,
    speed: 20,
    radius: 0.5,
    lifetime: 2,
  },
  "s.ice": {
    id: "s.ice",
    name: "测试冰锥",
    kind: "projectile",
    manaCost: 8,
    castDelayDelta: 0,
    rechargeDelta: 0,
    element: "ice",
    damage: 12,
    speed: 30,
    radius: 0.35,
    lifetime: 2,
  },
  "s.haste": {
    id: "s.haste",
    name: "测试加速",
    kind: "modifier",
    manaCost: 5,
    castDelayDelta: 0,
    rechargeDelta: 0,
    speedMultiplier: 1.7,
  },
};

function makeWand(): WandDefinition {
  // 每根法杖都是独立副本：升级会修改法杖属性，不能污染共享数据
  return {
    id: "wand.test",
    name: "测试法杖",
    capacity: 4,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.3,
    rechargeTime: 0.2,
    manaMax: 200,
    manaRegen: 20,
    spread: 0,
  };
}

const melee: EnemyDefinition = {
  id: "e.melee",
  name: "测试近战",
  maxHp: 30,
  speed: 2,
  radius: 0.5,
  attackDamage: 5,
  attackRange: 1.6,
  attackCooldown: 1,
  color: "#ff0000",
  behavior: "melee",
  windup: 0.4,
  xp: 8,
};

const ranged: EnemyDefinition = {
  id: "e.ranged",
  name: "测试远程",
  maxHp: 20,
  speed: 3,
  radius: 0.5,
  attackDamage: 6,
  attackRange: 10,
  attackCooldown: 1.5,
  color: "#8800ff",
  behavior: "ranged",
  windup: 0.6,
  preferredRange: 8,
  projectile: { damage: 6, speed: 16, radius: 0.35, lifetime: 3 },
  xp: 12,
};

const pool: UpgradeDefinition[] = [
  {
    id: "up.spell.ice",
    name: "获得冰锥",
    description: "测试用",
    effect: { kind: "grant-spell", spellId: "s.ice" },
    weight: 1,
    repeatable: false,
  },
  {
    id: "up.wand.mana",
    name: "法力池扩张",
    description: "测试用",
    effect: { kind: "wand-mana", amount: 40 },
    weight: 1,
    repeatable: true,
  },
  {
    id: "up.wand.regen",
    name: "法力回流",
    description: "测试用",
    effect: { kind: "wand-mana-regen", amount: 10 },
    weight: 1,
    repeatable: true,
  },
];

interface MakeOptions {
  slots?: (string | null)[];
  progression?: boolean;
  durationSeconds?: number;
  seed?: number;
  spawn?: SpawnConfig | null;
}

function makeState(options: MakeOptions = {}): CombatState {
  const wand = makeWand();
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots: options.slots ? [...options.slots] : ["s.fire", null, null, null] },
    state: createWandState(wand),
  };
  return createCombatState({
    weapon,
    arenaHalfSize: 20,
    run: {
      progressionEnabled: options.progression ?? false,
      durationSeconds: options.durationSeconds ?? 300,
      seed: options.seed ?? 12345,
    },
    spawn: options.spawn ?? null,
    upgradePool: pool,
  });
}

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false };

function run(state: CombatState, seconds: number, command: InputCommand = idle): CombatEvent[] {
  const events: CombatEvent[] = [];
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i += 1) {
    stepCombat(state, command, 1 / 60);
    events.push(...drainEvents(state));
  }
  return events;
}

describe("经验与升级", () => {
  it("击杀敌人生成经验球，拾取后进入经验池", () => {
    const state = makeState({ progression: true });
    spawnEnemy(state, melee, vec3(0.8, 0, 0));
    const events = run(state, 4);

    expect(events.some((event) => event.type === "enemy-died")).toBe(true);
    expect(events.some((event) => event.type === "xp-picked")).toBe(true);
    expect(state.run.xp).toBeGreaterThan(0);
    expect(state.run.kills).toBe(1);
  });

  it("经验足够时进入升级阶段，并且模拟时间停止推进", () => {
    const state = makeState({ progression: true });
    run(state, 1);

    grantXp(state, state.run.xpToNext);
    expect(state.run.phase).toBe("levelup");
    expect(state.run.offer?.length).toBe(3);

    const elapsedAtLevelUp = state.run.elapsed;
    run(state, 1);
    expect(state.run.elapsed).toBe(elapsedAtLevelUp);
  });

  it("选择奖励后回到战斗，获得的法术真正进入 WandBuild", () => {
    const state = makeState({ progression: true, slots: [null, null, null, null] });
    grantXp(state, state.run.xpToNext);
    expect(state.run.phase).toBe("levelup");

    const spellOffer = state.run.offer?.find((upgrade) => upgrade.effect.kind === "grant-spell");
    expect(spellOffer).toBeDefined();

    const result = applyUpgrade(state, spellOffer?.id ?? "");
    expect(result.ok).toBe(true);
    expect(state.run.phase).toBe("playing");

    // 新法术已装进法杖，并且能被 Spell Core 正常执行
    expect(state.weapon.build.slots).toContain("s.ice");
    const target = spawnEnemy(state, melee, vec3(8, 0, 0));
    expect(findAutoTarget(state)?.id).toBe(target.id);
    const events = run(state, 2);
    expect(events.some((event) => event.type === "cast")).toBe(true);
  });

  it("击杀只计一次，不会因为多次命中重复结算", () => {
    const state = makeState({ progression: true, slots: ["s.fire", "s.fire", "s.fire", "s.fire"] });
    spawnEnemy(state, melee, vec3(6, 0, 0));
    const events = run(state, 8);

    const deaths = events.filter((event) => event.type === "enemy-died");
    expect(deaths).toHaveLength(1);
    expect(state.run.kills).toBe(1);
  });
});

const BOSS_DEF: EnemyDefinition = {
  id: "test.boss",
  name: "测试最终Boss",
  maxHp: 30,
  speed: 0,
  radius: 1.2,
  attackDamage: 0,
  attackRange: 0,
  attackCooldown: 99,
  color: "#7c3aed",
  behavior: "ranged",
  archetype: "guardian",
  isBoss: true,
  preferredRange: 5,
  xp: 50,
  ai: {},
  attacks: [],
} as unknown as EnemyDefinition;

describe("对局阶段与结算", () => {
  it("计时到点不再自动胜利（胜利只来自击败最终 Boss）", () => {
    const state = makeState({ durationSeconds: 2, progression: true });
    const events = run(state, 3);

    // 时长只作为成绩/节奏参数：跑过 durationSeconds 也仍然是 playing
    expect(state.run.phase).toBe("playing");
    expect(events.filter((event) => event.type === "victory")).toHaveLength(0);
    expect(state.run.stats).toBeNull();
    expect(state.run.elapsed).toBeGreaterThan(2);
  });

  it("击败最终 Boss 进入胜利，重复推进不会二次结算", () => {
    const state = makeState({ progression: true });
    const boss = spawnEnemy(state, BOSS_DEF, { x: 6, y: 0, z: 0 });

    // 真实投射物：从施法原点射向 Boss，走完整的伤害/死亡判定链路
    const origin = castOriginOf(state, 1.2);
    spawnSkillProjectile(state, {
      spellId: "s.fire",
      element: "fire",
      origin,
      direction: { x: 1, y: 0, z: 0 },
      speed: 40,
      damage: 999,
      radius: 0.6,
      lifetime: 2,
      explosion: null,
    });
    for (let i = 0; i < 60 && state.run.phase === "playing"; i += 1) stepCombat(state, idle, 1 / 60);

    expect(boss.alive).toBe(false);
    expect(state.run.phase).toBe("victory");
    expect(state.run.bossDefeated).toBe(true);
    expect(drainEvents(state).filter((event) => event.type === "victory")).toHaveLength(1);

    // 终态：统计被固化，之后的 step 既不推进也不再结算
    const stats = state.run.stats;
    const elapsed = state.run.elapsed;
    stepCombat(state, idle, 1 / 60);
    stepCombat(state, idle, 1 / 60);
    expect(state.run.phase).toBe("victory");
    expect(state.run.stats).toEqual(stats);
    expect(state.run.elapsed).toBe(elapsed);
    expect(drainEvents(state)).toHaveLength(0);
  });

  it.each(["玩家弹先入队", "敌方弹先入队"])("同一 Tick 双方投射物致死，只发一次胜利（%s）", (order) => {
    const state = makeState({ progression: true, slots: [null, null, null, null] });
    const boss = spawnEnemy(state, BOSS_DEF, { x: 6, y: 0, z: 0 });
    for (const owner of order === "玩家弹先入队" ? ["player", "enemy"] as const : ["enemy", "player"] as const) {
      spawnSkillProjectile(state, {
        spellId: "s.fire", element: "fire",
        origin: { x: owner === "player" ? 5.6 : 0.4, y: 1.2, z: 0 },
        direction: { x: owner === "player" ? 1 : -1, y: 0, z: 0 },
        speed: 24, damage: 999, radius: 0.5, lifetime: 1, explosion: null,
      });
      state.projectiles[state.projectiles.length - 1]!.owner = owner;
    }
    stepCombat(state, idle, 1 / 60);
    expect(boss.alive).toBe(false);
    expect(state.player.alive).toBe(false);
    expect(state.run.phase).toBe("victory");
    expect(state.run.stats?.bossDefeated).toBe(true);
    expect(state.run.stats?.kills).toBe(1);
    const events = drainEvents(state);
    expect(events.filter(event => event.type === "victory")).toHaveLength(1);
    expect(events.filter(event => event.type === "player-died")).toHaveLength(0);
  });

  it("终态优先级：Boss 已被击败时玩家死亡仍判胜利（同 Tick 顺序无关）", () => {
    const state = makeState({ progression: true });
    // 先把最终 Boss 记为已击败（等价于同一 Tick 内 Boss 先于玩家达成死亡条件）
    const boss = spawnEnemy(state, BOSS_DEF, { x: 6, y: 0, z: 0 });
    boss.hp = 0;
    boss.alive = false;
    state.run.bossDefeated = true;

    // 再用真实敌人攻击把玩家打到 0 血（走 damagePlayer → finishRun 的真实路径）
    const killer = spawnEnemy(state, { ...BOSS_DEF, id: "test.killer", isBoss: false, maxHp: 9999, speed: 9, attackDamage: 999, attackRange: 9, attackCooldown: 0.1, xp: 0 }, { x: 1.5, y: 0, z: 0 });
    expect(killer.alive).toBe(true);
    for (let i = 0; i < 600 && state.run.phase === "playing"; i += 1) stepCombat(state, idle, 1 / 60);

    expect(state.player.hp).toBe(0);
    expect(state.run.phase).toBe("victory");
    expect(state.run.stats?.bossDefeated).toBe(true);
  });

  it("终态优先级：Boss 未击败时玩家死亡判失败", () => {
    const state = makeState({ progression: true });
    const killer = spawnEnemy(state, { ...BOSS_DEF, id: "test.killer2", isBoss: false, maxHp: 9999, speed: 9, attackDamage: 999, attackRange: 9, attackCooldown: 0.1, xp: 0 }, { x: 1.5, y: 0, z: 0 });
    expect(killer.alive).toBe(true);
    for (let i = 0; i < 600 && state.run.phase === "playing"; i += 1) stepCombat(state, idle, 1 / 60);
    expect(state.run.phase).toBe("gameover");
  });

  it("普通精英（非最终 Boss）死亡不会触发胜利", () => {
    const state = makeState({ progression: true });
    const elite = spawnEnemy(state, { ...BOSS_DEF, id: "test.elite", isBoss: false }, { x: 6, y: 0, z: 0 });
    const origin = castOriginOf(state, 1.2);
    spawnSkillProjectile(state, {
      spellId: "s.fire",
      element: "fire",
      origin,
      direction: { x: 1, y: 0, z: 0 },
      speed: 40,
      damage: 999,
      radius: 0.6,
      lifetime: 2,
      explosion: null,
    });
    for (let i = 0; i < 60 && elite.alive; i += 1) stepCombat(state, idle, 1 / 60);

    expect(elite.alive).toBe(false);
    expect(state.run.phase).toBe("playing");
  });

  it("玩家死亡进入 gameover 并记录统计", () => {
    // 空法杖：不让自动攻击把敌人提前打死，才能稳定验证死亡结算
    const state = makeState({ progression: true, slots: [] });
    state.player.hp = 5;
    spawnEnemy(state, melee, vec3(1, 0, 0));
    const events = run(state, 5);

    expect(state.run.phase).toBe("gameover");
    expect(events.filter((event) => event.type === "player-died")).toHaveLength(1);
    expect(state.run.stats?.kills).toBe(state.run.kills);
    expect(state.run.stats?.finalWand).toEqual(state.weapon.build.slots);
  });

  it("暂停期间不推进模拟，恢复后继续", () => {
    const state = makeState();
    run(state, 1);
    const elapsed = state.run.elapsed;

    expect(pauseRun(state).ok).toBe(true);
    run(state, 2);
    expect(state.run.elapsed).toBe(elapsed);
    expect(stepCombat(state, idle, 1 / 60)).toBeUndefined();
    expect(state.run.elapsed).toBe(elapsed);

    expect(resumeRun(state).ok).toBe(true);
    run(state, 1);
    expect(state.run.elapsed).toBeGreaterThan(elapsed);
  });
});

describe("构筑编辑", () => {
  it("战斗中不允许编辑法杖", () => {
    const state = makeState();
    expect(equipSpell(state, "s.ice", 0).ok).toBe(false);
    expect(swapSlots(state, 0, 1).ok).toBe(false);
  });

  it("暂停后可以交换槽位，并且真的改变施法结果", () => {
    const state = makeState({ slots: ["s.fire", "s.haste", null, null] });
    spawnEnemy(state, melee, vec3(9, 0, 0));
    stepCombat(state, idle, 1 / 60);
    const plainSpeed = Math.hypot(state.projectiles[0]?.velocity.x ?? 0, state.projectiles[0]?.velocity.z ?? 0);

    pauseRun(state);
    expect(swapSlots(state, 0, 1).ok).toBe(true);
    expect(state.weapon.build.slots[0]).toBe("s.haste");
    resumeRun(state);

    // 清场后重新施法，比较速度
    state.enemies.length = 0;
    state.projectiles.length = 0;
    state.weapon.state = createWandState(state.weapon.wand);
    spawnEnemy(state, melee, vec3(9, 0, 0));
    stepCombat(state, idle, 1 / 60);
    const hastedSpeed = Math.hypot(state.projectiles[0]?.velocity.x ?? 0, state.projectiles[0]?.velocity.z ?? 0);

    expect(hastedSpeed).toBeGreaterThan(plainSpeed * 1.5);
  });

  it("装备校验：未知法术、越界槽位、超出法力上限都会被拒绝", () => {
    const state = makeState({ slots: [null, null, null, null] });
    pauseRun(state);

    expect(equipSpell(state, "s.unknown", 0)).toMatchObject({ ok: false });
    expect(equipSpell(state, "s.ice", 9)).toMatchObject({ ok: false });

    // 把法杖法力上限压到低于法术消耗
    state.weapon.wand.manaMax = 5;
    expect(equipSpell(state, "s.ice", 0)).toMatchObject({ ok: false });
    state.weapon.wand.manaMax = 200;

    expect(equipSpell(state, "s.ice", 0).ok).toBe(true);
    expect(state.weapon.build.slots[0]).toBe("s.ice");
    // 同一张卡不能同时出现在两个槽位
    expect(equipSpell(state, "s.ice", 1).ok).toBe(false);
  });

  it("清空槽位会把手上的法术放回背包，而不是凭空消失", () => {
    const state = makeState({ slots: ["s.fire", null, null, null] });
    pauseRun(state);

    expect(clearSlot(state, 0).ok).toBe(true);
    expect(state.weapon.build.slots[0]).toBeNull();
    expect(state.run.inventory).toContain("s.fire");

    expect(equipSpell(state, "s.fire", 0).ok).toBe(true);
    expect(state.run.inventory).not.toContain("s.fire");
  });
});

describe("刷怪与敌人行为", () => {
  const spawnConfig: SpawnConfig = {
    melee,
    ranged,
    stages: [
      { from: 0, target: 3, interval: 0.2, rangedRatio: 0, batch: 1 },
      { from: 5, target: 5, interval: 0.2, rangedRatio: 0.5, batch: 2 },
    ],
    minDistance: 13,
    maxAlive: 8,
  };

  it("生成点永远与玩家保持安全距离", () => {
    const state = makeState({ slots: [], spawn: spawnConfig });
    for (let i = 0; i < 50; i += 1) {
      const position = findSpawnPosition(state, spawnConfig);
      expect(vec3Distance(position, state.player.position)).toBeGreaterThanOrEqual(spawnConfig.minDistance - 0.001);
    }
  });

  it("缺口大时连续补员，随后贴住阶段目标数量", () => {
    const state = makeState({ slots: [], spawn: spawnConfig });
    // 缺口 ≥ 3 时会一次补两只（避免「每次只冒一只、立刻被秒」的稀疏感）
    run(state, 0.1);
    expect(state.enemies.length).toBe(2);

    run(state, 3);
    expect(state.enemies.length).toBe(3);

    // 越过 5 秒进入第二阶段，目标提升到 5
    run(state, 3);
    expect(state.enemies.length).toBe(5);
    expect(currentStage(spawnConfig.stages, 6).target).toBe(5);
  });

  it("预警与真实出手一一对应，蓄力不会因为距离变化被反复取消", () => {
    const state = makeState({ slots: [] });
    const shooter = spawnEnemy(state, ranged, vec3(9, 0, 0));
    const events = run(state, 6);

    const telegraphs = events.filter((event) => event.type === "enemy-telegraph" && event.kind === "ranged").length;
    const shots = events.filter((event) => event.type === "enemy-fired").length;
    // 每次预警最多对应一次开火（敌人可能在蓄力途中被打死，所以允许 shots ≤ telegraphs）
    expect(shots).toBeGreaterThan(0);
    expect(shots).toBeLessThanOrEqual(telegraphs);
    expect(telegraphs).toBeLessThanOrEqual(shots + 1);
    expect(shooter.alive).toBe(true);
  });

  it("近战怪蓄力期间玩家跑开，这一下会落空而不是必中", () => {
    const state = makeState({ slots: [] });
    spawnEnemy(state, melee, vec3(1.2, 0, 0));

    // 等到出现蓄力预警
    let telegraphed = false;
    for (let step = 0; step < 60 * 2 && !telegraphed; step += 1) {
      stepCombat(state, idle, 1 / 60);
      telegraphed = drainEvents(state).some((event) => event.type === "enemy-telegraph");
    }
    expect(telegraphed).toBe(true);

    // 预警出现后立刻反向冲刺离开，攻击应当落空
    const hpBefore = state.player.hp;
    const events = run(state, 1, { moveX: 0, moveZ: -1, dash: true });
    const missed = events.some((event) => event.type === "enemy-attack-missed");
    expect(missed).toBe(true);
    expect(state.player.hp).toBe(hpBefore);
  });

  it("局内修改刷怪阶段不会污染下一局（内容数据是共享常量）", () => {
    const shared: SpawnConfig = {
      melee,
      ranged,
      stages: [{ from: 0, target: 2, interval: 0.5, rangedRatio: 0, batch: 1 }],
      minDistance: 13,
      maxAlive: 8,
    };

    const first = makeState({ slots: [], spawn: shared });
    first.spawn!.stages[0]!.target = 99;

    const second = makeState({ slots: [], spawn: shared });
    expect(second.spawn?.stages[0]?.target).toBe(2);
    expect(shared.stages[0]?.target).toBe(2);
  });

  it("同一种子生成完全一致的敌人分布", () => {
    const first = makeState({ slots: [], spawn: spawnConfig, seed: 777 });
    const second = makeState({ slots: [], spawn: spawnConfig, seed: 777 });
    run(first, 4);
    run(second, 4);

    expect(first.enemies.map((enemy) => [Math.round(enemy.position.x * 1000), Math.round(enemy.position.z * 1000)])).toEqual(
      second.enemies.map((enemy) => [Math.round(enemy.position.x * 1000), Math.round(enemy.position.z * 1000)]),
    );
  });

  it("远程怪保持距离并发射弹丸，弹丸可以命中玩家", () => {
    const state = makeState({ slots: [] });
    const shooter = spawnEnemy(state, ranged, vec3(9, 0, 0));
    const events = run(state, 3);

    expect(events.some((event) => event.type === "enemy-telegraph")).toBe(true);
    expect(events.some((event) => event.type === "enemy-fired")).toBe(true);
    expect(events.some((event) => event.type === "player-hit")).toBe(true);
    expect(state.player.hp).toBeLessThan(state.player.maxHp);
    expect(vec3Distance(shooter.position, state.player.position)).toBeGreaterThan(5);
  });

  it("远程怪在玩家贴脸时会后退", () => {
    const state = makeState({ slots: [] });
    const shooter = spawnEnemy(state, ranged, vec3(2, 0, 0));
    const before = vec3Distance(shooter.position, state.player.position);
    run(state, 1);
    const after = vec3Distance(shooter.position, state.player.position);
    expect(after).toBeGreaterThan(before);
  });
});

describe("常驻施法槽编辑（Wand & Spell 0.1）", () => {
  it("从背包转入常驻只消耗一张，卸下和替换总数守恒", () => {
    const state = makeState();
    pauseRun(state);
    state.run.inventory = ["s.ice", "s.ice", "s.haste"];
    expect(moveFromInventory(state, "s.ice", "always", 1).ok).toBe(true);
    expect(state.weapon.wand.alwaysCast?.[1]).toBe("s.ice");
    expect(state.run.inventory).toEqual(["s.ice", "s.haste"]);
    expect(moveFromInventory(state, "s.ice", "always", 1).ok).toBe(true);
    expect(state.run.inventory).toEqual(["s.ice", "s.haste"]);
    expect(moveFromInventory(state, "s.haste", "always", 1).ok).toBe(true);
    expect(state.run.inventory).toEqual(["s.ice", "s.ice"]);
    expect(setAlwaysCast(state, 1, null).ok).toBe(true);
    expect(state.run.inventory).toEqual(["s.ice", "s.ice", "s.haste"]);
  });

  it("同名卡再次拖到同一施法槽不会吞卡，拒绝时不改背包和槽位", () => {
    const state = makeState();
    state.run.inventory = ["s.ice", "s.ice"];
    expect(moveFromInventory(state, "s.ice", "always", 2).ok).toBe(false);
    pauseRun(state);
    state.weapon.build.slots = [null, null, null, null];
    expect(moveFromInventory(state, "s.ice", "always", 99).ok).toBe(false);
    expect(moveFromInventory(state, "s.haste", "always", 0).ok).toBe(false);
    expect(moveFromInventory(state, "s.haste", "slot", 0).ok).toBe(false);
    expect(state.weapon.wand.alwaysCast?.some(Boolean)).toBeFalsy();
    expect(state.run.inventory).toEqual(["s.ice", "s.ice"]);
    expect(moveFromInventory(state, "s.ice", "slot", 0).ok).toBe(true);
    expect(moveFromInventory(state, "s.ice", "slot", 0).ok).toBe(true);
    expect(state.run.inventory).toEqual(["s.ice"]);
    expect(state.weapon.build.slots).toEqual(["s.ice", null, null, null]);
  });

  it("只能暂停时编辑，战斗中一律拒绝", () => {
    const state = makeState();
    expect(setAlwaysCast(state, 0, "s.ice").ok).toBe(false);
    pauseRun(state);
    expect(setAlwaysCast(state, 0, "s.ice").ok).toBe(true);
    expect(state.weapon.wand.alwaysCast?.[0]).toBe("s.ice");
  });

  it("越界的常驻槽位被拒绝，且不改变法杖", () => {
    const state = makeState();
    pauseRun(state);
    const before = JSON.stringify(state.weapon.wand.alwaysCast ?? []);
    expect(setAlwaysCast(state, 99, "s.ice").ok).toBe(false);
    expect(setAlwaysCast(state, -1, "s.ice").ok).toBe(false);
    expect(JSON.stringify(state.weapon.wand.alwaysCast ?? [])).toBe(before);
  });

  it("换成不存在的法术会被拒绝", () => {
    const state = makeState();
    pauseRun(state);
    const result = setAlwaysCast(state, 0, "s.不存在");
    expect(result.ok).toBe(false);
    expect(state.weapon.wand.alwaysCast?.[0] ?? null).toBe(null);
  });

  it("槽位拖到常驻槽是一次性移动：同一张卡不会同时出现在两处", () => {
    const state = makeState({ slots: ["s.fire", "s.ice"] });
    pauseRun(state);
    expect(moveSlotToAlwaysCast(state, 0, 1).ok).toBe(true);
    expect(state.weapon.wand.alwaysCast?.[1]).toBe("s.fire");
    expect(state.weapon.build.slots[0]).toBe(null);
    // 关键否定断言：不能因为移动而多出一张卡
    const all = [
      ...state.weapon.build.slots.filter((id): id is string => id !== null),
      ...(state.weapon.wand.alwaysCast ?? []).filter((id): id is string => id !== null),
    ];
    expect(all.filter((id) => id === "s.fire")).toHaveLength(1);
  });

  it("槽位拖到已被占用的常驻槽时，被顶掉的常驻卡退回背包", () => {
    const state = makeState({ slots: ["s.fire"] });
    pauseRun(state);
    expect(setAlwaysCast(state, 0, "s.ice").ok).toBe(true);
    const inventoryBefore = state.run.inventory.length;
    expect(moveSlotToAlwaysCast(state, 0, 0).ok).toBe(true);
    expect(state.weapon.wand.alwaysCast?.[0]).toBe("s.fire");
    expect(state.run.inventory).toHaveLength(inventoryBefore + 1);
    expect(state.run.inventory.at(-1)).toBe("s.ice");
  });

  it("常驻槽拖回槽位：目标槽原有的卡退回背包，常驻槽清空", () => {
    const state = makeState({ slots: ["s.ice"] });
    pauseRun(state);
    expect(setAlwaysCast(state, 0, "s.haste").ok).toBe(true);
    expect(moveAlwaysCastToSlot(state, 0, 0).ok).toBe(true);
    expect(state.weapon.build.slots[0]).toBe("s.haste");
    expect(state.weapon.wand.alwaysCast?.[0] ?? null).toBe(null);
    expect(state.run.inventory).toContain("s.ice");
  });

  it("清空常驻槽会把卡退回背包（不会凭空消失）", () => {
    const state = makeState();
    pauseRun(state);
    expect(setAlwaysCast(state, 2, "s.ice").ok).toBe(true);
    expect(setAlwaysCast(state, 2, null).ok).toBe(true);
    expect(state.weapon.wand.alwaysCast?.[2] ?? null).toBe(null);
    expect(state.run.inventory).toContain("s.ice");
  });
});
