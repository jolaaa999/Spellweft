/**
 * 稳定 id 规则。
 *
 * 区块 id 会被写进存档、也会成为云端对象 key，因此必须：
 * - 与遍历顺序、revision、语言环境无关；
 * - 只含可安全拼进 key 的字符（不含 `#`，因为 `#` 是 set/fragment key 的分隔符）；
 * - 允许负数坐标（世界原点在中间）。
 */

export const CHUNK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function isValidChunkId(value: unknown): value is string {
  return typeof value === "string" && CHUNK_ID_PATTERN.test(value);
}

/** 世界坐标 → 稳定区块 id，例如 (0,0) → "chunk:0:0"，(-3,7) → "chunk:-3:7" */
export function worldChunkId(x: number, y: number): string {
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new Error("区块坐标必须是整数：" + String(x) + "," + String(y));
  }
  return "chunk:" + String(x) + ":" + String(y);
}

/** 从区块 id 反解坐标；非 worldChunkId 生成的 id 返回 null */
export function parseWorldChunkId(chunkId: string): { x: number; y: number } | null {
  const match = /^chunk:(-?\d+):(-?\d+)$/.exec(chunkId);
  if (!match) return null;
  return { x: Number(match[1]), y: Number(match[2]) };
}

/** set id：默认与信封 revision 解耦，只表示「这个 run 的第 N 代分片快照」 */
export function chunkSetIdOf(runId: string, revision: number): string {
  return runId + "#c" + String(revision);
}

/** 片段主键 */
export function chunkFragmentKeyOf(chunkSetId: string, chunkId: string): string {
  return chunkSetId + "#" + chunkId;
}

/** 从 set id 反解 runId（runId 本身不允许包含 #） */
export function runIdOfChunkSetId(chunkSetId: string): string | null {
  const index = chunkSetId.lastIndexOf("#c");
  if (index <= 0) return null;
  return chunkSetId.slice(0, index);
}
