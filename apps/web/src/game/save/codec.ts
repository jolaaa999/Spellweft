/**
 * 存档层的编码工具。
 *
 * 只做三件事，都必须在 Node 与浏览器里行为完全一致（单元测试与真机验收共用同一份代码）：
 * - Uint16Array ↔ base64：区块载荷是定长物质/损伤数组，JSON 里塞 number[] 会膨胀 4~6 倍；
 * - FNV-1a 32 位摘要：地形与模拟状态摘要，不引入加密库；
 * - 稳定 JSON：摘要必须先规范化键序，否则同样的状态会算出不同的哈希。
 */

/** Uint16Array → base64（小端序，与平台无关；恢复时按同样字节序读回） */
export function encodeUint16(values: Uint16Array): string {
  const bytes = new Uint8Array(values.length * 2);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index] as number;
    bytes[index * 2] = value & 0xff;
    bytes[index * 2 + 1] = (value >>> 8) & 0xff;
  }
  let binary = "";
  // 分块拼字符串：一次性 apply 大数组在部分浏览器上会栈溢出
  const CHUNK = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

/** base64 → Uint16Array；长度不符直接抛错（宁可读不出来，也不要读出一个错位的世界） */
export function decodeUint16(encoded: string, expectedLength: number): Uint16Array {
  const binary = atob(encoded);
  if (binary.length !== expectedLength * 2) {
    throw new Error(
      "区块数据长度异常：期望 " + String(expectedLength * 2) + " 字节，实际 " + String(binary.length) + " 字节",
    );
  }
  const values = new Uint16Array(expectedLength);
  for (let index = 0; index < expectedLength; index += 1) {
    values[index] = binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8);
  }
  return values;
}

const FNV_OFFSET = 0x811c9dc5;

function mix(hash: number, value: number): number {
  let next = (hash ^ (value & 0xff)) >>> 0;
  next = Math.imul(next, 0x01000193) >>> 0;
  return next;
}

/** FNV-1a（32 位）；返回 8 位十六进制字符串，便于直接比对与写进 manifest */
export function fnv1a(text: string): string {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    hash = mix(hash, code & 0xff);
    hash = mix(hash, code >>> 8);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 稳定 JSON：对象键排序后序列化。
 * 为什么不用 JSON.stringify(obj, Object.keys(obj).sort())：那只能排一层，
 * 而快照是嵌套结构（玩家/敌人/牌堆…），必须递归规范化才谈得上「同一状态同一摘要」。
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + stableStringify(item)).join(",") + "}";
}

/** 结构化状态 → 摘要字符串 */
export function digestOf(value: unknown): string {
  return fnv1a(stableStringify(value));
}
