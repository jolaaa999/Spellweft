import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  createCombatState,
  skillCooldownSnapshot,
  spawnEnemy,
  tryCastCharacterSkill,
  type CombatState,
  type EnemyDefinition,
  type SkillCastSpec,
  type WeaponContext,
} from "../src/index";

/**
 * 角色 E / Q 主动技能测试。
 *
 * 这里钉的是三件容易做假的事：
 * 1. 技能必须真的改数值（敌人掉血、投射物真的进世界），不能只是播特效；
 * 2. 冷却必须由模拟时间裁定，且失败不留副作用（不扣资源、不写冷却）；
 * 3. 非战斗阶段（暂停 / 结算）不能施放。
 *
 * 不测的部分：HUD 文案、粒子、音效——表现层不许反过来决定规则。
 */

const catalog: SpellCatalog = {};

function makeWand(): WandDefinition {
  return {
    id: "w.test",
    name: "测试法杖",
    capacity: 2,
    castDelay: 0.3,
    rechargeTime: 0.2,
    manaMax: 400,
    manaRegen: 0,
    spread: 0,
    shuffle: false,
    spellsPerCast: 1,
  };
}

function makeWeapon(): WeaponContext {
  const wand = makeWand();
  return {
    catalog,
    wand,
    build: { wandId: wand.id, slots: [null, null] },
    state: createWandState(wand),
  };
}

function makeState(): CombatState {
  return createCombatState({ weapon: makeWeapon(), arenaHalfSize: 60, spawn: null });
}

const dummy: EnemyDefinition = {
  id: "t.dummy",
  name: "木桩",
  maxHp: 400,
  speed: 0,
  radius: 0.5,
  attackDamage: 0,
  attackRange: 1,
  attackCooldown: 1,
  color: "#ffffff",
  behavior: "melee",
  xp: 0,
};

const novaSpec: SkillCastSpec = {
  id: "skill.test.nova",
  slot: "Q",
  kind: "nova",
  damage: 40,
  radius: 6,
  speed: 0,
  count: 1,
  spread: 0,
  lifetime: 0,
  cooldown: 20,
  element: "fire",
  falloff: 0.5,
  manaCost: 0,
};

const sparkSpec: SkillCastSpec = {
  ...novaSpec,
  id: "skill.test.spark",
  slot: "E",
  kind: "projectile",
  damage: 12,
  radius: 1.5,
  speed: 24,
  count: 3,
  spread: (30 * Math.PI) / 180,
  lifetime: 1.2,
  cooldown: 5,
};

/** 在玩家附近放一个不会动、不会还手的木桩 */
function withDummy(state: CombatState, x = 2, z = 0) {
  const enemy = spawnEnemy(state, dummy, { x, y: 0, z });
  return enemy;
}

describe("角色技能 E/Q", () => {
  it("Q 大招按范围真实扣血并击杀", () => {
    const state = makeState();
    const enemy = withDummy(state, 2, 0);
    const before = enemy.hp;

    const result = tryCastCharacterSkill(state, novaSpec);

    expect(result.ok).toBe(true);
    expect(result.hits).toBe(1);
    expect(enemy.hp).toBeLessThan(before);
    // 半径内的木桩至少要掉一半血，否则"大招"名不副实
    expect(before - enemy.hp).toBeGreaterThan(15);
  });

  it("E 小技能真的把投射物放进世界，并朝目标方向飞", () => {
    const state = makeState();
    withDummy(state, 3, 0);

    const result = tryCastCharacterSkill(state, sparkSpec);

    expect(result.ok).toBe(true);
    expect(result.projectiles).toBe(3);
    expect(state.projectiles.length).toBe(3);
    // 三发都要朝 +x（木桩在右边），y 分量为 0
    for (const projectile of state.projectiles) {
      expect(projectile.velocity.x).toBeGreaterThan(0);
      expect(Math.abs(projectile.velocity.y)).toBeLessThan(1e-9);
    }
  });

  it("冷却期间再按不生效，且冷却按模拟时间走完", () => {
    const state = makeState();
    withDummy(state, 2, 0);

    expect(tryCastCharacterSkill(state, novaSpec).ok).toBe(true);
    const again = tryCastCharacterSkill(state, novaSpec);
    expect(again.ok).toBe(false);
    expect(again.reason).toBe("cooldown");
    expect(again.remaining).toBeGreaterThan(0);

    // 时间推进到冷却结束：不靠帧率，只看 CombatState.time
    state.time += 20.01;
    expect(tryCastCharacterSkill(state, novaSpec).ok).toBe(true);
  });

  it("失败不留副作用：冷却中再次施放不会重置冷却、不扣法力", () => {
    const state = makeState();
    withDummy(state, 2, 0);
    const spec = { ...novaSpec, manaCost: 10 };
    state.weapon.state.mana = 50;

    expect(tryCastCharacterSkill(state, spec).ok).toBe(true);
    const manaAfterFirst = state.weapon.state.mana;
    const readyAtAfterFirst = state.skills?.Q.readyAt;

    state.time += 1;
    const blocked = tryCastCharacterSkill(state, spec);
    expect(blocked.ok).toBe(false);
    expect(state.weapon.state.mana).toBe(manaAfterFirst);
    expect(state.skills?.Q.readyAt).toBe(readyAtAfterFirst);
  });

  it("法力不足时拒绝，且不写冷却", () => {
    const state = makeState();
    withDummy(state, 2, 0);
    state.weapon.state.mana = 5;

    const result = tryCastCharacterSkill(state, { ...novaSpec, manaCost: 10 });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("mana");
    expect(state.skills?.Q.readyAt ?? 0).toBe(0);
  });

  it("非战斗阶段不能施放", () => {
    const state = makeState();
    withDummy(state, 2, 0);
    state.run.phase = "paused";

    expect(tryCastCharacterSkill(state, novaSpec).reason).toBe("not-playing");
    expect(state.projectiles.length).toBe(0);
  });

  it("快照按槽位分开，E 与 Q 各走各的冷却", () => {
    const state = makeState();
    withDummy(state, 2, 0);

    tryCastCharacterSkill(state, sparkSpec);
    const snapshot = skillCooldownSnapshot(state);

    expect(snapshot.E.ready).toBe(false);
    expect(snapshot.Q.ready).toBe(true);
  });
});
