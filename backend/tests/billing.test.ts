import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { Request } from 'express';
import type { Connection } from '../server/accounts/db.js';
import { memoryDatabase } from '../server/accounts/local-db.js';
import { limitsFromEnv, Usage } from '../server/accounts/usage.js';
import { createBilling } from '../server/billing/index.js';
import { HttpError } from '../server/http/middleware.js';

let db: Connection;
before(async () => { db = await memoryDatabase(); });
after(async () => { await db?.close(); });

// Arbitrary test fixtures, never defaults for the application.
const env = {
  NODE_ENV: 'test', KLAR_BILLING_MODE: 'mock', KLAR_BILLING_TEST_API: 'https://platega.invalid',
  KLAR_BILLING_TEST_MERCHANT_ID: randomUUID(), KLAR_BILLING_TEST_SECRET: `mock_${randomUUID()}`,
  KLAR_BILLING_PRICE_RUB: '157', KLAR_BILLING_INTERVAL: '2', KLAR_BILLING_INTERVAL_COUNT: '1',
  KLAR_BILLING_LIMIT: '12', KLAR_BILLING_DESCRIPTION: 'Тест', KLAR_BILLING_CANCEL: 'end_of_paid_period',
};
const day = 86_400_000;
const merchant = env.KLAR_BILLING_TEST_MERCHANT_ID;
const secret = env.KLAR_BILLING_TEST_SECRET;
const email = 'buyer@example.test';
const rejection = (status: number) => (error: unknown) =>
  error instanceof HttpError && error.status === status && !`${error.message} ${JSON.stringify(error)}`.includes(secret);

function request(body: unknown, headers: Record<string, string> = {}) {
  const all: Record<string, string> = { 'X-MerchantId': merchant, 'X-Secret': secret, ...headers };
  return { method: 'POST', header: (name: string) => all[name], is: () => 'application/json', body } as unknown as Request;
}

async function buyer() {
  const user = randomUUID();
  const subscriptionId = randomUUID();
  const transactionId = randomUUID();
  await db.query('insert into klar.accounts (user_id) values ($1)', [user]);
  const calls: { url: string; init: RequestInit }[] = [];
  const start = new Date().toISOString();
  const end = new Date(Date.parse(start) + 7 * day).toISOString();
  const confirmation = {
    id: transactionId, subscriptionId, amount: 157, currency: 'RUB', paymentMethod: 6,
    status: 'CONFIRMED', payload: '', nextChargeAt: end,
  };
  const created = {
    paymentMethod: 'Subscription', transactionId: subscriptionId, merchantId: merchant,
    status: 'PENDING', redirect: `https://form.invalid/subscription/${subscriptionId}`,
  };
  const sub = {
    id: subscriptionId, status: 'Active', description: '', amount: 157, currencyCode: 'RUB',
    intervalUnit: 'Week', intervalCount: 1, lastChargeAt: start, nextChargeAt: end,
    chargeMetrics: { chargesSuccess: 1, totalAmount: 157, lastChargeAt: start, nextChargeAt: end },
  };
  const payment = {
    id: transactionId, mechantId: merchant, paymentMethod: 'Subscription', description: '', status: 'CONFIRMED',
    paymentDetails: { amount: 157, currency: 'RUB' },
  };
  const api = {
    create: () => Response.json(created),
    cancel: () => Response.json({ subscriptionId, status: 'cancelled' }),
    subscription: () => Response.json(sub),
    transaction: (id: string): Response | Promise<Response> => Response.json({ ...payment, id }),
  };
  const fake: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ url: String(input), init });
    if (url.origin !== env.KLAR_BILLING_TEST_API || init.redirect !== 'error'
      || new Headers(init.headers).get('X-Secret') !== secret || new Headers(init.headers).get('X-MerchantId') !== merchant)
      throw new Error('Bad request');
    if (init.method === 'POST' && url.pathname === '/transaction/process') {
      payment.description = sub.description = JSON.parse(String(init.body)).description;
      const charged = Date.now();
      sub.lastChargeAt = sub.chargeMetrics.lastChargeAt = new Date(charged).toISOString();
      confirmation.nextChargeAt = sub.nextChargeAt = sub.chargeMetrics.nextChargeAt = new Date(charged + 7 * day).toISOString();
      return api.create();
    }
    if (init.method === 'POST' && url.pathname === `/subscription/${subscriptionId}/cancel`) return api.cancel();
    if (init.method === 'GET' && url.pathname === `/subscription/${subscriptionId}`) return api.subscription();
    if (init.method === 'GET' && url.pathname.startsWith('/transaction/')) return api.transaction(url.pathname.split('/')[2]);
    throw new Error('Unexpected request');
  };
  const billing = createBilling(db, env, fake);
  const access = () => db.transaction(async q => {
    await q('select user_id from klar.accounts where user_id=$1 for update', [user]);
    return billing.entitlement(q, user);
  });
  const notify = (changes: Record<string, unknown> = {}) => billing.webhook(request({ ...confirmation, ...changes }));
  const status = (status: string) => notify({ id: subscriptionId, status, nextChargeAt: undefined, paymentMethod: undefined });
  const checkout = () => billing.checkout(user, email);
  return { user, subscriptionId, transactionId, confirmation, billing, calls, fake, api, sub, payment, created,
    access, checkout, notify, status };
}

