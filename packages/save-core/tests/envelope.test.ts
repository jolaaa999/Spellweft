import { describe, expect, it } from "vitest";
import {
  createRecord,
  decodeRecord,
  encodeEnvelope,
  recordKeyOf,
  validateEnvelopeShape,
} from "../src/codec";
import { componentIds, createEnvelope, isIsoTimestamp, isValidRunId, toVersionManifest } from "../src/envelope";
import { SaveSerializationError, checksumPayload, stableStringify } from "../src/integrity";
import { makeEnvelope } from "./support/envelopes";

describe("稳定序列化", () => {
  it("键序不同但内容相同的对象得到相同字节与相同 checksum", () => {
    const a = { b: 1, a: { d: [1, 2], c: "x" } };
    const b = { a: { c: "x", d: [1, 2] }, b: 1 };
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(checksumPayload(stableStringify(a))).toBe(checksumPayload(stableStringify(b)));
  });

  it("对象里的 undefined 被跳过、数组洞写成 null、-0 归一为 0", () => {
    expect(stableStringify({ x: 1, y: undefined })).toBe('{"x":1}');
    expect(stableStringify([1, undefined, 3])).toBe("[1,null,3]");
    expect(stableStringify({ x: -0 })).toBe('{"x":0}');
  });

  it("拒绝非 JSON 数据：非有限数值 / 类实例 / 循环引用 / bigint", () => {
    expect(() => stableStringify({ hp: Number.NaN })).toThrow(SaveSerializationError);
    expect(() => stableStringify({ when: new Date() })).toThrow(SaveSerializationError);
    expect(() => stableStringify({ big: 1n })).toThrow(SaveSerializationError);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => stableStringify(cyclic)).toThrow(SaveSerializationError);
  });
});

describe("信封写入读取一致", () => {
  it("encode → decode 得到等价信封，且记录带索引字段", () => {
    const envelope = makeEnvelope();
    const record = createRecord(envelope);

    expect(record.key).toBe(recordKeyOf("run-a", 1));
    expect(record.revision).toBe(1);
    expect(record.schemaVersion).toBe(envelope.schemaVersion);
    expect(record.algorithm).toBe("fnv1a64");
    // 索引字段必须来自 payload 本身，不能互相矛盾
    expect(record.checksum).toBe(encodeEnvelope(envelope).checksum);

    const decoded = decodeRecord(record);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.envelope).toEqual(envelope);
    expect(componentIds(decoded.envelope)).toEqual(["combat", "spell"]);
  });

  it("同一份信封重复编码结果稳定（重复保存不会误判损坏）", () => {
    const envelope = makeEnvelope();
    expect(encodeEnvelope(envelope)).toEqual(encodeEnvelope(envelope));
  });

  it("从信封可以抽出五路版本清单", () => {
    expect(toVersionManifest(makeEnvelope())).toEqual({
      schemaVersion: makeEnvelope().schemaVersion,
      gameContentVersion: "content-1",
      worldGeneratorVersion: "worldgen-1",
      worldSimulationVersion: "worldsim-1",
      spellEngineVersion: "spell-1",
    });
  });
});

describe("损坏数据检测", () => {
  it("payload 被改动后校验和不匹配", () => {
    const record = createRecord(makeEnvelope());
    const tampered = { ...record, payload: record.payload.replace('"hp":100', '"hp":999') };
    const decoded = decodeRecord(tampered);
    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.issues.map((issue) => issue.code)).toContain("checksum-mismatch");
  });

  it("校验和正确但内容不是合法 JSON 时报告 invalid-json", () => {
    const payload = "{not json";
    const record = {
      key: "run-a#r1",
      runId: "run-a",
      revision: 1,
      schemaVersion: 1,
      savedAt: "2026-01-01T00:01:00.000Z",
      algorithm: "fnv1a64",
      checksum: checksumPayload(payload),
      payload,
    };
    const decoded = decodeRecord(record);
    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.issues[0]?.code).toBe("invalid-json");
  });

  it("组件 Tick 与信封 Tick 不一致时报 tick-mismatch", () => {
    const envelope = makeEnvelope();
    const combat = envelope.components.combat;
    if (!combat) throw new Error("测试信封缺少 combat 组件");
    const broken = createRecord({
      ...envelope,
      components: { ...envelope.components, combat: { ...combat, simulationTick: 43 } },
    });
    const decoded = decodeRecord(broken);
    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.issues.map((issue) => issue.code)).toContain("tick-mismatch");
  });

  it("记录索引字段与信封不一致时报 record-mismatch", () => {
    const envelope = makeEnvelope();
    const record = createRecord(envelope);
    const decoded = decodeRecord({ ...record, runId: "run-b" });
    expect(decoded.ok).toBe(false);
    if (decoded.ok) return;
    expect(decoded.issues.map((issue) => issue.code)).toContain("record-mismatch");
  });

  it("结构校验能指出缺字段、非法 revision 与空组件集合", () => {
    expect(validateEnvelopeShape({}).length).toBeGreaterThan(0);
    const issues = validateEnvelopeShape({ ...makeEnvelope(), revision: 0, components: {} });
    const codes = issues.map((issue) => issue.code);
    expect(codes).toContain("invalid-field");
    expect(codes).toContain("empty");
  });
});

describe("基础字段约束", () => {
  it("runId 只允许安全字符（它参与记录主键与云端路径）", () => {
    expect(isValidRunId("run-01:abc.D")).toBe(true);
    expect(isValidRunId("run-with-#")).toBe(false);
    expect(isValidRunId("run/a")).toBe(false);
    expect(isValidRunId("")).toBe(false);
  });

  it("时间戳必须是可解析的 ISO 8601", () => {
    expect(isIsoTimestamp("2026-01-01T00:00:00.000Z")).toBe(true);
    expect(isIsoTimestamp("2026-01-01")).toBe(false);
    expect(isIsoTimestamp(0)).toBe(false);
  });

  it("createEnvelope 只做字段搬运，不做隐式修补", () => {
    const envelope = createEnvelope({
      schemaVersion: 1,
      gameContentVersion: "c",
      worldGeneratorVersion: "wg",
      worldSimulationVersion: "ws",
      spellEngineVersion: "se",
      runId: "run-x",
      simulationTick: 3,
      revision: 2,
      createdAt: "2026-01-01T00:00:00.000Z",
      savedAt: "2026-01-01T00:00:01.000Z",
      components: {},
    });
    expect(envelope.runId).toBe("run-x");
    expect(envelope.components).toEqual({});
  });
});
