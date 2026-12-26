import type { Db } from './database.js';
import { withTransaction } from './database.js';
import { MIGRATIONS } from './migrations.js';

export interface MigrateResult {
  applied: number[];
  currentVersion: number;
}

/**
 * 执行未应用的迁移。
 *
 * 说明：迁移在启动时自动执行，保证「拉代码即启动」；也可通过 pnpm db:migrate 单独执行。
 * 迁移自身幂等（已应用的 id 会跳过），重复启动不会重复建表。
 */
export function migrate(db: Db, now: number = Date.now()): MigrateResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT id FROM schema_migrations').all();
  const appliedIds = new Set(appliedRows.map((row) => Number(row.id)));

  const applied: number[] = [];
  for (const migration of [...MIGRATIONS].sort((a, b) => a.id - b.id)) {
    if (appliedIds.has(migration.id)) continue;
    withTransaction(db, () => {
      db.exec(migration.up);
      db.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)').run(
        migration.id,
        migration.name,
        now,
      );
    });
    applied.push(migration.id);
  }

  const versionRow = db.prepare('SELECT MAX(id) AS version FROM schema_migrations').get();
  return { applied, currentVersion: Number(versionRow?.version ?? 0) };
}
