/**
 * 真实浏览器 IndexedDB 验证套件（页面侧）。
 *
 * 与 tests/*.test.ts 的区别：这里跑在真实 Chromium 里，用的是浏览器原生 indexedDB，
 * 而不是 tests/support/fakeIndexedDb.ts 的内存实现。断言对象是「引擎真实行为」：
 * 事务 abort 是否全回滚、版本升级/持久化是否跨重启生效、多页面并发是否真的冲突。
 *
 * 由 tests/browser/run.mjs 通过 CDP 驱动，每个 stage 返回一组可供人阅读的检查项。
 */

import {
  DEFAULT_DATABASE_VERSION,
  IndexedDbChunkStorage,
  IndexedDbSaveAdapter,
  SAVE_SCHEMA_VERSION,
  ChunkedSaveService,
  chunkFragmentKeyOf,
  createDeflateRawCodec,
  createSimulatedChunkProvider,
  formatBytes,
  SimulatedWorld,
  STORE_CHUNKS,
  SaveManager,
  STORE_POINTERS,
  STORE_RECORDS,
  createEnvelope,
  createRecord,
  createTestWorldProviders,
  type ComponentSnapshotMap,
  type SaveEnvelope,
  type SavePointer,
  type SimulationGate,
  type StoredSaveRecord,
} from "../../src/index";

const DB_NAME = "spellweft-saves";
const RUN_ID = "run-browser";
const VERSIONS = {
  schemaVersion: SAVE_SCHEMA_VERSION,
  gameContentVersion: "content-browser",
  worldGeneratorVersion: "worldgen-browser",
  worldSimulationVersion: "worldsim-browser",
  spellEngineVersion: "spell-browser",
};

export interface CheckResult {
  name: string;
  ok: boolean;
  info?: string;
}

export interface StageResult {
  checks: CheckResult[];
  state?: Record<string, unknown>;
}

function check(name: string, ok: boolean, info?: string): CheckResult {
  return info === undefined ? { name, ok } : { name, ok, info };
}

function equal(name: string, actual: unknown, expected: unknown): CheckResult {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  return { name, ok, info: "actual=" + JSON.stringify(actual) + " expected=" + JSON.stringify(expected) };
}

/** 浏览器原生 IndexedDB 下的暂停闸门 */
class BrowserGate implements SimulationGate {
  tick = 0;
  pauseDepth = 0;
  pauseCount = 0;

  getTick(): number {
    return this.tick;
  }

  pause(): () => void {
    this.pauseDepth += 1;
    this.pauseCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.pauseDepth -= 1;
    };
  }

  advance(ticks = 1): boolean {
    if (this.pauseDepth > 0) return false;
    this.tick += ticks;
    return true;
  }
}

interface Ctx {
  storage: IndexedDbSaveAdapter;
  gate: BrowserGate;
  manager: SaveManager;
  providers: ReturnType<typeof createTestWorldProviders>;
}

let seq = 0;

function createContext(): Ctx {
  const gate = new BrowserGate();
  // 不注入 factory：使用浏览器原生 IndexedDB
  const storage = new IndexedDbSaveAdapter();
  const providers = createTestWorldProviders();
  const manager = new SaveManager({
    storage,
    gate,
    versions: VERSIONS,
    // 每次取时间前进 1 秒，保证 savedAt 单调
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + (seq += 1) * 1000),
    createCaptureId: () => "cap-" + String(seq),
  });
  manager.registerProvider(providers.combat);
  manager.registerProvider(providers.spell);
  manager.registerProvider(providers.world);
  manager.registerProvider(providers.progression);
  return { storage, gate, manager, providers };
}

// ---------------------------------------------------------------- 原始 IDB 工具

function openRawDatabase(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("打开数据库失败"));
  });
}

/**
 * 删除数据库。
 * onblocked 绝不能当成成功：那意味着还有连接没关闭，
 * 库其实还在（版本也还是旧版本），后续 open 会报「版本更低」。
 * 这里最多重试 5 次，仍然阻塞就明确失败。
 */
