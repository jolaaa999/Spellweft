import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProfile, createClient, startTestServer, withServer } from './helpers.js';

test('未登录不能读写 Profile', async () => {
  await withServer(async (server) => {
    const anonymous = createClient(server);
    assert.equal((await anonymous.get('/api/profile')).status, 401);
    assert.equal(
      (await anonymous.put('/api/profile', { body: { schemaVersion: 1, revision: 1, profile: buildProfile() }, csrf: false }))
        .status,
      401,
    );
    assert.equal(
      (await anonymous.patch('/api/profile', { body: { schemaVersion: 1, revision: 1, patch: { resources: {} } }, csrf: false }))
        .status,
      401,
    );
  });
});

test('新账号拿到默认 Profile：revision 0、各域为空、persisted=false', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('新人甲');

    const response = await client.get('/api/profile');
    assert.equal(response.status, 200);
    assert.equal(response.body.schemaVersion, 1);
    assert.equal(response.body.revision, 0);
    assert.equal(response.body.persisted, false);
    assert.equal(response.body.updatedAt, null);
    assert.deepEqual(response.body.profile, buildProfile());
    // GET 会顺带下发 CSRF 值，前端可直接发起写请求
    assert.equal(typeof response.body.csrfToken, 'string');
  });
});

test('首次全量写入 Profile，并规范化数组（排序去重）', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('成长者');

    const profile = buildProfile({
      talents: { 'talent.might': { rank: 3 } },
      characters: { witch: { skillTree: { 'node.fire': 2 }, unlockedAt: 1_700_000_000_000 } },
      unlockedCharacters: ['witch', 'witch', 'knight'],
      unlockedSpells: ['spark', 'frost'],
      resources: { gold: 120, essence: 4 },
      research: { level: 2, points: 300, projects: { 'proj.arcane': 40 }, activeProject: 'proj.arcane' },
    });

    const written = await client.put('/api/profile', { body: { schemaVersion: 1, revision: 1, profile } });
    assert.equal(written.status, 200);
    assert.equal(written.body.revision, 1);
    assert.equal(written.body.persisted, true);
    assert.equal(written.body.replayed, false);
    // 数组被规范化：去重 + 排序
    assert.deepEqual(written.body.profile.unlockedCharacters, ['knight', 'witch']);

    const read = await client.get('/api/profile');
    assert.equal(read.status, 200);
    assert.equal(read.body.revision, 1);
    assert.deepEqual(read.body.profile, written.body.profile);
    assert.equal(read.body.profile.talents['talent.might'].rank, 3);
    assert.equal(read.body.profile.characters.witch.skillTree['node.fire'], 2);
    assert.equal(read.body.profile.research.activeProject, 'proj.arcane');
  });
});

test('revision 乐观并发：首次必须为 1，旧值与跳跃值都被拒绝', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('谨慎者');

    const wrongFirst = await client.put('/api/profile', {
      body: { schemaVersion: 1, revision: 2, profile: buildProfile() },
    });
    assert.equal(wrongFirst.status, 409);
    assert.equal(wrongFirst.body.error, 'revision_conflict');
    assert.equal(wrongFirst.body.details.currentRevision, 0);

    await client.put('/api/profile', { body: { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 10 } }) } });
    await client.put('/api/profile', { body: { schemaVersion: 1, revision: 2, profile: buildProfile({ resources: { gold: 20 } }) } });

    // 用旧 revision 覆盖（内容不同，不能当成重放）
    const stale = await client.put('/api/profile', {
      body: { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 999 } }) },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.details.currentRevision, 2);

    // 跳过 revision
    const skipped = await client.put('/api/profile', {
      body: { schemaVersion: 1, revision: 9, profile: buildProfile({ resources: { gold: 9 } }) },
    });
    assert.equal(skipped.status, 409);
    assert.equal(skipped.body.details.currentRevision, 2);

    // 冲突不会污染库内数据
    const read = await client.get('/api/profile');
    assert.equal(read.body.revision, 2);
    assert.deepEqual(read.body.profile.resources, { gold: 20 });
  });
});

test('相同内容的重复写入是幂等重放', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('重试者');

    const body = { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 50 } }) };
    const first = await client.put('/api/profile', { body });
    assert.equal(first.status, 200);
    assert.equal(first.body.replayed, false);

    const retry = await client.put('/api/profile', { body });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(retry.body.revision, 1);
  });
});

