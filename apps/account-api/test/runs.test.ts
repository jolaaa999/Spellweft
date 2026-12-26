import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, withServer } from './helpers.js';

test('没有会话不能读写存档', async () => {
  await withServer(async (server) => {
    const anonymous = createClient(server);
    assert.equal((await anonymous.get('/api/runs/current')).status, 401);
    assert.equal(
      (await anonymous.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: {} }, csrf: false }))
        .status,
      401,
    );
    assert.equal((await anonymous.delete('/api/runs/current', { csrf: false })).status, 401);
  });
});

test('存档读写流程：首次写入、读取、递增 revision', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('存档手');

    assert.equal((await client.get('/api/runs/current')).status, 404);

    const first = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { hp: 100, seed: 'abc' } },
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.revision, 1);
    assert.equal(first.body.formatVersion, 1);
    assert.deepEqual(first.body.payload, { hp: 100, seed: 'abc' });
    assert.equal(first.body.replayed, false);

    const read = await client.get('/api/runs/current');
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.payload, { hp: 100, seed: 'abc' });

    const second = await client.put('/api/runs/current', {
      body: { revision: 2, formatVersion: 1, payload: { hp: 80, seed: 'abc' } },
    });
    assert.equal(second.status, 200);
    assert.equal(second.body.revision, 2);

    const latest = await client.get('/api/runs/current');
    assert.deepEqual(latest.body.payload, { hp: 80, seed: 'abc' });
  });
});

test('旧 revision 不能覆盖新 revision', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('保守派');

    await client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: { v: 1 } } });
    await client.put('/api/runs/current', { body: { revision: 2, formatVersion: 1, payload: { v: 2 } } });

    // 用旧 revision 覆盖
    const stale = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { v: 999 } },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'revision_conflict');
    assert.equal(stale.body.details.currentRevision, 2);

    // 跳过 revision
    const skipped = await client.put('/api/runs/current', {
      body: { revision: 5, formatVersion: 1, payload: { v: 5 } },
    });
    assert.equal(skipped.status, 409);
    assert.equal(skipped.body.details.currentRevision, 2);

    // 同样的 revision 但内容不同
    const sameRevision = await client.put('/api/runs/current', {
      body: { revision: 2, formatVersion: 1, payload: { v: 777 } },
    });
    assert.equal(sameRevision.status, 409);

    // 库内仍是最新内容
    const latest = await client.get('/api/runs/current');
    assert.deepEqual(latest.body.payload, { v: 2 });
    assert.equal(latest.body.revision, 2);

    // 首次写入必须是 revision=1
    const otherClient = createClient(server);
    await otherClient.register('新手');
    const wrongFirst = await otherClient.put('/api/runs/current', {
      body: { revision: 7, formatVersion: 1, payload: { v: 7 } },
    });
    assert.equal(wrongFirst.status, 409);
    assert.equal(wrongFirst.body.details.currentRevision, 0);
  });
});

test('重复的存档请求幂等，不会产生新 revision', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('重试党');

    const payload = { hp: 42, inventory: ['wand'] };
    const first = await client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload } });
    assert.equal(first.status, 200);
    assert.equal(first.body.replayed, false);

    // 客户端因网络超时重发同一个请求
    const retry = await client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload } });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(retry.body.revision, 1);

    // 键顺序不同但内容相同，也算同一次写入
    const reordered = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { inventory: ['wand'], hp: 42 } },
    });
    assert.equal(reordered.status, 200);
    assert.equal(reordered.body.replayed, true);

    const read = await client.get('/api/runs/current');
    assert.equal(read.body.revision, 1);
    assert.deepEqual(read.body.payload, payload);
  });
});

test('别人不能读取或覆盖自己的存档', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    const registered = await owner.register('原主');
    const ownerAccountId = registered.body.accountId;
    await owner.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { owner: '原主', hp: 100 } },
    });

    const intruder = createClient(server);
    const intruderAccount = await intruder.register('闯入者');

    // 读不到别人的存档
    const peek = await intruder.get('/api/runs/current');
    assert.equal(peek.status, 404);

    // 提交别人的 accountId 也没用：归属只认会话
    const overwrite = await intruder.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { owner: '闯入者' }, accountId: ownerAccountId },
    });
    assert.equal(overwrite.status, 200);

    // 原账号存档未被动过
    const original = await owner.get('/api/runs/current');
    assert.deepEqual(original.body.payload, { owner: '原主', hp: 100 });
    assert.equal(original.body.revision, 1);

    // 闯入者只写到了自己名下
    const own = await intruder.get('/api/runs/current');
    assert.deepEqual(own.body.payload, { owner: '闯入者' });
    assert.notEqual(intruderAccount.body.accountId, ownerAccountId);
  });
});