async function deleteDatabase(): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const blocked = await new Promise<boolean>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => resolve(false);
      request.onblocked = () => resolve(true);
      request.onerror = () => reject(request.error ?? new Error("删除数据库失败"));
    });
    if (!blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("删除数据库被阻塞：仍有连接未关闭");
}

/** 手写一笔「记录 + 指针」事务并主动 abort，模拟写入过程中的中断 */
async function abortedTransaction(record: StoredSaveRecord, pointer: SavePointer): Promise<"aborted" | "committed"> {
  const db = await openRawDatabase();
  try {
    return await new Promise<"aborted" | "committed">((resolve, reject) => {
      const tx = db.transaction([STORE_RECORDS, STORE_POINTERS], "readwrite");
      tx.oncomplete = () => resolve("committed");
      tx.onabort = () => resolve("aborted");
      tx.onerror = () => {
        // 等 onabort
      };
      tx.objectStore(STORE_RECORDS).put(record, record.key);
      tx.objectStore(STORE_POINTERS).put(pointer, pointer.runId);
      tx.abort();
      void reject;
    });
  } finally {
    db.close();
  }
}

/** 制造一次真实的引擎级事务失败（主键冲突），验证整笔回滚 */
async function constraintFailureTransaction(record: StoredSaveRecord): Promise<"aborted" | "committed"> {
  const db = await openRawDatabase();
  try {
    return await new Promise<"aborted" | "committed">((resolve) => {
      const tx = db.transaction([STORE_RECORDS], "readwrite");
      tx.oncomplete = () => resolve("committed");
      tx.onabort = () => resolve("aborted");
      const store = tx.objectStore(STORE_RECORDS);
      store.add(record, record.key);
      // 同一个 key 再 add 一次 → ConstraintError → 整笔事务回滚
      store.add(record, record.key);
    });
  } finally {
    db.close();
  }
}

/** 只写记录、不推进指针：模拟「记录已落盘后断电」 */
async function writeRecordOnly(record: StoredSaveRecord): Promise<void> {
  const db = await openRawDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_RECORDS], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("事务被中止"));
      tx.objectStore(STORE_RECORDS).put(record, record.key);
    });
  } finally {
    db.close();
  }
}

/** 用原始 put 覆盖某个 key 的记录（用于制造损坏） */
async function overwriteRecord(record: StoredSaveRecord): Promise<void> {
  await writeRecordOnly(record);
}

// ---------------------------------------------------------------- 信封构造

/** 一份包含全部四个组件的完整信封，用于「两个页面并发写入」场景 */
function makeFullEnvelope(simulationTick: number, revision: number): SaveEnvelope {
  const components: ComponentSnapshotMap = {
    combat: {
      providerId: "combat",
      providerVersion: 1,
      simulationTick,
      data: { hp: 55, enemies: [{ id: "e7", hp: 9 }], projectiles: [] },
    },
    spell: {
      providerId: "spell",
      providerVersion: 1,
      simulationTick,
      data: { wandSlots: ["s.fire", null, null], mana: 40, castCooldown: 0 },
    },
    world: {
      providerId: "world",
      providerVersion: 1,
      simulationTick,
      data: { seed: 4242, exploredChunks: ["0,0"], elapsedTicks: 300 },
    },
    progression: {
      providerId: "progression",
      providerVersion: 1,
      simulationTick,
      data: { level: 3, xp: 12, takenUpgrades: ["up.one"] },
    },
  };
  return createEnvelope({
    ...VERSIONS,
    runId: RUN_ID,
    simulationTick,
    revision,
    createdAt: "2026-01-01T00:00:00.000Z",
    savedAt: "2026-01-01T00:10:00.000Z",
    components,
  });
}

// ---------------------------------------------------------------- stages

export async function stageReset(): Promise<StageResult> {
  await deleteDatabase();
  // 用 databases() 查询，避免「为了探测而 open()」反而创建出一个空库
  const databases = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
  const stillThere = databases.some((entry) => entry.name === DB_NAME);
  return {
    checks: [
      check("原生 indexedDB 可用", typeof indexedDB === "object" && indexedDB !== null),
      check("清空后数据库不存在", !stillThere, "databases=" + JSON.stringify(databases.map((entry) => entry.name))),
    ],
  };
}

