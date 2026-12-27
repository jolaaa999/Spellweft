/**
 * 存档适配层：复用 @spellweft/save-core 的 SaveEnvelope + IndexedDB。
 *
 * 本轮只接一个组件（hub.profile）：局外进度、研究、历史、设置。
 * 局内战斗/世界的精确恢复需要 Combat/World 自身实现 SnapshotProvider，属跨模块依赖，
 * 冒险的冷读与区块由 AdventureSaveService 单独负责。
 */
import {
  IndexedDbSaveAdapter,
  SaveManager,
  decodeRecord,
  strictVersionPolicy,
  toVersionManifest,
  type SaveVersionManifest,
  type SnapshotProvider,
  type SaveOutcome,
} from "@spellweft/save-core";
import { SAVE_VERSIONS } from "../../game/save/version";
import type { HubProfile } from "../data/content";
import { ProfileStorage } from "./profileStorage";
import { ProfileAccessError } from "./profileAccess";

export const HUB_COMPONENT_ID = "hub.profile";
export const HUB_COMPONENT_VERSION = 1;

/**
 * 大厅档案与冒险存档共用同一份版本清单。
 *
 * 这里原本手抄了一套 "game-data.1 / worldgen.0.2 / world-runtime.0.4 / spell-core.0.4"，
 * 与 game/save/version.ts 的 SAVE_VERSIONS（game-data@1 / worldgen-core@2 / world-core@2 /
 * spell-core@3）不一致。两者写进同一个 IndexedDB（spellweft-saves），
 * 于是冒险读档时会把大厅记录扫进候选、按自己的清单判成 incompatible，
 * 报「没有可用记录」—— 存档其实完好，是版本清单分叉导致的误判（ISSUE-20261102-002）。
 * 版本只能有一个来源，这里直接复用。
 */
const VERSIONS: SaveVersionManifest = SAVE_VERSIONS;
import { HUB_RUN_PREFIX } from "./saveMarker";

/**
 * 改动前的档案键归一化（P1-1 兼容用）。
 *
 * 含 `@`／非 ASCII／超 80 字符／恰好叫 `local` 的账号，新实现会加 `.shortHash` 后缀；
 * 升级后新键没有档，旧档还躺在按这里算出的 legacy 键上，必须能回退读到它。
 * 这个函数只描述「历史行为」，不要再往里加新规则。
 */
export function legacyProfileRunIdFor(accountId: string | null): string {
  const raw = accountId ?? "local";
  const safe = raw.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 80) || "local";
  return HUB_RUN_PREFIX + safe;
}

/** 档案读取结果：来源、是否已迁移到新键 */
export interface ProfileLoadOutcome {
  profile: HubProfile | null;
  source: "new" | "legacy" | "none";
  migrated: boolean;
}

/**
 * 读档案：新键优先，未命中回退 legacy 键；命中 legacy 时立刻迁到新键。
 *
 * 迁移原则（P1-1）：只有新键写入成功才算迁移完成；无论成功与否都不删除旧键，
 * 写失败下次启动会再试一次 —— 宁可重复迁移，也不能让旧档孤儿化或凭空消失。
 */
export async function loadProfileWithFallback(input: {
  accountId: string | null;
  loadNew: () => Promise<HubProfile | null>;
  loadLegacy: () => Promise<HubProfile | null>;
  saveNew: (profile: HubProfile) => Promise<{ ok: boolean }>;
}): Promise<ProfileLoadOutcome> {
  // null 只表示没有指针。任何读取故障都应中止，不能把旧键当成覆盖现有档案的依据。
  const fresh = await input.loadNew();
  if (fresh) return { profile: fresh, source: "new", migrated: false };

  const legacy = await input.loadLegacy();
  if (!legacy) return { profile: null, source: "none", migrated: false };

  let migrated = false;
  try {
    const outcome = await input.saveNew(legacy);
    migrated = outcome.ok === true;
  } catch {
    // 写失败：保留旧键，等下次启动重试
    migrated = false;
  }
  return { profile: legacy, source: "legacy", migrated };
}

export interface SaveAdapter {
  runId: string;
  /** 临时内存可用于演示，不能证明本地持久化已成功。 */
  durable?: boolean;
  load(): Promise<HubProfile | null>;
  close?(): Promise<void>;
  save(profile: HubProfile): Promise<SaveOutcome>;
}

