/**
 * Boss 多阶段战斗（第 43 轮 P1）的 Combat Core 侧验收。
 *
 * 这里跑的是**真实链路**：`createCombatState` + `spawnEnemy` + `stepCombat`，
 * 不 mock 伤害、不 mock 冷却，也不手工把 hp 写成阶段阈值——阶段必须是打出来的。
 *
 * 断言口径：
 * - 阶段切换只发生一次，且发生在 hp <= 50%（真实掉血触发）；
 * - 阶段一/二实际用出的招式集合不同（阶段二才会出现 slam）；
 * - 每次打到玩家的伤害之前都存在可读的预警事件；
 * - 震地按 TerrainService 契约破坏地形，半径 = 预警半径；
 * - 击杀走 killEnemy → finishRun("victory")，且重复步进不会二次结算。
 */
import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  attacksOfPhase,
  createBossEncounter,
  createCombatState,
  drainEvents,
  evaluateBossPhase,
  GUARDIAN_BOSS_PLAN,
  PLAYER_DEFAULTS,
  spawnEnemy,
  stepCombat,
  validateBossPlan,
  vec3,
  type BossPlan,
  type CastIntent,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
  type TerrainCircleQuery,
  type TerrainExplosionOutcome,
  type TerrainRayHit,
  type TerrainService,
  type TerrainSolidity,
  type WeaponContext,
} from "../src/index";

const bolt = {
  id: "s.bolt",
  name: "测试弹丸",
  kind: "projectile" as const,
  manaCost: 1,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane" as const,
  damage: 6,
  speed: 60,
  radius: 0.3,
  lifetime: 2,
};

const catalog: SpellCatalog = { [bolt.id]: bolt };

function makeWand(): WandDefinition {
  return {
    id: "wand.boss",
    name: "Boss 测试法杖",
    capacity: 2,
    shuffle: false,
    spellsPerCast: 1,
    // 0.25 秒一发：让一阶段至少活过一个完整冷却周期，才观察得到「一阶段用哪些招」
    castDelay: 0.25,
    rechargeTime: 0.1,
    manaMax: 9999,
    manaRegen: 999,
    spread: 0,
  };
}

const NO_FIRE: CastIntent = {
  wantsToFire: false,
  aimDirection: null,
  targetId: null,
  aimSource: "none",
  mode: "auto",
};

function makeState(terrain: TerrainService | null = null): CombatState {
  const wand = makeWand();
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots: [bolt.id, null] },
    state: createWandState(wand),
  };
  return createCombatState({ weapon, arenaHalfSize: 40, terrain });
}

/**
 * 测试用守卫定义。
 *
 * 刻意保留 game-data 里「旧的三招」（含 shockwave）作为注入前的默认表：
 * 注入之后 shockwave 必须消失，这是「真的换了表」最直接的证据。
 * id 必须与 GUARDIAN_BOSS_PLAN.definitionId 一致。
 */
const TEST_GUARDIAN: EnemyDefinition = {
  id: "enemy.guardian",
  name: "遗迹守卫",
  maxHp: 480,
  speed: 2.2,
  radius: 1.45,
  attackDamage: 14,
  attackRange: 4.5,
  attackCooldown: 2.4,
  color: "#7c3aed",
  behavior: "ranged",
  archetype: "guardian",
  isBoss: true,
  windup: 0.95,
  preferredRange: 6,
  xp: 150,
  ai: { aggroRange: 34, leashRange: 999, preferredRange: 6, strafe: 0.3, enrageAt: 0.5, enrageCooldownScale: 0.6 },
  attacks: [
    {
      id: "guardian.barrage",
      kind: "barrage",
      damage: 6,
      windup: 0.95,
      cooldown: 4.6,
      minRange: 4.5,
      maxRange: 22,
      shape: "fan",
      telegraphRadius: 11,
      radius: 0.4,
      count: 3,
      spread: Math.PI * 0.2,
      projectile: { damage: 6, speed: 12, radius: 0.4, lifetime: 4 },
      recovery: 0.4,
    },
    {
      id: "guardian.shockwave",
      kind: "aoe",
      damage: 18,
      windup: 1.25,
      cooldown: 6.5,
      minRange: 0,
      maxRange: 9,
      shape: "ring",
      telegraphRadius: 5,
      radius: 5,
      recovery: 0.55,
    },
    {
      id: "guardian.charge",
      kind: "charge",
      damage: 12,
      windup: 0.85,
      cooldown: 6,
      minRange: 4,
      maxRange: 16,
      shape: "line",
      telegraphRadius: 9,
      radius: 1.4,
      dashSpeed: 17,
      dashDuration: 0.45,
      recovery: 0.5,
    },
  ],
};

