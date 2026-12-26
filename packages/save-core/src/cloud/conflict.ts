import { INTEGRITY_ALGORITHM, checksumPayload } from "../integrity";
import type { CloudPushAcceptance, CloudPushRequest, CloudSaveRecord } from "./types";

/**
 * 冲突处理策略。
 * 明确列出来而不是写死在同步逻辑里：不同产品阶段想要的行为不同
 * （单人 roguelite 通常 client-wins，联机/多设备则倾向 newer-wins 或 manual）。
 */
export type ConflictPolicy = "client-wins" | "server-wins" | "newer-wins" | "manual";

export interface LocalSaveHead {
  revision: number;
  savedAt: string;
  checksum: string;
}

export interface RemoteSaveHead {
  revision: number;
  updatedAt: string;
  checksum: string;
}

export interface ConflictDecisionInput {
  local: LocalSaveHead;
  remote: RemoteSaveHead | null;
  /** 客户端上次同步时看到的远端 revision */
  baseRevision: number | null;
  policy: ConflictPolicy;
}

export type ConflictDecision =
  | { action: "push"; baseRevision: number | null; note: string }
  | { action: "pull"; note: string }
  | { action: "noop"; note: string }
  | { action: "manual"; note: string };

/**
 * 冲突判定：纯函数，不碰网络也不碰存储，便于穷举测试。
 *
 * 核心区分三种情况：
 * 1. 远端没有存档 / 内容已经和本地一致 → 直接推进或什么都不做；
 * 2. 远端 revision 仍等于 baseRevision → 远端没被别人改过，正常推进；
 * 3. 远端已经前进（说明另一台设备写过）→ 才是真正的冲突，交给策略决定。
 */
export function resolveCloudConflict(input: ConflictDecisionInput): ConflictDecision {
  const { local, remote, baseRevision, policy } = input;

  if (!remote) {
    return { action: "push", baseRevision: null, note: "远端无存档，直接上传" };
  }
  if (remote.checksum === local.checksum) {
    return { action: "noop", note: "远端与本地内容一致，无需上传" };
  }
  if (baseRevision !== null && remote.revision === baseRevision) {
    return { action: "push", baseRevision, note: "远端未变化，正常推进" };
  }

  switch (policy) {
    case "client-wins":
      // 以远端当前 revision 作为 baseRevision 再推一次：服务端仍会做一次并发检查，
      // 不会变成盲写
      return { action: "push", baseRevision: remote.revision, note: "策略 client-wins：覆盖远端" };
    case "server-wins":
      return { action: "pull", note: "策略 server-wins：以远端为准" };
    case "newer-wins": {
      const localTime = Date.parse(local.savedAt);
      const remoteTime = Date.parse(remote.updatedAt);
      // 时间戳不可解析时不做猜测，交给人判断
      if (!Number.isFinite(localTime) || !Number.isFinite(remoteTime)) {
        return { action: "manual", note: "时间戳不可比较，需要人工确认" };
      }
      return localTime >= remoteTime
        ? { action: "push", baseRevision: remote.revision, note: "策略 newer-wins：本地更新" }
        : { action: "pull", note: "策略 newer-wins：远端更新" };
    }
    case "manual":
    default:
      return { action: "manual", note: "策略 manual：需要玩家确认保留哪一份" };
  }
}

export type AcceptanceCheck =
  | { ok: true }
  | { ok: false; reason: "integrity" | "invalid-revision"; message: string };

/**
 * 上传成功确认校验。
 *
 * 只信服务端回显是不够的：回显的 checksum 必须与客户端发出去的一致，
 * revision 必须比 baseRevision 前进。二者任一不满足，说明中间层改过数据
 * 或服务端状态与客户端认知不一致——此时必须当作「上传状态未知」处理，
 * 后续要么重新 pull，要么报错，绝不能当作成功。
 */
export function verifyPushAcceptance(request: CloudPushRequest, acceptance: CloudPushAcceptance): AcceptanceCheck {
  if (!Number.isInteger(acceptance.revision) || acceptance.revision < 1) {
    return { ok: false, reason: "invalid-revision", message: "服务端返回的 revision 非法：" + String(acceptance.revision) };
  }
  const base = request.baseRevision;
  if (base !== null && acceptance.revision <= base) {
    return {
      ok: false,
      reason: "invalid-revision",
      message: "服务端 revision 未前进（" + String(acceptance.revision) + " <= " + String(base) + "）",
    };
  }
  if (acceptance.checksum !== request.payload.checksum) {
    return {
      ok: false,
      reason: "integrity",
      message: "服务端回显 checksum 与上传内容不一致（" + acceptance.checksum + " != " + request.payload.checksum + "）",
    };
  }
  return { ok: true };
}

export type CloudRecordCheck =
  | { ok: true }
  | { ok: false; reason: "unsupported-algorithm" | "checksum-mismatch"; message: string };

/** 拉取后必须先验证完整性再解析：远端数据同样可能是坏的 */
export function verifyCloudRecord(record: CloudSaveRecord): CloudRecordCheck {
  if (record.algorithm !== INTEGRITY_ALGORITHM) {
    return { ok: false, reason: "unsupported-algorithm", message: "不支持的校验算法：" + String(record.algorithm) };
  }
  const actual = checksumPayload(record.payload);
  if (actual !== record.checksum) {
    return { ok: false, reason: "checksum-mismatch", message: "云端存档校验和不匹配：" + record.checksum + " != " + actual };
  }
  return { ok: true };
}
