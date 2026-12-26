import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProfile, createClient, withServer } from './helpers.js';

const runId = 'run_01HQ7Z3M4K5N6P7Q8R9S0T';
const claim = {
  result: 'victory',
  durationSeconds: 420,
  claimedRewards: { resources: { gold: 250 }, spells: ['spark'], characters: ['witch'], talentXp: 30, researchPoints: 12 },
};

test('未登录不能提交或查看结算', async () => {
  await withServer(async (server) => {
    const anonymous = createClient(server);
    assert.equal((await anonymous.get('/api/runs/settlements')).status, 401);
    assert.equal(
      (await anonymous.post('/api/runs/settlements', { body: { runId, claim }, csrf: false })).status,
      401,
    );
  });
});

test('结算声明只记录不发放：applied=false，Profile 完全不变', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('结算者');
    await client.put('/api/profile', {
      body: { schemaVersion: 1, revision: 1, profile: buildProfile({ resources: { gold: 10 } }) },
    });

    const before = await client.get('/api/profile');
    const response = await client.post('/api/runs/settlements', { body: { runId, claim } });

    assert.equal(response.status, 202);
    assert.equal(response.body.runId, runId);
    assert.equal(response.body.status, 'pending_verification');
    assert.equal(response.body.trust, 'unverified-client-claim');
    // 关键：诚实标记「没有权威结算能力」，且不装作发过奖
    assert.equal(response.body.applied, false);
    assert.equal(response.body.authority, 'server-reward-verification-pending');
    assert.equal(response.body.replayed, false);

    const after = await client.get('/api/profile');
    assert.equal(after.body.revision, before.body.revision, '结算不应推进 Profile revision');
    assert.deepEqual(after.body.profile, before.body.profile, '客户端声明的奖励不得直接进入 Profile');
    assert.deepEqual(after.body.profile.resources, { gold: 10 });
    assert.deepEqual(after.body.profile.unlockedSpells, []);
  });
});

test('同一 runId 重复提交幂等，不会产生第二条记录', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('重复提交');

    const first = await client.post('/api/runs/settlements', { body: { runId, claim } });
    assert.equal(first.status, 202);
    assert.equal(first.body.replayed, false);

    const retry = await client.post('/api/runs/settlements', { body: { runId, claim } });
    assert.equal(retry.status, 202);
    assert.equal(retry.body.replayed, true);

    const list = await client.get('/api/runs/settlements');
    assert.equal(list.status, 200);
    assert.equal(list.body.settlements.length, 1);
    assert.equal(list.body.settlements[0].runId, runId);
    assert.equal(list.body.settlements[0].applied, false);
    // 声明内容被完整记录，供未来权威结算对账
    assert.deepEqual(list.body.settlements[0].claimedRewards.resources, { gold: 250 });
  });
});

test('同一 runId 提交不同内容被拒绝（防止用同一 ID 反复改写结算）', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('改写者');

    assert.equal((await client.post('/api/runs/settlements', { body: { runId, claim } })).status, 202);

    const tampered = await client.post('/api/runs/settlements', {
      body: { runId, claim: { ...claim, claimedRewards: { ...claim.claimedRewards, resources: { gold: 999999 } } } },
    });
    assert.equal(tampered.status, 409);
    assert.equal(tampered.body.error, 'run_id_conflict');
  });
});

test('别的账号既看不到我的结算，也不能复用我的 runId', async () => {
  await withServer(async (server) => {
    const owner = createClient(server);
    await owner.register('记录主');
    assert.equal((await owner.post('/api/runs/settlements', { body: { runId, claim } })).status, 202);

    const other = createClient(server);
    await other.register('旁观者');

    const list = await other.get('/api/runs/settlements');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.settlements, []);

    // 复用别人的 runId：拒绝，且不泄露归属信息
    const reuse = await other.post('/api/runs/settlements', { body: { runId, claim } });
    assert.equal(reuse.status, 409);
    assert.equal(reuse.body.error, 'run_id_conflict');
    assert.equal(JSON.stringify(reuse.body).includes('记录主'), false);
  });
});

test('结算参数校验', async () => {
  await withServer(async (_server, client) => {
    await client.register('参数员');

    const missing = await client.post('/api/runs/settlements', { body: { claim } });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, 'invalid_run_id');

    const tooShort = await client.post('/api/runs/settlements', { body: { runId: 'ab', claim } });
    assert.equal(tooShort.status, 400);

    const badResult = await client.post('/api/runs/settlements', {
      body: { runId: runId + '1', claim: { ...claim, result: 'victorious' } },
    });
    assert.equal(badResult.status, 400);

    const unknownRewardField = await client.post('/api/runs/settlements', {
      body: { runId: runId + '2', claim: { ...claim, claimedRewards: { ...claim.claimedRewards, gems: 5 } } },
    });
    assert.equal(unknownRewardField.status, 400);

    const negativeReward = await client.post('/api/runs/settlements', {
      body: { runId: runId + '3', claim: { ...claim, claimedRewards: { ...claim.claimedRewards, resources: { gold: -5 } } } },
    });
    assert.equal(negativeReward.status, 400);

    const noCsrf = await client.post('/api/runs/settlements', { body: { runId: runId + '4', claim }, csrf: false });
    assert.equal(noCsrf.status, 403);
  });
});

test('结算列表支持 limit 且只返回自己的最新记录', async () => {
  await withServer(async (server) => {
    const client = createClient(server);
    await client.register('列表员');

    for (let index = 0; index < 3; index += 1) {
      const response = await client.post('/api/runs/settlements', {
        body: { runId: `run_batch_${index}_0000`, claim },
      });
      assert.equal(response.status, 202);
    }

    const limited = await client.get('/api/runs/settlements?limit=2');
    assert.equal(limited.status, 200);
    assert.equal(limited.body.settlements.length, 2);
    assert.equal(limited.body.authority, 'server-reward-verification-pending');
  });
});
