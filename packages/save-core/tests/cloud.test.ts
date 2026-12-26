import { describe, expect, it } from "vitest";
import { encodeEnvelope } from "../src/codec";
import { checksumPayload } from "../src/integrity";
import { resolveCloudConflict, verifyPushAcceptance } from "../src/cloud/conflict";
import { CloudSync } from "../src/cloud/sync";
import type { CloudPushRequest } from "../src/cloud/types";
import { FakeCloudAdapter } from "../src/testing/fakeCloudAdapter";
import { makeEnvelope } from "./support/envelopes";
import { testVersions } from "./support/harness";

function createSync(adapter: FakeCloudAdapter, overrides: { policy?: "client-wins" | "server-wins" | "newer-wins" | "manual" } = {}): CloudSync {
  return new CloudSync({
    adapter,
    policy: overrides.policy,
    versions: testVersions(),
    versionPolicy: { check: () => ({ compatible: true, warnings: [] }) },
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  });
}

describe("云端上传", () => {
  it("首次上传成功并返回服务端确认的 revision", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);
    const envelope = makeEnvelope();

    const outcome = await sync.push(envelope, { baseRevision: null });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.action).toBe("pushed");
    expect(outcome.revision).toBe(1);
    expect(adapter.peek("run-a")).not.toBeNull();
  });

  it("基于最新 revision 的第二次上传推进 revision", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);

    await sync.push(makeEnvelope(), { baseRevision: null });
    const second = await sync.push(makeEnvelope({ revision: 2, savedAt: "2026-01-01T00:05:00.000Z" }), { baseRevision: 1 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.revision).toBe(2);
  });

  it("服务端回显 checksum 被篡改 → 视为失败（上传状态未知）", async () => {
    const adapter = new FakeCloudAdapter({ corruptAcceptanceChecksum: true });
    const sync = createSync(adapter);
    const outcome = await sync.push(makeEnvelope(), { baseRevision: null });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("integrity");
  });

  it("服务端 revision 非法（未前进/为 0）→ 视为失败", async () => {
    const adapter = new FakeCloudAdapter({ ignoreRevisionBump: true });
    const sync = createSync(adapter);
    const outcome = await sync.push(makeEnvelope(), { baseRevision: null });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("server-error");
  });

  it("断网时返回 network 失败", async () => {
    const adapter = new FakeCloudAdapter({ offline: true });
    const sync = createSync(adapter);
    const outcome = await sync.push(makeEnvelope(), { baseRevision: null });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("network");
  });
});

describe("revision 冲突", () => {
  async function setupConflict(): Promise<{ adapter: FakeCloudAdapter; remoteChecksum: string }> {
    const adapter = new FakeCloudAdapter({ now: () => new Date("2026-01-01T00:00:00.000Z") });
    const sync = createSync(adapter);
    await sync.push(makeEnvelope(), { baseRevision: null });

    // 模拟另一台设备写入：远端 revision 直接跳到 9
    const otherEnvelope = makeEnvelope({ revision: 9, savedAt: "2026-01-03T00:00:00.000Z" });
    const payload = JSON.stringify(otherEnvelope);
    adapter.putRemoteRecord({
      runId: "run-a",
      revision: 9,
      updatedAt: "2026-01-03T00:00:00.000Z",
      algorithm: "fnv1a64",
      checksum: checksumPayload(payload),
      payload,
    });
    return { adapter, remoteChecksum: checksumPayload(payload) };
  }

  it("默认 manual 策略下报冲突，不覆盖远端", async () => {
    const { adapter, remoteChecksum } = await setupConflict();
    const sync = createSync(adapter);
    const outcome = await sync.push(makeEnvelope({ revision: 2 }), { baseRevision: 1 });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("manual");
    expect(outcome.remoteRevision).toBe(9);
    expect(outcome.remoteChecksum).toBe(remoteChecksum);
    expect(adapter.peek("run-a")?.revision).toBe(9);
  });

  it("server-wins 策略下放弃本地版本", async () => {
    const { adapter } = await setupConflict();
    const sync = createSync(adapter, { policy: "server-wins" });
    const outcome = await sync.push(makeEnvelope({ revision: 2 }), { baseRevision: 1 });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("conflict");
    expect(outcome.remoteRevision).toBe(9);
  });

  it("client-wins 策略下以远端 revision 为基准重推", async () => {
    const { adapter } = await setupConflict();
    const sync = createSync(adapter, { policy: "client-wins" });
    const outcome = await sync.push(makeEnvelope({ revision: 2 }), { baseRevision: 1 });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.revision).toBe(10);
    expect(adapter.peek("run-a")?.revision).toBe(10);
  });

  it("newer-wins 策略按保存时间选择", async () => {
    const { adapter } = await setupConflict();
    const sync = createSync(adapter, { policy: "newer-wins" });

    // 本地更新（远端 updatedAt 是 2026-01-03）
    const newerLocal = await sync.push(makeEnvelope({ revision: 2, savedAt: "2026-01-04T00:00:00.000Z" }), { baseRevision: 1 });
    expect(newerLocal.ok).toBe(true);

    const second = await setupConflict();
    const sync2 = createSync(second.adapter, { policy: "newer-wins" });
    const olderLocal = await sync2.push(makeEnvelope({ revision: 2, savedAt: "2026-01-01T00:00:00.000Z" }), { baseRevision: 1 });
    expect(olderLocal.ok).toBe(false);
    if (olderLocal.ok) return;
    expect(olderLocal.reason).toBe("conflict");
  });

  it("远端内容与本地一致时不重复上传", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);
    const envelope = makeEnvelope();
    await sync.push(envelope, { baseRevision: null });

    // 远端被别处写入但内容完全相同：用同一份稳定序列化 payload 覆盖远端记录
    const encoded = encodeEnvelope(makeEnvelope({ revision: 5 }));
    adapter.putRemoteRecord({
      runId: "run-a",
      revision: 5,
      updatedAt: "2026-01-05T00:00:00.000Z",
      algorithm: encoded.algorithm,
      checksum: encoded.checksum,
      payload: encoded.payload,
    });

    const pushCountBefore = adapter.pushCount;
    const outcome = await sync.push(makeEnvelope({ revision: 5 }), { baseRevision: 1 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.action).toBe("skipped");
    expect(adapter.pushCount).toBe(pushCountBefore + 1); // 只发生那次探测性 push
  });
});