/** 记录型地形：满足 TerrainService 契约，并记录每一次 explode 的参数 */
class RecordingTerrain implements TerrainService {
  private readonly cells = new Set<string>();
  readonly explosions: { x: number; z: number; radius: number; power: number }[] = [];

  fill(x0: number, z0: number, x1: number, z1: number): void {
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) this.cells.add(x + "," + z);
    }
  }

  solidityAt(x: number, z: number): TerrainSolidity {
    return this.cells.has(Math.floor(x) + "," + Math.floor(z)) ? "solid" : "empty";
  }

  queryCircle(x: number, z: number, radius: number): TerrainCircleQuery {
    const contacts: { normalX: number; normalZ: number; penetration: number }[] = [];
    for (let cellX = Math.floor(x - radius); cellX <= Math.floor(x + radius); cellX += 1) {
      for (let cellZ = Math.floor(z - radius); cellZ <= Math.floor(z + radius); cellZ += 1) {
        if (!this.cells.has(cellX + "," + cellZ)) continue;
        contacts.push({ normalX: 1, normalZ: 0, penetration: 0.5 });
      }
    }
    return { blocked: contacts.length > 0, contacts, touchesUnloaded: false };
  }

  castRay(origin: { x: number; z: number }, delta: { x: number; z: number }): TerrainRayHit | null {
    const length = Math.hypot(delta.x, delta.z);
    if (length < 1e-9) return null;
    const ux = delta.x / length;
    const uz = delta.z / length;
    for (let travelled = 0; travelled <= length; travelled += 0.25) {
      if (this.solidityAt(origin.x + ux * travelled, origin.z + uz * travelled) === "solid") {
        return {
          distance: travelled,
          x: origin.x + ux * travelled,
          z: origin.z + uz * travelled,
          normalX: -ux,
          normalZ: -uz,
          crossedUnloaded: false,
        };
      }
    }
    return null;
  }

  damageCell(): { remaining: number; removed: boolean } {
    return { remaining: 1, removed: false };
  }

  explode(x: number, z: number, radius: number, power: number): TerrainExplosionOutcome {
    this.explosions.push({ x, z, radius, power });
    let removed = 0;
    for (let cellX = Math.floor(x - radius); cellX <= Math.floor(x + radius); cellX += 1) {
      for (let cellZ = Math.floor(z - radius); cellZ <= Math.floor(z + radius); cellZ += 1) {
        if (Math.hypot(cellX + 0.5 - x, cellZ + 0.5 - z) > radius) continue;
        if (this.cells.delete(cellX + "," + cellZ)) removed += 1;
      }
    }
    return { cellsRemoved: removed, incomplete: false };
  }
}

function sample(state: CombatState, phase: number, attackId: string | null): Record<string, unknown> {
  const boss = state.enemies.find((enemy) => enemy.isBoss);
  return {
    t: Number(state.time.toFixed(2)),
    phase,
    bossHp: boss ? Math.round(boss.hp) : 0,
    bossHpRatio: boss && boss.maxHp > 0 ? Number((boss.hp / boss.maxHp).toFixed(3)) : 0,
    playerHp: Math.round(state.player.hp),
    attack: attackId,
    dist: boss ? Number(Math.hypot(boss.position.x - state.player.position.x, boss.position.z - state.player.position.z).toFixed(2)) : 0,
  };
}

