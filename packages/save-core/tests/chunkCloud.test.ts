import { describe, expect, it } from "vitest";
import { plainCodec } from "../src/chunks/compression";
import { ChunkedSaveService } from "../src/chunks/service";
import { MemoryChunkStorage } from "../src/chunks/storageMemory";
import { ChunkedCloudSync, verifyChunkSetAck } from "../src/cloud/chunkTransport";
import { FakeChunkTransport } from "../src/testing/fakeChunkTransport";
import { createSimulatedChunkProvider, SimulatedWorld } from "../src/testing/simulatedWorld";
import type { ChunkSetManifest, StoredChunkFragment } from "../src/chunks/types";

/**
 * 云端分块同步契约测试（无真实后端）。
 *
 * 重点不是「能传上去」，而是**不许假装传上去了**：
 * 离线、分片失败、回执校验和不符、revision 没前进，都必须如实失败。
 */

const RUN_ID = "run-cloud-chunks";
const GENERATOR = "worldgen-sim-1";

async function buildSet() {
  const world = new SimulatedWorld({ radius: 1, chunkSize: 8, seed: 3 });
  for (const chunkId of world.listChunkIds().slice(0, 2)) world.edit(chunkId, { tiles: 4 });
  const storage = new MemoryChunkStorage();
  const service = new ChunkedSaveService({ storage, codec: plainCodec });
  const outcome = await service.save({
    runId: RUN_ID,
    simulationTick: world.tick,
    provider: createSimulatedChunkProvider(world),
    worldGeneratorVersion: GENERATOR,
  });
  if (!outcome.ok) throw new Error("准备数据失败：" + outcome.message);
  const fragments: StoredChunkFragment[] = [];
  for (const chunk of outcome.manifest.chunks) {
    if (chunk.kind !== "modified") continue;
    const fragment = await storage.readFragment(outcome.manifest.chunkSetId, chunk.chunkId);
    if (!fragment) throw new Error("缺少片段");
    fragments.push(fragment);
  }
  return { manifest: outcome.manifest, fragments };
}

describe("云端分块同步", () => {
  it("首次推送：上传全部分片并校验回执", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    const sync = new ChunkedCloudSync({ transport });
    const pushed = await sync.push({ manifest, fragments });
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    expect(pushed.uploadedChunks).toBe(2);
    expect(pushed.skippedChunks).toBe(0);
    expect(pushed.ack.revision).toBe(1);
  });

  it("再次推送：只上传缺失的分片（增量）", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    const first = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(first.ok).toBe(true);

    // 同一份 set 再来一次：服务端已有全部 checksum，一个字节都不该重传
    const again = await new ChunkedCloudSync({ transport, previousRevision: 1 }).push({ manifest, fragments });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.uploadedChunks).toBe(0);
    expect(again.skippedChunks).toBe(2);
  });

  it("离线时如实失败", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    transport.offline = true;
    const pushed = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("offline");
  });

  it("某个分片上传失败：整体失败，不报成功", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    const victim = fragments[0];
    if (!victim) throw new Error("缺少片段");
    transport.failChunkIds.add(victim.chunkId);
    const pushed = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("server-error");
  });

  it("服务端回执的 checksum 被改写：判定为上传状态未知", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    transport.corruptAckChecksum = true;
    const pushed = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("ack-invalid");
    expect(pushed.issues?.some((issue) => issue.includes("checksum"))).toBe(true);
  });

  it("服务端 revision 没前进：判定为提交未生效", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    transport.freezeRevision = true;
    const pushed = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("ack-invalid");
  });

  it("服务端 revision 已变化：冲突如实返回", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    const pushed = await new ChunkedCloudSync({ transport, previousRevision: 7 }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("conflict");
  });

  it("分片超过服务端上限时提前失败", async () => {
    const { manifest, fragments } = await buildSet();
    const transport = new FakeChunkTransport();
    transport.maxChunkBytes = 8;
    const pushed = await new ChunkedCloudSync({ transport }).push({ manifest, fragments });
    expect(pushed.ok).toBe(false);
    if (pushed.ok) return;
    expect(pushed.code).toBe("chunk-too-large");
  });

  it("回执校验：setId / checksum / revision / 分片列表逐项核对", () => {
    const manifest = {
      chunkSetId: "run#c1",
      checksum: "abc",
      chunks: [
        { chunkId: "chunk:0:0", kind: "modified" as const },
        { chunkId: "chunk:1:0", kind: "pristine" as const },
      ],
    } as unknown as ChunkSetManifest;

    const good = verifyChunkSetAck(
      manifest,
      { setId: "run#c1", revision: 2, manifestChecksum: "abc", storedChunkIds: ["chunk:0:0"], storedBytes: 10 },
      1,
    );
    expect(good.ok).toBe(true);

    const missingChunk = verifyChunkSetAck(
      manifest,
      { setId: "run#c1", revision: 2, manifestChecksum: "abc", storedChunkIds: [], storedBytes: 0 },
      1,
    );
    expect(missingChunk.ok).toBe(false);
    expect(missingChunk.issues.join()).toContain("缺少已上传的分片");
  });
});
