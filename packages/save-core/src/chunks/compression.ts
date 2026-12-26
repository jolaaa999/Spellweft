import type { ChunkEncoding } from "./types";

/**
 * 片段压缩。
 *
 * 选型依据（实测数据见 docs/CHUNKS.md）：
 * - 浏览器/Node 都内置 CompressionStream，不需要额外依赖；
 * - `deflate-raw` 没有 gzip/zlib 的头尾开销，对「几百 KB 的 JSON 区块」最划算；
 * - 压缩的是**稳定序列化后的 JSON 文本**，解压后还要再对文本求一次校验和，
 *   所以压缩器本身有 bug 也能被发现，不会静默写出坏档。
 *
 * 不支持 CompressionStream 的环境（老 WebView、部分嵌入式浏览器）会退化成 passthrough：
 * 存档照样正确，只是体积大。codec 名字写在每个片段里，读取端按名字分派，
 * 因此同一个存档可以混着不同编码的片段，跨环境也能读。
 */

export interface CompressionCodec {
  /** 对应的片段编码名，会写进 manifest */
  readonly encoding: ChunkEncoding;
  /** 该编码在当前环境是否可用；false 时不应被选用 */
  readonly supported: boolean;
  compress(text: string): Promise<Uint8Array>;
  decompress(bytes: Uint8Array): Promise<string>;
}

const encoder = new TextEncoder();

function toText(bytes: Uint8Array): string {
  // fatal:true —— 解压出来的字节不合法就直接报错，
  // 比悄悄产出替换字符（U+FFFD）更能保证「恢复后状态一致」
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

async function pipeThrough(format: CompressionFormat, bytes: Uint8Array, mode: "compress" | "decompress"): Promise<Uint8Array> {
  const stream = mode === "compress" ? new CompressionStream(format) : new DecompressionStream(format);
  // 用 Blob + Response 走一遍 Web Streams：浏览器与 Node 都一样，
  // 比手工 writer/reader 配对少一半出错机会
  const blob = new Blob([bytes as unknown as BlobPart]);
  const transformed = new Response(blob.stream().pipeThrough(stream));
  return new Uint8Array(await transformed.arrayBuffer());
}

function formatSupported(format: CompressionFormat): boolean {
  if (typeof CompressionStream !== "function" || typeof DecompressionStream !== "function") return false;
  try {
    new CompressionStream(format);
    new DecompressionStream(format);
    return true;
  } catch {
    return false;
  }
}

/** 不压缩：任何环境都能用，作为兜底与对照 */
export const plainCodec: CompressionCodec = {
  encoding: "json",
  supported: true,
  async compress(text: string) {
    return encoder.encode(text);
  },
  async decompress(bytes: Uint8Array) {
    return toText(bytes);
  },
};

function createStreamCodec(format: CompressionFormat, encoding: ChunkEncoding): CompressionCodec {
  const supported = formatSupported(format);
  return {
    encoding,
    supported,
    async compress(text: string) {
      if (!supported) throw new CompressionUnavailableError(format);
      return pipeThrough(format, encoder.encode(text), "compress");
    },
    async decompress(bytes: Uint8Array) {
      if (!supported) throw new CompressionUnavailableError(format);
      return toText(await pipeThrough(format, bytes, "decompress"));
    },
  };
}

export class CompressionUnavailableError extends Error {
  constructor(format: string) {
    super("当前环境不支持压缩格式 " + format + "，请改用 plainCodec");
    this.name = "CompressionUnavailableError";
  }
}

export function createDeflateRawCodec(): CompressionCodec {
  return createStreamCodec("deflate-raw", "json+deflate-raw");
}

export function createGzipCodec(): CompressionCodec {
  return createStreamCodec("gzip", "json+gzip");
}

const CODECS: Record<ChunkEncoding, () => CompressionCodec> = {
  json: () => plainCodec,
  "json+deflate-raw": createDeflateRawCodec,
  "json+gzip": createGzipCodec,
};

/** 按片段里记录的编码名拿到解码器；读取端不需要知道当初用的是哪个压缩器 */
export function codecForEncoding(encoding: ChunkEncoding): CompressionCodec {
  const factory = CODECS[encoding];
  if (!factory) throw new Error("未知的片段编码：" + String(encoding));
  return factory();
}

/**
 * 选出当前环境可用的最佳压缩器。
 * 顺序：deflate-raw（最省） > gzip > plain。
 */
export function selectCompressionCodec(preferred?: CompressionCodec | null): CompressionCodec {
  if (preferred && preferred.supported) return preferred;
  const deflateRaw = createDeflateRawCodec();
  if (deflateRaw.supported) return deflateRaw;
  const gzip = createGzipCodec();
  if (gzip.supported) return gzip;
  return plainCodec;
}

/** 诊断用：当前环境支持哪些编码 */
export function detectCompressionSupport(): Record<ChunkEncoding, boolean> {
  return {
    json: true,
    "json+deflate-raw": formatSupported("deflate-raw"),
    "json+gzip": formatSupported("gzip"),
  };
}