/**
 * 回归用例：数据库以同版本存在但缺 store 时，适配器必须自愈而不是整体不可用。
 * 这个场景只有真实浏览器能复现，内存 fake 不会走到 onupgradeneeded 的真实路径。
 */
export async function stageEmptyDatabaseRecovery(): Promise<StageResult> {
  const checks: CheckResult[] = [];

  // 造一个空的 v1 数据库：没有 store，版本与适配器默认版本相同
  const emptyDb = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DEFAULT_DATABASE_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("创建空库失败"));
  });
  const storeCount = emptyDb.objectStoreNames.length;
  emptyDb.close();
  checks.push(equal("已构造出无 store 的空库", storeCount, 0));

  // 适配器打开时必须自动补齐 store，而不是抛 NotFoundError
  const ctx = createContext();
  ctx.gate.advance(11);
  const outcome = await ctx.manager.saveNow({ runId: "run-browser-heal", reason: "manual" });
  checks.push(check("空库存在时仍能正常保存（自愈）", outcome.ok, outcome.ok ? undefined : JSON.stringify(outcome)));
  if (outcome.ok) {
    const pointer = await ctx.storage.readPointer("run-browser-heal");
    checks.push(equal("自愈后指针写入成功", pointer?.currentRevision, 1));
    const loaded = await ctx.manager.load("run-browser-heal");
    checks.push(check("自愈后存档可读回", loaded.ok && (!loaded.ok ? false : loaded.complete)));
  }

  await ctx.manager.deleteSave("run-browser-heal");
  await ctx.storage.close();
  return { checks };
}

export async function stageCreateSave(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  ctx.gate.advance(120);
  ctx.providers.combat.mutate((draft) => {
    draft.hp = 73;
    draft.enemies.push({ id: "e1", hp: 20 }, { id: "e2", hp: 12 });
  });
  ctx.providers.spell.mutate((draft) => {
    draft.mana = 12;
  });

  const outcome = await ctx.manager.saveNow({ runId: RUN_ID, reason: "manual" });
  checks.push(check("首次保存返回成功", outcome.ok, outcome.ok ? undefined : JSON.stringify(outcome)));
  if (outcome.ok) {
    checks.push(equal("信封 Tick = 120", outcome.envelope.simulationTick, 120));
    checks.push(equal("信封 revision = 1", outcome.envelope.revision, 1));
  }

  const pointer = await ctx.storage.readPointer(RUN_ID);
  checks.push(equal("指针 currentKey", pointer?.currentKey, RUN_ID + "#r1"));
  checks.push(equal("指针 previousKey 为空", pointer?.previousKey, null));
  checks.push(equal("当前冒险引用", await ctx.storage.readActiveRunId(), RUN_ID));

  const raw = await ctx.storage.readRecord(RUN_ID + "#r1");
  checks.push(check("记录可由原生 IDB 读回", raw !== null && raw.payload.length > 0));

  await ctx.storage.close();
  return { checks, state: { revision: pointer?.currentRevision ?? null } };
}

export async function stageLoadAfterReload(): Promise<StageResult> {
  const ctx = createContext();
  const loaded = await ctx.manager.loadActive();
  const checks: CheckResult[] = [];

  checks.push(check("重新打开页面后能读到存档", loaded.ok, loaded.ok ? undefined : JSON.stringify(loaded)));
  if (loaded.ok) {
    checks.push(equal("恢复到的 revision", loaded.envelope.revision, 1));
    checks.push(equal("恢复到的 Tick", loaded.envelope.simulationTick, 120));
    checks.push(check("恢复完整（complete=true）", loaded.complete));
    checks.push(equal("战斗血量已写回运行时", ctx.providers.combat.state.hp, 73));
    checks.push(equal("敌人数量已写回运行时", ctx.providers.combat.state.enemies.length, 2));
    checks.push(equal("法术法力已写回运行时", ctx.providers.spell.state.mana, 12));
  }

  await ctx.storage.close();
  return { checks };
}