test('выключено без явной изолированной конфигурации, включая оба рабочих адреса и штатный fetch', async () => {
  const b = await buyer();
  for (const disabled of [
    createBilling(db, {}, b.fake), createBilling(db, env), createBilling(db, env, globalThis.fetch),
    ...[
      { NODE_ENV: 'production' }, { KLAR_BILLING_MODE: 'staging' }, { KLAR_BILLING_TEST_SECRET: 'real' },
      { KLAR_BILLING_TEST_API: 'https://api.payplatform.cc' }, { KLAR_BILLING_TEST_API: 'https://api.eu.payplatform.cc' },
      { KLAR_BILLING_TEST_API: 'https://platega.invalid@api.payplatform.cc' }, { KLAR_BILLING_TEST_API: 'https://app.test' },
      { KLAR_BILLING_PRICE_RUB: undefined }, { KLAR_BILLING_LIMIT: '0' }, { KLAR_BILLING_INTERVAL: '0' },
      { KLAR_BILLING_INTERVAL_COUNT: '5' }, { KLAR_BILLING_CANCEL: undefined },
    ].map(changes => createBilling(db, { ...env, ...changes }, b.fake)),
  ]) {
    assert.equal(disabled.enabled, false);
    assert.deepEqual(await disabled.profile(b.user), { status: 'unavailable', validUntil: null, offer: null });
    assert.equal(await disabled.entitlement(db.query, b.user), null);
    await assert.rejects(disabled.checkout(b.user, email), rejection(503));
    await assert.rejects(disabled.cancel(b.user), rejection(503));
    await assert.rejects(disabled.webhook(request(b.confirmation)), rejection(503));
  }
  assert.equal(b.calls.length, 0);
});

test('два checkout создают один заказ; redirect, привязка и агрегаты подписки не дают доступ', async () => {
  const b = await buyer();
  assert.equal((await b.billing.profile(b.user)).status, 'inactive');
  await assert.rejects(b.billing.checkout(b.user, 'bad-email'), rejection(400));
  const attempts = await Promise.allSettled([b.checkout(), b.checkout()]);
  assert.deepEqual(attempts.filter(r => r.status === 'fulfilled').map(r => r.value), [{ redirect: b.created.redirect }]);
  assert.ok(attempts.some(r => r.status === 'rejected' && rejection(409)(r.reason)));
  assert.equal(b.calls.length, 1);
  const [order] = await db.query('select id from klar.billing_orders where user_id=$1', [b.user]);
  assert.deepEqual(JSON.parse(String(b.calls[0].init.body)), {
    paymentMethod: 6, description: `Тест #${order.id}`, metadata: { user_email: email },
    paymentDetails: { amount: 157, currency: 'RUB', interval: 2, intervalCount: 1 },
  });
  assert.equal(await b.access(), null);
  await b.status('SUBSCRIPTION_ACTIVATED');
  await b.billing.reconcile(b.user);
  assert.equal(await b.access(), null);
  assert.equal((await b.billing.profile(b.user)).status, 'pending');
  assert.ok(b.calls.every(c => !c.url.endsWith(`/transaction/${b.subscriptionId}`)));
});

