import type { ComponentSnapshot, ComponentSnapshotMap } from "./envelope";

/**
 * 采集上下文。
 *
 * simulationTick 是「这次快照所属的 Tick」。所有 provider 拿到的都是同一个值，
 * 采集完成后 SaveManager 会再向时钟确认 Tick 没有推进，才允许写盘：
 * 这是「存档一致性」的核心手段——用 Tick 边界而不是时间戳来界定一致性窗口。
 */
export interface SnapshotContext {
  runId: string;
  simulationTick: number;
  /** 本次采集的序号，仅用于日志关联与排查「同一 Tick 采了两次」 */
  captureId: string;
  /** 采集开始时刻（毫秒时间戳）；用于发现耗时异常的 provider */
  startedAt: number;
}

/** 恢复上下文；warnings 由各 provider 追加，最终汇总进恢复报告 */
export interface RestoreContext {
  runId: string;
  simulationTick: number;
  revision: number;
  warnings: string[];
}

/** 组件级自校验结果；provider 只报告问题，如何处理由恢复策略决定 */
export type ComponentValidation = { ok: true } | { ok: false; message: string };

/**
 * 模块状态快照提供者。
 *
 * 每个权威模块（战斗、法术、世界、成长……）只实现自己这块的采集/恢复，
 * save-core 不感知任何模块的内部结构——这是「可扩展组件快照集合」得以成立的前提。
 */
export interface SnapshotProvider<TData = unknown> {
  /** 全局唯一组件 id，同时作为 envelope.components 的键 */
  readonly id: string;
  /** 该组件数据格式的版本；仅本模块变化时 +1，不牵动 schemaVersion */
  readonly version: number;
  /** 缺失该组件时是否拒绝恢复（true = 缺了就跑不起来） */
  readonly required?: boolean;
  /** 依赖的其他组件 id：恢复时按拓扑序执行，采集时按同样顺序 */
  readonly requires?: readonly string[];
  capture(context: SnapshotContext): TData | Promise<TData>;
  restore?(snapshot: ComponentSnapshot<TData>, context: RestoreContext): void | Promise<void>;
  /** 组件数据版本升级钩子；缺失时由 registry 报告版本不匹配 */
  migrate?(data: unknown, fromVersion: number, toVersion: number): TData;
  /** 采集后立刻自检，避免把坏数据写进档（写进去就没救了） */
  validate?(data: unknown): ComponentValidation;
}

export interface CaptureFailure {
  code: "no-providers" | "missing-provider" | "capture-failed" | "component-invalid" | "provider-dependency-cycle";
  message: string;
  providerId?: string;
  cause?: unknown;
}

export type CaptureOutcome =
  | { ok: true; components: ComponentSnapshotMap }
  | { ok: false; failure: CaptureFailure };

export interface ComponentRestoreIssue {
  providerId: string;
  code: "missing" | "unregistered" | "version-mismatch" | "invalid" | "restore-failed";
  message: string;
  /** 阻断性问题的含义：strict 策略下整体恢复失败 */
  blocking: boolean;
}

export type RestorePolicy = "strict" | "best-effort";

export interface RestoreOutcome {
  /** 是否没有「阻断性问题」（strict 下等价于完整，best-effort 下可能带缺口） */
  ok: boolean;
  /**
   * 是否「完整恢复」：所有已存组件都成功写回运行时，且没有任何组件缺口。
   * 只有 complete === true 才能当作「可继续游玩的完整存档」，
   * best-effort 带缺口恢复出来的世界不能直接视为等同于原存档。
   */
  complete: boolean;
  issues: ComponentRestoreIssue[];
  warnings: string[];
  /** 未能恢复到运行时的组件 id：缺失 / 未注册 / 版本不匹配 / 校验失败 / 恢复抛错 */
  unrestored: string[];
}

const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z0-9]+)*$/;

/** 组件快照 registry：负责注册、拓扑排序、批量采集与批量恢复 */
export class SnapshotRegistry {
  readonly #providers = new Map<string, SnapshotProvider>();

