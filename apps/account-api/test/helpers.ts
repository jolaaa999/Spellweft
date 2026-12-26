import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp, type CreatedApp } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { migrate } from '../src/db/migrate.js';

export interface TestServer {
  baseUrl: string;
  config: AppConfig;
  dbPath: string;
  app: CreatedApp;
  /** 关闭服务与数据库；keepFiles=true 时保留数据库文件，用于验证重启后的持久化。 */
  close(options?: { keepFiles?: boolean }): Promise<void>;
}

export interface StartOptions {
  overrides?: Partial<AppConfig>;
  /** 复用已有数据库文件（模拟进程重启）。 */
  dbPath?: string;
}

/**
 * 启动一个真实 HTTP 服务（随机端口 + 临时 SQLite 文件）。
 * 测试全程走 HTTP，而不是直接调用业务函数，才能覆盖 Cookie、CSRF、CORS 这些协议层行为。
 */
export async function startTestServer(options: StartOptions = {}): Promise<TestServer> {
  const dir = options.dbPath ? null : mkdtempSync(join(tmpdir(), 'spellweft-account-'));
  const dbPath = options.dbPath ?? join(dir as string, 'account.db');

  const config: AppConfig = {
    ...loadConfig({ NODE_ENV: 'test' }),
    databasePath: dbPath,
    ...options.overrides,
  };

  const db = openDatabase(config.databasePath);
  migrate(db);

  const app = createApp(config, db);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    config,
    dbPath,
    app,
    async close(closeOptions = {}) {
      await new Promise<void>((resolve, reject) => {
        app.server.close((error) => (error ? reject(error) : resolve()));
      });
      db.close();
      if (dir && !closeOptions.keepFiles) rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface TestResponse {
  status: number;
  body: any;
  headers: Headers;
  setCookies: string[];
}

export interface RequestOptions {
  body?: unknown;
  /** 直接发送原始请求体文本（用于构造畸形 JSON 等场景）。 */
  rawBody?: string;
  headers?: Record<string, string>;
  /** false 表示这次请求不带 X-CSRF-Token 头。 */
  csrf?: boolean;
  /** false 表示这次请求不带 Cookie。 */
  cookies?: boolean;
}

/** 维护 Cookie 的测试客户端，等价于一个浏览器标签页。 */
export class TestClient {
  readonly cookies = new Map<string, string>();
  csrfToken: string | null = null;

  constructor(private readonly baseUrl: string) {}

  async request(method: string, path: string, options: RequestOptions = {}): Promise<TestResponse> {
    const headers: Record<string, string> = {};

    if (options.cookies !== false && this.cookies.size > 0) {
      headers.cookie = [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    let bodyText: string | undefined;
    if (options.rawBody !== undefined) {
      bodyText = options.rawBody;
      headers['content-type'] = 'application/json';
    } else if (options.body !== undefined) {
      bodyText = JSON.stringify(options.body);
      headers['content-type'] = 'application/json';
    }

    const unsafe = !['GET', 'HEAD'].includes(method);
    if (unsafe && options.csrf !== false && this.csrfToken) {
      headers['x-csrf-token'] = this.csrfToken;
    }

    Object.assign(headers, options.headers ?? {});

    const response = await fetch(this.baseUrl + path, { method, headers, ...(bodyText === undefined ? {} : { body: bodyText }) });
    const setCookies = response.headers.getSetCookie();

    for (const cookie of setCookies) {
      const [pair, ...attributes] = cookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute));
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }

    const text = await response.text();
    let parsed: any = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (parsed && typeof parsed === 'object' && typeof parsed.csrfToken === 'string') {
      this.csrfToken = parsed.csrfToken;
    }

    return { status: response.status, body: parsed, headers: response.headers, setCookies };
  }

  get(path: string, options: RequestOptions = {}): Promise<TestResponse> {
    return this.request('GET', path, options);
  }

  post(path: string, options: RequestOptions = {}): Promise<TestResponse> {
    return this.request('POST', path, options);
  }

  put(path: string, options: RequestOptions = {}): Promise<TestResponse> {
    return this.request('PUT', path, options);
  }

  patch(path: string, options: RequestOptions = {}): Promise<TestResponse> {
    return this.request('PATCH', path, options);
  }

  delete(path: string, options: RequestOptions = {}): Promise<TestResponse> {
    return this.request('DELETE', path, options);
  }

  /** 注册一个账号并返回注册响应。 */
  async register(nickname: string): Promise<TestResponse> {
    return this.post('/api/auth/register', { body: { nickname } });
  }
}

/** 测试用的完整 Profile 文档（与服务端 schema v1 对齐）。 */
export function buildProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    talents: {},
    characters: {},
    unlockedCharacters: [],
    unlockedSpells: [],
    resources: {},
    research: { level: 0, points: 0, projects: {}, activeProject: null },
    ...overrides,
  };
}

export function createClient(server: TestServer): TestClient {
  return new TestClient(server.baseUrl);
}

/** 便捷包装：起服务 → 跑用例 → 关服务（异常也会清理）。 */
export async function withServer<T>(
  fn: (server: TestServer, client: TestClient) => Promise<T>,
  overrides?: Partial<AppConfig>,
): Promise<T> {
  const server = await startTestServer({ ...(overrides ? { overrides } : {}) });
  try {
    return await fn(server, createClient(server));
  } finally {
    await server.close();
  }
}
