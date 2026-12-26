import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, withServer } from './helpers.js';

test('注册成功：返回不可变 accountId、一次性恢复码和会话 Cookie', async () => {
  await withServer(async (_server, client) => {
    const response = await client.register('九黎');

    assert.equal(response.status, 201);
    assert.match(response.body.accountId, /^acc_[0-9a-f-]{36}$/);
    assert.equal(response.body.nickname, '九黎');

    // 恢复码：Crockford Base32，4 组 × 8 位
    assert.match(response.body.recoveryCode, /^[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{8}$/);
    // CSRF 值同时出现在响应体与 Cookie 里
    assert.equal(typeof response.body.csrfToken, 'string');

    const sessionCookie = response.setCookies.find((cookie) => cookie.startsWith('sw_sid='));
    assert.ok(sessionCookie, '必须下发会话 Cookie');
    assert.match(sessionCookie, /HttpOnly/i);
    assert.match(sessionCookie, /SameSite=Lax/i);
    // 测试环境非 HTTPS，不应对 Secure 做强制要求
    assert.doesNotMatch(sessionCookie, /Secure/i);

    // 会话立即可用
    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.accountId, response.body.accountId);
    assert.equal(me.body.nickname, '九黎');
  });
});

test('重复昵称返回 409，且规范化后视为同一昵称', async () => {
  await withServer(async (server) => {
    const first = createClient(server);
    assert.equal((await first.register('九黎')).status, 201);

    // 完全相同
    const same = createClient(server);
    const duplicated = await same.register('九黎');
    assert.equal(duplicated.status, 409);
    assert.equal(duplicated.body.error, 'nickname_taken');
    // 冲突响应绝不能顺带下发会话 Cookie，否则等于昵称登录
    assert.equal(duplicated.setCookies.length, 0);

    // 首尾空白在规范化时被裁掉，仍然是同一个昵称
    const variant = createClient(server);
    assert.equal((await variant.register('  九黎  ')).status, 409);

    // 昵称中间的空格属于内容本身，规范化不会擅自抹掉，这里应当视为另一个昵称
    assert.equal((await variant.register('九　黎')).status, 201);

    // 中文以外的大小写与全角变体同样要归一
    const latin = createClient(server);
    assert.equal((await latin.register('Merlin')).status, 201);
    assert.equal((await createClient(server).register('merlin')).status, 409);
    assert.equal((await createClient(server).register('Ｍerlin')).status, 409);

    // 真正不同的昵称可以注册
    assert.equal((await createClient(server).register('九黎2')).status, 201);
  });
});

test('昵称长度与字符集校验', async () => {
  await withServer(async (server, client) => {
    const tooShort = await client.register('九');
    assert.equal(tooShort.status, 400);
    assert.equal(tooShort.body.error, 'invalid_nickname');

    const tooLong = await client.register('九'.repeat(17));
    assert.equal(tooLong.status, 400);

    const illegal = await client.register('九黎<script>');
    assert.equal(illegal.status, 400);

    const notString = await client.post('/api/auth/register', { body: { nickname: 123 } });
    assert.equal(notString.status, 400);

    // 边界值应该通过：2 个字符与 16 个字符
    assert.equal((await createClient(server).register('阿九')).status, 201);
    assert.equal((await createClient(server).register('一二三四五六七八九十一二三四五六')).status, 201);
  });
});

test('没有 Cookie 不能访问账号接口，伪造 token 也不行', async () => {
  await withServer(async (server) => {
    const anonymous = createClient(server);
    const me = await anonymous.get('/api/auth/me');
    assert.equal(me.status, 401);
    assert.equal(me.body.error, 'unauthenticated');

    const forged = createClient(server);
    const forgedResponse = await forged.get('/api/auth/me', { headers: { cookie: 'sw_sid=forged-token' } });
    assert.equal(forgedResponse.status, 401);

    // 存档接口同样必须要求会话
    assert.equal((await anonymous.get('/api/runs/current')).status, 401);
    assert.equal(
      (await anonymous.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: {} }, csrf: false }))
        .status,
      401,
    );
  });
});

test('仅凭昵称不能登录：注册冲突不提供任何会话', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    await owner.register('孤舟');

    // 试图用同名注册「粘」到已有账号上
    const attacker = createClient(server);
    const response = await attacker.register('孤舟');
    assert.equal(response.status, 409);
    assert.equal((await attacker.get('/api/auth/me')).status, 401);

    // 恢复接口不接受空恢复码
    const noCode = await attacker.post('/api/auth/recover', { body: { nickname: '孤舟' } });
    assert.equal(noCode.status, 401);
    assert.equal(noCode.body.error, 'invalid_recovery_code');
    assert.equal((await attacker.get('/api/auth/me')).status, 401);
  });
});

