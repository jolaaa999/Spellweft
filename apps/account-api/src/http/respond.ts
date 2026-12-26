import type { ServerResponse } from 'node:http';

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(text, 'utf8'));
  res.end(text);
}

export function sendNoContent(res: ServerResponse): void {
  res.statusCode = 204;
  res.end();
}

export function appendSetCookie(res: ServerResponse, cookie: string): void {
  // Node 18.17+ 支持 appendHeader，可安全追加多个 Set-Cookie
  res.appendHeader('Set-Cookie', cookie);
}
