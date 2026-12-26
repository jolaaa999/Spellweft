/**
 * 账号适配层。
 *
 * 规则：
 * - 只调用现有 Account API 的公开接口，不把本地昵称冒充为服务端已验证身份；
 * - 服务不可达时明确进入「本地单机档案」模式，并在 UI 上如实标注；
 * - 会话 Cookie 由服务端设置（HttpOnly），前端只读取 CSRF 双提交 Cookie。
 */

const STORAGE_KEY = "spellweft.account.baseUrl";

export interface AccountIdentity {
  accountId: string;
  nickname: string;
  createdAt?: string;
}

export type AccountErrorCode =
  | "offline"
  | "nickname_taken"
  | "invalid_nickname"
  | "rate_limited"
  | "csrf_token_invalid"
  | "unauthenticated"
  | "server_error";

export interface AccountFailure {
  ok: false;
  code: AccountErrorCode;
  message: string;
}

export type AccountResult<T> = { ok: true; value: T } | AccountFailure;

/** 默认与页面同主机、8787 端口；可用 localStorage 覆盖，便于本地换端口调试。 */
export function accountBaseUrl(): string {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored) return stored.replace(/\/+$/, "");
  return window.location.protocol + "//" + window.location.hostname + ":8787";
}

export function setAccountBaseUrl(url: string): void {
  window.localStorage.setItem(STORAGE_KEY, url.trim());
}

function readCookie(name: string): string | null {
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return part.slice(index + 1).trim();
      }
    }
  }
  return null;
}

function csrfToken(): string | null {
  return readCookie("sw_csrf");
}

async function request(path: string, init: RequestInit = {}, timeoutMs = 4000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (init.body !== undefined) headers.set("Content-Type", "application/json");
    if (init.method !== undefined && init.method !== "GET" && init.method !== "HEAD") {
      const token = csrfToken();
      if (token) headers.set("X-CSRF-Token", token);
    }
    return await fetch(accountBaseUrl() + path, {
      ...init,
      headers,
      credentials: "include",
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

interface ApiFailureBody {
  error?: string;
  message?: string;
}

function failureFrom(status: number, body: ApiFailureBody): AccountFailure {
  const code = body.error;
  if (code === "nickname_taken" || code === "invalid_nickname" || code === "rate_limited") {
    return { ok: false, code, message: body.message ?? "请求被拒绝" };
  }
  if (code === "csrf_token_invalid") {
    return { ok: false, code, message: "登录状态已过期，请刷新页面后重试" };
  }
  if (status === 401) return { ok: false, code: "unauthenticated", message: "尚未登录" };
  return { ok: false, code: "server_error", message: body.message ?? "账号服务返回错误" };
}

async function parseFailure(response: Response): Promise<AccountFailure> {
  let body: ApiFailureBody = {};
  try {
    body = (await response.json()) as ApiFailureBody;
  } catch {
    // 非 JSON 错误体：保留状态码信息即可，不伪造内容
  }
  return failureFrom(response.status, body);
}

/** 探测账号服务是否在线；离线不是错误，而是需要如实展示的状态。 */
export async function probeAccountService(): Promise<boolean> {
  // 静态单机发行包没有外部账号服务，不让玩家等待无效的网络探测。
  if (import.meta.env?.MODE === "release") return false;
  try {
    const response = await request("/api/auth/me", { method: "GET" }, 2500);
    // 401 也说明服务在线
    return response.status === 401 || response.ok;
  } catch {
    return false;
  }
}

export async function currentAccount(): Promise<AccountResult<AccountIdentity>> {
  let response: Response;
  try {
    response = await request("/api/auth/me", { method: "GET" });
  } catch {
    return { ok: false, code: "offline", message: "无法连接账号服务" };
  }
  if (!response.ok) return parseFailure(response);
  const body = (await response.json()) as { accountId?: string; nickname?: string; createdAt?: string };
  if (typeof body.accountId !== "string" || typeof body.nickname !== "string") {
    return { ok: false, code: "server_error", message: "账号服务返回了无法识别的数据" };
  }
  return { ok: true, value: { accountId: body.accountId, nickname: body.nickname, createdAt: body.createdAt } };
}

export interface RegisterValue {
  identity: AccountIdentity;
  recoveryCode: string;
}

export async function registerAccount(nickname: string): Promise<AccountResult<RegisterValue>> {
  let response: Response;
  try {
    response = await request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ nickname }),
      headers: { "Content-Type": "application/json", "X-CSRF-Token": "" },
    });
  } catch {
    return { ok: false, code: "offline", message: "无法连接账号服务" };
  }
  if (!response.ok) return parseFailure(response);
  const body = (await response.json()) as {
    accountId?: string;
    nickname?: string;
    recoveryCode?: string;
  };
  if (typeof body.accountId !== "string" || typeof body.nickname !== "string" || typeof body.recoveryCode !== "string") {
    return { ok: false, code: "server_error", message: "账号服务返回了无法识别的数据" };
  }
  return {
    ok: true,
    value: {
      identity: { accountId: body.accountId, nickname: body.nickname },
      recoveryCode: body.recoveryCode,
    },
  };
}

export async function logoutAccount(): Promise<AccountResult<true>> {
  try {
    const response = await request("/api/auth/logout", { method: "POST" });
    if (!response.ok && response.status !== 401) {
      return parseFailure(response);
    }
    return { ok: true, value: true };
  } catch {
    return { ok: false, code: "offline", message: "无法连接账号服务" };
  }
}