test('неизвестный результат создания заказа блокирует автоматический повтор, ошибки скрывают секрет', async () => {
  for (const response of ['network', 'redirect', 'merchant']) {
    const b = await buyer();
    if (response === 'network') b.api.create = () => { throw new Error(`fetch ${secret}`); };
    if (response === 'redirect') b.created.redirect = 'https://api.payplatform.cc/form';
    if (response === 'merchant') b.created.merchantId = randomUUID();
    await assert.rejects(b.checkout(), rejection(502));
    await assert.rejects(b.checkout(), rejection(409));
    await assert.rejects(b.billing.cancel(b.user), rejection(409));
    assert.equal(await b.access(), null);
    assert.equal(b.calls.length, 1);
  }
});

test('поддельные и несвязанные уведомления отклоняются до запросов к провайдеру', async () => {
  const b = await buyer();
  await b.checkout();
  await assert.rejects(b.billing.webhook(request(b.confirmation, { 'X-Secret': 'bad' })), rejection(401));
  await assert.rejects(b.billing.webhook(request(b.confirmation, { 'X-MerchantId': randomUUID() })), rejection(401));
  for (const changes of [
    { id: b.subscriptionId }, { subscriptionId: undefined }, { nextChargeAt: undefined }, { status: 'PENDING' },
    { currency: 'USD' }, { amount: '157' }, { paymentMethod: 2 }, { isTrial: true }, { paymentLinkId: randomUUID() },
    { id: randomUUID(), status: 'SUBSCRIPTION_ACTIVATED' }, { id: '../transaction' },
  ]) await assert.rejects(b.notify(changes), rejection(400));
  await assert.rejects(b.notify({ amount: 158 }), rejection(409));
  await assert.rejects(b.notify({ subscriptionId: randomUUID() }), rejection(409));
  assert.equal(b.calls.length, 1);
  assert.equal(await b.access(), null);
});

test('только полная сверка обоих GET открывает период, потерянный ответ восстанавливается без нового checkout', async () => {
  const b = await buyer();
  await b.checkout();
  for (const change of [
    { status: 'PENDING' }, { id: randomUUID() }, { subscriptionId: randomUUID() }, { mechantId: randomUUID() },
    { merchantId: randomUUID() }, { description: undefined }, { paymentMethod: 'SBPQR' },
    { paymentDetails: { amount: 156, currency: 'RUB' } }, { paymentDetails: { amount: 157, currency: 'USD' } },
  ]) {
    b.api.transaction = () => Response.json({ ...b.payment, ...change });
    await assert.rejects(b.notify(), rejection(502));
    assert.equal(await b.access(), null);
  }
  b.api.transaction = () => Response.json(b.payment);
  for (const change of [
    { id: randomUUID() }, { amount: 159 }, { currencyCode: 'USD' }, { description: 'another order' },
    { status: 'PendingAgreement' }, { trialPeriodDays: 1 }, { intervalUnit: 'Month' }, { chargeMetrics: undefined },
    { nextChargeAt: new Date(Date.now() + 30 * day).toISOString() },
  ]) {
    b.api.subscription = () => Response.json({ ...b.sub, ...change });
    await assert.rejects(b.notify(), rejection(502));
    assert.equal(await b.access(), null);
  }
  b.api.subscription = () => Response.json(b.sub);
  b.api.transaction = () => Response.json({ message: secret }, { status: 500 });
  await assert.rejects(b.notify(), rejection(502));
  b.api.transaction = () => Response.json(b.payment);
  await b.billing.reconcile(b.user);
  assert.deepEqual(await b.access(), { periodId: b.transactionId, limit: 12 });
  assert.ok(b.calls.some(c => c.url.endsWith(`/transaction/${b.transactionId}`)));
  assert.equal(b.calls.filter(c => c.init.method === 'POST').length, 1);
});

