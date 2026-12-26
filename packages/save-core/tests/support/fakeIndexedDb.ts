/**
 * 内存版 IndexedDB（仅实现 save-core 用到的子集）。
 *
 * 为什么不用 fake-indexeddb 之类的依赖：本仓库处在离线/多 worktree 并行开发状态，
 * 存档适配器本身只用到 open / transaction / get / put / delete / getAll / getAllKeys，
 * 自己实现一个严格遵循「事务成功才提交、abort 全回滚」语义的假实现，
 * 反而能精确注入「写到一半断电」的场景，并且零依赖、零安装。
 */

type StoreName = string;

interface FakeOp {
  store: StoreName;
  type: "get" | "put" | "delete" | "getAll" | "getAllKeys";
  key?: string;
  value?: unknown;
  request: FakeRequest<unknown>;
}

class FakeRequest<T> {
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  result: T | undefined = undefined;
  error: Error | null = null;
}

function clone<T>(value: T): T {
  if (value === undefined) return value;
  // 真实 IndexedDB 用的是结构化克隆：Uint8Array 等二进制值必须原样保留类型。
  // 之前用 JSON 往返实现，会把 chunk 片段的 bytes 变成普通对象，
  // 导致分片存储的测试测不到真实行为。
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

class FakeObjectStore {
  readonly #tx: FakeTransaction;
  readonly #name: StoreName;

  constructor(tx: FakeTransaction, name: StoreName) {
    this.#tx = tx;
    this.#name = name;
  }

  get(key: string): FakeRequest<unknown> {
    return this.#tx.enqueue({ store: this.#name, type: "get", key });
  }

  put(value: unknown, key: string): FakeRequest<unknown> {
    return this.#tx.enqueue({ store: this.#name, type: "put", key, value });
  }

  delete(key: string): FakeRequest<unknown> {
    return this.#tx.enqueue({ store: this.#name, type: "delete", key });
  }

  getAll(): FakeRequest<unknown[]> {
    return this.#tx.enqueue({ store: this.#name, type: "getAll" }) as FakeRequest<unknown[]>;
  }

  getAllKeys(): FakeRequest<string[]> {
    return this.#tx.enqueue({ store: this.#name, type: "getAllKeys" }) as FakeRequest<string[]>;
  }
}

class FakeTransaction {
  readonly storeNames: string[];
  readonly mode: "readonly" | "readwrite";
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error: Error | null = null;

  readonly #db: FakeDatabase;
  readonly #ops: FakeOp[] = [];
  // 事务内的写缓冲：只有事务成功才合并回数据库，abort 时整体丢弃
  readonly #staged = new Map<StoreName, Map<string, unknown>>();
  #scheduled = false;
  #finished = false;

  constructor(db: FakeDatabase, storeNames: string[], mode: "readonly" | "readwrite") {
    this.#db = db;
    this.storeNames = storeNames;
    this.mode = mode;
    for (const name of storeNames) this.#staged.set(name, new Map());
  }

  get objectStoreNames(): string[] {
    return this.storeNames;
  }

  objectStore(name: string): FakeObjectStore {
    if (!this.storeNames.includes(name)) {
      throw new Error("事务未包含 store：" + name);
    }
    return new FakeObjectStore(this, name);
  }

  abort(): void {
    if (this.#finished) return;
    this.#finish(false);
  }

  enqueue(op: Omit<FakeOp, "request">): FakeRequest<unknown> {
    if (this.#finished) throw new Error("事务已结束");
    const request = new FakeRequest<unknown>();
    this.#ops.push({ ...op, request });
    this.#schedule();
    return request;
  }

  #schedule(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => this.#drain());
  }

  #drain(): void {
    this.#scheduled = false;
    if (this.#finished) return;
    while (this.#ops.length > 0) {
      const op = this.#ops.shift() as FakeOp;
      if (this.#db.shouldFail(op)) {
        this.error = new Error("注入故障：" + op.type + " " + String(op.key));
        op.request.error = this.error;
        op.request.onerror?.();
        this.#finish(false);
        return;
      }
      this.#applyOp(op);
      op.request.onsuccess?.();
    }
    // 所有请求处理完后自动提交（真实 IDB 在没有新请求时也是这个时机）
    this.#finish(true);
  }

  #applyOp(op: FakeOp): void {
    const staged = this.#staged.get(op.store) as Map<string, unknown>;
    const committed = this.#db.store(op.store);
    switch (op.type) {
      case "get": {
        // 先看写缓冲，再看已提交数据（读自己的写）
        const key = op.key as string;
        op.request.result = staged.has(key) ? clone(staged.get(key)) : clone(committed.get(key));
        return;
      }
      case "put": {
        staged.set(op.key as string, clone(op.value));
        op.request.result = op.key;
        return;
      }
      case "delete": {
        staged.set(op.key as string, undefined);
        op.request.result = undefined;
        return;
      }
      case "getAll": {
        const merged = new Map(committed);
        for (const [key, value] of staged) {
          if (value === undefined) merged.delete(key);
          else merged.set(key, value);
        }
        op.request.result = Array.from(merged.values()).map((value) => clone(value));
        return;
      }
      case "getAllKeys": {
        const merged = new Map(committed);
        for (const [key, value] of staged) {
          if (value === undefined) merged.delete(key);
          else merged.set(key, value);
        }
        op.request.result = Array.from(merged.keys());
        return;
      }
      default:
        throw new Error("未实现的操作");
    }
  }

  #finish(success: boolean): void {
    // 事务只能结束一次：abort 之后残留的 drain 微任务不能再触发 oncomplete
    if (this.#finished) return;
    this.#finished = true;
    if (success) {
      for (const [store, staged] of this.#staged) {
        const committed = this.#db.store(store);
        for (const [key, value] of staged) {
          if (value === undefined) committed.delete(key);
          else committed.set(key, value);
        }
      }
      this.oncomplete?.();
    } else {
      // abort：丢弃写缓冲，数据库保持原样
      this.onabort?.();
    }
  }
}

class FakeDatabase {
  readonly name: string;
  readonly version: number;
  onversionchange: (() => void) | null = null;
  readonly #stores = new Map<StoreName, Map<string, unknown>>();
  readonly #failOn: (op: { store: string; type: string; key?: unknown }) => boolean;

  constructor(name: string, version: number, failOn: (op: { store: string; type: string; key?: unknown }) => boolean) {
    this.name = name;
    this.version = version;
    this.#failOn = failOn;
  }

  get objectStoreNames(): { contains: (name: string) => boolean; length: number } {
    const names = Array.from(this.#stores.keys());
    return { contains: (name: string) => this.#stores.has(name), length: names.length };
  }

  createObjectStore(name: string): void {
    if (!this.#stores.has(name)) this.#stores.set(name, new Map());
  }

  store(name: string): Map<string, unknown> {
    const store = this.#stores.get(name);
    if (!store) throw new Error("store 不存在：" + name);
    return store;
  }

  shouldFail(op: { store: string; type: string; key?: unknown }): boolean {
    return this.#failOn(op);
  }

  transaction(storeNames: string | string[], mode: "readonly" | "readwrite" = "readonly"): FakeTransaction {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    return new FakeTransaction(this, names, mode);
  }

  close(): void {
    this.onversionchange?.();
  }
}

export interface FakeIndexedDbOptions {
  /** 注入写入故障：返回 true 时该操作失败并导致所在事务回滚 */
  failOn?: (op: { store: string; type: string; key?: unknown }) => boolean;
}

class FakeFactory {
  readonly #databases = new Map<string, FakeDatabase>();
  readonly #failOn: (op: { store: string; type: string; key?: unknown }) => boolean;

  constructor(options: FakeIndexedDbOptions) {
    this.#failOn = options.failOn ?? (() => false);
  }

  open(name: string, version = 1): FakeRequest<FakeDatabase> {
    const request = new FakeRequest<FakeDatabase>();
    let db = this.#databases.get(name);
    const isNew = !db;
    if (!db) {
      db = new FakeDatabase(name, version, this.#failOn);
      this.#databases.set(name, db);
    }
    queueMicrotask(() => {
      request.result = db as FakeDatabase;
      if (isNew) {
        // 与真实 IDB 一样：新库先触发 upgradeneeded，再由调用方建 store
        const upgradeneeded = (request as unknown as { onupgradeneeded?: () => void }).onupgradeneeded;
        upgradeneeded?.();
      }
      request.onsuccess?.();
    });
    return request;
  }

  deleteDatabase(name: string): FakeRequest<undefined> {
    const request = new FakeRequest<undefined>();
    this.#databases.delete(name);
    queueMicrotask(() => request.onsuccess?.());
    return request;
  }
}

export function createFakeIndexedDb(options: FakeIndexedDbOptions = {}): IDBFactory {
  return new FakeFactory(options) as unknown as IDBFactory;
}