describe("Boss 阶段计划（纯数据）", () => {
  it("计划自洽，且阶段招式集合不同", () => {
    expect(validateBossPlan(GUARDIAN_BOSS_PLAN)).toEqual([]);
    const phase1 = attacksOfPhase(GUARDIAN_BOSS_PLAN, 1).map((attack) => attack.id);
    const phase2 = attacksOfPhase(GUARDIAN_BOSS_PLAN, 2).map((attack) => attack.id);
    expect(phase1).toEqual(["guardian.barrage", "guardian.charge"]);
    expect(phase2).toContain("guardian.slam");
    expect(phase1).not.toContain("guardian.slam");
    // 预警必须存在：大前摇 + 正半径
    for (const attack of GUARDIAN_BOSS_PLAN.attacks) {
      expect(attack.windup).toBeGreaterThanOrEqual(0.8);
      expect(attack.telegraphRadius).toBeGreaterThan(0);
    }
  });

  it("阶段只进不退", () => {
    expect(evaluateBossPhase(GUARDIAN_BOSS_PLAN, 1, 1)).toBe(1);
    expect(evaluateBossPhase(GUARDIAN_BOSS_PLAN, 0.62, 1)).toBe(1);
    expect(evaluateBossPhase(GUARDIAN_BOSS_PLAN, 0.5, 1)).toBe(2);
    expect(evaluateBossPhase(GUARDIAN_BOSS_PLAN, 0.2, 1)).toBe(2);
    // 血量回升（读档/回血）不允许把 Boss 打回上一阶段
    expect(evaluateBossPhase(GUARDIAN_BOSS_PLAN, 0.99, 2)).toBe(2);
  });

  it("计划引用不存在的招式会被校验出来", () => {
    const broken: BossPlan = {
      ...GUARDIAN_BOSS_PLAN,
      phases: [{ ...GUARDIAN_BOSS_PLAN.phases[0]!, attackIds: ["guardian.nope"] }],
    };
    expect(validateBossPlan(broken).join()).toContain("guardian.nope");
  });
});

describe("Boss 招式注入", () => {
  it("注入权威招式表，前后快照可查，且重复调用幂等", () => {
    const state = makeState();
    const boss = spawnEnemy(state, TEST_GUARDIAN, vec3(6, 0, 0));
    const encounter = createBossEncounter({ plan: GUARDIAN_BOSS_PLAN });

    expect(boss.attacks.map((attack) => attack.id)).toContain("guardian.shockwave");
    encounter.update(state);
    expect(boss.attacks.map((attack) => attack.id)).toEqual([
      "guardian.barrage",
      "guardian.charge",
      "guardian.slam",
    ]);
    // 冷却数组必须跟着换表重建，否则下标会错位
    expect(boss.ai.cooldowns).toHaveLength(3);

    const snapshot = encounter.snapshot(state);
    expect(snapshot.kit.injected).toBe(true);
    expect(snapshot.kit.before).toContain("guardian.shockwave");
    expect(snapshot.kit.after).not.toContain("guardian.shockwave");

    for (let i = 0; i < 20; i += 1) encounter.update(state);
    expect(boss.attacks).toHaveLength(3);
  });

  it("注入失败时回退原表并只 warn 一次，不把 Boss 变成木桩", () => {
    const state = makeState();
    const boss = spawnEnemy(state, TEST_GUARDIAN, vec3(6, 0, 0));
    const warnings: string[] = [];
    const broken: BossPlan = {
      ...GUARDIAN_BOSS_PLAN,
      phases: [{ ...GUARDIAN_BOSS_PLAN.phases[0]!, attackIds: ["guardian.missing"] }],
    };
    const encounter = createBossEncounter({
      plan: broken,
      warn: (message) => warnings.push(message),
    });
    encounter.update(state);
    encounter.update(state);
    expect(boss.attacks.map((attack) => attack.id)).toEqual([
      "guardian.barrage",
      "guardian.shockwave",
      "guardian.charge",
    ]);
    expect(warnings.filter((line) => line.includes("注入失败"))).toHaveLength(1);
  });
});