test('注销后会话立即失效', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('白露');
    assert.equal((await client.get('/api/auth/me')).status, 200);

    const staleToken = client.cookies.get('sw_sid');
    const logout = await client.post('/api/auth/logout');
    assert.equal(logout.status, 200);
    assert.equal((await client.get('/api/auth/me')).status, 401);

    // 即使拿旧 token 手工拼接 Cookie，也不能再用
    const replay = await client.get('/api/auth/me', { headers: { cookie: `sw_sid=${staleToken}` } });
    assert.equal(replay.status, 401);

    // 重复注销是幂等的
    assert.equal((await client.post('/api/auth/logout')).status, 200);
  });
});

test('恢复码可以恢复账号：轮换恢复码并作废旧会话', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    const registered = await owner.register('岚山');
    const accountId = registered.body.accountId;
    const firstRecoveryCode = registered.body.recoveryCode;

    // 旧设备会话
    assert.equal((await owner.get('/api/auth/me')).status, 200);

    // 新设备用「昵称 + 恢复码」恢复
    const newDevice = createClient(server);
    const recovered = await newDevice.post('/api/auth/recover', {
      body: { nickname: '岚山', recoveryCode: firstRecoveryCode },
    });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.accountId, accountId);
    assert.notEqual(recovered.body.recoveryCode, firstRecoveryCode);

    // 新会话可用
    const me = await newDevice.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.accountId, accountId);

    // 旧会话被撤销
    assert.equal((await owner.get('/api/auth/me')).status, 401);

    // 旧恢复码已作废，再用一次必须失败
    const replay = await createClient(server).post('/api/auth/recover', {
      body: { nickname: '岚山', recoveryCode: firstRecoveryCode },
    });
    assert.equal(replay.status, 401);

    // 新恢复码才是有效的
    const again = await createClient(server).post('/api/auth/recover', {
      body: { nickname: '岚山', recoveryCode: recovered.body.recoveryCode },
    });
    assert.equal(again.status, 200);
  });
});

test('错误恢复码不能恢复账号', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    await owner.register('青锋');

    const wrong = await createClient(server).post('/api/auth/recover', {
      body: { nickname: '青锋', recoveryCode: '0000-0000-0000-0000-0000-0000-0000-0000' },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error, 'invalid_recovery_code');

    // 昵称不存在时返回一致的错误，避免枚举已注册昵称
    const unknown = await createClient(server).post('/api/auth/recover', {
      body: { nickname: '无名之辈', recoveryCode: '0000-0000-0000-0000-0000-0000-0000-0000' },
    });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error, 'invalid_recovery_code');

    // 格式错误的恢复码也是 401，而不是 500
    const malformed = await createClient(server).post('/api/auth/recover', {
      body: { nickname: '青锋', recoveryCode: 'not-a-real-code' },
    });
    assert.equal(malformed.status, 401);

    // 原账号会话不受影响
    assert.equal((await owner.get('/api/auth/me')).status, 200);
  });
});

test('恢复接口有速率限制', async () => {
  await withServer(
    async (server) => {
      const owner = createClient(server);
      await owner.register('疾风');

      const attacker = createClient(server);
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await attacker.post('/api/auth/recover', {
          body: { nickname: '疾风', recoveryCode: '1111-1111-1111-1111-1111-1111-1111-1111' },
        });
        statuses.push(response.status);
        if (response.status === 429) {
          assert.equal(response.headers.get('retry-after') !== null, true);
          assert.equal(response.body.error, 'rate_limited');
        }
      }

      // 前 3 次正常失败，从第 4 次开始被限流
      assert.deepEqual(statuses.slice(0, 3), [401, 401, 401]);
      assert.equal(statuses[3], 429);
      assert.equal(statuses[4], 429);
    },
    {
      rateLimit: {
        windowMs: 60_000,
        recoveryPerIp: 3,
        recoveryPerNickname: 3,
        registerPerIp: 100,
      },
    },
  );
});

test('并发注册同一昵称只会成功一个', async () => {
  await withServer(async (server) => {
    const clients = Array.from({ length: 5 }, () => createClient(server));
    const responses = await Promise.all(clients.map((client) => client.register('竞态')));

    const created = responses.filter((response) => response.status === 201);
    const conflicts = responses.filter((response) => response.status === 409);
    assert.equal(created.length, 1);
    assert.equal(conflicts.length, 4);

    // 唯一账号
    assert.equal(new Set(created.map((response) => response.body.accountId)).size, 1);
  });
});

test('畸形请求被正确处理：非法 JSON、错误 Content-Type、未知接口', async () => {
  await withServer(async (_server, client) => {
    const malformed = await client.post('/api/auth/register', { rawBody: '{ nickname: ' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error, 'malformed_json');

    const wrongType = await client.post('/api/auth/register', {
      rawBody: 'nickname=x',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(wrongType.status, 415);

    assert.equal((await client.get('/api/unknown')).status, 404);
    assert.equal((await client.post('/api/auth/me')).status, 405);
    assert.equal((await client.get('/api/health')).status, 200);
  });
});
