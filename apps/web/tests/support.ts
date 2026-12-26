/**
 * 存档测试的运行时脚手架。
 *
 * 为什么不在测试里重复 GameApp 的建局逻辑：这里要验的是「权威状态是否被完整搬运」，
 * 所以用一个尽可能接近真实开局的最小装配（真世界 + 真战斗状态 + 真法杖），
 * 但不引入 Babylon / Vue —— 存档链路必须在 Node 里就能跑完整回归。
 */
import {
  applyUpgrade,
  createCombatState,
  stepCombat,
  type InputCommand,
  type WeaponContext,
} from "@spellweft/combat-core";
import { createWandState } from "@spellweft/spell-core";
import { SPELLS, SPAWN_CONFIG, UPGRADE_POOL, WANDS, APPRENTICE_WAND } from "@spellweft/game-data";
import { WorldRuntime, type ChunkPersistencePort } from "@spellweft/world-runtime";
import { MemoryChunkStorage, MemorySaveStorage } from "@spellweft/save-core";
import {
  AdventureSaveService,
  SessionChunkStore,
  SimulationGate,
  emptyScratch,
  runIdFor,
  type RestoredRuntime,
  type SaveTarget,
} from "../src/game/save/index.ts";

export const FIXED_DT = 1 / 60;

export interface Rig {
  target: SaveTarget;
  gate: SimulationGate;
  service: AdventureSaveService;
  saveStorage: MemorySaveStorage;
  chunkStorage: MemoryChunkStorage;
}

/** 造一根法杖（必须复制定义：升级会改字段） */
export function makeWeapon(slots: (string | null)[], wandId: string = APPRENTICE_WAND.id): WeaponContext {
  const wand = { ...(WANDS[wandId] ?? APPRENTICE_WAND) };
  const padded = [...slots];
  while (padded.length < wand.capacity) padded.push(null);
  return { catalog: SPELLS, wand, build: { wandId: wand.id, slots: padded }, state: createWandState(wand) };
}

export interface RigOptions {
  seedInput?: string;
  /** 出生点周围烘焙多少圈区块（测试用 1 圈 = 9 块，够用且快） */
  radius?: number;
  slots?: (string | null)[];
  wandId?: string;
  runSeed?: number;
  /**
   * 接上会话区块存储：只有需要验证「逐出 → 落盘 → 恢复」的用例才打开。
   * 默认关闭，是为了让既有的存档用例保持「一个区块都不逐出」的纯内存路径。
   */
  persistentChunks?: boolean;
  /** 自定义持久化端口（写入失败注入用）；给了它就等于同时打开 persistentChunks */
  persistenceFactory?: (store: SessionChunkStore) => ChunkPersistencePort;
}

export function createRig(options: RigOptions = {}): Rig {
  const seedInput = options.seedInput ?? "spellweft-20261027";
  const runId = runIdFor(seedInput);
  // scratch 传 null：单测进程里没有 IndexedDB，走纯内存暂存（语义与浏览器一致，只是不落盘）
  const store =
    options.persistentChunks === true || options.persistenceFactory !== undefined
      ? new SessionChunkStore({ runId, scratch: null })
      : null;
  const persistence = store ? (options.persistenceFactory ? options.persistenceFactory(store) : store) : undefined;
  const world = new WorldRuntime({
    seedInput,
    chunkStore: store ?? undefined,
    persistence,
  });
  const spawn = world.findSpawnPoint();
  world.ensureAround(spawn.x, spawn.z, options.radius ?? 1);
  const weapon = makeWeapon(options.slots ?? ["spell.spark_bolt", "spell.spark_bolt"], options.wandId);
  const combat = createCombatState({
    weapon,
    arenaHalfSize: world.halfExtent(),
    playerPosition: { x: spawn.x, y: 0, z: spawn.z },
    run: { seed: options.runSeed ?? 424242, durationSeconds: 300, progressionEnabled: true },
    spawn: { ...SPAWN_CONFIG, minDistance: 6, maxDistance: 14 },
    upgradePool: UPGRADE_POOL,
    terrain: world.terrain,
  });
  const target: SaveTarget = {
    runId,
    world,
    combat,
    locationProgress: world.createLocationProgress(),
    controlMode: "auto",
    wandVariantIndex: 0,
    presetIndex: null,
    chunkStore: store ?? undefined,
    // 恢复出来的世界一定接得上存储（与生产行为一致）；非 persistent 模式下也不影响既有用例，
    // 因为那些世界从来不会被逐出（没有接 persistence 的话逐出也无从落盘）
    resolveChunkStore: (recoverRunId: string) => store ?? new SessionChunkStore({ runId: recoverRunId, scratch: null }),
    scratch: emptyScratch(),
  };
  const gate = new SimulationGate(() => target.combat.run.tick);
  const saveStorage = new MemorySaveStorage();
  const chunkStorage = new MemoryChunkStorage();
  const service = new AdventureSaveService({ target, gate, saveStorage, chunkStorage });
  return { target, gate, service, saveStorage, chunkStorage };
}

/** 推进 n 个固定 Tick（不喂输入：自动锁敌路径同样参与对照） */
export function tick(rig: Rig, steps: number, command?: Partial<InputCommand>): void {
  for (let index = 0; index < steps; index += 1) {
    stepCombat(rig.target.combat, { moveX: 0, moveZ: 0, dash: false, ...command }, FIXED_DT);
  }
}

/**
 * 推进指定的**Tick 数**（而不是 stepCombat 调用次数）。
 *
 * 为什么必须按 Tick 计数：升级界面会让 stepCombat 直接返回（不推进 Tick），
 * 按调用次数算出来的「跑了 180 步」在两条对照链路上会得到不同的实际 Tick，
 * 于是对照失去意义。升级选择按 offer[0] 自动消费，两条链路完全一致。
 */
export function advanceTicks(rig: Rig, targetTicks: number): void {
  const start = rig.target.combat.run.tick;
  let guard = 0;
  while (rig.target.combat.run.tick - start < targetTicks) {
    guard += 1;
    if (guard > targetTicks * 20 + 100) throw new Error("推进停滞：Tick 在 " + String(targetTicks) + " 内没有走完");
    const state = rig.target.combat;
    if (state.run.phase === "levelup") {
      const offer = state.run.offer;
      if (!offer || offer.length === 0) throw new Error("升级阶段没有候选奖励");
      const result = applyUpgrade(state, offer[0].id);
      if (!result.ok) throw new Error("自动选择升级失败：" + String(result.reason));
      continue;
    }
    if (state.run.phase !== "playing") {
      throw new Error("阶段 " + state.run.phase + " 无法继续推进");
    }
    stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, FIXED_DT);
  }
}

/** 让运行时接管恢复出来的新实例（真实游戏里由 GameApp 做同一件事） */
export function adopt(rig: Rig, restored: RestoredRuntime): void {
  rig.target.world = restored.world;
  rig.target.combat = restored.combat;
  rig.target.locationProgress = restored.locationProgress;
  rig.target.controlMode = restored.controlMode;
  rig.target.wandVariantIndex = restored.wandVariantIndex;
  rig.target.presetIndex = restored.presetIndex;
  rig.target.scratch = emptyScratch();
}
