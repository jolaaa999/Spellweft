import { describe, expect, it } from "vitest";
import { MemorySaveStorage, encodeEnvelope, type StoredSaveRecord } from "@spellweft/save-core";

import {
  classifyAdventurePointers,
  collectLegacyVersionRuns,
  probeAdventureSave,
} from "../src/hub/adapters/adventureProbe";
import { SAVE_VERSIONS } from "../src/game/save/version";

/**
 * 六态可达性（Tester E 的真机发现）：版本不兼容不能被「损坏」吞掉。
 *
 * 两条相反的风险都要守住：
 * 正：schemaVersion 不同 → version-incompatible（旧版本存档 / 未来版本存档）；
 * 反：校验和不符、结构缺失、指针悬空 → 仍然 corrupt，不许被版本判定洗白。
 */

type Summary = {
  runId: string;
  valid: boolean;
  degraded: boolean;
  schemaVersion: number;
  gameContentVersion: string;
  componentIds: string[];
  savedAt?: string;
  simulationTick?: number;
  revision?: number;
};

function summary(over: Partial<Summary> = {}): Summary {
  return {
    runId: "run.seed-abc",
    valid: true,
    degraded: false,
    schemaVersion: SAVE_VERSIONS.schemaVersion,
    gameContentVersion: SAVE_VERSIONS.gameContentVersion,
    componentIds: ["world.chunks"],
    savedAt: new Date(0).toISOString(),
    simulationTick: 10,
    revision: 2,
    ...over,
  };
}

const pointer = { runId: "run.seed-abc" };

describe("版本不兼容态可达（正）", () => {
  it("schemaVersion 高于当前（999）→ version-incompatible，并指认 runId", () => {
    const result = classifyAdventurePointers([pointer], [summary({ schemaVersion: 999 })] as never, []);
    expect(result.state).toBe("version-incompatible");
    expect(result.runId).toBe("run.seed-abc");
    expect(result.available).toBe(false);
  });

  it("schemaVersion 低于当前（旧版本）→ 同为 version-incompatible", () => {
    const result = classifyAdventurePointers(
      [pointer],
      [summary({ schemaVersion: SAVE_VERSIONS.schemaVersion - 1 })] as never,
      [],
    );
    expect(result.state).toBe("version-incompatible");
  });

  it("结构解不出来的旧版本记录：索引 schemaVersion 不同 → 也算 version-incompatible（E 的场景）", () => {
    const result = classifyAdventurePointers(
      [pointer],
      [],
      [],
      new Set(["run.seed-abc"]),
    );
    expect(result.state).toBe("version-incompatible");
    expect(result.runId).toBe("run.seed-abc");
  });

  it("当前版本且结构完好 → valid（不能把正常档误判成不兼容）", () => {
    const result = classifyAdventurePointers([pointer], [summary()] as never, []);
    expect(result.state).toBe("valid");
  });
});

describe("真损坏不被误判成版本不兼容（反）", () => {
  it("degraded（current 坏了，靠 previous 兜底）→ corrupt，即使 schemaVersion 异常", () => {
    const result = classifyAdventurePointers(
      [pointer],
      [summary({ degraded: true, valid: false, schemaVersion: 999 })] as never,
      [],
    );
    expect(result.state).toBe("corrupt");
  });

  it("valid=false（校验和/结构不过）→ corrupt，即使 schemaVersion 异常", () => {
    const result = classifyAdventurePointers(
      [pointer],
      [summary({ valid: false, schemaVersion: 999 })] as never,
      [],
    );
    expect(result.state).toBe("corrupt");
  });

  it("指针悬空且没有版本证据 → corrupt（不因为看不出原因就当成不兼容）", () => {
    const result = classifyAdventurePointers([pointer], [], []);
    expect(result.state).toBe("corrupt");
  });

  it("结算过的存档优先消失，不会被版本判定拉回来", () => {
    const result = classifyAdventurePointers([pointer], [summary({ schemaVersion: 999 })] as never, [
      "run.seed-abc",
    ]);
    expect(result.state).toBe("none");
  });
});

describe("collectLegacyVersionRuns：判定顺序（校验和 > 版本）", () => {
  const base: StoredSaveRecord = {
    key: "run.seed-abc#r2",
    runId: "run.seed-abc",
    revision: 2,
    schemaVersion: SAVE_VERSIONS.schemaVersion,
    savedAt: new Date(0).toISOString(),
    algorithm: "fnv1a64",
    checksum: "deadbeefdeadbeef",
    payload: "{}",
  };
  const ptr = { runId: "run.seed-abc", currentKey: base.key, previousKey: null };

  function storageOf(record: StoredSaveRecord | null) {
    return { readRecord: async () => record };
  }

  it("结构解不出来 + schemaVersion=999 + 校验和对不上 → 不算旧版本（真损坏优先）", async () => {
    const legacy = await collectLegacyVersionRuns(
      storageOf({ ...base, schemaVersion: 999, payload: "{\"a\":1}", checksum: "0000000000000000" }),
      [ptr],
      new Set(),
    );
    expect(legacy.size).toBe(0);
  });

  it("结构解不出来 + schemaVersion=999 + 校验和正确 → 认定为旧版本", async () => {
    // 用真实编码制造「checksum 正确但结构缺字段」的记录
    const { encodeEnvelope } = await import("@spellweft/save-core");
    const encoded = encodeEnvelope({
      schemaVersion: 999,
      gameContentVersion: SAVE_VERSIONS.gameContentVersion,
      worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion,
      worldSimulationVersion: SAVE_VERSIONS.worldSimulationVersion,
      spellEngineVersion: SAVE_VERSIONS.spellEngineVersion,
      runId: "run.seed-abc",
      revision: 2,
      savedAt: new Date(0).toISOString(),
      createdAt: new Date(0).toISOString(),
      simulationTick: 3,
      // 故意缺 components 里的字段，让结构校验失败
      components: { "world.chunks": {} },
    } as never);
    const record: StoredSaveRecord = {
      ...base,
      schemaVersion: 999,
      payload: encoded.payload,
      checksum: encoded.checksum,
      algorithm: encoded.algorithm,
    };
    const legacy = await collectLegacyVersionRuns(storageOf(record), [ptr], new Set());
    expect([...legacy]).toEqual(["run.seed-abc"]);
  });

  it("schemaVersion 与当前一致 → 不进旧版本集合（结构坏就是坏）", async () => {
    const legacy = await collectLegacyVersionRuns(
      { readRecord: async () => ({ ...base, payload: "{\"broken\":true}" }) },
      [ptr],
      new Set(),
    );
    expect(legacy.size).toBe(0);
  });

  it("已有 summary 的 runId 不再重复读记录（避免多余 IO）", async () => {
    let reads = 0;
    const legacy = await collectLegacyVersionRuns(
      { readRecord: async () => { reads += 1; return base; } },
      [ptr],
      new Set(["run.seed-abc"]),
    );
    expect(legacy.size).toBe(0);
    expect(reads).toBe(0);
  });
});

