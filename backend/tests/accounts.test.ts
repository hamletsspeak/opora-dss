import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';
import { createApp } from '../server/app.js';
import { clerkAuth, type Identity } from '../server/accounts/auth.js';
import type { Database } from '../server/accounts/db.js';
import { memoryDatabase } from '../server/accounts/local-db.js';
import { limitsFromEnv, Usage } from '../server/accounts/usage.js';
import { createBilling } from '../server/billing/index.js';
import { configFromEnv } from '../server/deps.js';
import { silentLogger } from '../server/http/logger.js';
import { accountModels } from '../server/llm/registry.js';
import { applyDemoSuppliers } from '../shared/demo.js';
import { supplierDemo } from '../shared/problem/index.js';
import { emptySession } from '../shared/types.js';

let db: Awaited<ReturnType<typeof memoryDatabase>>;
before(async () => { db = await memoryDatabase(); });
after(() => db?.close());

const limits = limitsFromEnv({ KLAR_REQUEST_LIMITS: 'on', KLAR_DAILY_TOKENS: '10000000' });
const comparison = { session: applyDemoSuppliers(emptySession()), samples: 100 };
const run = { problem: supplierDemo, modes: ['MF_WF'], sensitivity: false };

function fixture(llm = accountModels({ LLM_PROVIDER: 'mock', MOCK_LLM_LATENCY_MS: '25' })) {
  const alice = { id: randomUUID(), email: 'alice@example.test' };
  const bob = { id: randomUUID(), email: 'bob@example.test' };
  const users = new Map<string, Identity>([['a', alice], ['a2', alice], ['b', bob]]);
  const blobs = new Map<string, Buffer>();
  let unavailable = false;
  const accounts = {
    auth: {
      config: { mode: 'clerk' as const, publishableKey: 'pk_test_fake' },
      async verify(token: string) { return users.get(token) ?? null; },
    },
    db: db as Database,
    objects: {
      async save(key: string, value: Buffer) {
        if (unavailable) throw new Error('test bucket outage');
        blobs.set(key, value);
      },
      async read(key: string) { return blobs.get(key) ?? null; },
    },
    limits: { ...limits },
    billing: createBilling(db, {}),
  };
  return {
    accounts, alice, bob, blobs, llm,
    outage: (value: boolean) => { unavailable = value; },
    async serve(t: TestContext) {
      const app = createApp({
        llm, logger: silentLogger,
        app: { name: 'klar', version: 'test', commit: null, commit_source: null, worktree_dirty: null, node: process.version, platform: 'test' },
        config: configFromEnv({ API_TOKEN: 'shared-secret' }),
      }, accounts);
      const server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      t.after(() => { server.close(); });
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      return async (token: string, path: string, body?: unknown, key: string = randomUUID()) => {
        const headers = { 'Content-Type': 'application/json', 'X-Klar-Workspace': 'a'.repeat(64),
          ...(token && { Authorization: `Bearer ${token}` }), ...(key && { 'Idempotency-Key': key }) };
        const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body) });
        const type = res.headers.get('content-type') ?? '';
        const value = type.includes('application/json') ? JSON.parse(await res.text()) : Buffer.from(await res.arrayBuffer());
        return { status: res.status, data: value, type };
      };
    },
  };
}

