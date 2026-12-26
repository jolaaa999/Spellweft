/**
 * Cookie 解析与序列化。
 *
 * 只实现本服务需要的子集（Path / Max-Age / HttpOnly / Secure / SameSite / Domain），
 * 避免为这点功能引入依赖。
 */

export interface SetCookieOptions {
  /** 秒；0 表示立即过期（用于清除）。 */
  maxAgeSeconds: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Lax' | 'Strict' | 'None';
  path?: string;
  domain?: string;
}

export function parseCookieHeader(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      // 非法百分号编码的 Cookie 直接忽略，不让脏输入影响整次请求
      cookies.set(name, value);
    }
  }
  return cookies;
}

export function buildSetCookie(name: string, value: string, options: SetCookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  parts.push(`SameSite=${options.sameSite}`);
  return parts.join('; ');
}

/** 生成清除 Cookie 的 Set-Cookie 头（值清空 + Max-Age=0）。 */
export function buildClearCookie(
  name: string,
  options: Omit<SetCookieOptions, 'maxAgeSeconds'>,
): string {
  return buildSetCookie(name, '', { ...options, maxAgeSeconds: 0 });
}
