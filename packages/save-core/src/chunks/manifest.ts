import { checksumPayload, stableStringify } from "../integrity";
import { isValidChunkId } from "./ids";
import type { ChunkDescriptor, ChunkSetManifest } from "./types";

/**
 * manifest 的构造与校验。
 *
 * 校验和覆盖「除 checksum 之外的全部字段」：
 * 任何一个区块描述被篡改（哪怕只是把 pristine 改成 modified），
 * 或者区块顺序被调换，checksum 都对不上。这样恢复端不必信任存储层。
 */

/** 参与 checksum 的字段：显式列出而不是 spread，避免将来加字段时悄悄漏掉校验 */
function checksumView(manifest: Omit<ChunkSetManifest, "checksum">): Record<string, unknown> {
  return {
    chunkSetId: manifest.chunkSetId,
    runId: manifest.runId,
    revision: manifest.revision,
    simulationTick: manifest.simulationTick,
    providerId: manifest.providerId,
    providerVersion: manifest.providerVersion,
    worldGeneratorVersion: manifest.worldGeneratorVersion,
    createdAt: manifest.createdAt,
    chunkCount: manifest.chunkCount,
    modifiedCount: manifest.modifiedCount,
    pristineCount: manifest.pristineCount,
    rawBytes: manifest.rawBytes,
    storedBytes: manifest.storedBytes,
    stateDigest: manifest.stateDigest,
    chunks: manifest.chunks.map((chunk) => ({
      chunkId: chunk.chunkId,
      kind: chunk.kind,
      chunkVersion: chunk.chunkVersion,
      providerId: chunk.providerId,
      encoding: chunk.encoding,
      rawByteLength: chunk.rawByteLength,
      storedByteLength: chunk.storedByteLength,
      checksum: chunk.checksum,
      rawChecksum: chunk.rawChecksum,
    })),
  };
}

export function computeManifestChecksum(manifest: Omit<ChunkSetManifest, "checksum">): string {
  return checksumPayload(stableStringify(checksumView(manifest)));
}

/** 区块描述按 id 排序：manifest 的字节级稳定性依赖它 */
export function sortDescriptors(descriptors: readonly ChunkDescriptor[]): ChunkDescriptor[] {
  return [...descriptors].sort((left, right) => (left.chunkId < right.chunkId ? -1 : left.chunkId > right.chunkId ? 1 : 0));
}

export function finalizeManifest(manifest: Omit<ChunkSetManifest, "checksum">): ChunkSetManifest {
  const chunks = sortDescriptors(manifest.chunks);
  const body: Omit<ChunkSetManifest, "checksum"> = { ...manifest, chunks };
  return { ...body, checksum: computeManifestChecksum(body) };
}

export type ManifestValidation =
  | { ok: true; manifest: ChunkSetManifest }
  | { ok: false; code: "shape-invalid" | "checksum-mismatch" | "duplicate-chunk"; message: string };

/**
 * 校验 manifest：结构 → 区块 id 合法/唯一 → checksum。
 * 任何一步失败都意味着这一代快照不可信，调用方必须去试上一代。
 */
export function verifyManifest(value: unknown): ManifestValidation {
  if (!value || typeof value !== "object") {
    return { ok: false, code: "shape-invalid", message: "manifest 不是对象" };
  }
  const candidate = value as Partial<ChunkSetManifest>;
  const requiredNumbers: Array<keyof ChunkSetManifest> = [
    "revision",
    "simulationTick",
    "providerVersion",
    "chunkCount",
    "modifiedCount",
    "pristineCount",
    "rawBytes",
    "storedBytes",
  ];
  for (const field of requiredNumbers) {
    const fieldValue = candidate[field];
    if (typeof fieldValue !== "number" || !Number.isFinite(fieldValue)) {
      return { ok: false, code: "shape-invalid", message: "manifest 字段 " + String(field) + " 非法" };
    }
  }
  for (const field of ["chunkSetId", "runId", "providerId", "worldGeneratorVersion", "createdAt", "stateDigest", "checksum"] as const) {
    if (typeof candidate[field] !== "string" || candidate[field] === "") {
      return { ok: false, code: "shape-invalid", message: "manifest 字段 " + field + " 非法" };
    }
  }
  if (!Array.isArray(candidate.chunks)) {
    return { ok: false, code: "shape-invalid", message: "manifest.chunks 不是数组" };
  }

  const seen = new Set<string>();
  for (const chunk of candidate.chunks) {
    if (!chunk || typeof chunk !== "object") {
      return { ok: false, code: "shape-invalid", message: "存在非对象的区块描述" };
    }
    if (!isValidChunkId(chunk.chunkId)) {
      return { ok: false, code: "shape-invalid", message: "非法区块 id：" + String(chunk.chunkId) };
    }
    if (seen.has(chunk.chunkId)) {
      return { ok: false, code: "duplicate-chunk", message: "区块 id 重复：" + chunk.chunkId };
    }
    seen.add(chunk.chunkId);
    if (chunk.kind !== "modified" && chunk.kind !== "pristine") {
      return { ok: false, code: "shape-invalid", message: "区块 " + chunk.chunkId + " 的 kind 非法" };
    }
  }

  const { checksum, ...body } = candidate as ChunkSetManifest;
  const expected = computeManifestChecksum(body);
  if (expected !== checksum) {
    return { ok: false, code: "checksum-mismatch", message: "manifest checksum 不匹配（可能被截断或篡改）" };
  }
  return { ok: true, manifest: candidate as ChunkSetManifest };
}