export async function stageConsecutiveSaves(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  // 先读出上一版 createdAt，用于验证「重复保存不刷新 createdAt」
  const first = await ctx.manager.load(RUN_ID, { apply: false });
  const firstCreatedAt = first.ok ? first.envelope.createdAt : null;

  ctx.gate.advance(200);
  const second = await ctx.manager.saveNow({ runId: RUN_ID, reason: "auto" });
  ctx.gate.advance(300);
  const third = await ctx.manager.saveNow({ runId: RUN_ID, reason: "manual" });

  checks.push(check("第二次保存成功", second.ok));
  checks.push(check("第三次保存成功", third.ok));
  if (second.ok) checks.push(equal("第二次 Tick = 200", second.envelope.simulationTick, 200));
  if (third.ok) {
    checks.push(equal("第三次 revision = 3", third.envelope.revision, 3));
    checks.push(equal("第三次 Tick = 500", third.envelope.simulationTick, 500));
    checks.push(equal("createdAt 保持不变", third.envelope.createdAt, firstCreatedAt));
  }

  const pointer = await ctx.storage.readPointer(RUN_ID);
  checks.push(equal("currentKey = run-browser#r3", pointer?.currentKey, RUN_ID + "#r3"));
  checks.push(equal("previousKey = run-browser#r2", pointer?.previousKey, RUN_ID + "#r2"));
  checks.push(equal("currentRevision = 3", pointer?.currentRevision, 3));
  checks.push(equal("更早的 r1 已被淘汰", await ctx.storage.readRecord(RUN_ID + "#r1"), null));
  checks.push(check("r2 仍保留", (await ctx.storage.readRecord(RUN_ID + "#r2")) !== null));

  await ctx.storage.close();
  return { checks };
}

export async function stageSaveFailureSemantics(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  // 让世界组件返回 NaN：稳定序列化必须拒绝，保存必须失败
  ctx.manager.unregisterProvider("world");
  ctx.manager.registerProvider({
    id: "world",
    version: 1,
    required: true,
    capture: () => ({ seed: Number.NaN }),
  });

  const before = await ctx.storage.readPointer(RUN_ID);
  const outcome = await ctx.manager.saveNow({ runId: RUN_ID, reason: "manual" });
  const after = await ctx.storage.readPointer(RUN_ID);

  checks.push(check("序列化失败时保存返回失败", !outcome.ok));
  if (!outcome.ok) checks.push(equal("失败码", outcome.code, "serialization-failed"));
  checks.push(equal("指针未被推进", after?.currentRevision, before?.currentRevision));

  await ctx.storage.close();
  return { checks };
}

export async function stageAbortMidWrite(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const before = await ctx.storage.readPointer(RUN_ID);
  if (!before) throw new Error("缺少指针");
  const fakeRecord = createRecord(makeFullEnvelope(999, before.currentRevision + 1));
  const fakePointer: SavePointer = {
    runId: RUN_ID,
    currentKey: fakeRecord.key,
    previousKey: before.currentKey,
    currentRevision: before.currentRevision + 1,
    updatedAt: "2026-01-01T00:20:00.000Z",
  };

  const result = await abortedTransaction(fakeRecord, fakePointer);
  checks.push(equal("事务确实被中止", result, "aborted"));
  checks.push(equal("中断后指针未变化", (await ctx.storage.readPointer(RUN_ID))?.currentRevision, before.currentRevision));
  checks.push(equal("中断后新记录不存在", await ctx.storage.readRecord(fakeRecord.key), null));

  const loaded = await ctx.manager.load(RUN_ID);
  checks.push(check("中断后仍能读取上一有效版本", loaded.ok));
  if (loaded.ok) checks.push(equal("读到的是中断前的 revision", loaded.envelope.revision, before.currentRevision));

  await ctx.storage.close();
  return { checks };
}

export async function stageConstraintFailure(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const before = await ctx.storage.readPointer(RUN_ID);
  if (!before) throw new Error("缺少指针");
  const record = createRecord(makeFullEnvelope(777, before.currentRevision + 1));

  const result = await constraintFailureTransaction(record);
  checks.push(equal("引擎级约束失败导致事务回滚", result, "aborted"));
  checks.push(equal("回滚后该记录不存在", await ctx.storage.readRecord(record.key), null));
  checks.push(equal("回滚后指针未变化", (await ctx.storage.readPointer(RUN_ID))?.currentRevision, before.currentRevision));
  checks.push(check("回滚后存档仍可读取", (await ctx.manager.load(RUN_ID)).ok));

  await ctx.storage.close();
  return { checks };
}

