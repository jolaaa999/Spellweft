import { drainEvents,spawnEnemy,type ControlMode } from "@spellweft/combat-core";
import { ARCANE_GUARDIAN,ENEMY_ROSTER } from "@spellweft/game-data";
import { computeSkillRuntime } from "@spellweft/progression-core";
import { hud } from "../../ui/hud";
import { buildSkillSpec } from "../characterSkills";
import { guidePassage } from "../passageInput";
import type { InspectionPort } from "./port";

type Context=Pick<InspectionPort,
  "bossView" | "combat" | "computeIntent" | "controlMode" | "cycleWand" | "debugFireHeld"
  | "fire" | "fixedStep" | "getPreview" | "handleEvents" | "journeyStep" | "lastAimPoint"
  | "lastIntent" | "perf" | "point" | "recentEvents" | "setControlMode" | "skillProgress"
  | "skillTree" | "streamRadius" | "syncHud" | "telegraphs" | "terrainView" | "world"
  | "worldBridge"
>;

export function combatProbes(host:Context){
  return {
    state: () => host.combat,
    /**
     * 角色技能的真实施放数值（技能树算完之后）。
     * 验收脚本靠它断言「加点真的改了数值」，而不是去数血条像素。
     */
    skills: () => {
      const runtime = computeSkillRuntime(host.skillTree, host.skillProgress);
      const e = buildSkillSpec(host.skillTree, runtime, "E");
      const q = buildSkillSpec(host.skillTree, runtime, "Q");
      return {
        progress: { ...host.skillProgress, unlocked: [...host.skillProgress.unlocked] },
        E: e,
        Q: q,
      };
    },
    /** 性能快照：帧间隔 / 模拟 / 渲染提交 / 实体数量 */
    perf: () => host.perf.snapshot(),
    resetPerf: () => host.perf.reset(),
    /** 当前法杖的执行顺序预览（真实解释器展开） */
    preview: () => host.getPreview(),
    /**
     * 自动化验证用：直接设定控制状态（等价于玩家按 F / 按住鼠标 / 移动鼠标），
     * 走的是与真实操作完全相同的 resolveCastIntent，不会绕过冷却与法力。
     */
    setControl: (next: { mode?: ControlMode; fireHeld?: boolean; aimX?: number; aimZ?: number }) => {
      if (next.mode) host.setControlMode(next.mode);
      if (next.aimX !== undefined && next.aimZ !== undefined) {
        host.point({ x: next.aimX, y: 1.2, z: next.aimZ });
      }
      if (next.fireHeld !== undefined) host.fire(next.fireHeld);
      return host.lastIntent;
    },
    /** 法杖运行时状态：洗牌顺序 / 常驻卡 / 使用次数都直接读，验收不靠猜 */
    wand: () => {
      const weapon = host.combat.weapon;
      return {
        wandId: weapon.wand.id,
        name: weapon.wand.name,
        shuffle: weapon.wand.shuffle,
        alwaysCast: (weapon.wand.alwaysCast ?? []).filter((id) => id !== null),
        capacity: weapon.wand.capacity,
        slots: weapon.build.slots.slice(),
        mana: Math.round(weapon.state.mana * 100) / 100,
        deck: weapon.state.deck ?? null,
        uses: weapon.state.uses ?? [],
      };
    },
    /** 循环换杖（等价于按 V），返回换完的法杖 id */
    cycleWand: () => {
      host.cycleWand();
      return host.combat.weapon.wand.id;
    },
    /**
     * 当前法杖的一次完整循环预览：洗牌是否生效、常驻卡是否真的被读进来，
     * 读的都是解释器的真实展开结果，不是 UI 自己推的。
     */
    wandPreview: () => {
      const preview = host.getPreview();
      const first = preview.casts[0];
      return {
        casts: preview.casts.length,
        shuffle: preview.shuffle,
        shuffleApplied: first?.shuffleApplied ?? false,
        alwaysCast: (first?.alwaysCast ?? []).map((modifier) => modifier.name),
        warnings: preview.warnings,
        cycleSeconds: preview.cycleSeconds,
      };
    },
    /**
     * Boss 调试：在玩家附近直接生成一只遗迹守卫（验收/截图用）。
     * 走的是真实 spawnEnemy，与刷怪表生成完全同一条路径，不是特制分支。
     */
    spawnBoss: (distance = 9) => {
      const player = host.combat.player.position;
      const enemy = spawnEnemy(host.combat, ARCANE_GUARDIAN, { x: player.x + distance, y: 0, z: player.z });
      return { id: enemy.id, name: enemy.name, hp: enemy.hp, phase: enemy.ai.phase };
    },
    /** Boss 运行时状态：局级标记 + HUD 数据 + 表现层是否真的在画 */
    boss: () => ({
      enemyId: host.combat.boss.enemyId,
      spawned: host.combat.boss.spawned,
      defeated: host.combat.boss.defeated,
      runDefeated: host.combat.run.bossDefeated,
      runName: host.combat.run.bossName,
      phase: host.combat.boss.phase,
      hud: hud.boss,
      view: host.bossView.state,
    }),
    /**
     * 敌人 AI 快照（Enemy AI 0.1 验收）：
     * 状态机行为、仇恨、前摇剩余、冷却都不能靠截图猜，必须能被脚本读到。
     */
    ai: () =>
      host.combat.enemies.map((enemy) => ({
        id: enemy.id,
        definitionId: enemy.definitionId,
        archetype: enemy.archetype,
        behavior: enemy.ai.behavior,
        aggro: enemy.ai.aggro,
        x: Number(enemy.position.x.toFixed(2)),
        z: Number(enemy.position.z.toFixed(2)),
        hp: Math.round(enemy.hp),
        maxHp: enemy.maxHp,
        windup: Number(enemy.windupTimer.toFixed(3)),
        phase: enemy.ai.phase,
        distance: Number(
          Math.hypot(enemy.position.x - host.combat.player.position.x, enemy.position.z - host.combat.player.position.z).toFixed(2),
        ),
        cooldowns: enemy.ai.cooldowns.map((value) => Number(value.toFixed(2))),
      })),
    /** 当前挂着的预警标记数量（表现层验收：直线/扇形/环形是否真的画出来了） */
    telegraphs: () => host.telegraphs.activeCount,
    /** 最近的战斗事件（DEV 验收：证明状态机真的产出了预警/出手/范围伤害） */
    events: () => host.recentEvents.slice(),
    clearEvents: () => {
      host.recentEvents.length = 0;
      return true;
    },
    /**
     * 在玩家附近按 id 生成一只敌人（验收用）。
     * 走真实 spawnEnemy，与刷怪表同一条路径，不绕过任何初始化。
     */
    spawnAt: (definitionId: string, dx = 6, dz = 0) => {
      const definition = ENEMY_ROSTER[definitionId];
      if (!definition) return null;
      const player = host.combat.player.position;
      const enemy = spawnEnemy(host.combat, definition, { x: player.x + dx, y: 0, z: player.z + dz });
      return { id: enemy.id, name: enemy.name, archetype: enemy.archetype, hp: enemy.hp };
    },
    getControl: () => ({
      mode: host.controlMode,
      fireHeld: host.debugFireHeld,
      lastAimPoint: host.lastAimPoint,
      lastIntent: host.lastIntent,
    }),
    /**
     * 调试用：按固定步长快进模拟（不经过渲染循环）。
     * 自动化环境里 rAF 会被限频，靠它才能在几秒内验证到 5 分钟后的阶段。
     */
    advance: (seconds: number, command?: { moveX?: number; moveZ?: number; dash?: boolean }): number => {
      const steps = Math.round(seconds / host.fixedStep);
      let executed = 0;
      for (let index = 0; index < steps; index += 1) {
        if (host.combat.run.phase !== "playing") break;
        // 每 10 步补一次区块加载：快进不渲染，但逻辑照样需要地形存在
        if (index % 10 === 0) {
          const position = host.combat.player.position;
          host.world.ensureAround(position.x, position.z, host.streamRadius, 2);
        }
        // 快进时沿用「当前控制模式 + 当前鼠标状态」，这样自动化验证跑的就是玩家那条管线
        const input = guidePassage(host.combat, {
          moveX: command?.moveX ?? 0,
          moveZ: command?.moveZ ?? 0,
          dash: command?.dash ?? false,
          cast: host.computeIntent(),
        }, host.fixedStep);
        host.journeyStep(input);
        executed += 1;
      }
      host.terrainView.sync();
      host.handleEvents(drainEvents(host.combat));
      host.worldBridge.pump(host.combat);
      host.syncHud(0);
      return executed;
    },
  };
}