test('PATCH 只改指定域：map 按 key 覆盖、集合取并集、research 按子字段合并', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('局部更新');

    await client.put('/api/profile', {
      body: {
        schemaVersion: 1,
        revision: 1,
        profile: buildProfile({
          talents: { 'talent.might': { rank: 1 }, 'talent.haste': { rank: 2 } },
          unlockedSpells: ['spark'],
          resources: { gold: 100, essence: 5 },
          research: { level: 1, points: 10, projects: { 'proj.a': 5 }, activeProject: 'proj.a' },
        }),
      },
    });

    const patched = await client.patch('/api/profile', {
      body: {
        schemaVersion: 1,
        revision: 2,
        patch: {
          // 只改 might，不改 haste
          talents: { 'talent.might': { rank: 4 } },
          // 只加 gold，不改 essence
          resources: { gold: 250 },
          // 只加 spark 之外的新法术：并集
          unlockedSpells: ['frost'],
          // research 只推进 points
          research: { points: 60 },
        },
      },
    });

    assert.equal(patched.status, 200);
    assert.equal(patched.body.revision, 2);
    assert.deepEqual(patched.body.profile.talents, {
      'talent.haste': { rank: 2 },
      'talent.might': { rank: 4 },
    });
    assert.deepEqual(patched.body.profile.resources, { essence: 5, gold: 250 });
    assert.deepEqual(patched.body.profile.unlockedSpells, ['frost', 'spark']);
    assert.equal(patched.body.profile.research.points, 60);
    // 未提及的子字段保持不变
    assert.equal(patched.body.profile.research.level, 1);
    assert.equal(patched.body.profile.research.activeProject, 'proj.a');
    assert.deepEqual(patched.body.profile.research.projects, { 'proj.a': 5 });
  });
});

test('PATCH 重放同样幂等', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('幂等补丁');

    const body = { schemaVersion: 1, revision: 1, patch: { resources: { gold: 10 } } };
    const first = await client.patch('/api/profile', { body });
    assert.equal(first.status, 200);
    assert.equal(first.body.revision, 1);
    assert.equal(first.body.replayed, false);

    // 客户端没收到响应而重发：同样的 patch 落在已更新的状态上，结果一致 → 重放
    const retry = await client.patch('/api/profile', { body });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(retry.body.revision, 1);
    assert.deepEqual(retry.body.profile.resources, { gold: 10 });
  });
});

test('Profile 归属只认会话：拿不到也改不动别人的成长数据', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    const ownerRegistered = await owner.register('原主');
    await owner.put('/api/profile', {
      body: { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 1000 } }) },
    });

    const intruder = createClient(server);
    const intruderRegistered = await intruder.register('闯入者');

    // 别人看到的是自己的默认档
    const peek = await intruder.get('/api/profile');
    assert.equal(peek.status, 200);
    assert.equal(peek.body.revision, 0);
    assert.deepEqual(peek.body.profile.resources, {});

    // 提交别人的 accountId 也不起作用
    const write = await intruder.put('/api/profile', {
      body: { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 1 } }), accountId: ownerRegistered.body.accountId },
    });
    assert.equal(write.status, 200);
    assert.notEqual(intruderRegistered.body.accountId, ownerRegistered.body.accountId);

    // 原账号数据未被改动
    const original = await owner.get('/api/profile');
    assert.equal(original.body.revision, 1);
    assert.deepEqual(original.body.profile.resources, { gold: 1000 });

    // 闯入者只写到了自己名下
    const own = await intruder.get('/api/profile');
    assert.deepEqual(own.body.profile.resources, { gold: 1 });
  });
});

test('Profile 校验：未知域、原型污染、越界数值、schemaVersion 都被拒绝', async () => {
  await withServer(async (_server, client) => {
    await client.register('校验员');
    const put = (profile: Record<string, unknown>, revision = 1, schemaVersion: number | string = 1) =>
      client.put('/api/profile', { body: { schemaVersion, revision, profile } });

    const unknownDomain = await put({ ...buildProfile(), achievements: [] });
    assert.equal(unknownDomain.status, 400);
    assert.equal(unknownDomain.body.error, 'invalid_profile');

    const protoPollution = await put(buildProfile({ resources: JSON.parse('{"__proto__": 5}') }));
    assert.equal(protoPollution.status, 400);

    const negative = await put(buildProfile({ resources: { gold: -1 } }));
    assert.equal(negative.status, 400);

    const nonInteger = await put(buildProfile({ resources: { gold: 1.5 } }));
    assert.equal(nonInteger.status, 400);

    const tooLargeAmount = await put(buildProfile({ resources: { gold: 2e12 } }));
    assert.equal(tooLargeAmount.status, 400);

    const unknownTalentField = await put(buildProfile({ talents: { 'talent.x': { rank: 1, extra: true } } }));
    assert.equal(unknownTalentField.status, 400);

    const badSchema = await put(buildProfile(), 1, 99);
    assert.equal(badSchema.status, 400);
    assert.equal(badSchema.body.error, 'unsupported_profile_schema');

    const missingRevision = await client.put('/api/profile', { body: { schemaVersion: 1, profile: buildProfile() } });
    assert.equal(missingRevision.status, 400);
    assert.equal(missingRevision.body.error, 'invalid_revision');

    const emptyPatch = await client.patch('/api/profile', { body: { schemaVersion: 1, revision: 1, patch: {} } });
    assert.equal(emptyPatch.status, 400);

    const badPatchDomain = await client.patch('/api/profile', {
      body: { schemaVersion: 1, revision: 1, patch: { gold: 1 } },
    });
    assert.equal(badPatchDomain.status, 400);

    // 未写入任何数据
    const read = await client.get('/api/profile');
    assert.equal(read.body.revision, 0);
    assert.equal(read.body.persisted, false);
  });
});