export async function stageOrphanRecord(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const before = await ctx.storage.readPointer(RUN_ID);
  if (!before) throw new Error("缺少指针");
  const orphan = createRecord(makeFullEnvelope(555, before.currentRevision + 5));
  // 只写记录、不推进指针：真实 IDB 里这就是「写了一半」的残局
  await writeRecordOnly(orphan);

  checks.push(check("孤儿记录确实写进了原生 IDB", (await ctx.storage.readRecord(orphan.key)) !== null));
  const loaded = await ctx.manager.load(RUN_ID);
  checks.push(check("指针未推进时仍读到旧版本", loaded.ok));
  if (loaded.ok) checks.push(equal("读到的是旧 revision", loaded.envelope.revision, before.currentRevision));

  const removed = await ctx.manager.pruneOrphanRecords();
  checks.push(check("孤儿记录被回收", removed >= 1, "removed=" + String(removed)));
  checks.push(equal("孤儿记录已删除", await ctx.storage.readRecord(orphan.key), null));
  checks.push(check("有效记录未被误删", (await ctx.storage.readRecord(before.currentKey)) !== null));

  await ctx.storage.close();
  return { checks };
}

export async function stageCorruptLatest(): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const pointer = await ctx.storage.readPointer(RUN_ID);
  if (!pointer) throw new Error("缺少指针");
  const current = await ctx.storage.readRecord(pointer.currentKey);
  if (!current) throw new Error("缺少当前记录");

  // 用原始 put 截断 payload（checksum 字段保持原样），制造真实损坏
  await overwriteRecord({ ...current, payload: current.payload.slice(0, 40) });

  const list = await ctx.manager.listSaves();
  checks.push(equal("列表仍能看到该存档", list.length, 1));
  checks.push(equal("列表标记为 degraded", list[0]?.degraded, true));
  checks.push(equal("列表回退显示的 revision", list[0]?.revision, pointer.currentRevision - 1));

  const fallback = await ctx.manager.load(RUN_ID);
  checks.push(check("损坏时回退到上一有效版本", fallback.ok));
  if (fallback.ok) {
    checks.push(equal("fellBackToPrevious", fallback.fellBackToPrevious, true));
    checks.push(equal("回退版本 revision", fallback.envelope.revision, pointer.currentRevision - 1));
    checks.push(check("回退后仍完整（complete=true）", fallback.complete));
  }

  // 关键：再保存一次不得踩掉最后一份有效数据
  ctx.gate.advance(10);
  const saved = await ctx.manager.saveNow({ runId: RUN_ID, reason: "manual" });
  checks.push(check("损坏后仍可保存", saved.ok));

  const after = await ctx.storage.readPointer(RUN_ID);
  checks.push(equal("新版本 revision", after?.currentRevision, pointer.currentRevision + 1));
  checks.push(equal("previous 指向最后一份有效记录", after?.previousKey, pointer.previousKey));
  checks.push(check("最后一份有效记录仍在", (await ctx.storage.readRecord(pointer.previousKey as string)) !== null));
  checks.push(equal("损坏记录已被淘汰", await ctx.storage.readRecord(pointer.currentKey), null));

  const reload = await ctx.manager.load(RUN_ID);
  checks.push(check("损坏修复后完整可读", reload.ok && (!reload.ok ? false : reload.complete)));

  await ctx.storage.close();
  return { checks, state: { revisionAfterCorrupt: after?.currentRevision ?? null } };
}

/** 双页面冲突：读取当前指针 revision（不做任何写入） */
export async function stageReadPointer(): Promise<StageResult> {
  const ctx = createContext();
  const pointer = await ctx.storage.readPointer(RUN_ID);
  await ctx.storage.close();
  if (!pointer) throw new Error("缺少指针");
  return {
    checks: [],
    state: { revision: pointer.currentRevision, currentKey: pointer.currentKey, previousKey: pointer.previousKey },
  };
}

/**
 * 双页面冲突：以「自己读到的旧 revision」为基准提交。
 * 两个页面顺序调用时，第二个必然拿到 revision-conflict，且不得覆盖第一个的写入。
 */
