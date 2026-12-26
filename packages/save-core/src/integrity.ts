/**
 * 存档完整性校验：稳定序列化 + 校验和。
 *
 * 为什么自己实现 FNV-1a 64 而不用 crypto.subtle：
 * 1. crypto.subtle 只在安全上下文（https/localhost）可用，局域网 http 调试时存档会直接保存失败；
 * 2. 这里的目标是「发现截断、损坏、乱码、人为篡改」，不是防伪造，非密码学哈希够用；
 * 3. 需要同步 API：写入前一个同步窗口内算完，避免异步等待期间权威状态又被推进。
 * 未来接入云端时可以换成更强的算法，算法名写在记录里，读取端按算法名分派。
 */

export const INTEGRITY_ALGORITHM = "fnv1a64";

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;

function fnv1a64Hex(bytes: Uint8Array): string {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/** 对已序列化的存档文本计算校验和；入参必须是稳定序列化的结果 */
export function checksumPayload(payload: string): string {
  // 用 UTF-8 字节而不是 UTF-16 code unit 作为哈希输入，
  // 保证同一个文本在浏览器与 Node 环境下得到完全相同的 checksum
  return fnv1a64Hex(new TextEncoder().encode(payload));
}

/**
 * 对任意字节求校验和。
 * 分片存的是压缩后的二进制，不能当作文本处理（UTF-8 解码会破坏字节），
 * 所以校验和必须能直接吃字节。
 */
export function checksumBytes(bytes: Uint8Array): string {
  return fnv1a64Hex(bytes);
}

export class SaveSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveSerializationError";
  }
}

/**
 * 稳定序列化：对象键按字典序排序、数字格式固定、拒绝非 JSON 数据。
 * 校验和是对字节序列求的，如果同一份数据两次序列化得到的字节不同（键序不同），
 * checksum 就会随机不匹配，把好档判成坏档。JSON.stringify 不保证键序，所以必须自己来。
 */
export function stableStringify(value: unknown): string {
  return stringifyValue(value, new Set<object>());
}

function stringifyValue(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number": {
      // NaN / Infinity 序列化后是 null，读回来数据就变了：这是游戏状态 bug，必须当场暴露
      if (!Number.isFinite(value)) {
        throw new SaveSerializationError("存档数据含非有限数值：" + String(value));
      }
      // JSON 无法区分 -0 与 0；统一写成 0，避免写入前后 checksum 漂移
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    }
    case "bigint":
      throw new SaveSerializationError("存档数据不能包含 bigint，请先转换成 number 或 string");
    case "undefined":
      throw new SaveSerializationError("存档数据不能包含 undefined，请显式写入 null");
    case "function":
    case "symbol":
      throw new SaveSerializationError("存档数据含不可序列化类型：" + typeof value);
    default:
      break;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) throw new SaveSerializationError("存档数据存在循环引用");
    seen.add(value);
    const parts: string[] = [];
    for (const item of value) {
      // 数组洞里写 null，比悄悄缩短数组安全：位置本身就是语义
      parts.push(item === undefined ? "null" : stringifyValue(item, seen));
    }
    seen.delete(value);
    return "[" + parts.join(",") + "]";
  }

  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value as object);
    if (proto !== Object.prototype && proto !== null) {
      // 类实例 / Map / Date 序列化后会丢信息，宁可报错也不要写出一份读回来不一样的存档
      throw new SaveSerializationError("存档数据只能包含普通对象，收到了 " + (proto?.constructor?.name ?? "未知类型"));
    }
    if (seen.has(value as object)) throw new SaveSerializationError("存档数据存在循环引用");
    seen.add(value as object);
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const item = record[key];
      // 对象里的 undefined 直接跳过：等价于「这个字段没有」
      if (item === undefined) continue;
      parts.push(JSON.stringify(key) + ":" + stringifyValue(item, seen));
    }
    seen.delete(value as object);
    return "{" + parts.join(",") + "}";
  }

  throw new SaveSerializationError("存档数据含不可序列化类型：" + typeof value);
}