test('Clerk: подпись, источник, активная сессия и подтверждённая основная почта', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const domain = 'klar.example.test';
  const publishableKey = `pk_test_${Buffer.from(`${domain}$`).toString('base64url')}`;
  const secret = 'sk_test_fake';
  const auth = clerkAuth(publishableKey, secret);
  assert.deepEqual(auth.config, { mode: 'clerk', publishableKey });
  assert.throws(() => clerkAuth(secret, publishableKey));
  assert.throws(() => clerkAuth(publishableKey, secret, '*'));
  const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  function token(extra: object = {}, cat = 'cl_B7d4PD111AAA') {
    const header = encode({ alg: 'RS256', typ: 'JWT', kid: 'test', cat });
    const body = encode({ iss: `https://${domain}`, sub: 'user_alice', sid: 'sess_1',
      azp: 'http://127.0.0.1:5173', iat: now, nbf: now, exp: now + 60, ...extra });
    const input = `${header}.${body}`;
    return `${input}.${sign('sha256', Buffer.from(input), privateKey).toString('base64url')}`;
  }
  // Clerk's SDK looks up global fetch at request time only in test mode.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  let email = 'alice@example.test';
  let verified = false;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${secret}`);
    const path = new URL(input).pathname;
    if (path === '/v1/jwks') return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' }] });
    requests++;
    const id = path.split('/').pop();
    return Response.json({ object: 'user', id, primary_email_address_id: 'main', email_addresses: [
      { id: 'other', email_address: 'other@example.test', linked_to: [], verification: { status: 'verified' } },
      { id: 'main', email_address: email, linked_to: [], verification: { status: verified ? 'verified' : 'unverified' } },
    ] });
  });
  for (const invalid of ['invalid', token().slice(0, -8) + 'aaaaaaaa', token({ exp: now - 60 }),
    token({ iss: 'https://elsewhere.test' }), token({ azp: 'https://elsewhere.test' }),
    token({ sid: null }), token({ sts: 'pending' }), token({}, 'cl_B7d4PD222AAA')]) assert.equal(await auth.verify(invalid), null);
  assert.equal(requests, 0);
  assert.equal(await auth.verify(token()), null);
  verified = true;
  const alice = await auth.verify(token());
  assert.ok(alice);
  assert.match(alice.id, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(alice.email, email);
  assert.notEqual((await auth.verify(token({ sub: 'user_bob' })))?.id, alice.id);
  email = 'new@example.test';
  assert.deepEqual(await auth.verify(token({ sid: 'sess_2' })), { id: alice.id, email });
});

test('гостям доступны только минимальный health и публичная настройка входа', async t => {
  const s = fixture();
  const api = await s.serve(t);
  assert.deepEqual((await api('', '/health')).data, { ok: true, status: 'ok' });
  assert.deepEqual((await api('', '/auth/config')).data, s.accounts.auth.config);
  for (const path of ['/me', '/demo', '/audit', '/audit/id/export', '/v1/experiments', '/v1/experiments/id/export',
    '/v1/batches', '/v1/batches/id/export', '/v1/llm/calls', '/v1/llm/providers', '/v1/problems/examples',
    '/v1/llm-benchmark/cases', '/v1/ecommerce/demo-dataset']) {
    assert.equal((await api('', path)).status, 401, path);
  }
  for (const path of ['/auth/local', '/chat', '/analyze', '/audit', '/v1/runs', '/v1/experiments/batch',
    '/v1/experiments/id/repeat', '/v1/experiments/id/explain', '/v1/problems/formalize', '/v1/llm/health',
    '/v1/llm-benchmark', '/v1/ecommerce/backtest', '/billing/webhook', '/billing/checkout', '/billing/cancel']) {
    assert.equal((await api('', path, {})).status, 401, path);
  }
  assert.equal((await api('shared-secret', '/audit')).status, 401);
  assert.equal((await api('a', '/v1/llm/calls')).status, 403);
  assert.equal((await api('a', '/v1/llm/health', { provider: 'mock' })).status, 403);
  assert.deepEqual((await api('a', '/v1/llm/providers')).data.providers, []);
  assert.equal((await api('a', '/v1/problems/formalize', { text: 'Работа', provider: 'mock' })).status, 400);
  assert.equal((await api('a', '/billing/checkout', {})).status, 503);
  assert.equal(s.llm.log.list().length, 0);
});

test('без лимитов: повторы остаются идемпотентными, прежняя квота не расходуется', async t => {
  const s = fixture();
  s.accounts.limits = limitsFromEnv({ KLAR_DAILY_CHAT_CALLS: '0', KLAR_DAILY_LAB_JOBS: '0' });
  const api = await s.serve(t);
  const unlimited = { kind: 'unlimited', remaining: null, limit: null };
  assert.deepEqual((await api('a', '/me')).data.quota, unlimited);
  for (let i = 0; i < 21; i++) assert.equal((await api('a', '/chat', { message: 'Выбор' })).status, 200);
  const key = randomUUID();
  const first = await api('a', '/analyze', comparison, key);
  assert.deepEqual(first.data.quota, unlimited);
  assert.equal((await api('a', '/analyze', comparison, key)).data.audit.id, first.data.audit.id);
  assert.equal(s.llm.log.list().length, 1);
  for (let i = 0; i < 3; i++) assert.equal((await api('a', '/v1/runs', run)).status, 201);
  s.accounts.limits.enabled = true;
  assert.equal((await api('a', '/me')).data.quota.remaining, 3);
});

test('OpenRouter: выбор в чате и объяснении, потолок цены и бюджет платных моделей', async t => {
  const model = 'google/gemma-4-31b-it:free';
  const paid = 'qwen/qwen4-35b-a3b';
  const free = { id: model, architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['response_format'], pricing: { prompt: '0', completion: '0' } };
  const requests: string[] = [];
  let catalogCalls = 0;
  let outage = false;
  const llm = accountModels({
    LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'test-paid', OPENROUTER_API_KEY: 'test-free', LLM_MAX_RETRIES: '0',
  }, async (url, init) => {
    const auth = new Headers(init?.headers).get('authorization');
    if (init?.method === 'GET') {
      catalogCalls++;
      assert.equal(auth, null);
      assert.equal(url, 'https://openrouter.ai/api/v1/models');
      return Response.json({ data: [
        free, { ...free, id: paid, pricing: { prompt: '0.00000002', completion: '0.00000015' } },
        { ...free, id: 'z-ai/glm-5.3-flash', pricing: { prompt: '0.000000043', completion: '0.000000184' } },
        { ...free, id: 'recursive/flint-v1.1:free' }, { ...free, id: '~z-ai/glm-latest:free' },
        { ...free, id: 'google/gemma-4-26b-a4b-it:free', supported_parameters: ['tools'] },
        { ...free, id: 'z-ai/glm-5.3:free', pricing: { ...free.pricing, request: '1' } },
        { ...free, id: 'nvidia/nemotron-3.5-super-vl:free', architecture: { ...free.architecture, output_modalities: ['image'] } },
      ] });
    }
    const body = JSON.parse(String(init?.body));
    requests.push(body.model);
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(auth, 'Bearer test-free');
    assert.deepEqual(body.provider.max_price, body.model === paid
      ? { prompt: 0.02, completion: 0.15, request: 0 }
      : { prompt: 0, completion: 0, request: 0 });
    if (body.model === paid) assert.equal(body.provider.require_parameters, true);
    if (outage) return Response.json({}, { status: 429 });
    const content = body.response_format ? '{"intent":"decision","sessionPatch":{"context":"Выбор ноутбука"}}' : 'Результаты близки.';
    return Response.json({ model: body.model, choices: [{ message: { content } }] });
  });
  const s = fixture(llm);
  s.accounts.limits = limitsFromEnv({});
  const api = await s.serve(t);
  const catalog = (await api('a', '/v1/llm/providers')).data;
  assert.deepEqual(catalog.openrouter, { configured: true, models: [model, paid] });
  assert.equal(catalog.default, 'openai');
  assert.ok(!JSON.stringify(catalog).includes('test-free'));
  const selection = { provider: 'openrouter', model };
  const message = 'Хочу выбрать ноутбук';
  for (const invalid of [{ model }, { provider: 'mock' }, { provider: 'openai', model },
    { ...selection, model: 'vendor/paid' }, { ...selection, model: 'missing/chat:free' },
    { ...selection, model: 'recursive/flint-v1.1:free' }, { ...selection, model: 'openrouter/free' },
    { ...selection, model: 'z-ai/glm-5.3-flash' }]) {
    assert.equal((await api('a', '/chat', { message, ...invalid })).status, 400);
  }
  assert.equal((await api('a', '/chat', { message, provider: 'openai' })).data.code, 'model_budget');
  const paidSelection = { provider: 'openrouter', model: paid };
  assert.equal((await api('a', '/chat', { message, ...paidSelection })).data.code, 'model_budget');
  assert.deepEqual(requests, []);
  Object.assign(s.accounts.limits, limitsFromEnv({ KLAR_DAILY_BUDGET: '1', KLAR_BUDGET_CURRENCY: 'USD' }));
  const paidResponse = await api('a', '/chat', { message, ...paidSelection });
  assert.equal(paidResponse.status, 200);
  assert.equal(paidResponse.data.llm.model, paid);
  const response = await api('a', '/chat', { message, ...selection });
  assert.equal(response.data.llm.model, model);
  const analysis = await api('a', '/analyze', { ...comparison, ...selection });
  assert.equal(analysis.data.explanation_meta.model, model);
  assert.equal(catalogCalls, 1);
  outage = true;
  llm.registry.fallback.push('openai');
  const failed = await api('a', '/chat', { message: 'Выбираю ноутбук по цене', provider: 'openrouter' });
  assert.equal(failed.data.llm.error.code, 'rate_limit');
  assert.equal(failed.data.unchanged, true);
  assert.deepEqual(failed.data.session, emptySession());
  assert.deepEqual(requests, [paid, model, model, model]);
});

test('три сравнения: конкурентный последний запрос, повтор ключа, изоляция PDF, новый клиент и процесс', async t => {
  const s = fixture();
  const api = await s.serve(t);
  const otherProcess = await s.serve(t);
  const key = randomUUID();
  assert.deepEqual((await api('a', '/me')).data.quota, { kind: 'free', remaining: 3, limit: 3 });
  assert.equal((await api('a', '/analyze', comparison, '')).status, 400);
  const first = await api('a', '/analyze', { ...comparison, user_id: s.bob.id }, key);
  assert.equal(first.status, 200, JSON.stringify(first.data.error));
  assert.equal(first.data.quota.remaining, 2);
  assert.equal(first.data.report.status, 'ready');
  const id = first.data.audit.id;
  const replay = await otherProcess('a2', '/analyze', { user_id: s.bob.id, ...comparison }, key);
  assert.equal(replay.data.audit.id, id);
  assert.equal(replay.data.quota.remaining, 2);
  assert.equal(s.llm.log.list().length, 1);
  assert.equal((await api('a', '/analyze', { ...comparison, samples: 200 }, key)).status, 409);
  const second = await api('a', '/analyze', comparison);
  assert.equal(second.data.quota.remaining, 1);
  const last = await Promise.all([api('a', '/analyze', comparison), otherProcess('a2', '/analyze', comparison)]);
  assert.deepEqual(last.map(x => x.status).sort(), [200, 402]);
  assert.equal(last.find(x => x.status === 200)!.data.quota.remaining, 0);
  const denied = await api('a', '/analyze', comparison);
  assert.equal(denied.status, 402);
  assert.equal(denied.data.quota.remaining, 0);
  assert.equal((await api('a', '/chat', { message: 'новая задача' })).status, 402);
  assert.equal((await api('a', '/audit', comparison)).status, 402);
  assert.equal((await api('a', '/v1/runs', run)).status, 402);
  assert.equal((await api('a', '/analyze', { ...comparison, user_id: s.bob.id }, key)).data.audit.id, id);
  assert.equal((await otherProcess('a2', '/audit?summary=1')).data.audits.length, 3);
  assert.deepEqual((await api('b', '/audit')).data.audits, []);
  for (const path of [`/audit?id=${id}`, `/audit/${id}/export?format=json`, `/audit/${id}/export?format=pdf`]) {
    assert.equal((await api('b', path)).status, 404);
  }
  const pdf = await otherProcess('a2', `/audit/${id}/export?format=pdf`);
  assert.equal(pdf.type, 'application/pdf');
  assert.ok([...s.blobs.values()].some(b => b.equals(pdf.data)));
  assert.equal(s.blobs.size, 3);
  assert.equal(s.llm.log.list().length, 3);
  assert.equal((await api('b', '/me')).data.quota.remaining, 3);
});

test('лаборатория: один запуск нескольких режимов, повтор, пакет JSON, отчёты и владелец', async t => {
  const s = fixture();
  const api = await s.serve(t);
  assert.equal((await api('a', '/v1/runs', { problem: {} })).status, 422);
  assert.equal((await api('a', '/me')).data.quota.remaining, 3);
  const started = await api('a', '/v1/runs', { ...run, modes: 'all', overrides: { iterations: 60 } });
  assert.equal(started.status, 201);
  assert.equal(started.data.quota.remaining, 2);
  const url = '/v1/experiments/' + started.data.experiment_id;
  for (const path of [url, ...['csv', 'json', 'pdf'].map(x => url + '/export?format=' + x)]) {
    assert.equal((await api('b', path)).status, 404);
    assert.equal((await api('a2', path)).status, 200);
  }
  assert.equal((await api('b', url + '/repeat', {})).status, 404);
  assert.equal((await api('b', url + '/explain', {})).status, 404);
  const repeated = await api('a', url + '/repeat', {});
  assert.equal(repeated.data.quota.remaining, 1);
  const batch = { items: [{ name: 'items.json', format: 'json', content: JSON.stringify([supplierDemo, supplierDemo]) }],
    modes: run.modes, sensitivity: false };
  assert.equal((await api('a', '/v1/experiments/batch', batch)).status, 402);
  const key = randomUUID();
  const received = await api('b', '/v1/experiments/batch', batch, key);
  assert.equal(received.status, 201);
  assert.equal(received.data.quota.remaining, 1);
  assert.equal(received.data.summaries.length, 2);
  const id = received.data.batch.batch_id;
  const replay = await api('b', '/v1/experiments/batch', batch, key);
  assert.equal(replay.data.batch.batch_id, id);
  assert.equal(replay.data.quota.remaining, 1);
  assert.deepEqual((await api('a', '/v1/batches')).data.batches, []);
  for (const path of [`/v1/batches/${id}`, `/v1/batches/${id}/export`]) {
    assert.equal((await api('a', path)).status, 404);
    assert.equal((await api('b', path)).status, 200);
  }
  assert.equal((await api('b', '/v1/experiments')).data.experiments.length, 2);
  assert.equal((await api('b', '/audit', comparison)).data.quota.remaining, 0);
  assert.equal(s.llm.log.list().length, 0);
});

test('сбой PDF после записи не теряет результат и не списывает вторую попытку', async t => {
  const s = fixture();
  const api = await s.serve(t);
  s.outage(true);
  const key = randomUUID();
  const first = await api('a', '/analyze', comparison, key);
  assert.equal(first.data.report.status, 'error');
  assert.equal(first.data.quota.remaining, 2);
  s.outage(false);
  const reply = await api('a', '/analyze', comparison, key);
  assert.equal(reply.data.report.status, 'ready');
  assert.equal(reply.data.audit.id, first.data.audit.id);
  assert.equal(reply.data.quota.remaining, 2);
  assert.equal(s.llm.log.list().length, 1);
});

test('сбой базы и превышение бюджета блокируют модель; незавершённые попытки возвращаются', async t => {
  const s = fixture();
  const api = await s.serve(t);
  s.accounts.limits.totalTokens = 0;
  assert.equal((await api('a', '/analyze', comparison)).status, 429);
  assert.equal((await api('a', '/me')).data.quota.remaining, 3);
  s.accounts.limits.totalTokens = limits.totalTokens;
  s.accounts.db = { query: db.query, transaction: async () => { throw new Error('database offline'); } };
  const second = await s.serve(t);
  const unavailable = await second('a', '/analyze', comparison);
  assert.equal(unavailable.status, 500);
  assert.doesNotMatch(JSON.stringify(unavailable.data), /database offline/);
  assert.equal(s.llm.log.list().length, 0);
});

test('сбой записи, зависший резерв и просроченный владелец операции', async () => {
  const user = randomUUID();
  await db.query('insert into klar.accounts(user_id) values ($1)', [user]);
  const service = () => new Usage(db, user, async () => null, limits);
  const first = service(), next = service(), key = randomUUID();
  await first.reserve(key, 'fingerprint', 1, false);
  await assert.rejects(next.reserve(key, 'fingerprint', 1, false), { code: 'operation_pending' });
  await db.query(`update klar.comparisons set expires_at=now()-interval '1 minute' where user_id=$1`, [user]);
  await next.reserve(key, 'fingerprint', 1, false);
  await assert.rejects(first.finish('late', 1, async () => assert.fail()), { code: 'operation_expired' });
  await first.release();
  assert.equal((await service().current()).remaining, 2);
  await assert.rejects(next.finish('broken', 1, async q => {
    await q(`insert into klar.daily_usage(scope,meter,used) values ($1,'rollback',1)`, [user]);
    throw new Error('archive write failed');
  }), /archive write failed/);
  await next.release();
  assert.deepEqual(await db.query(`select * from klar.daily_usage where scope=$1`, [user]), []);
  assert.equal((await service().current()).remaining, 3);
});