test('параллельные повторы и снятие спора не сбрасывают потраченную квоту, чужой заказ не подходит', async () => {
  const b = await buyer();
  const other = await buyer();
  await b.checkout();
  await other.checkout();
  await Promise.all([b.notify(), b.notify()]);
  const usage = new Usage(db, b.user, b.billing.entitlement, limitsFromEnv({ NODE_ENV: 'production' }));
  await usage.reserve(randomUUID(), 'comparison', 1, false);
  await usage.finish('result', 1, async () => {});
  await b.notify();
  b.payment.status = 'DISPUTED';
  await b.notify({ status: 'DISPUTED', nextChargeAt: undefined });
  assert.equal(await b.access(), null);
  b.payment.status = 'CONFIRMED';
  await b.notify();
  const calls = b.calls.length;
  assert.deepEqual(await usage.current(), { kind: 'paid', remaining: 11, limit: 12 });
  assert.equal(b.calls.length, calls);
  const changed = createBilling(db, { ...env, KLAR_BILLING_LIMIT: '99' }, b.fake);
  assert.equal((await changed.entitlement(db.query, b.user))?.limit, 12);
  await assert.rejects(other.notify({ id: b.transactionId }), rejection(409));
  assert.equal(await other.access(), null);
  const events = await db.query(`select status from klar.billing_events where object_id=$1 and checked_at is not null`,
    [b.transactionId]);
  assert.equal(events.length, 2);
});

test('запрещены доплата за тот же период, подмена срока повтора и начисление за время до заказа', async () => {
  const b = await buyer();
  await b.checkout();
  const valid = { ...b.sub, chargeMetrics: { ...b.sub.chargeMetrics } };
  const yesterday = new Date(Date.now() - day).toISOString();
  b.sub.lastChargeAt = b.sub.chargeMetrics.lastChargeAt = yesterday;
  b.sub.nextChargeAt = b.sub.chargeMetrics.nextChargeAt = new Date(Date.now() + day).toISOString();
  await assert.rejects(b.notify({ id: randomUUID(), nextChargeAt: b.sub.nextChargeAt }), rejection(502));
  assert.equal(await b.access(), null);
  Object.assign(b.sub, valid);
  await b.notify();
  await assert.rejects(b.notify({ id: randomUUID() }), rejection(502));
  await assert.rejects(b.notify({ nextChargeAt: new Date(Date.now() + 14 * day).toISOString() }), rejection(409));
  assert.deepEqual(await b.access(), { periodId: b.transactionId, limit: 12 });
  assert.equal((await b.billing.profile(b.user)).validUntil, b.confirmation.nextChargeAt);
});

test('после истечения новая транзакция даёт новый период, опоздавшие события первого не меняют его', async () => {
  const b = await buyer();
  await b.checkout();
  await b.notify();
  // Move the entire first period into the past without a wall-clock wait.
  const firstEnd = new Date(Date.now() - day).toISOString();
  await db.query(`update klar.billing_orders set created_at=created_at-interval '9 days' where user_id=$1`, [b.user]);
  await db.query(`update klar.billing_payments set paid_until=$2,paid_from=$2::timestamptz-interval '7 days'
                  where transaction_id=$1`, [b.transactionId, firstEnd]);
  await db.query('update klar.billing_events set next_charge_at=$2 where object_id=$1', [b.transactionId, firstEnd]);
  assert.equal((await b.billing.profile(b.user)).status, 'expired');
  assert.equal(await b.access(), null);
  const second = randomUUID();
  const secondEnd = new Date(Date.parse(firstEnd) + 7 * day).toISOString();
  b.sub.chargeMetrics = { chargesSuccess: 2, totalAmount: 314, lastChargeAt: firstEnd, nextChargeAt: secondEnd };
  b.sub.lastChargeAt = firstEnd;
  b.sub.nextChargeAt = secondEnd;
  await b.notify({ id: second, nextChargeAt: secondEnd });
  await b.notify({ nextChargeAt: firstEnd });
  b.payment.status = 'CHARGEBACKED';
  await b.notify({ status: 'CHARGEBACKED', nextChargeAt: undefined, subscriptionId: undefined });
  assert.deepEqual(await b.access(), { periodId: second, limit: 12 });
  assert.equal((await b.billing.profile(b.user)).validUntil, secondEnd);
});

test('отмена останавливает продление, уже оплаченный срок сохраняется по явному условию теста', async () => {
  const b = await buyer();
  await b.checkout();
  await b.notify();
  await b.billing.cancel(randomUUID());
  await b.billing.cancel(b.user);
  await b.billing.cancel(b.user);
  await b.status('SUBSCRIPTION_ACTIVATED');
  await b.notify({ id: randomUUID(), nextChargeAt: new Date(Date.now() + 10 * day).toISOString() });
  assert.equal(b.calls.filter(c => c.url.endsWith('/cancel')).length, 1);
  assert.deepEqual(await b.billing.profile(b.user), {
    status: 'cancelled', validUntil: b.confirmation.nextChargeAt,
    offer: { price: 157, currency: 'RUB', limit: 12, period: '1 нед.' },
  });
  assert.deepEqual(await b.access(), { periodId: b.transactionId, limit: 12 });
  await assert.rejects(b.checkout(), rejection(409));
});