export async function stageStaleWrite(expectedRevision: number, tick: number): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const pointer = await ctx.storage.readPointer(RUN_ID);
  if (!pointer) throw new Error("缺少指针");
  const envelope = makeFullEnvelope(tick, expectedRevision + 1);
  const record = createRecord(envelope);

  const result = await ctx.storage.commitSave({
    record,
    pointer: {
      runId: RUN_ID,
      currentKey: record.key,
      previousKey: pointer.currentKey,
      currentRevision: expectedRevision + 1,
      updatedAt: "2026-01-01T00:30:00.000Z",
    },
    expectedRevision,
  });

  /*
   * 这里不能把「提交被拒」判成失败：用旧 revision 提交本来就应该被拒绝。
   * 只有冲突原因不正确（比如变成成功或者变成别的错误）才算问题。
   */
  if (result.ok) {
    checks.push(check("提交被接受（首个写者）", true, "newRevision=" + String(expectedRevision + 1)));
  } else {
    checks.push(equal("提交被拒绝的原因", result.reason, "revision-conflict"));
    checks.push(
      check(
        "拒绝时报告了实际 revision",
        typeof result.actualRevision === "number" && result.actualRevision === expectedRevision + 1,
        "actualRevision=" + String(result.actualRevision),
      ),
    );
  }

  await ctx.storage.close();
  return { checks, state: { ok: result.ok, reason: result.ok ? null : result.reason, currentKey: pointer.currentKey } };
}

/** 浏览器整进程重启后：验证持久化与数据完整性 */
export async function stageVerifyPersisted(expectedRevision: number): Promise<StageResult> {
  const ctx = createContext();
  const checks: CheckResult[] = [];

  const list = await ctx.manager.listSaves();
  checks.push(equal("重启后存档列表长度", list.length, 1));
  checks.push(equal("重启后 revision", list[0]?.revision, expectedRevision));
  checks.push(equal("重启后 active 标记", list[0]?.active, true));

  const loaded = await ctx.manager.load(RUN_ID);
  checks.push(check("重启后仍能完整恢复", loaded.ok, loaded.ok ? undefined : JSON.stringify(loaded)));
  if (loaded.ok) {
    checks.push(equal("恢复到的 revision", loaded.envelope.revision, expectedRevision));
    checks.push(equal("战斗血量", ctx.providers.combat.state.hp, 55));
    checks.push(equal("世界种子", ctx.providers.world.state.seed, 4242));
    checks.push(equal("成长等级", ctx.providers.progression.state.level, 3));
    checks.push(check("complete=true", loaded.complete));
  }

  await ctx.storage.close();
  return { checks };
}

// ---------------------------------------------------------------- 分片快照 stage

const CHUNK_RUN_ID = "run-browser-chunks";
const CHUNK_TAMPER_RUN_ID = "run-browser-chunks-tamper";
const CHUNK_GENERATOR = "worldgen-browser-1";

function makeChunkWorld(): SimulatedWorld {
  return new SimulatedWorld({ radius: 2, chunkSize: 16, seed: 424242 });
}

/** 用原始 IDB 事务改写已落盘的片段字节（模拟存储损坏） */
async function tamperStoredFragment(chunkSetId: string, chunkId: string): Promise<boolean> {
  const db = await openRawDatabase();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction([STORE_CHUNKS], "readwrite");
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error ?? new Error("篡改事务被中止"));
      const store = tx.objectStore(STORE_CHUNKS);
      const key = chunkFragmentKeyOf(chunkSetId, chunkId);
      const read = store.get(key);
      read.onsuccess = () => {
        const fragment = read.result as { bytes?: Uint8Array } | undefined;
        if (!fragment?.bytes) {
          resolve(false);
          tx.abort();
          return;
        }
        const bytes = new Uint8Array(fragment.bytes);
        bytes[0] = (bytes[0] ?? 0) ^ 0xff;
        store.put({ ...fragment, bytes }, key);
      };
    });
  } finally {
    db.close();
  }
}

