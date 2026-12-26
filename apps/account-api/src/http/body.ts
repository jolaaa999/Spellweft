import type { IncomingMessage } from 'node:http';
import { ApiError, badRequest, payloadTooLarge, unsupportedMediaType } from './errors.js';

/**
 * 读取并解析 JSON 请求体。
 *
 * 安全考量：
 * - 边读边累计字节数，超过上限立刻中止连接并抛 413，避免把超大存档读进内存。
 * - 只接受 application/json，配合 Origin/CSRF 校验一起收紧跨站写请求。
 */
export async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const contentType = String(req.headers['content-type'] ?? '');
  if (!contentType.toLowerCase().includes('application/json')) {
    throw unsupportedMediaType('请求体必须是 application/json');
  }

  const declaredLength = Number(req.headers['content-length'] ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw payloadTooLarge(`请求体超过上限 ${maxBytes} 字节`, { maxBytes });
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.byteLength;
    if (total > maxBytes) {
      // 主动销毁连接，避免客户端继续灌数据
      req.destroy();
      throw payloadTooLarge(`请求体超过上限 ${maxBytes} 字节`, { maxBytes });
    }
    chunks.push(buffer);
  }

  if (total === 0) throw badRequest('empty_body', '请求体不能为空');

  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw badRequest('malformed_json', '请求体不是合法 JSON');
  }
}

/** 把任意值断言成对象，供业务层按字段读取。 */
export function asObject(value: unknown, code = 'invalid_body', message = '请求体必须是 JSON 对象'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(400, code, message);
  }
  return value as Record<string, unknown>;
}
