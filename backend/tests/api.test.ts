import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { httpApp, mountTools } from '../server/app.js';
import { HttpError } from '../server/http/middleware.js';
import { attachSession } from '../server/accounts/session.js';
import { ComparisonArchive } from '../server/reports/archive.js';
import { Reports } from '../server/reports/service.js';
import { BlobRunStore } from '../server/storage.js';
import type { AppConfig } from '../server/deps.js';
import { MemoryRunStore } from '../server/experiments/store.js';
import type { PrivateFiles } from '../server/storage.js';
import { silentLogger } from '../server/http/logger.js';
import { serviceFromEnv } from '../server/llm/registry.js';
import { applyDemoSuppliers } from '../shared/demo.js';
import { supplierDemo } from '../shared/problem/index.js';
import { emptySession } from '../shared/types.js';
import { clone } from './helpers.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { demoDataset } from '../shared/ecommerce/demo.js';
import { csvToObjects } from '../shared/csv.js';
import { suggestMapping } from '../shared/ecommerce/fields.js';

const appInfo = { name: 'opora-dss', version: '1.0.0-test', commit: null, commit_source: null, worktree_dirty: null, node: process.version, platform: 'test' } as const;

function config(over: Partial<AppConfig> = {}): AppConfig {
  return { corsOrigins: null, jsonLimit: '64kb', uploadLimit: '1mb', llmRatePerMinute: 0, trustProxy: false, ...over };
}

async function start(over: Partial<AppConfig> & { dataDir?: string } = {}, env: Record<string, string> = { LLM_PROVIDER: 'mock' }, files?: PrivateFiles) {
  // Regression harness for the old archive formats. The network entry point
  // always uses createApp and verified sessions (covered in accounts.test.ts).
  const deps = {
    app: { ...appInfo },
    llm: serviceFromEnv(env),
    logger: silentLogger,
    config: config(over),
  };
  const app = httpApp(deps);
  const store = new MemoryRunStore();
  const archive = new ComparisonArchive(over.dataDir ?? null, files);
  const reports = new Reports(over.dataDir ?? null, deps.logger, files);
  app.use('/api', (req, _res, next) => {
    const owner = req.header('authorization') === 'Bearer alice' ? 'alice'
      : req.header('authorization') === 'Bearer bob' ? 'bob' : 'fixture';
    if ((files || over.dataDir) && owner === 'fixture') throw new HttpError(401, 'Test session required');
    attachSession(req, {
      archive, owner, reports, llm: deps.llm,
      store: files ? new BlobRunStore(files, owner) : store,
    });
    next();
  });
  mountTools(app, deps);
  const server: Server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, base };
}

async function call(base: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* csv or text */
  }
  return { status: res.status, json, text, headers: res.headers };
}

test('демо не подменяет задачу, если оценки поставщиков не подходят к её критериям', async (t) => {
  const srv = await start();
  t.after(() => srv.server.close());
  const session = {
    ...emptySession(),
    context: 'Сравнение предложений о работе',
    criteria: [
      { id: 'salary', name: 'Зарплата', direction: 'max', importance: 'high' },
      { id: 'commute', name: 'Время на дорогу', direction: 'min', importance: 'medium' },
    ],
  };

  for (const [path, body] of [
    ['/api/demo', { session }],
    ['/api/chat', { session, message: 'Подставить демо-варианты' }],
  ] as const) {
    const result = await call(srv.base, 'POST', path, body);
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.session, session);
    assert.equal(result.json.canAnalyze, false);
    assert.match(result.json.reply, /«Свои варианты»/);
  }

  const standalone = await call(srv.base, 'POST', '/api/demo', { session: emptySession() });
  assert.equal(standalone.status, 200);
  assert.equal(standalone.json.canAnalyze, true);
  assert.match(standalone.json.reply, /«Данные верны».*«Сравнить варианты»/);
});

