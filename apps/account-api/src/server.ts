import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';

/**
 * 进程入口：加载配置 → 打开数据库 → 执行迁移 → 启动监听。
 * 迁移随启动自动执行，保证「拉代码、配环境变量、启动」即可用。
 */
const config = loadConfig();
const db = openDatabase(config.databasePath);
const migration = migrate(db);
console.log(
  `[account-api] 数据库就绪: ${config.databasePath}（schema 版本 ${migration.currentVersion}）`,
);

const { server } = createApp(config, db);

server.listen(config.port, config.host, () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(
    `[account-api] 监听 http://${config.host}:${port}（NODE_ENV=${config.nodeEnv}, Secure Cookie=${config.cookie.secure}, SameSite=${config.cookie.sameSite}）`,
  );
  console.log(`[account-api] 允许的 Origin: ${config.allowedOrigins.join(', ') || '（未配置，建议生产环境配置 CORS_ORIGINS）'}`);
});

/** 优雅退出：先停止接收新连接，再关闭数据库，避免 WAL 未落盘。 */
function shutdown(signal: string): void {
  console.log(`[account-api] 收到 ${signal}，正在关闭...`);
  server.close(() => {
    try {
      db.close();
    } catch (error) {
      console.error('[account-api] 关闭数据库失败:', error);
    }
    process.exit(0);
  });
  // 兜底：10 秒内没关完就强制退出，避免部署脚本卡住
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
