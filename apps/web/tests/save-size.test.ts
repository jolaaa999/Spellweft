/**
 * 存档体积核查（Integration-0.4B 阶段十二）。
 *
 * 为什么需要这个文件：0.4A 的报告里给了三个数字（整份 8.5–9.3 KB / 信封 8.8–9.6 KB / 单分片 1.85 KB），
 * 但它们出自不同规模、不同口径，直接相加或对比会得出错误结论。这里把每一层的字节数
 * **分别量出来再对账**，并断言层与层之间没有重复计数：
 * - 信封（envelope）：元数据 + 各组件快照；
 * - where world.chunks 只存一个 ChunkSetRef（不含任何逐格数据）；
 * - 分片集：manifest（区块描述）+ fragment（只有 modified 区块有实体载荷）；
 * - pristine 区块只占 manifest 里一条描述，restore 时用种子重建，零字节。
 */
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { decodeRecord } from "@spellweft/save-core";
import { stableStringify } from "../src/game/save/index.ts";
import { createRig, type Rig } from "./support.ts";

function bytesOf(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

interface SizeRow {
  label: string;
  chunks: number;
  modified: number;
  envelopeBytes: number;
  componentBytes: Record<string, number>;
  manifestBytes: number;
  fragmentStoredBytes: number;
  fragmentRawBytes: number;
  totalLogicalBytes: number;
  reportEnvelopeBytes: number;
  reportStoredChunkBytes: number;
}

/** 量一次「保存后的存档由哪些字节组成」 */
async function measure(rig: Rig, label: string): Promise<SizeRow> {
  const report = await rig.service.saveNow("manual");
  if (!report.ok) throw new Error("保存失败：" + String(report.message));
  const pointer = await rig.saveStorage.readPointer(rig.target.runId);
  if (!pointer) throw new Error("没有存档指针");
  const record = await rig.saveStorage.readRecord(pointer.currentKey);
  if (!record) throw new Error("指针指向的记录不存在");
  const decoded = decodeRecord(record);
  if (!decoded.ok) throw new Error("记录解码失败");
  const envelope = decoded.envelope;
  const envelopeBytes = bytesOf(record.payload);
  const componentBytes: Record<string, number> = {};
  for (const [id, component] of Object.entries(envelope.components)) {
    componentBytes[id] = bytesOf(stableStringify(component.data));
  }
  const chunkSetId = report.chunkSetId ?? "";
  const manifest = await rig.chunkStorage.readManifest(chunkSetId);
  if (!manifest) throw new Error("manifest 缺失：" + chunkSetId);
  const manifestBytes = bytesOf(stableStringify(manifest));
  let fragmentStoredBytes = 0;
  let fragmentRawBytes = 0;
  for (const descriptor of manifest.chunks) {
    if (descriptor.kind !== "modified") continue;
    const fragment = await rig.chunkStorage.readFragment(chunkSetId, descriptor.chunkId);
    if (!fragment) throw new Error("片段缺失：" + descriptor.chunkId);
    fragmentStoredBytes += fragment.bytes.byteLength;
    fragmentRawBytes += descriptor.rawByteLength;
  }
  return {
    label,
    chunks: manifest.chunkCount ?? manifest.chunks.length,
    modified: manifest.modifiedCount ?? 0,
    envelopeBytes,
    componentBytes,
    manifestBytes,
    fragmentStoredBytes,
    fragmentRawBytes,
    totalLogicalBytes: envelopeBytes + manifestBytes + fragmentStoredBytes,
    reportEnvelopeBytes: report.envelopeBytes ?? 0,
    reportStoredChunkBytes: report.storedChunkBytes ?? 0,
  };
}

function printRow(row: SizeRow): void {
  console.log(
    [
      "规模 " + row.label,
      "区块 = " + String(row.chunks) + "（modified " + String(row.modified) + "）",
      "信封 = " + String(row.envelopeBytes) + "B",
      "manifest = " + String(row.manifestBytes) + "B",
      "分片实体 = " + String(row.fragmentStoredBytes) + "B",
      "分片解压后 = " + String(row.fragmentRawBytes) + "B",
      "合计逻辑载荷 = " + String(row.totalLogicalBytes) + "B",
    ].join(" | "),
  );
  console.log("   组件字节：" + JSON.stringify(row.componentBytes));
  console.log("   对账：report.envelopeBytes=" + String(row.reportEnvelopeBytes) + "B（与实测差 " + String(row.reportEnvelopeBytes - row.envelopeBytes) + "B），report.storedChunkBytes=" + String(row.reportStoredChunkBytes) + "B");
}

describe("存档体积核查", () => {
  it("分层量出信封 / manifest / 分片，并证明没有重复计数", async () => {
    const small = createRig({ radius: 1 });
    const smallRow = await measure(small, "9 块（靠近出生点）");
    printRow(smallRow);

    const large = createRig({ radius: 4 });
    // 造一个 modified 区块：只有 modified 才落实体分片
    const world = large.target.world;
    const chunk = world.bakedChunks()[0]!;
    const span = world.grid.layout.chunkSize;
    world.terrain.explode(
      world.cellToWorldX(chunk.chunkX * span + Math.floor(span / 2)),
      world.cellToWorldZ(chunk.chunkZ * span + Math.floor(span / 2)),
      6,
      900,
    );
    const largeRow = await measure(large, "81 块 + 1 个 modified");
    printRow(largeRow);

    // 1) world.chunks 组件里只有一个引用，不能携带逐格数据（否则分片字节会被重复计算）
    const pointer = await large.saveStorage.readPointer(large.target.runId);
    const record = await large.saveStorage.readRecord(pointer!.currentKey);
    const decoded = decodeRecord(record!);
    if (!decoded.ok) throw new Error("记录解码失败");
    const ref = decoded.envelope.components["world.chunks"]?.data as Record<string, unknown> | undefined;
    expect(ref).toBeTruthy();
    expect(Object.keys(ref ?? {})).not.toContain("material");
    expect(Object.keys(ref ?? {})).not.toContain("chunks");

    // 2) report 里的数字与实测一致（口径一致才不会误导读者）
    expect(largeRow.reportStoredChunkBytes).toBe(largeRow.fragmentStoredBytes);
    // report 里统计的是信封 JSON 本身的字节，记录 payload 还带着记录级包装（key/checksum 等），
    // 因此允许小幅差异；这里只要求两者在同一量级，避免「报告口径」与「实际落盘」脱节。
    expect(Math.abs(largeRow.reportEnvelopeBytes - largeRow.envelopeBytes)).toBeLessThanOrEqual(512);

    // 3) pristine 区块只占 manifest 描述，不产生分片：规模变大时信封与分片都应受控
    expect(largeRow.modified).toBe(1);
    expect(largeRow.chunks).toBeGreaterThan(smallRow.chunks);
    // 单块 pristine 的 manifest 描述约 200B 量级；81 块时总量仍应是「KB 级」
    expect(largeRow.manifestBytes).toBeLessThan(20000);
    // 同一个被炸过的区块，载荷只有几 KB，压缩后远小于原始逐格字节
    expect(largeRow.fragmentStoredBytes).toBeGreaterThan(0);
    expect(largeRow.fragmentStoredBytes).toBeLessThan(largeRow.fragmentRawBytes);
  });
});
