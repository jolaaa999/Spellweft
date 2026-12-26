import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/database.js';

/** 单次请求的上下文，由 app.ts 组装后交给路由处理器。 */
export interface RequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  config: AppConfig;
  db: Db;
  url: URL;
  /** 客户端 IP，用于速率限制。TRUST_PROXY=true 时取自 X-Forwarded-For 首项。 */
  ip: string;
  cookies: Map<string, string>;
  /** 浏览器 Origin 头（可能不存在，例如非浏览器客户端）。 */
  origin?: string;
}

export type Handler = (ctx: RequestContext) => Promise<void> | void;
