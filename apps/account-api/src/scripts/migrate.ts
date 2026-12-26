/**
 * 独立的迁移入口：`pnpm db:migrate`。
 * 部署时可以先跑迁移再启动服务；服务启动时也会自动补齐。
 */
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { migrate } from '../db/migrate.js';

const config = loadConfig();
const db = openDatabase(config.databasePath);
try {
  const result = migrate(db);
  console.log(
    `[account-api] 迁移完成，当前版本 ${result.currentVersion}，本次应用: ${
      result.applied.length > 0 ? result.applied.join(', ') : '无（已是最新）'
    }`,
  );
} finally {
  db.close();
}