describe("Boss 真实战斗：阶段一 → 切换 → 阶段二 → 击杀 → 胜利", () => {
  it("跑满两个阶段并正常结算（含可读预警、地形破坏、奖励只发一次）", () => {
    const terrain = new RecordingTerrain();
    // 场地中央放一圈石柱作为掩体：二阶段塌陷/震地要能真的把它们炸掉
    // 半径 8 的石柱环：Boss 出生在 6 米处，不会被自己的掩体挡掉视线
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
      terrain.fill(
        Math.round(Math.cos(angle) * 8),
        Math.round(Math.sin(angle) * 8),
        Math.round(Math.cos(angle) * 8),
        Math.round(Math.sin(angle) * 8),
      );
    }

    const state = makeState(terrain);
    // 为了跑满两个阶段，给测试玩家一个大血量池；伤害链路本身没有放宽
    state.player.hp = state.player.maxHp = 5000;
    const boss = spawnEnemy(state, TEST_GUARDIAN, vec3(6, 0, 0));
    const encounter = createBossEncounter({ plan: GUARDIAN_BOSS_PLAN });

    // 事件本身不带时间戳，采样时统一用「事件被 drain 的那一帧的模拟时间」打点
    const log: { t: number; event: CombatEvent }[] = [];
    const samples: Record<string, unknown>[] = [];
    const attacksByPhase: Record<number, Set<string>> = { 1: new Set(), 2: new Set() };
    let phaseFlip: { t: number; ratio: number } | null = null;
    let phase2CooldownUntil = 0;

    for (let frame = 0; frame < 60 * 90 && state.run.phase === "playing"; frame += 1) {
      // 进二阶段后玩家先收手 6 秒（真实走位/喝药的时间），让 Boss 有机会打出 slam
      const fire = phase2CooldownUntil === 0 || state.time >= phase2CooldownUntil;
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false, cast: fire ? undefined : NO_FIRE }, 1 / 60);
      encounter.update(state);
      for (const event of drainEvents(state)) log.push({ t: state.time, event });

      const aiPhase = boss.ai.phase;
      attacksByPhase[aiPhase]?.add(boss.ai.attackSpecId ?? "(none)");
      if (aiPhase === 2 && phaseFlip === null) {
        phaseFlip = { t: state.time, ratio: boss.hp / boss.maxHp };
      }
      if (aiPhase === 2 && phase2CooldownUntil === 0) phase2CooldownUntil = state.time + 6;
      if (frame % 6 === 0) samples.push(sample(state, aiPhase, boss.ai.attackSpecId));
    }

    // ---- 阶段切换 ----
    const phaseEvents = log.filter((item) => item.event.type === "boss-phase");

    expect(phaseEvents).toHaveLength(1);
    expect(boss.ai.phase).toBe(2);
    expect(state.boss.phase).toBe(2);
    // 切换必须由真实掉血触发到 50% 附近，而不是开场上来就是二阶段
    expect(phaseFlip).not.toBeNull();
    const flip = phaseFlip as { t: number; ratio: number } | null;
    expect(flip!.ratio).toBeLessThanOrEqual(0.5);
    // 切换必须发生在真实交火之后，而不是开场即二阶段
    expect(flip!.t).toBeGreaterThan(1);

    // ---- 阶段行为差异：一阶段绝不出现 slam，二阶段真的放出来了 ----
    const phase1Attacks = [...attacksByPhase[1]!];
    const phase2Attacks = [...attacksByPhase[2]!];
    expect(phase1Attacks).toContain("guardian.barrage");
    expect(phase1Attacks).not.toContain("guardian.slam");
    expect(phase2Attacks).toContain("guardian.slam");

    // ---- 可读性：每一次打到玩家的伤害，之前都必须有预警事件 ----
    const telegraphs = log.filter((item) => item.event.type === "enemy-telegraph").map((item) => item.t);
    const playerHits = log.filter((item) => item.event.type === "player-hit");
    expect(playerHits.length).toBeGreaterThan(0);
    // 弹幕有飞行时间（速度 12，最远 22 米 ≈ 1.8 秒），所以窗口取 4 秒；
    // 近战/冲锋/震地这些「贴身伤害」的间隔远小于它。
    const gaps: number[] = [];
    for (const hit of playerHits) {
      const recent = telegraphs.filter((time) => time <= hit.t);
      const gap = recent.length > 0 ? hit.t - recent[recent.length - 1]! : Number.POSITIVE_INFINITY;
      gaps.push(gap);
    }
    for (const gap of gaps) expect(gap).toBeLessThanOrEqual(4);

    // ---- 环境互动：震地/塌陷真的走了 TerrainService.explode ----
    expect(terrain.explosions.length).toBeGreaterThanOrEqual(2);
    const slamTelegraphRadius = GUARDIAN_BOSS_PLAN.attacks.find(
      (attack) => attack.id === "guardian.slam",
    )!.telegraphRadius;
    // 至少有一次「场地破坏」事件的半径与震地预警半径一致（预警圈 = 被炸的圈）。
    // 注意：底层 TerrainService 收到的是一圈子爆（大半径单发会被耐久摊薄），
    // 对外的 terrain-explosion 事件仍然按玩家看到的圈半径发一条。
    const carveEvents = log.filter((item) => item.event.type === "terrain-explosion");
    expect(
      carveEvents.some(
        (item) => (item.event as { radius: number }).radius === slamTelegraphRadius,
      ),
    ).toBe(true);
    // 破坏力必须换算自等效伤害，而不是随便写个大数
    expect(terrain.explosions.every((item) => item.power > 0)).toBe(true);

    // ---- 击杀 → 胜利 ----
    expect(state.run.phase).toBe("victory");
    expect(log.filter((item) => item.event.type === "boss-defeated")).toHaveLength(1);
    expect(log.filter((item) => item.event.type === "victory")).toHaveLength(1);
    expect(boss.alive).toBe(false);

    // ---- 结算幂等：再跑 240 帧不会二次发奖 ----
    const after: CombatEvent[] = [];
    for (let i = 0; i < 240; i += 1) {
      stepCombat(state, { moveX: 1, moveZ: 0, dash: false, cast: NO_FIRE }, 1 / 60);
      encounter.update(state);
      after.push(...drainEvents(state));
    }
    expect(after.filter((event) => event.type === "victory")).toHaveLength(0);
    expect(after.filter((event) => event.type === "boss-defeated")).toHaveLength(0);
    expect(state.run.phase).toBe("victory");

    // 采样留档（写进工作记录的 JSON 就是这批数据）
    expect(samples.length).toBeGreaterThan(100);
    expect(samples[0]).toHaveProperty("phase", 1);
    expect(samples[samples.length - 1]).toHaveProperty("phase", 2);
  });
});

