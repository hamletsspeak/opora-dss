import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleScenarios } from '../frontend/src/exampleScenarios.js';
import { applyDemoSuppliers } from '../backend/shared/demo.js';
import { addCriterion, blank, parseNumber, mergeDraft, changeCriteria, collect } from '../frontend/src/alternativeDraft.js';
import { emptySession } from '../backend/shared/types.js';
import { runAgentTurn } from '../backend/server/agent.js';
import { isAnalysisReady, runRobustMcdm } from '../backend/shared/mcdm.js';

test('guest preview matches the engine for each supplier priority', () => {
  for (const { priority, ranking } of exampleScenarios) {
    const session = applyDemoSuppliers(emptySession());
    for (const c of session.criteria) {
      if (priority !== 'both' && c.importance === 'high' && c.id !== priority)
        c.importance = 'medium';
    }
    const result = runRobustMcdm(session, 2000, 42);
    assert.deepEqual(result.ranking.map(r => [r.name, Number((r.winRate * 100).toFixed(2))]), ranking);
  }
});

test('local supplier example respects priority and avoids offering unrelated demos', async () => {
  const turn = (userText: string) => runAgentTurn({ userText, session: emptySession(), llm: null, messages: [] });
  const supplier = await turn('Выбираю поставщика. Главный критерий — цена в рублях. Также учитываю срок поставки и процент брака. Минимальная партия менее важна.');
  assert.equal(supplier.offerDemo, true);
  assert.deepEqual(supplier.session.criteria.map(c => c.importance), ['high', 'medium', 'medium', 'low']);
  const jobs = await turn('Выбираю работу. Важны зарплата в рублях и время на дорогу в минутах.');
  assert.equal(jobs.offerDemo, false);
  assert.equal(jobs.session.context, 'Выбираю работу');
});

test('manual criteria need explicit directions even after reorder', () => {
  const d = addCriterion(addCriterion(mergeDraft(emptySession())));
  d.criteria[0].name = 'Цена';
  d.criteria[1].name = 'Срок';
  const next = changeCriteria(d, [...d.criteria].reverse());
  assert.equal(collect(next).issues.filter(i => i.path[2] === 'direction').length, 2);
  assert.deepEqual(changeCriteria(next, [d.criteria[0]]).pendingDirections, [d.criteria[0].id]);
});

test('strict localized input', () => {
  for (const invalid of ['', '1,000', 'Infinity', 'NaN', '1 2', '0x10', '1e9'])
    assert.equal(parseNumber(invalid), undefined);
  for (const s of ['1 000 000', '1\u00a0000\u202f000']) assert.equal(parseNumber(s), 1000000);
  for (const s of ['-1.5', '−1,5']) assert.equal(parseNumber(s), -1.5);
  assert.equal(parseNumber('0'), 0);
});

test('taxi clarification, keyed drafts and ranking parity', async () => {
  const chat = (userText: string, session = emptySession()) =>
    runAgentTurn({ userText, session, llm: null, messages: [] });
  const first = await chat('Подбираю машину для такси, важны цена и износ запчастей');
  assert.match(first.reply, /пробег/);
  const { session } = await chat('Цена в рублях, износ в процентах', first.session);
  assert.equal(session.criteria[0].input?.currency, 'RUB');
  assert.equal(session.criteria[1].input?.max, 100);
  const draft = mergeDraft(session);
  draft.rows.forEach((r, i) => {
    r.name = ['Kia', 'Hyundai'][i];
    r.cells.price = { ...blank(), lo: i ? '970 000' : '1 000 000' };
    r.cells.wear = i ? { mode: 'range', lo: '25', hi: '40' } : { ...blank(), lo: '35' };
  });
  const changed = changeCriteria(draft, [draft.criteria[1], { ...draft.criteria[0], name: 'Стоимость' }]);
  const { alternatives, issues } = collect(changed);
  assert.equal(issues.length, 0);
  assert.deepEqual(alternatives[1].scores, { price: 970000, wear: [25, 40] });
  const next = await chat('Добавить расход топлива л/100 км', { ...session, alternatives });
  assert.equal(next.session.criteria.length, 3);
  assert.equal(collect(mergeDraft(next.session, changed)).count, 4);
  const ready = { ...session, alternatives };
  assert.ok(isAnalysisReady(ready));
  assert.deepEqual(
    runRobustMcdm(ready, 100, 42).ranking,
    runRobustMcdm({ ...ready, criteria: ready.criteria.map((c) => ({ ...c, input: undefined })) }, 100, 42).ranking,
  );
  const converted = changeCriteria(draft, [
    { ...draft.criteria[0], input: { kind: 'money', currency: 'USD' } },
    draft.criteria[1],
  ]);
  assert.ok(converted.rows[0].cells.price.previous);
  assert.equal(collect(converted).count, 2);
});

test('other domains and unbounded profit', async () => {
  for (const [text, ids] of [
    ['Ноутбук: цена в рублях, батарея в часах, вес в кг', 'price,battery,mass'],
    ['Работа: зарплата в рублях, дорога в минутах', 'salary,travel'],
    ['Зарплата, интересные задачи, возможность работать удалённо и время на дорогу', 'salary,interest,remote,travel'],
    ['Для ноутбука важны цена, производительность, вес и время работы от батареи', 'price,battery,mass,performance'],
    ['Поставщик: цена в рублях, срок и процент брака', 'price,lead_time,defect_rate'],
    ['Предприятие: прибыль в рублях и качество', 'profit,quality'],
  ]) {
    const { session } = await runAgentTurn({ llm: null, messages: [], session: emptySession(), userText: text });
    assert.equal(session.criteria.map((c) => c.id).join(','), ids);
    assert.deepEqual(session.alternatives, []);
    if (ids.startsWith('profit')) {
      session.alternatives = ['a', 'b'].map((id, i) => ({
        id,
        name: id,
        scores: { profit: i ? -50 : 5, quality: i + 1 },
      }));
      assert.ok(isAnalysisReady(session));
    }
  }
});