test('облачное хранилище сохраняет историю и PDF между экземплярами и разделяет рабочие области', async (t) => {
  const blobs = new Map<string, Buffer>();
  const files: PrivateFiles = {
    async save(key, body) { blobs.set(key, Buffer.from(body)); },
    async read(key) { return blobs.get(key) ?? null; },
    async paths(prefix, limit) { return [...blobs.keys()].filter(key => key.startsWith(prefix)).sort().slice(0, limit); },
  };
  const a = await start({}, undefined, files);
  t.after(() => a.server.close());
  const auth = { authorization: 'Bearer alice' };
  const other = { authorization: 'Bearer bob' };
  const audit = await call(a.base, 'POST', '/api/audit', { session: applyDemoSuppliers(emptySession()), samples: 100 }, auth);
  const lab = await call(a.base, 'POST', '/api/v1/runs', { problem: supplierDemo, modes: ['MF_WF'] }, auth);
  assert.equal(audit.json.report.status, 'ready');
  assert.equal(lab.json.report.status, 'ready');
  assert.equal([...blobs.keys()].filter(k => k.endsWith('.pdf')).length, 2);
  const b = await start({}, undefined, files);
  t.after(() => b.server.close());
  for (const [path, id, field] of [
    ['/api/audit', audit.json.audit.id, 'audits'],
    ['/api/v1/experiments', lab.json.experiment_id, 'experiments'],
  ]) {
    assert.equal((await call(b.base, 'GET', path, undefined, auth)).json[field].length, 1);
    assert.deepEqual((await call(b.base, 'GET', path, undefined, other)).json[field], []);
    assert.equal((await call(b.base, 'GET', path)).status, 401);
    const link = path + '/' + id + '/export?format=pdf';
    assert.equal((await call(b.base, 'GET', link, undefined, other)).status, 404);
    const response = await fetch(b.base + link, { headers: auth });
    assert.equal(response.status, 200);
    const pdf = Buffer.from(await response.arrayBuffer());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok([...blobs.values()].some(saved => saved.equals(pdf)));
  }
});

