import { SaveManager, type SimulationGate } from "../../src/saveManager";
import { MemorySaveStorage, type MemorySaveStorageOptions } from "../../src/storage/memory";
import { createTestWorldProviders } from "../../src/testing/testProviders";
import type { SaveVersionManifest } from "../../src/version";
import { SAVE_SCHEMA_VERSION } from "../../src/version";
import type { MigrationRegistry } from "../../src/migration";
import type { RestorePolicy } from "../../src/snapshot";
import type { VersionPolicy } from "../../src/version";
import type { SaveStorageAdapter } from "../../src/storage/types";

/**
 * 测试用模拟时钟闸门。
 * advance() 尊重暂停（模拟真实主循环：暂停时不再 step），
 * forceAdvance() 无视暂停，用来构造「采集期间世界仍在推进」的坏场景。
 */
export class TestGate implements SimulationGate {
  tick = 0;
  pauseCount = 0;
  paused = 0;

  getTick(): number {
    return this.tick;
  }

  pause(): () => void {
    this.paused += 1;
    this.pauseCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.paused -= 1;
    };
  }

  advance(ticks = 1): boolean {
    if (this.paused > 0) return false;
    this.tick += ticks;
    return true;
  }

  forceAdvance(ticks = 1): void {
    this.tick += ticks;
  }
}

export function testVersions(overrides: Partial<SaveVersionManifest> = {}): SaveVersionManifest {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    gameContentVersion: "content-1",
    worldGeneratorVersion: "worldgen-1",
    worldSimulationVersion: "worldsim-1",
    spellEngineVersion: "spell-1",
    ...overrides,
  };
}

export interface HarnessOptions {
  versions?: Partial<SaveVersionManifest>;
  storage?: SaveStorageAdapter;
  storageOptions?: MemorySaveStorageOptions;
  migrations?: MigrationRegistry;
  versionPolicy?: VersionPolicy;
  restorePolicy?: RestorePolicy;
  /** 固定时钟，保证 savedAt 可预测 */
  startTime?: string;
}

export interface Harness {
  manager: SaveManager;
  gate: TestGate;
  storage: SaveStorageAdapter;
  providers: ReturnType<typeof createTestWorldProviders>;
}

export function createHarness(options: HarnessOptions = {}): Harness {
  const gate = new TestGate();
  const storage = options.storage ?? new MemorySaveStorage(options.storageOptions);
  const providers = createTestWorldProviders();
  let clock = Date.parse(options.startTime ?? "2026-01-01T00:00:00.000Z");
  let step = 0;

  const manager = new SaveManager({
    storage,
    versions: testVersions(options.versions),
    gate,
    migrations: options.migrations,
    versionPolicy: options.versionPolicy,
    restorePolicy: options.restorePolicy,
    // 每次读取都前进 1 秒：既能保证 savedAt 递增，又让断言可预测
    now: () => {
      step += 1;
      return new Date(clock + step * 1000);
    },
    createCaptureId: () => "cap-" + String(step),
  });

  manager.registerProvider(providers.combat);
  manager.registerProvider(providers.spell);
  manager.registerProvider(providers.world);
  manager.registerProvider(providers.progression);

  return { manager, gate, storage, providers };
}