  register(provider: SnapshotProvider): void {
    if (!PROVIDER_ID_PATTERN.test(provider.id)) {
      throw new Error("非法的组件 id：" + String(provider.id) + "（只允许小写字母、数字与点号分段）");
    }
    if (!Number.isInteger(provider.version) || provider.version < 1) {
      throw new Error("组件 " + provider.id + " 的 version 必须是正整数");
    }
    // 重复注册几乎总是 bug（两个模块抢同一个组件键），必须当场失败而不是后者覆盖前者
    if (this.#providers.has(provider.id)) {
      throw new Error("组件 " + provider.id + " 已注册，禁止重复注册");
    }
    this.#providers.set(provider.id, provider);
  }

  unregister(id: string): boolean {
    return this.#providers.delete(id);
  }

  get(id: string): SnapshotProvider | undefined {
    return this.#providers.get(id);
  }

  has(id: string): boolean {
    return this.#providers.has(id);
  }

  get size(): number {
    return this.#providers.size;
  }

  /**
   * 按依赖拓扑排序返回 provider 列表。
   * 依赖缺失时退化处理：把缺失当作「外部模块」，不在此处报错，
   * 由 captureAll 显式报告 missing-provider，错误来源更清楚。
   */
  list(): SnapshotProvider[] {
    return this.order(Array.from(this.#providers.values()));
  }

  /** 依赖缺失（requires 指向未注册组件）的组件 id 列表 */
  missingDependencies(): Array<{ providerId: string; missing: string[] }> {
    const result: Array<{ providerId: string; missing: string[] }> = [];
    for (const provider of this.#providers.values()) {
      const missing = (provider.requires ?? []).filter((id) => !this.#providers.has(id));
      if (missing.length > 0) result.push({ providerId: provider.id, missing });
    }
    return result;
  }

  private order(providers: SnapshotProvider[]): SnapshotProvider[] {
    const byId = new Map(providers.map((provider) => [provider.id, provider]));
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const sorted: SnapshotProvider[] = [];

    const visit = (provider: SnapshotProvider): void => {
      if (visited.has(provider.id)) return;
      if (visiting.has(provider.id)) {
        throw new Error("组件依赖存在环：" + Array.from(visiting).join(" -> ") + " -> " + provider.id);
      }
      visiting.add(provider.id);
      for (const depId of provider.requires ?? []) {
        const dep = byId.get(depId);
        if (dep) visit(dep);
      }
      visiting.delete(provider.id);
      visited.add(provider.id);
      sorted.push(provider);
    };

    for (const provider of providers) visit(provider);
    return sorted;
  }

  /**
   * 批量采集。
   *
   * 调用者必须保证模拟已经暂停在 context.simulationTick 上（见 SaveManager）。
   * 这里只负责：拓扑序调用、把 provider 抛错/自检失败变成结构化失败，
   * 任何一个组件失败都整体失败——半份快照写进档比不写更糟。
   */
  async captureAll(context: SnapshotContext): Promise<CaptureOutcome> {
    if (this.#providers.size === 0) {
      return { ok: false, failure: { code: "no-providers", message: "没有任何已注册的组件快照提供者" } };
    }

    let ordered: SnapshotProvider[];
    try {
      ordered = this.list();
    } catch (error) {
      return {
        ok: false,
        failure: {
          code: "provider-dependency-cycle",
          message: error instanceof Error ? error.message : String(error),
          cause: error,
        },
      };
    }

    const components: ComponentSnapshotMap = {};
    for (const provider of ordered) {
      const missing = (provider.requires ?? []).filter((id) => !this.#providers.has(id));
      if (missing.length > 0) {
        return {
          ok: false,
          failure: {
            code: "missing-provider",
            providerId: provider.id,
            message: "组件 " + provider.id + " 依赖的组件未注册：" + missing.join(", "),
          },
        };
      }

      let data: unknown;
      try {
        data = await provider.capture(context);
      } catch (error) {
        return {
          ok: false,
          failure: {
            code: "capture-failed",
            providerId: provider.id,
            message: "组件 " + provider.id + " 采集失败：" + (error instanceof Error ? error.message : String(error)),
            cause: error,
          },
        };
      }

      const validation = provider.validate?.(data);
      if (validation && !validation.ok) {
        return {
          ok: false,
          failure: {
            code: "component-invalid",
            providerId: provider.id,
            message: "组件 " + provider.id + " 采集结果未通过自检：" + validation.message,
          },
        };
      }

      components[provider.id] = {
        providerId: provider.id,
        providerVersion: provider.version,
        simulationTick: context.simulationTick,
        data,
      };
    }

    return { ok: true, components };
  }

  /**
   * 批量恢复。
   *
   * 关键取舍：恢复是「可能部分失败」的操作——存档里有新客户端才认识的组件、
   * 或旧版本组件数据，都是正常现象。因此这里不抛异常，而是把每个问题
   * 结构化成 issue（带 blocking 标记），交给上层生成恢复报告。
   */
  async restoreAll(
    components: ComponentSnapshotMap,
    context: RestoreContext,
    policy: RestorePolicy = "strict",
  ): Promise<RestoreOutcome> {
    const issues: ComponentRestoreIssue[] = [];
    const warnings = context.warnings;
    const unrestored = new Set<string>();

    for (const id of Object.keys(components).sort()) {
      if (!this.#providers.has(id)) {
        unrestored.add(id);
        // 存档里有、当前构建没有：可能是另一个构建写入的，或该模块被裁掉了。
        // strict 下视为阻断（缺一块世界就拼不起来），best-effort 下只告警。
        issues.push({
          providerId: id,
          code: "unregistered",
          message: "存档含未注册的组件 " + id + "，当前构建无对应模块",
          blocking: policy === "strict",
        });
      }
    }

    for (const provider of this.list()) {
      const snapshot = components[provider.id];
      if (!snapshot) {
        unrestored.add(provider.id);
        issues.push({
          providerId: provider.id,
          code: "missing",
          message: "存档缺少组件 " + provider.id,
          blocking: provider.required === true || policy === "strict",
        });
        continue;
      }

      let data: unknown = snapshot.data;
      if (snapshot.providerVersion !== provider.version) {
        if (provider.migrate) {
          try {
            data = provider.migrate(data, snapshot.providerVersion, provider.version);
            warnings.push(
              "组件 " + provider.id + " 数据已从 v" + String(snapshot.providerVersion) + " 迁移到 v" + String(provider.version),
            );
          } catch (error) {
            unrestored.add(provider.id);
            issues.push({
              providerId: provider.id,
              code: "version-mismatch",
              message: "组件 " + provider.id + " 迁移失败：" + (error instanceof Error ? error.message : String(error)),
              blocking: provider.required === true || policy === "strict",
            });
            continue;
          }
        } else {
          unrestored.add(provider.id);
          issues.push({
            providerId: provider.id,
            code: "version-mismatch",
            message:
              "组件 " + provider.id + " 版本不匹配（存档 v" + String(snapshot.providerVersion) + "，需要 v" + String(provider.version) + "）且未提供迁移",
            blocking: provider.required === true || policy === "strict",
          });
          continue;
        }
      }

      const validation = provider.validate?.(data);
      if (validation && !validation.ok) {
        unrestored.add(provider.id);
        issues.push({
          providerId: provider.id,
          code: "invalid",
          message: "组件 " + provider.id + " 数据校验失败：" + validation.message,
          blocking: provider.required === true || policy === "strict",
        });
        continue;
      }

      if (!provider.restore) {
        // 没有 restore 的 provider 只做数据校验（例如纯展示型或只读文档型模块）
        continue;
      }

      try {
        await provider.restore({ ...snapshot, data }, context);
      } catch (error) {
        unrestored.add(provider.id);
        issues.push({
          providerId: provider.id,
          code: "restore-failed",
          message: "组件 " + provider.id + " 恢复失败：" + (error instanceof Error ? error.message : String(error)),
          blocking: true,
        });
      }
    }

    return {
      ok: !issues.some((issue) => issue.blocking),
      // 只要有任何组件没能写回运行时，就不是完整恢复
      complete: issues.length === 0,
      issues,
      warnings,
      unrestored: Array.from(unrestored).sort(),
    };
  }
}