describe('HTTP API v1', () => {
  let srv: Awaited<ReturnType<typeof start>>;
  before(async () => {
    srv = await start();
  });
  after(() => srv.server.close());

  test('benchmark API: контрольный набор, mock-сравнение и проверка выбранных случаев', async () => {
    const cases = await call(srv.base, 'GET', '/api/v1/llm-benchmark/cases');
    assert.equal(cases.status, 200);
    assert.equal(cases.json.cases.length, 36);
    const report = await call(srv.base, 'POST', '/api/v1/llm-benchmark', { providers: ['mock'], case_ids: [cases.json.cases[0].case_id] });
    assert.equal(report.status, 200, report.text);
    assert.equal(report.json.rows.length, 1);
    assert.equal(report.json.rows[0].provider, 'mock');
    assert.equal(report.json.settings.fallback, false);
    assert.equal((await call(srv.base, 'POST', '/api/v1/llm-benchmark', { providers: ['mock'], case_ids: ['unknown'] })).status, 400);
    assert.equal((await call(srv.base, 'POST', '/api/v1/llm-benchmark', { providers: ['mock'], case_ids: [] })).status, 400);
  });

  test('ecommerce: demo → inspect → mapping → problem → rolling backtest без LLM', async () => {
    const demo = await call(srv.base, 'GET', '/api/v1/ecommerce/demo-dataset');
    assert.equal(demo.status, 200);
    assert.equal(demo.text.replace(/^\ufeff/, ''), demoDataset());
    const content = demoDataset();
    const inspect = await call(srv.base, 'POST', '/api/v1/ecommerce/inspect', { content });
    assert.equal(inspect.status, 200);
    assert.equal(inspect.json.rows, 144);
    const mapping = suggestMapping(csvToObjects(content).header);
    const body = { content, mapping, period: 'month' };
    assert.equal((await call(srv.base, 'POST', '/api/v1/ecommerce/mapping', body)).status, 200);
    const p = await call(srv.base, 'POST', '/api/v1/ecommerce/problem', { ...body, sku: 'SYNTH-1', cutoff: '2023-01', config: { assumptions: { bootstrap: 40 } } });
    assert.equal(p.status, 200, p.text);
    assert.equal(p.json.problem.metadata.status, 'draft');
    const bt = await call(srv.base, 'POST', '/api/v1/ecommerce/backtest', { ...body, backtest: { sku: 'SYNTH-1', first_test: '2023-01', last_test: '2023-01', iterations: 20 }, config: { assumptions: { bootstrap: 40 } } });
    assert.equal(bt.status, 200, bt.text);
    assert.equal(bt.json.folds[0].runs.length, 4);
    const bad = await call(srv.base, 'POST', '/api/v1/ecommerce/backtest', { ...body, backtest: { sku: 'missing', first_test: '2023-01' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, 'dataset_invalid');
    assert.equal((await call(srv.base, 'POST', '/api/v1/ecommerce/problem', { ...body, sku: 'SYNTH-1', cutoff: '2023-01', config: { assumptions: { horizon: 0 } } })).status, 400);
  });

  test('метаданные эксперимента: версия и заголовки безопасности', async () => {
    const r = await call(srv.base, 'GET', '/api/v1/meta');
    assert.equal(r.status, 200);
    assert.equal(r.json.app.version, '1.0.0-test');
    assert.ok(r.json.engine.version);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('content-security-policy')?.includes("default-src 'self'"));
    assert.ok(r.headers.get('x-request-id'));
  });

  test('схема, примеры, валидация с понятной ошибкой весов', async () => {
    assert.equal((await call(srv.base, 'GET', '/api/v1/problems/schema')).json.type, 'object');
    const ex = await call(srv.base, 'GET', '/api/v1/problems/examples');
    assert.ok(ex.json.examples.length >= 3);
    const p = clone(supplierDemo);
    for (const w of p.weights.items) Object.assign(w, { value: undefined, lower: 0.3, upper: 0.5 });
    const v = await call(srv.base, 'POST', '/api/v1/problems/validate', { problem: p, for_run: true });
    assert.equal(v.json.ok, false);
    assert.ok(v.json.issues.some((i: { message: string }) => /допустимого нормированного вектора весов не существует/.test(i.message)));
  });

  test('расчёт → получение → повтор → экспорт', async () => {
    const run = await call(srv.base, 'POST', '/api/v1/runs', { problem: supplierDemo, overrides: { iterations: 300 } });
    assert.equal(run.status, 201);
    const id = run.json.experiment_id;
    assert.equal(run.json.runs.length, 4);
    assert.equal(run.json.report.status,'ready');
    const pdf = await fetch(srv.base + '/api/v1/experiments/' + id + '/export?format=pdf');
    assert.equal(pdf.headers.get('content-type'),'application/pdf');
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    assert.equal((await call(srv.base, 'GET', `/api/v1/experiments/${id}`)).json.experiment_id, id);
    const rep = await call(srv.base, 'POST', `/api/v1/experiments/${id}/repeat`);
    assert.equal(rep.json.verification.same_result, true);
    const csv = await call(srv.base, 'GET', `/api/v1/experiments/${id}/export?format=csv&table=ranking`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    assert.ok(csv.text.includes('p_best_mcse'));
    const list = await call(srv.base, 'GET', '/api/v1/experiments');
    assert.equal(list.json.experiments.length, 2);
  });

  test('чувствительность: порог смены лидера по весу', async () => {
    const r = await call(srv.base, 'POST', '/api/v1/sensitivity', { analysis: 'weight', problem: supplierDemo, criterion_id: 'lead_time' });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.statements));
  });

  test('черновик LLM: формализация → 409 без подтверждения → подтверждение → расчёт', async () => {
    const text = 'Выбор поставщика.\nАльфа: цена 480 руб., срок 5 дней\nБета: цена 450 руб., срок 7 дней';
    const f = await call(srv.base, 'POST', '/api/v1/problems/formalize', { text });
    assert.equal(f.status, 200);
    assert.equal(f.json.problem.metadata.status, 'draft');
    assert.match(f.json.provider_notice, /mock/);
    const blocked = await call(srv.base, 'POST', '/api/v1/runs', { problem: f.json.problem, overrides: { iterations: 100 } });
    assert.equal(blocked.status, 409);
    const conf = await call(srv.base, 'POST', '/api/v1/problems/confirm', { problem: f.json.problem, resolved: [] });
    assert.equal(conf.status, 200, JSON.stringify(conf.json));
    const ok = await call(srv.base, 'POST', '/api/v1/runs', { problem: conf.json.problem, overrides: { iterations: 100 }, modes: ['MF_WU'] });
    assert.equal(ok.status, 201);
  });

  test('импорт CSV и пакет', async () => {
    const csv = 'alt,price,quality\n#direction,min,max\nA,10,5\nB,12,7\n';
    const imp = await call(srv.base, 'POST', '/api/v1/problems/import', { format: 'csv', content: csv });
    assert.equal(imp.json.problems[0].alternatives.length, 2);
    const b = await call(srv.base, 'POST', '/api/v1/experiments/batch', { items: [{ name: 'a.csv', format: 'csv', content: csv }], sensitivity: false, overrides: { iterations: 100 } });
    assert.equal(b.status, 201);
    const exp = await call(srv.base, 'GET', `/api/v1/batches/${b.json.batch.batch_id}/export`);
    assert.ok(exp.text.includes('tau_vs_mode1'));
  });

  test('ошибки запросов: неверный JSON, лишние поля, размер, неизвестный маршрут', async () => {
    assert.equal((await call(srv.base, 'POST', '/api/v1/problems/validate', '{bad')).status, 400);
    const extra = await call(srv.base, 'POST', '/api/v1/runs', { problem: supplierDemo, hack: 1 });
    assert.equal(extra.status, 400);
    assert.equal(extra.json.code, 'bad_request');
    assert.equal((await call(srv.base, 'POST', '/api/v1/problems/validate', { problem: 'x'.repeat(70_000) })).status, 413);
    assert.equal((await call(srv.base, 'GET', '/api/v1/nope')).status, 404);
    assert.equal((await call(srv.base, 'GET', '/api/v1/experiments/..%2F..%2Fetc')).status, 404);
  });

  test('провайдеры LLM: список без секретов', async () => {
    const r = await call(srv.base, 'GET', '/api/v1/llm/providers');
    assert.ok(r.json.providers.some((p: { id: string }) => p.id === 'yandexgpt'));
    const h = await call(srv.base, 'POST', '/api/v1/llm/health', { provider: 'mock' });
    assert.equal(h.json.ok, true);
  });

  test('legacy-чат и анализ: использованный провайдер указан явно', async () => {
    const chat = await call(srv.base, 'POST', '/api/chat', { message: 'Нужно выбрать поставщика по цене и сроку', session: emptySession() });
    assert.equal(chat.status, 200);
    assert.ok(chat.json.llm);
    const an = await call(srv.base, 'POST', '/api/analyze', { session: applyDemoSuppliers(emptySession()), samples: 300 });
    assert.equal(an.status, 200);
    assert.ok(an.json.analysis.mode);
    assert.ok(['llm', 'deterministic'].includes(an.json.explanation_meta.source));
  });
});