export async function createSaveAdapter(
  runId: string,
  getProfile: () => HubProfile | null,
): Promise<SaveAdapter> {
  let restored: HubProfile | null = null;
  let writing: HubProfile | null = null;
  let queue = Promise.resolve();

  const provider: SnapshotProvider<HubProfile> = {
    id: HUB_COMPONENT_ID,
    version: HUB_COMPONENT_VERSION,
    required: true,
    capture: () => {
      const profile = writing ?? getProfile();
      if (!profile) throw new Error("没有可保存的大厅档案");
      return writing ?? JSON.parse(JSON.stringify(profile)) as HubProfile;
    },
    validate: (data) => {
      const value = data as HubProfile | null;
      if (!value || value.version !== 1 || typeof value.nickname !== "string" || !value.meta) {
        return { ok: false, message: "大厅档案结构不完整" };
      }
      return { ok: true };
    },
    restore: (snapshot) => {
      restored = snapshot.data;
    },
  };

  const storage = new IndexedDbSaveAdapter();
  const guarded = new ProfileStorage(storage);
  const manager = new SaveManager({
    storage: guarded,
    versions: VERSIONS,
    gate: {
      // 大厅不是模拟世界：Tick 恒为 0，采集期间不会推进
      getTick: () => 0,
      pause: () => () => {},
    },
  });
  manager.registerProvider(provider);

  return {
    runId,
    durable: true,
    async close() {
      await queue;
      await storage.close();
    },
    async load() {
      const task = queue.then(async () => {
        try {
          restored = null;
          const outcome = await manager.load(runId, { requireComplete: true });
          if (!outcome.ok) {
            const code = outcome.report.code;
            if (code === "not-found") {
              guarded.acceptLoad();
              return null;
            }
            if (code === "incompatible" || code === "migration-failed") throw new ProfileAccessError("version");
            throw new ProfileAccessError("invalid");
          }
          if (!outcome.complete || !outcome.applied || !restored) throw new ProfileAccessError("invalid");
          if (outcome.fellBackToPrevious) {
            // 旧记录可以救回坏块；当前记录本身完好但版本不同则必须保护，不能从过期备份反向覆盖。
            const head = await storage.readPointer(runId);
            const current = head && await storage.readRecord(head.currentKey);
            const decoded = current && decodeRecord(current);
            if (decoded?.ok && !strictVersionPolicy.check(toVersionManifest(decoded.envelope), VERSIONS).compatible) {
              throw new ProfileAccessError("version");
            }
          }
          guarded.acceptLoad();
          return restored;
        } catch (error) {
          if (error instanceof ProfileAccessError) throw error;
          throw new ProfileAccessError("read");
        }
      });
      queue = task.then(() => undefined, () => undefined);
      return task;
    },
    async save(profile) {
      // 在调用时脱离 Vue 代理。每个档案依次读指针、采集和提交，后来的请求不会覆盖正在写的那一份。
      const snapshot = JSON.parse(JSON.stringify(profile)) as HubProfile;
      const task = queue.then(async () => {
        writing = snapshot;
        try {
          return await manager.saveNow({ runId, reason: "manual" });
        } finally {
          writing = null;
        }
      });
      queue = task.then(() => undefined, () => undefined);
      return task;
    },
  };
}

/** 本地单机档案的固定槽位（与云端账号档案分开；同一浏览器一份单机档） */
export const HUB_LOCAL_PROFILE_RUN_ID = HUB_RUN_PREFIX + "local";

/**
 * 归一化会改变身份时用来防撞的短哈希（FNV-1a 32bit）。
 *
 * 为什么不直接用计数/随机：runId 必须是稳定字符串，刷新后还要指向同一份档案。
 */
function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * 档案落盘的身份键（A3）：账号优先，本地模式用固定槽位。
 *
 * 归一化（去掉非法字符 / 截断 80 字符）会把不同的账号映射到同一个键，
 * 从而让两份档案互相覆盖。凡是归一化改变了身份的账号都追加短哈希；
 * "local" 是单机档保留字，账号叫 local 时同样避开。
 */
export function profileRunIdFor(accountId: string | null): string {
  if (!accountId) return HUB_LOCAL_PROFILE_RUN_ID;
  const safe = accountId.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 80);
  const collides = safe !== accountId || safe === "" || safe === "local";
  if (!collides) return HUB_RUN_PREFIX + safe;
  return HUB_RUN_PREFIX + (safe || "acct") + "." + shortHash(accountId);
}