describe("Boss 预警可躲", () => {
  /**
   * 可躲性判据（第 43 轮 Tester 复验后补）。
   *
   * 旧用例把玩家"瞬移"到圈外 12 单位，于是永远绿——但真实玩家只能用腿走。
   * Tester 实测：1.35s 前摇里按住方向键只走 2.5–3 单位，而当时半径是 6，**根本走不出去**。
   * 这里改成两条互补的断言：
   * ① 几何门槛：前摇 × 保守实测移速 ≥ 半径 + 玩家体积（三个数字写进断言消息，谁改数都会红）；
   * ② 真实模拟：从预警出现的那一帧开始按方向键跑，落地判定时人必须在圈外且不掉血。
   */
  const MEASURED_MIN_SPEED = 2.5; // Tester 在真实浏览器里测到的保守移速（单位/秒）
  const PLAYER_BODY = 0.4; // 玩家碰撞半径：圆心到圈边的有效距离要加上它

  it("震地：前摇 × 移速必须够走出圈（几何门槛）", () => {
    const slam = GUARDIAN_BOSS_PLAN.attacks.find((attack) => attack.id === "guardian.slam");
    expect(slam).toBeDefined();
    const escape = slam!.windup * MEASURED_MIN_SPEED;
    const need = slam!.radius + PLAYER_BODY;
    // 改小前摇、改大半径、改慢移速，都会让这条先红
    expect(
      escape,
      `震地躲不掉：前摇 ${slam!.windup}s × 保守移速 ${MEASURED_MIN_SPEED} = ${escape.toFixed(2)} 单位，` +
        `需要 ${need.toFixed(2)}（半径 ${slam!.radius} + 玩家体积 ${PLAYER_BODY}）`,
    ).toBeGreaterThanOrEqual(need);
  });

  it("震地预警出现后真的跑出圈外，就不吃 20 点 slam 伤害", () => {
    const terrain = new RecordingTerrain();
    const state = makeState(terrain);
    state.player.hp = state.player.maxHp = 5000;
    // 用 Tester 在真实浏览器里测到的保守移速跑，而不是核心默认的 6.5：
    // 默认移速下"怎么都躲得掉"，这条用例就失去意义了。
    state.playerMods = {
      ...(state.playerMods ?? { damageMultiplier: 1, damageTakenMultiplier: 1, pickupRadiusBonus: 0 }),
      moveSpeedMultiplier: MEASURED_MIN_SPEED / PLAYER_DEFAULTS.moveSpeed,
    };
    const boss = spawnEnemy(state, TEST_GUARDIAN, vec3(6, 0, 0));
    // 压到二阶段血线：让 encounter 自己走 enterPhase（招式表由它注入），
    // 不能直接写 ai.phase —— 那样表里没有 slam，用例会变成"永远等不到预警"。
    boss.hp = boss.maxHp * 0.45;
    const encounter = createBossEncounter({ plan: GUARDIAN_BOSS_PLAN });

    let dodged = false;
    let dodgeTime = 0;
    let impactCenter: { x: number; z: number } | null = null;
    let impactAtStart = 0;
    let escapeDir = { x: 1, z: 0 };
    let distanceAtImpact: number | null = null;
    const carveRadii: number[] = [];
    const slamHitsAfterDodge: number[] = [];
    const distances: number[] = [];
    for (let frame = 0; frame < 60 * 40; frame += 1) {
      // 预警出现后：朝"远离落点"的方向按满方向键（不瞬移、不加速，就是普通移速）
      let moveX = 0;
      let moveZ = 0;
      if (dodged && impactCenter) {
        // 落点就是起手时玩家所在位置，所以"离圆心越远越好"这个向量在起点是零向量；
        // 真实玩家是挑一个方向一直跑。这里统一朝远离 Boss 的方向跑，全程不换向。
        moveX = escapeDir.x;
        moveZ = escapeDir.z;
        distances.push(
          Math.hypot(state.player.position.x - impactCenter.x, state.player.position.z - impactCenter.z),
        );
      }
      stepCombat(state, { moveX, moveZ, dash: false, cast: NO_FIRE }, 1 / 60);
      encounter.update(state);
      for (const event of drainEvents(state)) {
        if (!dodged && event.type === "enemy-telegraph" && event.attack === "aoe") {
          impactCenter = { x: event.position.x, z: event.position.z };
          const awayX = state.player.position.x - boss.position.x;
          const awayZ = state.player.position.z - boss.position.z;
          const awayLength = Math.hypot(awayX, awayZ) || 1;
          escapeDir = { x: awayX / awayLength, z: awayZ / awayLength };
          impactAtStart = state.time;
          dodged = true;
          dodgeTime = state.time;
          continue;
        }
        if (event.type === "terrain-explosion") carveRadii.push(event.radius);
        // 落地判定的那一帧记下真实位移：这才是"圈内圈外"的证据，不是跑完 3 秒后的位移
        if (dodged && impactCenter && distanceAtImpact === null && (event.type === "enemy-aoe" || event.type === "terrain-explosion")) {
          distanceAtImpact = Math.hypot(
            state.player.position.x - impactCenter.x,
            state.player.position.z - impactCenter.z,
          );
        }
        if (dodged && event.type === "player-hit" && event.damage === 20) {
          slamHitsAfterDodge.push(event.damage);
        }
      }
      if (dodged && state.time >= dodgeTime + 3) break;
    }

    expect(dodged).toBe(true);
    // 落地那一帧必须已经在圈外：这是"躲掉了"的直接证据，不是靠几何推导
    expect(distanceAtImpact).not.toBeNull();
    expect(
      distanceAtImpact!,
      `震地落点时玩家离圆心 ${distanceAtImpact!.toFixed(2)} 单位，小于半径 ${slamRadius()}，没走出去`,
    ).toBeGreaterThanOrEqual(slamRadius());
    expect(slamHitsAfterDodge).toHaveLength(0);
    // 圈确实炸开了地形（不是"假预警"）——预警圈与破坏圈是同一个圈
    expect(terrain.explosions.length).toBeGreaterThan(0);
    expect(carveRadii).toContain(slamRadius());
    expect(impactAtStart).toBeGreaterThan(0);
  });

  function slamRadius(): number {
    return GUARDIAN_BOSS_PLAN.attacks.find((attack) => attack.id === "guardian.slam")!.radius;
  }
});