describe('HTTP API: защита', () => {
  test('Сервер отвечает JSON и не раздаёт клиент', async () => {
    const s = await start({corsOrigins:['https://client.test']});
    try {
      for (const route of ['/', '/lab', '/api/unknown']) {
        const response = await call(s.base, 'GET', route);
        assert.equal(response.status, 404);
        assert.equal(response.json.code, 'not_found');
      }
      const preflight = await fetch(s.base + '/api/analyze', {method:'OPTIONS',headers:{
        origin:'https://client.test','Access-Control-Request-Method':'POST',
        'Access-Control-Request-Headers':'authorization,content-type,idempotency-key',
      }});
      assert.equal(preflight.status,204);
      assert.equal(preflight.headers.get('access-control-allow-origin'),'https://client.test');
      assert.match(preflight.headers.get('access-control-allow-headers')!,/idempotency-key/i);
    } finally {s.server.close();}
  });

  test('Варианты, автоматический PDF и файловый архив после перезапуска', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'klar-pdf-'));
    const auth = {authorization:'Bearer alice'};
    const options = {dataDir};
    let s = await start(options);
    try {
      const session = clone(applyDemoSuppliers(emptySession()));
      Object.assign(session.criteria[0], { valueHint: null });
      const bad = await call(s.base,'POST','/api/alternatives',{session,text:'abc'}, auth);
      assert.equal(bad.status,422);
      const own = await call(s.base,'POST','/api/alternatives',{session,text:'Альфа: 480, 5, 1.5, 100\nБета: 450-470, 8, 0.8, 200'},auth);
      assert.equal(own.json.canAnalyze,true);
      assert.deepEqual(own.json.session.alternatives[1].scores.price,[450,470]);
      const check = await call(s.base,'POST','/api/confirm',{session:own.json.session},auth);
      assert.equal(check.status,200);
      const response = await call(s.base,'POST','/api/analyze',{session:check.json.session, samples:100},auth);
      assert.equal(response.json.report.status,'ready');
      assert.equal((await readdir(path.join(dataDir,'reports'))).filter(f => f.endsWith('.pdf')).length,1);
      const id = response.json.audit.id;
      s.server.close();
      s = await start(options);
      const entries = await call(s.base,'GET','/api/audit?summary=1',undefined,auth);
      assert.deepEqual(entries.json.audits.map((a: {id:string}) => a.id), [id]);
      const url = s.base+'/api/audit/'+id+'/export?format=pdf';
      assert.equal((await fetch(url)).status,401);
      assert.equal((await fetch(url,{headers:{authorization:'Bearer bob'}})).status,404);
      const pdf = await fetch(url,{headers:auth});
      assert.equal(pdf.headers.get('content-type'),'application/pdf');
      assert.match(pdf.headers.get('content-disposition')!,/attachment;.*\.pdf/);
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
      const audit = await call(s.base,'GET','/api/audit/'+id+'/export?format=json',undefined,auth);
      assert.deepEqual(audit.json.ranking,response.json.analysis.ranking);
      const handoff = '/api/audit/'+id+'/problem';
      const lab = await call(s.base, 'GET', handoff, undefined, auth);
      assert.equal(lab.status, 200);
      assert.deepEqual(lab.json.problem.alternatives.map((a: {name:string}) => a.name), ['Альфа', 'Бета']);
      assert.equal(lab.json.problem.uncertainty.iterations, 100);
      assert.equal(lab.json.problem.uncertainty.seed, response.json.audit.mcdmParams.seed);
      assert.equal((await fetch(s.base + handoff, {headers:{authorization:'Bearer bob'}})).status,404);
    } finally {
      s.server.close();
      if (path.dirname(dataDir) === tmpdir() && path.basename(dataDir).startsWith('klar-pdf-')) await rm(dataDir, {recursive:true,force:true});
    }
  });
  test('Сбой генератора сохраняет расчёт и допускает повторную выгрузку PDF', async () => {
    const previous = process.env.REPORT_PYTHON;
    const s = await start();
    const restore = () => {
      if (previous === undefined) delete process.env.REPORT_PYTHON;
      else process.env.REPORT_PYTHON = previous;
    };
    try {
      process.env.REPORT_PYTHON = path.resolve('missing-python-for-test');
      const r = await call(s.base, 'POST', '/api/analyze', { session: applyDemoSuppliers(emptySession()), samples: 100 });
      assert.equal(r.status, 200);
      assert.equal(r.json.report.status, 'error');
      const url = s.base + '/api/audit/' + r.json.audit.id + '/export?format=pdf';
      assert.equal((await fetch(url)).status, 503);
      restore();
      const retry = await fetch(url);
      assert.equal(retry.status, 200);
      assert.equal(retry.headers.get('content-type'), 'application/pdf');
      await retry.arrayBuffer();
    } finally {
      restore();
      s.server.close();
    }
  });

  test('ограничение частоты для LLM-маршрутов', async () => {
    const s = await start({ llmRatePerMinute: 2 });
    try {
      const body = { text: 'Альфа: цена 1 руб.\nБета: цена 2 руб.' };
      assert.equal((await call(s.base, 'POST', '/api/v1/problems/formalize', body)).status, 200);
      assert.equal((await call(s.base, 'POST', '/api/v1/problems/formalize', body)).status, 200);
      const third = await call(s.base, 'POST', '/api/v1/problems/formalize', body);
      assert.equal(third.status, 429);
      assert.ok(third.headers.get('retry-after'));
    } finally {
      s.server.close();
    }
  });

  test('LLM не настроена: чат работает по правилам и сообщает об этом', async () => {
    const s = await start({}, { LLM_PROVIDER: 'openai' });
    try {
      const chat = await call(s.base, 'POST', '/api/chat', { message: 'выбор поставщика: цена, срок, брак', session: emptySession() });
      assert.equal(chat.status, 200);
      assert.equal(chat.json.llm.mode, 'rules');
      assert.match(chat.json.llm.notice, /не настроен|недоступна/);
    } finally {
      s.server.close();
    }
  });
});