test('поздний ответ GET после отмены и запоздалая активация не создают оплаченный срок', async () => {
  const b = await buyer();
  await b.checkout();
  let release!: () => void;
  let signal!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { signal = resolve; });
  b.api.transaction = async () => {
    signal();
    await blocked;
    return Response.json(b.payment);
  };
  const pending = b.notify();
  await started;
  await b.billing.cancel(b.user);
  release();
  await pending;
  await b.status('SUBSCRIPTION_ACTIVATED');
  assert.equal((await b.billing.profile(b.user)).status, 'cancelled');
  assert.equal(await b.access(), null);
});

test('внешняя отмена или ошибка привязки блокирует выдачу до сверки и после запоздалой активации', async () => {
  for (const [notice, remote, expected] of [
    ['SUBSCRIPTION_CANCELLED', 'Cancelled', 'cancelled'],
    ['SUBSCRIPTION_FAILED', 'Failed', 'inactive'],
  ]) {
    const b = await buyer();
    await b.checkout();
    await assert.rejects(b.status(notice), rejection(502));
    await assert.rejects(b.notify(), rejection(502));
    assert.equal(await b.access(), null);
    b.sub.status = remote;
    await b.billing.reconcile(b.user);
    b.sub.status = 'Active';
    await b.status('SUBSCRIPTION_ACTIVATED');
    assert.equal((await b.billing.profile(b.user)).status, expected);
    assert.equal(await b.access(), null);
  }
});

test('неудачное списание допускает поздний CONFIRMED, полный возврат необратим даже при доставке первым', async () => {
  for (const first of ['CANCELED', 'CHARGEBACKED']) {
    const b = await buyer();
    await b.checkout();
    b.payment.status = first;
    await b.notify({ status: first, nextChargeAt: undefined });
    assert.equal(await b.access(), null);
    b.payment.status = 'CONFIRMED';
    await b.notify();
    assert.equal((await b.access())?.periodId, first === 'CANCELED' ? b.transactionId : undefined);
  }
});

test('при потере связи после CHARGEBACKED доступ закрыт до сверки; повтор не восстанавливает его', async () => {
  const b = await buyer();
  await b.checkout();
  await b.notify();
  b.api.transaction = () => { throw new Error(secret); };
  await assert.rejects(b.notify({ status: 'CHARGEBACKED', nextChargeAt: undefined }), rejection(502));
  assert.equal(await b.access(), null);
  b.api.transaction = () => Response.json({ ...b.payment, status: 'CHARGEBACKED' });
  await b.billing.reconcile(b.user);
  await b.notify();
  assert.equal(await b.access(), null);
});

test('сверка выявляет полный возврат, даже когда его уведомление потеряно', async () => {
  const b = await buyer();
  await b.checkout();
  await b.notify();
  assert.ok(await b.access());
  b.payment.status = 'CHARGEBACKED';
  await b.billing.reconcile(b.user);
  assert.equal(await b.access(), null);
  b.payment.status = 'CONFIRMED';
  await b.notify();
  assert.equal(await b.access(), null);
});

test('отклонённый частичный возврат не выдаёт период, успешный требует отдельного решения', async () => {
  const b = await buyer();
  await b.checkout();
  await b.notify({ refundId: randomUUID(), refundStatus: 'Declined', nextChargeAt: undefined });
  assert.equal(await b.access(), null);
  await b.notify();
  b.payment.status = 'PARTIALLY_REFUNDED';
  const refund = { status: 'PARTIALLY_REFUNDED', refundId: randomUUID(), refundStatus: 'Succeeded',
    nextChargeAt: undefined, refundAmount: 20, refundedAmount: 20, refundableAmount: 137 };
  await b.notify(refund);
  await b.notify(refund);
  b.payment.status = 'CONFIRMED';
  await b.notify();
  assert.equal(await b.access(), null);
});
