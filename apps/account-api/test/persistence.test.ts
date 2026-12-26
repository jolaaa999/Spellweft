import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from '../src/db/database.js';
import { createClient, startTestServer } from './helpers.js';

test('数据库持久化：重启后可继续使用同一会话与存档', async () => {
  const first = await startTestServer();
  let accountId: string;
  let sessionToken: string;

  try {
    const client = createClient(first);
    const registered = await client.register('持久者');
    accountId = registered.body.accountId;
    sessionToken = client.cookies.get('sw_sid') as string;

    const written = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { hp: 77, world: { seed: 'seed-1' } } },
    });
    assert.equal(written.status, 200);
  } finally {
    // 保留数据库文件，模拟进程退出
    await first.close({ keepFiles: true });
  }

  // 用同一个数据库文件重新启动服务
  const second = await startTestServer({ dbPath: first.dbPath });
  try {
    const client = createClient(second);
    // 手工带上重启前的会话 Cookie
    const me = await client.get('/api/auth/me', { headers: { cookie: `sw_sid=${sessionToken}` } });
    assert.equal(me.status, 200);
    assert.equal(me.body.accountId, accountId);

    const run = await client.get('/api/runs/current', { headers: { cookie: `sw_sid=${sessionToken}` } });
    assert.equal(run.status, 200);
    assert.equal(run.body.revision, 1);
    assert.deepEqual(run.body.payload, { hp: 77, world: { seed: 'seed-1' } });
  } finally {
    await second.close({ keepFiles: true });
  }

  // 迁移是幂等的：重复启动不会重复建表或重复记录迁移
  const db = openDatabase(first.dbPath);
  try {
    const rows = db.prepare('SELECT id FROM schema_migrations').all();
    // 迁移只应各执行一次：账号/会话/存档（1）+ Profile/结算（2）
    assert.equal(rows.length, 2);
    const accounts = db.prepare('SELECT COUNT(*) AS total FROM accounts').get();
    assert.equal(Number(accounts?.total), 1);
    const runs = db.prepare('SELECT COUNT(*) AS total FROM runs').get();
    assert.equal(Number(runs?.total), 1);
    // 恢复码只保存校验值，不允许出现明文
    const recovery = db.prepare('SELECT recovery_hash FROM accounts').get();
    assert.match(String(recovery?.recovery_hash), /^scrypt\$/);
    // 会话表只保存 token 哈希，不保存明文 token
    const storedTokens = db.prepare('SELECT token_hash FROM sessions').all();
    for (const row of storedTokens) {
      assert.notEqual(String(row.token_hash), sessionToken);
      assert.match(String(row.token_hash), /^[0-9a-f]{64}$/);
    }
  } finally {
    db.close();
  }
});
