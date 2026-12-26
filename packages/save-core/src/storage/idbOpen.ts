import { SAVE_DATABASE_STORES, ensureSaveStores } from "./idbSchema";

/**
 * IndexedDB 连接管理。
 *
 * 抽出来给「信封存档适配器」和「chunk 分片适配器」共用：
 * 打开逻辑里有好几个只有真机才会踩到的坑（见下面的注释），
 * 复制两份必然有一份会漏掉某个修复。
 */

export interface IdbConnectionOptions {
  /** 注入 IDBFactory；测试用内存实现替换，生产默认取 globalThis.indexedDB */
  factory: IDBFactory | null;
  databaseName: string;
  databaseVersion: number;
  /** 打开数据库的超时时间（毫秒）；被其他标签页阻塞时用来兜底报错 */
  openTimeoutMs?: number;
}

export class IndexedDbUnavailableError extends Error {
  constructor(message = "当前环境不支持 IndexedDB，无法使用 IndexedDB 存档适配器") {
    super(message);
    this.name = "IndexedDbUnavailableError";
  }
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 请求失败"));
  });
}

/**
 * 事务完成信号。
 * 必须在发起请求前就挂上：如果等拿到请求结果再挂，事务可能已经完成，
 * oncomplete 永远不会触发，调用方会永久挂起。
 */
export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB 事务被中止"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB 事务失败"));
  });
}

/**
 * 判断某个错误是不是「存储空间不足」。
 * 浏览器抛的是 DOMException("QuotaExceededError")；不同引擎的 name/code 不完全一致，
 * 这里同时看 name 与 code（22 是 QuotaExceededError 的历史码），
 * 因为「空间不足」必须明确失败，绝不能被当成普通写失败吞掉。
 */
export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
  if (candidate.name === "QuotaExceededError" || candidate.name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
  if (candidate.code === 22) return true;
  return typeof candidate.message === "string" && /quota/i.test(candidate.message);
}

export class IdbConnection {
  readonly #factory: IDBFactory | null;
  readonly #databaseName: string;
  readonly #databaseVersion: number;
  readonly #openTimeoutMs: number;
  #dbPromise: Promise<IDBDatabase> | null = null;
  /** 当前持有的真实连接；close() 靠它，不靠 #dbPromise（见 get() 注释） */
  #liveDb: IDBDatabase | null = null;

  constructor(options: IdbConnectionOptions) {
    this.#factory = options.factory;
    this.#databaseName = options.databaseName;
    this.#databaseVersion = options.databaseVersion;
    this.#openTimeoutMs = options.openTimeoutMs ?? 10000;
  }

  get databaseName(): string {
    return this.#databaseName;
  }

  get databaseVersion(): number {
    return this.#databaseVersion;
  }

  /**
   * 拿到可用连接。
   *
   * 用独立的 #liveDb 记录「已建立的真实连接」，而不是靠 #dbPromise 反查：
   * 打开过程中如果发生版本修复，promise 字段会被重置，
   * 靠它反查会导致 close() 提前返回、连接泄漏，
   * 进而让其他页面/测试的 deleteDatabase 或版本升级被永久阻塞（真机踩过）。
   */
  async get(): Promise<IDBDatabase> {
    if (this.#liveDb) return this.#liveDb;
    if (!this.#dbPromise) {
      this.#dbPromise = this.#openDatabase();
      // 打开失败时清空缓存，让下次调用可以重试（例如用户刚退出隐私模式）
      this.#dbPromise.catch(() => {
        this.#dbPromise = null;
      });
    }
    const db = await this.#dbPromise;
    this.#liveDb = db;
    return db;
  }

  /**
   * 打开数据库，并保证所有需要的 store 都存在。
   *
   * 真实浏览器里的坑：如果数据库已经以**同一版本**存在，但里面没有需要的 store
   * （被别的脚本创建过空库，或上一次升级被中断），open() 不会再触发 onupgradeneeded，
   * 于是每个事务都抛 NotFoundError，存档功能整体不可用。这里打开后自检一次，缺 store 就抬版本重建。
   */
  async #openDatabase(): Promise<IDBDatabase> {
    const db = await this.#openWithVersion(this.#databaseVersion);
    if (this.#hasAllStores(db)) return db;

    const repairVersion = db.version + 1;
    db.close();
    return this.#openWithVersion(repairVersion);
  }

  #hasAllStores(db: IDBDatabase): boolean {
    return SAVE_DATABASE_STORES.every((store) => db.objectStoreNames.contains(store));
  }

  #resolveFactory(): IDBFactory {
    if (this.#factory) return this.#factory;
    const candidate = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!candidate) throw new IndexedDbUnavailableError();
    return candidate;
  }

  #openWithVersion(version: number): Promise<IDBDatabase> {
    const factory = this.#resolveFactory();
    return new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.#databaseName, version);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }

      // 其他标签页占着连接时 open 会长时间挂起；加超时，避免调用方永久 awaiting
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(
          new Error(
            "打开存档数据库超时：可能被其他标签页的连接阻塞（数据库 " +
              this.#databaseName +
              " v" +
              String(version) +
              "）",
          ),
        );
      }, this.#openTimeoutMs);

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      request.onupgradeneeded = () => {
        ensureSaveStores(request.result);
      };

      request.onsuccess = () => {
        const db = request.result;
        // 其他标签页要升级数据库版本时会发 versionchange：立刻让出连接，
        // 否则那个标签页会一直 blocked，用户看到的是「存档一直打不开」
        db.onversionchange = () => {
          db.close();
          this.#liveDb = null;
          this.#dbPromise = null;
        };
        finish(() => resolve(db));
      };

      request.onerror = () => {
        finish(() => reject(new Error("无法打开存档数据库：" + String(request.error?.message ?? "unknown"))));
      };

      request.onblocked = () => {
        // 有其他标签页占着旧连接：这里不立刻失败，交给上面的超时兜底
      };
    });
  }

  async close(): Promise<void> {
    const db = this.#liveDb;
    this.#liveDb = null;
    this.#dbPromise = null;
    if (!db) return;
    try {
      db.close();
    } catch {
      // 连接可能已被 versionchange 关闭，忽略
    }
  }
}