test('删除存档是幂等的', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('清理工');
    await client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: { hp: 1 } } });

    assert.equal((await client.delete('/api/runs/current')).status, 204);
    assert.equal((await client.get('/api/runs/current')).status, 404);
    // 重复删除仍然成功
    assert.equal((await client.delete('/api/runs/current')).status, 204);

    // 删除后可以从 revision=1 重新开始
    const restart = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 2, payload: { hp: 1 } },
    });
    assert.equal(restart.status, 200);
    assert.equal(restart.body.revision, 1);
  });
});

test('过大的存档上传被拒绝', async () => {
  await withServer(
    async (server) => {
      const client = createClient(server);
      await client.register('大世界');

      // payload 超过 maxRunBytes（1 KiB）
      const tooBig = await client.put('/api/runs/current', {
        body: { revision: 1, formatVersion: 1, payload: { blob: 'x'.repeat(4096) } },
      });
      assert.equal(tooBig.status, 413);
      assert.equal(tooBig.body.error, 'payload_too_large');

      // 请求体本身超过上限（含包装开销）：必须在读取阶段就中止
      const huge = await client.put('/api/runs/current', {
        body: { revision: 1, formatVersion: 1, payload: { blob: 'y'.repeat(200 * 1024) } },
      });
      assert.equal(huge.status, 413);

      // 合法大小仍然可写
      const ok = await client.put('/api/runs/current', {
        body: { revision: 1, formatVersion: 1, payload: { blob: 'z'.repeat(256) } },
      });
      assert.equal(ok.status, 200);
    },
    { maxRunBytes: 1024, maxRequestBytes: 8 * 1024 },
  );
});

test('写请求缺少 CSRF 头或来源可疑时被拒绝', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('谨慎者');

    // 不带 X-CSRF-Token
    const noCsrf = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: {} },
      csrf: false,
    });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.error, 'csrf_token_invalid');

    // CSRF 头与 Cookie 不一致
    const mismatch = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: {} },
      headers: { 'x-csrf-token': 'not-the-same-value' },
    });
    assert.equal(mismatch.status, 403);

    // 来自非白名单 Origin 的写请求
    const crossSite = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: {} },
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(crossSite.status, 403);
    assert.equal(crossSite.body.error, 'origin_not_allowed');

    // 白名单 Origin 可以正常写入
    const allowed = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { ok: true } },
      headers: { origin: 'http://localhost:5173' },
    });
    assert.equal(allowed.status, 200);
  });
});

test('并发写入同一 revision 只允许一个成功', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('并发者');

    const responses = await Promise.all([
      client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: { who: 'A' } } }),
      client.put('/api/runs/current', { body: { revision: 1, formatVersion: 1, payload: { who: 'B' } } }),
    ]);

    const ok = responses.filter((response) => response.status === 200);
    const conflicted = responses.filter((response) => response.status === 409);
    assert.equal(ok.length, 1);
    assert.equal(conflicted.length, 1);

    // 库内版本与成功的那次一致，没有被覆盖成中间态
    const read = await client.get('/api/runs/current');
    assert.equal(read.status, 200);
    assert.equal(read.body.revision, 1);
    assert.deepEqual(read.body.payload, ok[0]!.body.payload);
  });
});

test('存档请求参数校验', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('校验员');

    const noRevision = await client.put('/api/runs/current', {
      body: { formatVersion: 1, payload: {} },
    });
    assert.equal(noRevision.status, 400);
    assert.equal(noRevision.body.error, 'invalid_revision');

    const badFormat = await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 0, payload: {} },
    });
    assert.equal(badFormat.status, 400);
    assert.equal(badFormat.body.error, 'invalid_formatVersion');

    const notObject = await client.put('/api/runs/current', { body: [] });
    assert.equal(notObject.status, 400);
  });
});