/**
 * 端到端（第 2 项要求）：不传虚假的 legacyVersionRuns 参数，
 * 而是用真实存储抽象 MemorySaveStorage 写入记录，走 probeAdventureSave 的完整链路
 * （listPointers → SaveManager.listSaves → collectLegacyVersionRuns → classify）。
 */
describe("端到端：真实存储里的旧版本记录能到达 version-incompatible", () => {
  const now = new Date(0).toISOString();
  const runId = "run.e2e-legacy";

  function buildRecord(opts: {
    payloadSchema: number;
    indexSchema: number;
    componentsComplete: boolean;
    mutateChecksum?: boolean;
  }): StoredSaveRecord {
    const encoded = encodeEnvelope({
      schemaVersion: opts.payloadSchema,
      gameContentVersion: SAVE_VERSIONS.gameContentVersion,
      worldGeneratorVersion: SAVE_VERSIONS.worldGeneratorVersion,
      worldSimulationVersion: SAVE_VERSIONS.worldSimulationVersion,
      spellEngineVersion: SAVE_VERSIONS.spellEngineVersion,
      runId,
      revision: 3,
      savedAt: now,
      createdAt: now,
      simulationTick: 42,
      components: opts.componentsComplete
        ? {
            "world.chunks": {
              providerId: "world.chunks",
              providerVersion: 1,
              simulationTick: 42,
              data: { chunkCount: 1 },
            },
          }
        : { "world.chunks": {} },
    } as never);
    return {
      key: runId + "#r3",
      runId,
      revision: 3,
      schemaVersion: opts.indexSchema,
      savedAt: now,
      algorithm: encoded.algorithm,
      checksum: opts.mutateChecksum ? "0000000000000000" : encoded.checksum,
      payload: encoded.payload,
    };
  }

  async function seed(record: StoredSaveRecord): Promise<MemorySaveStorage> {
    const storage = new MemorySaveStorage();
    await storage.commitSave({
      record,
      pointer: {
        runId: record.runId,
        currentKey: record.key,
        previousKey: null,
        currentRevision: record.revision,
        updatedAt: record.savedAt,
      },
      expectedRevision: null,
    });
    return storage;
  }

  it("索引与 payload 同为 999、结构完整 → version-incompatible（A 型）", async () => {
    const storage = await seed(buildRecord({ payloadSchema: 999, indexSchema: 999, componentsComplete: true }));
    const result = await probeAdventureSave({ storage });
    expect(result.state).toBe("version-incompatible");
    expect(result.runId).toBe(runId);
  });

  it("索引与 payload 同为 999、结构不完整（真实旧版结构）→ version-incompatible（D 型，E 的场景）", async () => {
    const storage = await seed(buildRecord({ payloadSchema: 999, indexSchema: 999, componentsComplete: false }));
    const result = await probeAdventureSave({ storage });
    expect(result.state).toBe("version-incompatible");
  });

  it("校验和写坏 + 索引 999 → 仍 corrupt（端到端反向守卫）", async () => {
    const storage = await seed(
      buildRecord({ payloadSchema: 999, indexSchema: 999, componentsComplete: true, mutateChecksum: true }),
    );
    const result = await probeAdventureSave({ storage });
    expect(result.state).toBe("corrupt");
  });

  it("payload 说 999、索引仍是当前版本（记录自相矛盾=被改过）→ corrupt，不是版本不兼容（C 型）", async () => {
    const storage = await seed(
      buildRecord({ payloadSchema: 999, indexSchema: SAVE_VERSIONS.schemaVersion, componentsComplete: true }),
    );
    const result = await probeAdventureSave({ storage });
    expect(result.state).toBe("corrupt");
  });

  it("当前版本、结构完整 → valid（正常档不被误判）", async () => {
    const storage = await seed(
      buildRecord({
        payloadSchema: SAVE_VERSIONS.schemaVersion,
        indexSchema: SAVE_VERSIONS.schemaVersion,
        componentsComplete: true,
      }),
    );
    const result = await probeAdventureSave({ storage });
    expect(result.state).toBe("valid");
  });
});
