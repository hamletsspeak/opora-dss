import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { accountFiles, supabaseObjects, type PdfObjects } from '../server/accounts/files.js';
import { memoryDatabase } from '../server/accounts/local-db.js';
import { runBatch } from '../server/experiments/batch.js';
import { silentLogger } from '../server/http/logger.js';
import { ComparisonArchive } from '../server/reports/archive.js';
import { experimentReport, reportSection } from '../server/reports/data.js';
import { Reports } from '../server/reports/service.js';
import { BlobRunStore } from '../server/storage.js';
import { buildAuditRecord } from '../shared/audit.js';
import { applyDemoSuppliers } from '../shared/demo.js';
import { runRobustMcdmDetailed } from '../shared/mcdm.js';
import { supplierDemo } from '../shared/problem/index.js';
import { emptySession } from '../shared/types.js';

let db: Awaited<ReturnType<typeof memoryDatabase>>;
before(async () => { db = await memoryDatabase(); });
after(() => db?.close());

async function accounts() {
  const owner = randomUUID();
  const other = randomUUID();
  await db.query('insert into klar.accounts (user_id) values ($1), ($2)', [owner, other]);
  const blobs = new Map<string, Buffer>();
  const reads: string[] = [];
  const objects: PdfObjects = {
    async save(key, body) { blobs.set(key, body); },
    async read(key) { reads.push(key); return blobs.get(key) ?? null; },
  };
  const files = accountFiles(db.query, owner, objects);
  const otherFiles = accountFiles(db.query, other, objects);
  return { owner, other, files, otherFiles, objects, blobs, reads };
}

test('архив: новые сравнения первыми, чужой ID недоступен, после чтения из jsonb используется готовый PDF', async () => {
  const { owner, other, files, otherFiles, objects, reads } = await accounts();
  const archive = new ComparisonArchive(null, files);
  const session = applyDemoSuppliers(emptySession());
  const { analysis, problem, run } = runRobustMcdmDetailed(session, 100, 42);
  function comparison(ts: number) {
    const id = `audit_${ts}_${'a'.repeat(32)}`;
    return {
      audit: { ...buildAuditRecord({ id, ts, session, analysis }), analysis },
      report: { id, created: new Date(ts).toISOString(), title: problem.context.title, demo: true, sections: [reportSection(problem, run)] },
    };
  }
  const latest = comparison(1800000000000);
  const previous = comparison(1799999999999);
  await archive.put(owner, latest);
  await archive.put(owner, previous);
  assert.deepEqual((await archive.list(owner)).map(a => a.id), [latest.audit.id, previous.audit.id]);
  const foreign = new ComparisonArchive(null, otherFiles);
  assert.equal(await foreign.get(other, latest.audit.id), undefined);
  assert.equal(await foreign.get(owner, latest.audit.id), undefined);
  assert.deepEqual(await foreign.list(owner), []);
  await assert.rejects(foreign.put(owner, latest));

  const hash = createHash('sha256').update('klar-pdf-v1').update(JSON.stringify(latest.report)).digest('hex');
  await files.save(`reports/${hash}.pdf`, Buffer.from('%PDF-1.7'));
  const reopened = accountFiles(db.query, owner, objects);
  const saved = await new ComparisonArchive(null, reopened).get(owner, latest.audit.id);
  assert.ok(saved);
  assert.equal(JSON.stringify(saved.report), JSON.stringify(latest.report));
  assert.deepEqual(await new Reports(null, silentLogger, reopened).prepare(saved.report), { status: 'ready' });
  assert.deepEqual(reads, [`${owner}/reports/${hash}.pdf`]);
});

test('эксперимент, сводка и пакет сохраняются вместе, обновляются и откатываются транзакцией', async () => {
  const { owner, other, files, otherFiles, objects, blobs } = await accounts();
  const app = { name: 'klar', version: 'test', commit: null, commit_source: null, worktree_dirty: null, node: process.version, platform: 'test' };
  const { batch, records } = await db.transaction(q => runBatch(
    [{ name: 'test.json', format: 'json', content: JSON.stringify(supplierDemo) }],
    { modes: ['MF_WF'], sensitivity: false },
    { app },
    new BlobRunStore(accountFiles(q, owner, objects), owner),
  ));
  assert.equal(records.length, 1, batch.items[0].error ?? undefined);
  const [rec] = records;
  const store = new BlobRunStore(files, owner);
  const saved = await store.get(rec.experiment_id);
  assert.ok(saved);
  assert.equal(JSON.stringify(experimentReport(saved)), JSON.stringify(experimentReport(rec)));
  assert.deepEqual(await store.getBatch(batch.batch_id), batch);
  saved.passport.label = 'Обновлено';
  await store.save(saved);
  assert.deepEqual((await store.list()).map(s => s.label), ['Обновлено']);
  assert.equal((await store.get(rec.experiment_id))?.passport.label, 'Обновлено');
  assert.deepEqual(await store.listBatches(), [batch]);
  assert.equal(blobs.size, 0);

  await assert.rejects(db.transaction(async q => {
    const tx = new BlobRunStore(accountFiles(q, other, objects), other);
    await tx.save(rec);
    await tx.saveBatch(batch);
    assert.ok(await tx.get(rec.experiment_id));
    throw new Error('rollback');
  }), /rollback/);
  const foreign = new BlobRunStore(otherFiles, other);
  assert.equal(await foreign.get(rec.experiment_id), null);
  assert.equal(await foreign.getBatch(batch.batch_id), null);
  assert.deepEqual(await foreign.list(), []);
  assert.deepEqual(await foreign.listBatches(), []);
});

