import type { CombatEvent, CombatState, SpawnConfig } from "@spellweft/combat-core";
import { bossEncounterSnapshot } from "./index";

/**
 * 仅开发环境的 Boss 验收辅助（第 43 轮 · 第二阶段）。
 *
 * 定位：**只服务于浏览器实拍与采样**，正式玩法不受影响：
 * - 所有入口都先过 `import.meta.env.DEV`，生产构建里这段代码被摇树掉；
 * - 需要显式 `?boss=<秒>` 才生效（例如 `?boss=8` 让 Boss 第 8 秒进场），默认新局按三域猎印，旧局保留定时入场；
 * - 唯一的"作弊"是提高玩家血量上限（真实局到 150 秒时玩家已有成长），
 *   攻击/受伤/阶段/地形破坏全部走真实逻辑，不缩放任何伤害。
 */

const DEV = import.meta.env.DEV;

function devFlag(): number | null {
  if (!DEV || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("boss");
  if (raw === null) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 8;
}

export function bossDevEnabled(): boolean {
  return devFlag() !== null;
}

/** 把 spawn.boss 的进场时间提前；未开启时原样返回，不影响正式配置 */
export function bossDevApplySpawn(config: SpawnConfig): SpawnConfig {
  const seconds = devFlag();
  if (seconds === null || !config.boss) return config;
  return { ...config, boss: { ...config.boss, atSeconds: seconds } };
}

/** 真实局到 150 秒时玩家已有永久成长；验收从大厅直接开局，这里补足"能撑住一场 Boss 战"的血量 */
export function bossDevApplyPlayer(state: CombatState): void {
  if (!bossDevEnabled()) return;
  const floor = 900;
  if (state.player.maxHp >= floor) return;
  state.player.maxHp = floor;
  state.player.hp = floor;
}

interface ProbeRow {
  t: number;
  phase: number;
  bossHp: number;
  bossHpRatio: number;
  playerHp: number;
  attack: string | null;
  distance: number;
  carves: number;
  /** 玩家坐标：地形"塌陷前后"对比时用来证明机位没变 */
  px: number;
  pz: number;
}

interface ProbeFlip {
  t: number;
  ratio: number;
}

/**
 * 场地扫描点：用于"塌陷前后"的地形对比（真实 solidityAt，不走任何捷径）。
 * 以**玩家**为圆心而不是世界原点：世界有 region 偏移，原点附近往往是空地，
 * 第一次扫描漏掉了塌陷圈（changedCells=0），这里改成跟着玩家走。
 */
function sweepPoints(state: CombatState): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  const origin = state.player.position;
  const half = 14;
  for (let dx = -half; dx <= half; dx += 1) {
    for (let dz = -half; dz <= half; dz += 1) points.push({ x: origin.x + dx, z: origin.z + dz });
  }
  return points;
}

function sweepSolidity(state: CombatState): string[] | null {
  const terrain = state.terrain;
  if (!terrain) return null;
  return sweepPoints(state).map((point) => terrain.solidityAt(point.x, point.z));
}

const probe = {
  rows: [] as ProbeRow[],
  counts: {} as Record<string, number>,
  flips: [] as ProbeFlip[],
  lastSample: -1,
  terrainBefore: null as string[] | null,
  state: null as CombatState | null,

  reset(): void {
    this.rows = [];
    this.counts = {};
    this.flips = [];
    this.lastSample = -1;
    this.terrainBefore = null;
    this.state = null;
  },

  observe(events: readonly CombatEvent[], t: number, state: CombatState): void {
    if (!bossDevEnabled()) return;
    if (this.state === null) {
      this.state = state;
      this.terrainBefore = sweepSolidity(state);
    }
    for (const event of events) {
      this.counts[event.type] = (this.counts[event.type] ?? 0) + 1;
      if (event.type === "boss-phase") {
        const boss = state.enemies.find((enemy) => enemy.isBoss);
        this.flips.push({ t: Number(t.toFixed(2)), ratio: boss && boss.maxHp > 0 ? Number((boss.hp / boss.maxHp).toFixed(3)) : 0 });
      }
    }
  },

  sample(state: CombatState): void {
    if (!bossDevEnabled()) return;
    if (this.state === null) {
      this.state = state;
      this.terrainBefore = sweepSolidity(state);
    }
    const t = state.time;
    if (t - this.lastSample < 0.25) return;
    this.lastSample = t;
    const boss = state.enemies.find((enemy) => enemy.isBoss);
    let carves = 0;
    try {
      carves = bossEncounterSnapshot(state).carves;
    } catch {
      carves = 0;
    }
    this.rows.push({
      t: Number(t.toFixed(2)),
      phase: boss ? boss.ai.phase : 0,
      bossHp: boss ? Math.round(boss.hp) : 0,
      bossHpRatio: boss && boss.maxHp > 0 ? Number((boss.hp / boss.maxHp).toFixed(3)) : 0,
      playerHp: Math.round(state.player.hp),
      attack: boss ? boss.ai.attackSpecId : null,
      distance: boss
        ? Number(
            Math.hypot(
              boss.position.x - state.player.position.x,
              boss.position.z - state.player.position.z,
            ).toFixed(2),
          )
        : 0,
      carves,
      px: Number(state.player.position.x.toFixed(2)),
      pz: Number(state.player.position.z.toFixed(2)),
    });
  },

  dump(): unknown {
    const state = this.state;
    const after = state ? sweepSolidity(state) : null;
    let changedCells = 0;
    if (this.terrainBefore && after) {
      for (let index = 0; index < after.length; index += 1) {
        if (this.terrainBefore[index] !== after[index]) changedCells += 1;
      }
    }
    const kit = state ? safeSnapshot(state) : null;
    return {
      dev: true,
      enabled: bossDevEnabled(),
      counts: { ...this.counts },
      flips: [...this.flips],
      terrain: { changedCells, samples: after ? after.length : 0 },
      kit,
      run: state
        ? { phase: state.run.phase, elapsed: Number(state.time.toFixed(2)), bossDefeated: state.boss.defeated }
        : null,
      rows: [...this.rows],
    };
  },
};

function safeSnapshot(state: CombatState) {
  try {
    const snapshot = bossEncounterSnapshot(state);
    return {
      definitionId: snapshot.definitionId,
      phase: snapshot.phase,
      hpRatio: snapshot.hpRatio,
      injected: snapshot.kit.injected,
      before: [...snapshot.kit.before],
      after: [...snapshot.kit.after],
      carves: snapshot.carves,
      cellsRemoved: snapshot.cellsRemoved,
    };
  } catch {
    return null;
  }
}

/** 暴露 `window.__r43Boss()`，供浏览器验收脚本取采样（只在 ?boss= 下挂载） */
export function bossProbeInstall(): void {
  if (!bossDevEnabled() || typeof window === "undefined") return;
  (window as unknown as Record<string, unknown>).__r43Boss = () => probe.dump();
  (window as unknown as Record<string, unknown>).__r43BossReset = () => probe.reset();
}

export const bossProbe = probe;
