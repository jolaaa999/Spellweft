import { assertEnvelopeConsistent } from "./codec";
import type { SaveEnvelope } from "./envelope";
import { SAVE_SCHEMA_VERSION } from "./version";

/**
 * 一次 schemaVersion 之间的迁移。
 *
 * 迁移只处理 envelope 结构；组件内部的数据格式由各 provider 的 migrate 钩子负责
 * （见 SnapshotProvider.migrate）。把两者分开，是因为结构变化是全局的、
 * 而组件数据变化是局部的，混在一起会让任何一个小改动都要写全量迁移。
 */
export interface SaveMigration {
  readonly id: string;
  readonly fromSchemaVersion: number;
  readonly toSchemaVersion: number;
  migrate(envelope: SaveEnvelope): SaveEnvelope | Promise<SaveEnvelope>;
}

export type MigrationFailureCode =
  | "no-migration-path"
  | "migration-failed"
  | "invalid-result"
  | "schema-too-new";

export interface MigrationFailure {
  code: MigrationFailureCode;
  message: string;
  migrationId?: string;
}

export type MigrationResult =
  | { ok: true; envelope: SaveEnvelope; applied: string[] }
  | { ok: false; failure: MigrationFailure };

/**
 * 迁移链注册表。
 *
 * 只登记「单步、可组合」的迁移（v1→v2、v2→v3），由 applyTo 自动串成链。
 * 不允许同一个起点注册两条迁移：那种情况下没人知道该走哪条，
 * 静默选一条会让不同玩家的存档走向不同的历史。
 */
export class MigrationRegistry {
  readonly #migrations = new Map<number, SaveMigration>();

  register(migration: SaveMigration): void {
    if (!migration.id || typeof migration.id !== "string") {
      throw new Error("迁移必须有非空 id");
    }
    if (
      !Number.isInteger(migration.fromSchemaVersion) ||
      !Number.isInteger(migration.toSchemaVersion) ||
      migration.toSchemaVersion <= migration.fromSchemaVersion
    ) {
      throw new Error("迁移 " + migration.id + " 的版本区间非法");
    }
    if (this.#migrations.has(migration.fromSchemaVersion)) {
      throw new Error(
        "schemaVersion " + String(migration.fromSchemaVersion) + " 已注册过迁移（" +
          (this.#migrations.get(migration.fromSchemaVersion) as SaveMigration).id + "）",
      );
    }
    this.#migrations.set(migration.fromSchemaVersion, migration);
  }

  unregister(fromSchemaVersion: number): boolean {
    return this.#migrations.delete(fromSchemaVersion);
  }

  get size(): number {
    return this.#migrations.size;
  }

  /** 列出从 from 到 target 需要依次执行的迁移；无法到达时返回 null */
  plan(from: number, target: number): SaveMigration[] | null {
    const chain: SaveMigration[] = [];
    let current = from;
    // schemaVersion 单调递增且每次迁移都前进，循环必然终止；仍加保险阈值防止注册了环
    for (let guard = 0; current < target && guard <= this.#migrations.size; guard += 1) {
      const step = this.#migrations.get(current);
      if (!step) return null;
      chain.push(step);
      current = step.toSchemaVersion;
    }
    return current === target ? chain : null;
  }

  /**
   * 把信封迁移到目标 schemaVersion。
   * 每一步之后都校验 result.schemaVersion，最后整体再自检一次——
   * 迁移写错字段是最容易发生的 bug，必须在写盘/恢复前拦住。
   */
  async applyTo(envelope: SaveEnvelope, target: number = SAVE_SCHEMA_VERSION): Promise<MigrationResult> {
    if (envelope.schemaVersion === target) {
      return { ok: true, envelope, applied: [] };
    }
    if (envelope.schemaVersion > target) {
      return {
        ok: false,
        failure: {
          code: "schema-too-new",
          message:
            "存档 schemaVersion=" + String(envelope.schemaVersion) + " 比目标 " + String(target) + " 更新，无法降级迁移",
        },
      };
    }

    const chain = this.plan(envelope.schemaVersion, target);
    if (!chain) {
      return {
        ok: false,
        failure: {
          code: "no-migration-path",
          message: "缺少从 schemaVersion " + String(envelope.schemaVersion) + " 到 " + String(target) + " 的迁移路径",
        },
      };
    }

    let current = envelope;
    const applied: string[] = [];
    for (const step of chain) {
      let next: SaveEnvelope;
      try {
        next = await step.migrate(current);
      } catch (error) {
        return {
          ok: false,
          failure: {
            code: "migration-failed",
            message: "迁移 " + step.id + " 抛错：" + (error instanceof Error ? error.message : String(error)),
            migrationId: step.id,
          },
        };
      }
      if (!next || next.schemaVersion !== step.toSchemaVersion) {
        return {
          ok: false,
          failure: {
            code: "invalid-result",
            message:
              "迁移 " + step.id + " 输出 schemaVersion=" + String(next?.schemaVersion) + "，期望 " + String(step.toSchemaVersion),
            migrationId: step.id,
          },
        };
      }
      current = next;
      applied.push(step.id);
    }

    const issues = assertEnvelopeConsistent(current);
    if (issues.length > 0) {
      return {
        ok: false,
        failure: {
          code: "invalid-result",
          message: "迁移结果不合法：" + issues.map((issue) => issue.path + " " + issue.message).join("; "),
        },
      };
    }

    return { ok: true, envelope: current, applied };
  }
}