/** 真实 IndexedDB + 真实 CompressionStream：写入分片快照 */
export async function stageChunkedSave(): Promise<StageResult> {
  const checks: CheckResult[] = [];
  const storage = new IndexedDbChunkStorage();
  const world = makeChunkWorld();
  world.edit("chunk:0:0", { tiles: 40 });
  world.edit("chunk:1:-1", { tiles: 24 });
  world.advance(3600);

  const service = new ChunkedSaveService({ storage, codec: createDeflateRawCodec() });
  const outcome = await service.save({
    runId: CHUNK_RUN_ID,
    simulationTick: world.tick,
    provider: createSimulatedChunkProvider(world),
    worldGeneratorVersion: CHUNK_GENERATOR,
  });
  checks.push(check("分片保存成功", outcome.ok, outcome.ok ? undefined : JSON.stringify(outcome)));
  if (!outcome.ok) {
    await storage.close();
    return { checks };
  }

  checks.push(equal("区块总数", outcome.manifest.chunkCount, 25));
  checks.push(equal("已修改区块数", outcome.manifest.modifiedCount, 2));
  checks.push(equal("未修改区块数", outcome.manifest.pristineCount, 23));
  checks.push(equal("压缩编码", outcome.stats.encoding, "json+deflate-raw"));
  checks.push(
    check(
      "压缩确实生效（落盘 < 原始）",
      outcome.stats.storedBytes < outcome.stats.rawBytes,
      formatBytes(outcome.stats.rawBytes) + " → " + formatBytes(outcome.stats.storedBytes),
    ),
  );

  const pointer = await storage.readChunkPointer(CHUNK_RUN_ID);
  checks.push(equal("分片指针指向本代 set", pointer?.currentSetId, outcome.manifest.chunkSetId));
  const modified = outcome.manifest.chunks.find((chunk) => chunk.kind === "modified");
  const fragment = modified ? await storage.readFragment(pointer?.currentSetId ?? "", modified.chunkId) : null;
  checks.push(check("片段可从原生 IDB 读回", fragment !== null && fragment.bytes.byteLength > 0));

  await storage.close();
  return {
    checks,
    state: {
      digest: world.digest(),
      chunkSetId: outcome.manifest.chunkSetId,
      rawBytes: outcome.stats.rawBytes,
      storedBytes: outcome.stats.storedBytes,
      ratio: Number(outcome.stats.compressionRatio.toFixed(4)),
    },
  };
}

/** 真实 IndexedDB：把分片快照恢复到一个全新世界并比对状态摘要 */
export async function stageChunkedRestore(): Promise<StageResult> {
  const checks: CheckResult[] = [];
  const storage = new IndexedDbChunkStorage();
  const world = makeChunkWorld();
  const pristineDigest = world.digest();
  const service = new ChunkedSaveService({ storage });

  const restored = await service.restore({
    runId: CHUNK_RUN_ID,
    provider: createSimulatedChunkProvider(world),
    requireComplete: true,
    worldGeneratorVersion: CHUNK_GENERATOR,
  });
  checks.push(check("分片恢复成功", restored.ok, restored.ok ? undefined : JSON.stringify(restored)));
  if (restored.ok) {
    checks.push(check("恢复完整（complete）", restored.complete));
    checks.push(equal("恢复了 2 个已修改区块", restored.restoredChunks, 2));
    checks.push(equal("重建了 23 个未修改区块", restored.regeneratedChunks, 23));
    checks.push(check("未修改区块确实被重建（摘要已变化）", world.digest() !== pristineDigest));
    checks.push(equal("已修改区块内容写回", world.isModified("chunk:0:0"), true));
  }

  await storage.close();
  return { checks, state: { digestAfterRestore: world.digest() } };
}