test('префикс буквальный, чужие и старые пути запрещены, двоичные данные не попадают в документы', async () => {
  const { owner, other, files, objects, blobs } = await accounts();
  const prefix = `summaries/${owner}/`;
  for (const name of ['a_b', 'axb', 'a_a']) await files.save(`${prefix}${name}.json`, '{"id":1}');
  assert.deepEqual(await files.paths(prefix + 'a_', 5), [`${prefix}a_a.json`, `${prefix}a_b.json`]);
  assert.deepEqual(await files.paths(prefix, 1), [`${prefix}a_a.json`]);
  assert.deepEqual(await files.paths(prefix + '%', 5), []);
  for (const invalid of ['legacy', 'global', other, `${owner}/../${other}`]) {
    const path = `summaries/${invalid}/a_b.json`;
    await assert.rejects(files.save(path, '{}'));
    assert.equal(await files.read(path), null);
    assert.deepEqual(await files.paths(`summaries/${invalid}/`, 10), []);
  }
  for (const id of ['legacy', 'global', '']) assert.throws(() => accountFiles(db.query, id, objects));
  await assert.rejects(files.save(`${prefix}a_b.json`, Buffer.from('%PDF-1.7')));
  await assert.rejects(files.save(`reports/../${other}/file.pdf`, Buffer.from('%PDF-1.7')));
  assert.equal(blobs.size, 0);
});

test('PDF: доступ только через метаданные владельца, одинаковый хеш не смешивает объекты', async () => {
  const { owner, other, files, otherFiles, objects, blobs, reads } = await accounts();
  const key = `reports/${'b'.repeat(64)}.pdf`;
  const pdf = Buffer.from('%PDF-1.7\nfirst');
  const second = Buffer.from('%PDF-1.7\nsecond');
  await assert.rejects(accountFiles(db.query, randomUUID(), objects).save(key, pdf));
  await assert.rejects(files.save(key, 'string'));
  assert.equal(blobs.size, 0);
  await files.save(key, pdf);
  assert.equal(await otherFiles.read(key), null);
  assert.deepEqual(await otherFiles.paths('reports/', 5), []);
  assert.deepEqual(reads, []);
  await otherFiles.save(key, second);
  assert.deepEqual(await files.read(key), pdf);
  assert.deepEqual(await otherFiles.read(key), second);
  assert.deepEqual(reads, [`${owner}/${key}`, `${other}/${key}`]);
  assert.deepEqual(await db.query('select * from klar.pdf_files where user_id = $1', [owner]), [
    { user_id: owner, path: key, object_key: `${owner}/${key}`, size_bytes: pdf.length },
  ]);
  blobs.set(`${owner}/${key}`, Buffer.from('short'));
  await assert.rejects(files.read(key), /size/);
  blobs.delete(`${owner}/${key}`);
  assert.equal(await files.read(key), null);
  objects.save = async () => { throw new Error('unavailable'); };
  await assert.rejects(files.save(`reports/${'c'.repeat(64)}.pdf`, pdf), /unavailable/);
  assert.deepEqual(await files.paths('reports/', 5), [key]);
});

test('Supabase: проверка приватности перед каждой операцией, различение отсутствия объекта и сбоя', async t => {
  const key = `${randomUUID()}/reports/${'d'.repeat(64)}.pdf`;
  const pdf = Buffer.from('%PDF-1.7');
  let isPublic = false;
  let response = Response.json({ Key: `pdf/${key}` });
  const requests: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/bucket/pdf')) return Response.json({ id: 'pdf', public: isPublic });
    requests.push(init);
    return response.clone();
  });
  assert.throws(() => supabaseObjects('http://example.invalid', 'sb_secret_test', 'pdf'));
  assert.throws(() => supabaseObjects('https://example.invalid', 'sb_publishable_test', 'pdf'));
  const storage = supabaseObjects('https://example.invalid', 'sb_secret_test', 'pdf');
  await storage.save(key, pdf);
  assert.equal(new Headers(requests[0].headers).get('content-type'), 'application/pdf');
  assert.deepEqual(requests[0].body, pdf);
  response = new Response(pdf);
  assert.deepEqual(await storage.read(key), pdf);
  isPublic = true;
  await assert.rejects(storage.read(key), /bucket/);
  await assert.rejects(storage.save(key, pdf), /bucket/);
  assert.equal(requests.length, 2);
  isPublic = false;
  response = Response.json({ code: 'NoSuchKey' }, { status: 404 });
  assert.equal(await storage.read(key), null);
  response = Response.json({ statusCode: '404' }, { status: 400 });
  assert.equal(await storage.read(key), null);
  response = Response.json({ code: 'NoSuchBucket' }, { status: 404 });
  await assert.rejects(storage.read(key), /download failed/);
  response = Response.json({ code: 'AccessDenied' }, { status: 403 });
  await assert.rejects(storage.read(key), /download failed/);
  await assert.rejects(storage.save(key, pdf), /upload failed/);
});
