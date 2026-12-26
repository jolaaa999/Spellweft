/**
 * 云端存档适配器契约。
 *
 * 这里只定义「语义」，不实现任何后端调用：未来的 Account API 用 HTTP 实现这套接口即可，
 * save-core 不依赖 apps/account-api 的任何代码，也不假设传输格式。
 *
 * 三条必须由后端保证的性质：
 * 1. revision 由服务端权威分配，客户端提交的是「我认为的旧 revision」（baseRevision）；
 * 2. 服务端在写入成功后必须回显 revision 与 checksum，客户端逐字节比对（上传确认）；
 * 3. 数据完整性：payload 必须是客户端原样字节，服务端不得做任何重编码。
 */

/** 上传载荷：payload 是稳定序列化后的 envelope 文本，checksum 由客户端计算 */
export interface CloudSavePayload {
  runId: string;
  /** 这份快照在本地是第几次保存；仅作参考，服务端应使用自己的 revision 序列 */
  localRevision: number;
  savedAt: string;
  algorithm: string;
  checksum: string;
  payload: string;
}

/** 服务端返回/存储的存档记录 */
export interface CloudSaveRecord {
  runId: string;
  /** 服务端权威 revision，单调递增 */
  revision: number;
  updatedAt: string;
  algorithm: string;
  checksum: string;
  payload: string;
}

export interface CloudPushRequest {
  runId: string;
  /**
   * 客户端认为的远端当前 revision：
   * null = 认为远端不存在（首次上传）；数字 = 上次同步时看到的版本。
   * 服务端据此做乐观并发检查，不匹配必须返回 conflict 而不是覆盖。
   */
  baseRevision: number | null;
  payload: CloudSavePayload;
  /** 幂等键：网络重试时服务端应据此去重，避免同一份存档被写两次 */
  requestId: string;
}

export type CloudPushFailureReason =
  | "conflict"
  | "unauthenticated"
  | "forbidden"
  | "quota-exceeded"
  | "payload-too-large"
  | "integrity"
  | "network"
  | "server-error";

export interface CloudRemoteHead {
  revision: number;
  updatedAt: string;
  checksum: string;
}

/** 上传成功确认：revision + checksum 必须是服务端实际落库的值 */
export interface CloudPushAcceptance {
  revision: number;
  updatedAt: string;
  checksum: string;
}

export type CloudPushResult =
  | { ok: true; acceptance: CloudPushAcceptance }
  | {
      ok: false;
      reason: CloudPushFailureReason;
      message?: string;
      /** conflict 时应带上远端当前状态，客户端据此决定策略 */
      remote?: CloudRemoteHead;
    };

export type CloudPullResult = { found: false } | { found: true; record: CloudSaveRecord };

export interface CloudDeleteRequest {
  runId: string;
  baseRevision: number;
  requestId: string;
}

export type CloudDeleteResult =
  | { ok: true; deletedRevision: number }
  | { ok: false; reason: "conflict" | "not-found" | "unauthenticated" | "network" | "server-error"; message?: string };

export interface CloudSaveSummary {
  runId: string;
  revision: number;
  updatedAt: string;
  checksum: string;
  sizeBytes: number;
}

/**
 * 云存档适配器。
 * 实现方负责鉴权、重试与传输；save-core 负责冲突策略、完整性校验与本地对账。
 */
export interface CloudSaveAdapter {
  readonly id: string;
  pull(runId: string): Promise<CloudPullResult>;
  push(request: CloudPushRequest): Promise<CloudPushResult>;
  remove(request: CloudDeleteRequest): Promise<CloudDeleteResult>;
  list(): Promise<CloudSaveSummary[]>;
}