test('structured alternatives and both readiness gates validate the same scores', async t => {
  const srv = await start();
  t.after(() => srv.server.close());
  const post = (path: string, body: unknown) => call(srv.base, 'POST', '/api/' + path, body);
  const session = applyDemoSuppliers(emptySession());
  session.criteria[0].input = { kind: 'percent', min: 0, max: 100, confirmed: true };
  const alternatives = session.alternatives.slice(0, 2);
  alternatives[0].scores.price = 0;
  alternatives[1].scores.price = [25, 40];
  session.alternatives = [];
  const own = await post('alternatives', { session, alternatives });
  assert.equal(own.status, 200);
  assert.equal(own.json.canAnalyze, true);
  assert.deepEqual(own.json.session.criteria[0].input, session.criteria[0].input);
  assert.equal((await post('confirm', {session: own.json.session})).status, 200);
  assert.equal((await post('alternatives',{session, alternatives, text:'x'})).status,400);
  assert.equal((await post('alternatives',{session})).status,400);
  for (const change of [
    {price: [30, 20]}, {price: 101}, {price: undefined}, {other: 3}, {price:'3'},
  ]) {
    const rows = structuredClone(alternatives);
    Object.assign(rows[0].scores, change);
    for (const path of ['alternatives','confirm','analyze']) {
      const result = await post(path,path==='alternatives'?{session,alternatives:rows}:{session:{...session,alternatives:rows,readyForAnalysis:true}});
      assert.ok([400,422].includes(result.status));
      assert.equal(result.json.details[0].path[2], 'scores');
    }
  }
  assert.equal((await post('alternatives',{session,alternatives:[alternatives[0],alternatives[0]]})).status,422);
  session.criteria[0].input.confirmed = false;
  assert.equal((await post('alternatives',{session,alternatives})).status,400);
});