test('超过 Profile 大小上限被拒绝', async () => {
  await withServer(
    async (_server, client) => {
      await client.register('大体量');
      const spells = Array.from({ length: 900 }, (_item, index) => `spell.${index.toString().padStart(4, '0')}`);
      const tooBig = await client.put('/api/profile', {
        body: { schemaVersion: 1, revision: 1, profile: buildProfile({ unlockedSpells: spells }) },
      });
      assert.equal(tooBig.status, 413);
      assert.equal(tooBig.body.error, 'payload_too_large');

      // 正常大小可以写
      const ok = await client.put('/api/profile', {
        body: { schemaVersion: 1, revision: 1, profile: buildProfile({ unlockedSpells: spells.slice(0, 10) }) },
      });
      assert.equal(ok.status, 200);
    },
    { maxProfileBytes: 2048 },
  );
});

test('并发写 Profile 只有一个成功，最终状态一致', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('并发成长');

    const responses = await Promise.all([
      client.patch('/api/profile', { body: { schemaVersion: 1, revision: 1, patch: { resources: { gold: 1 } } } }),
      client.patch('/api/profile', { body: { schemaVersion: 1, revision: 1, patch: { resources: { gold: 2 } } } }),
    ]);

    const ok = responses.filter((response) => response.status === 200);
    const conflicted = responses.filter((response) => response.status === 409);
    assert.equal(ok.length, 1);
    assert.equal(conflicted.length, 1);
    assert.equal(conflicted[0]!.body.error, 'revision_conflict');

    const read = await client.get('/api/profile');
    assert.equal(read.body.revision, 1);
    assert.deepEqual(read.body.profile.resources, ok[0]!.body.profile.resources);
  });
});

test('写 Profile 必须带 CSRF 头', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('谨慎补丁');

    const noCsrf = await client.patch(
      '/api/profile',
      { body: { schemaVersion: 1, revision: 1, patch: { resources: { gold: 1 } } }, csrf: false },
    );
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.error, 'csrf_token_invalid');
  });
});

test('Profile 跨重启持久化，且与冒险存档互不影响', async () => {
  const first = await startTestServer();
  let sessionToken: string;

  try {
    const client = createClient(first);
    await client.register('持久成长');
    sessionToken = client.cookies.get('sw_sid') as string;

    await client.put('/api/profile', {
      body: {
        schemaVersion: 1,
        revision: 1,
        profile: buildProfile({
          talents: { 'talent.might': { rank: 2 } },
          resources: { gold: 500 },
          research: { level: 1, points: 25, projects: { 'proj.b': 12 }, activeProject: 'proj.b' },
        }),
      },
    });

    // 同时写一份冒险存档，验证两类数据独立存在
    await client.put('/api/runs/current', {
      body: { revision: 1, formatVersion: 1, payload: { hp: 33 } },
    });
  } finally {
    await first.close({ keepFiles: true });
  }

  const second = await startTestServer({ dbPath: first.dbPath });
  try {
    const client = createClient(second);
    // 复用重启前的会话 token（等价于浏览器保留了 Cookie）
    client.cookies.set('sw_sid', sessionToken);

    const profile = await client.get('/api/profile');
    assert.equal(profile.status, 200);
    assert.equal(profile.body.revision, 1);
    assert.deepEqual(profile.body.profile.talents, { 'talent.might': { rank: 2 } });
    assert.deepEqual(profile.body.profile.resources, { gold: 500 });
    assert.equal(profile.body.profile.research.points, 25);

    // 存档仍在，且与 Profile 是两套独立数据
    const run = await client.get('/api/runs/current');
    assert.equal(run.status, 200);
    assert.deepEqual(run.body.payload, { hp: 33 });

    // 删除存档不会影响 Profile
    assert.equal((await client.delete('/api/runs/current')).status, 204);
    const afterDelete = await client.get('/api/profile');
    assert.equal(afterDelete.body.revision, 1);
    assert.deepEqual(afterDelete.body.profile.resources, { gold: 500 });
  } finally {
    await second.close({ keepFiles: true });
  }
});