describe("云端拉取", () => {
  it("拉回的信封与本地一致", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);
    const envelope = makeEnvelope();
    await sync.push(envelope, { baseRevision: null });

    const pulled = await sync.pull("run-a");
    expect(pulled.ok).toBe(true);
    if (!pulled.ok) return;
    expect(pulled.envelope).toEqual(envelope);
  });

  it("云端校验和不匹配 → integrity 失败", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);
    await sync.push(makeEnvelope(), { baseRevision: null });

    const record = adapter.peek("run-a");
    if (!record) throw new Error("缺少远端记录");
    adapter.putRemoteRecord({ ...record, payload: record.payload + " " });

    const pulled = await sync.pull("run-a");
    expect(pulled.ok).toBe(false);
    if (pulled.ok) return;
    expect(pulled.reason).toBe("integrity");
  });

  it("云端结构非法 → corrupt 失败", async () => {
    const adapter = new FakeCloudAdapter();
    const sync = createSync(adapter);
    const payload = JSON.stringify({ runId: "run-a" });
    adapter.putRemoteRecord({
      runId: "run-a",
      revision: 3,
      updatedAt: "2026-01-01T00:00:00.000Z",
      algorithm: "fnv1a64",
      checksum: checksumPayload(payload),
      payload,
    });

    const pulled = await sync.pull("run-a");
    expect(pulled.ok).toBe(false);
    if (pulled.ok) return;
    expect(pulled.reason).toBe("corrupt");
  });

  it("云端没有存档 → not-found", async () => {
    const sync = createSync(new FakeCloudAdapter());
    const pulled = await sync.pull("run-x");
    expect(pulled.ok).toBe(false);
    if (pulled.ok) return;
    expect(pulled.reason).toBe("not-found");
  });
});

describe("冲突判定纯函数", () => {
  const local = { revision: 2, savedAt: "2026-01-02T00:00:00.000Z", checksum: "aaaa" };

  it("远端为空时直接上传", () => {
    expect(resolveCloudConflict({ local, remote: null, baseRevision: null, policy: "manual" }).action).toBe("push");
  });

  it("内容一致时不做任何事", () => {
    const decision = resolveCloudConflict({
      local,
      remote: { revision: 3, updatedAt: "2026-01-03T00:00:00.000Z", checksum: "aaaa" },
      baseRevision: 1,
      policy: "manual",
    });
    expect(decision.action).toBe("noop");
  });

  it("远端未变化时正常推进", () => {
    const decision = resolveCloudConflict({
      local,
      remote: { revision: 1, updatedAt: "2026-01-01T00:00:00.000Z", checksum: "bbbb" },
      baseRevision: 1,
      policy: "manual",
    });
    expect(decision.action).toBe("push");
    if (decision.action !== "push") return;
    expect(decision.baseRevision).toBe(1);
  });

  it("时间戳无法比较时交给人判断", () => {
    const decision = resolveCloudConflict({
      local: { ...local, savedAt: "not-a-time" },
      remote: { revision: 7, updatedAt: "2026-01-03T00:00:00.000Z", checksum: "bbbb" },
      baseRevision: 1,
      policy: "newer-wins",
    });
    expect(decision.action).toBe("manual");
  });
});

describe("上传确认校验", () => {
  const request: CloudPushRequest = {
    runId: "run-a",
    baseRevision: 2,
    payload: { runId: "run-a", localRevision: 3, savedAt: "2026-01-01T00:00:00.000Z", algorithm: "fnv1a64", checksum: "abcd", payload: "{}" },
    requestId: "req-1",
  };

  it("revision 前进且 checksum 一致才通过", () => {
    expect(verifyPushAcceptance(request, { revision: 3, updatedAt: "2026-01-01T00:00:00.000Z", checksum: "abcd" }).ok).toBe(true);
  });

  it("revision 没前进或 checksum 不一致都失败", () => {
    expect(verifyPushAcceptance(request, { revision: 2, updatedAt: "x", checksum: "abcd" }).ok).toBe(false);
    expect(verifyPushAcceptance(request, { revision: 3, updatedAt: "x", checksum: "ffff" }).ok).toBe(false);
  });
});