/** 真实 IndexedDB：用旧 revision 提交分片快照必须冲突 */
export async function stageChunkedStaleCommit(): Promise<StageResult> {
  const checks: CheckResult[] = [];
  const storage = new IndexedDbChunkStorage();
  const pointer = await storage.readChunkPointer(CHUNK_RUN_ID);
  if (!pointer) throw new Error("缺少分片指针");
  const manifest = await storage.readManifest(pointer.currentSetId);
  if (!manifest) throw new Error("缺少 manifest");

  const stale = await storage.commitChunkSet({
    manifest,
    fragments: [],
    pointer: { ...pointer, currentRevision: pointer.currentRevision },
    expectedRevision: pointer.currentRevision - 1,
  });
  checks.push(check("旧 revision 提交被拒绝", !stale.ok));
  if (!stale.ok) checks.push(equal("失败原因", stale.reason, "revision-conflict"));
  checks.push(equal("指针未被改动", (await storage.readChunkPointer(CHUNK_RUN_ID))?.currentSetId, pointer.currentSetId));

  await storage.close();
  return { checks };
}

/** 真实 IndexedDB：篡改片段后正式恢复必须失败 */
export async function stageChunkedTamper(): Promise<StageResult> {
  const checks: CheckResult[] = [];
  const storage = new IndexedDbChunkStorage();
  const world = makeChunkWorld();
  world.edit("chunk:-1:1", { tiles: 12 });
  const service = new ChunkedSaveService({ storage, codec: createDeflateRawCodec() });
  const saved = await service.save({
    runId: CHUNK_TAMPER_RUN_ID,
    simulationTick: world.tick,
    provider: createSimulatedChunkProvider(world),
    worldGeneratorVersion: CHUNK_GENERATOR,
  });
  checks.push(check("准备数据：分片保存成功", saved.ok));
  if (!saved.ok) {
    await storage.close();
    return { checks };
  }

  const modified = saved.manifest.chunks.find((chunk) => chunk.kind === "modified");
  if (!modified) throw new Error("缺少已修改区块");
  checks.push(check("片段已用原生 IDB 改写", await tamperStoredFragment(saved.manifest.chunkSetId, modified.chunkId)));

  const freshWorld = makeChunkWorld();
  const restored = await service.restore({
    runId: CHUNK_TAMPER_RUN_ID,
    provider: createSimulatedChunkProvider(freshWorld),
    requireComplete: true,
    allowFallback: false,
    worldGeneratorVersion: CHUNK_GENERATOR,
  });
  checks.push(check("篡改后正式恢复失败", !restored.ok, restored.ok ? "竟然成功了" : undefined));
  if (!restored.ok) {
    checks.push(
      check(
        "报告了校验/内容类问题",
        restored.report.issues.some(
          (issue) => issue.code === "checksum-mismatch" || issue.code === "raw-checksum-mismatch" || issue.code === "decode-failed",
        ),
        restored.report.issues.map((issue) => issue.code).join(","),
      ),
    );
  }

  await storage.close();
  return { checks };
}

/** 浏览器重启后：分片快照仍在且恢复出的世界摘要与保存时一致 */
export async function stageChunkedVerify(expectedDigest: string): Promise<StageResult> {
  const checks: CheckResult[] = [];
  const storage = new IndexedDbChunkStorage();
  const world = makeChunkWorld();
  const service = new ChunkedSaveService({ storage });
  const restored = await service.restore({
    runId: CHUNK_RUN_ID,
    provider: createSimulatedChunkProvider(world),
    requireComplete: true,
    worldGeneratorVersion: CHUNK_GENERATOR,
  });
  checks.push(check("重启后分片快照仍可恢复", restored.ok, restored.ok ? undefined : JSON.stringify(restored)));
  if (restored.ok) checks.push(equal("恢复后世界摘要与保存时一致", world.digest(), expectedDigest));

  await storage.close();
  return { checks };
}

/** 页面侧总入口：run.mjs 通过这个对象调用各 stage */
export const suite = {
  stageReset,
  stageEmptyDatabaseRecovery,
  stageCreateSave,
  stageLoadAfterReload,
  stageConsecutiveSaves,
  stageSaveFailureSemantics,
  stageAbortMidWrite,
  stageConstraintFailure,
  stageOrphanRecord,
  stageCorruptLatest,
  stageReadPointer,
  stageStaleWrite,
  stageVerifyPersisted,
  stageChunkedSave,
  stageChunkedRestore,
  stageChunkedStaleCommit,
  stageChunkedTamper,
  stageChunkedVerify,
};

(globalThis as unknown as { SpellweftSaveBrowserSuite: typeof suite }).SpellweftSaveBrowserSuite = suite;
