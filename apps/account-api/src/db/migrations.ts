/**
 * 迁移脚本清单。
 *
 * 约定：只允许追加，不允许修改已发布迁移的 SQL；
 * 每个迁移在一个事务里执行，成功后写入 schema_migrations。
 */
export interface Migration {
  id: number;
  name: string;
  up: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'initial_account_session_run',
    up: `
      -- 账号表：nickname 保留规范化后的展示形态，nickname_key 是去重用的比较键
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        nickname_key TEXT NOT NULL UNIQUE,
        recovery_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      -- 会话表：只存 token 的 SHA-256，数据库泄露也无法直接冒充登录
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX idx_sessions_account ON sessions(account_id);
      CREATE INDEX idx_sessions_expires ON sessions(expires_at);

      -- 当前存档表：每个账号一行，payload 是不透明 JSON 文本
      CREATE TABLE runs (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        format_version INTEGER NOT NULL,
        payload TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: 2,
    name: 'profile_and_run_settlements',
    up: `
      -- Profile：局外永久成长，每账号一份，与「当前冒险存档 runs」互不相干
      -- data 是经过服务端校验与规范化（键排序）的 JSON 文档
      CREATE TABLE profiles (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        schema_version INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        data TEXT NOT NULL,
        data_sha256 TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 冒险结算声明：run_id 全局唯一，是「重复提交」的物理防线
      -- status=pending_verification 表示尚未权威发奖；trust 记录数据可信度来源
      CREATE TABLE run_settlements (
        run_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        trust TEXT NOT NULL,
        claim_json TEXT NOT NULL,
        request_sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        applied_at INTEGER,
        applied_profile_revision INTEGER
      );
      CREATE INDEX idx_run_settlements_account ON run_settlements(account_id, created_at DESC);
    `,
  },
];
