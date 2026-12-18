import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { HttpError } from '../http/middleware.js';

const guid = z.guid().toLowerCase().refine(id => id !== '00000000-0000-0000-0000-000000000000');
const positiveInt = z.int32().positive();
const integerSetting = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(positiveInt);
const settings = z.object({
  NODE_ENV: z.literal('test'),
  KLAR_BILLING_MODE: z.literal('mock'),
  // No published sandbox. An exact reserved origin blocks both live API hosts and aliases.
  KLAR_BILLING_TEST_API: z.literal('https://platega.invalid'),
  KLAR_BILLING_TEST_MERCHANT_ID: guid,
  KLAR_BILLING_TEST_SECRET: z.string().regex(/^mock_[a-zA-Z0-9_-]{16,}$/),
  KLAR_BILLING_PRICE_RUB: integerSetting,
  KLAR_BILLING_INTERVAL: z.enum(['1', '2', '3', '4']).transform(Number),
  KLAR_BILLING_INTERVAL_COUNT: integerSetting,
  KLAR_BILLING_LIMIT: integerSetting,
  KLAR_BILLING_DESCRIPTION: z.string().trim().min(1).max(200),
  KLAR_BILLING_CANCEL: z.literal('end_of_paid_period'),
});

const units = ['Day', 'Week', 'Month', 'Year'];
const countLimits = [31, 4, 12, 3];
const periodLabels = ['дн.', 'нед.', 'мес.', 'г.'];
const subscriptionStatus = z.enum(['PendingAgreement', 'Active', 'PastDue', 'Cancelled', 'Failed']);
const paymentStatus = z.enum(['CONFIRMED', 'CANCELED', 'CHARGEBACKED', 'DISPUTED', 'PARTIALLY_REFUNDED']);
const subscriptionEvent = z.enum([
  'SUBSCRIPTION_ACTIVATED', 'SUBSCRIPTION_PAST_DUE', 'SUBSCRIPTION_CANCELLED', 'SUBSCRIPTION_FAILED',
]);
const timestamp = z.iso.datetime().transform(value => new Date(value));
const notification = z.object({
  id: guid, subscriptionId: guid.optional(),
  status: z.union([subscriptionEvent, paymentStatus]),
  amount: positiveInt, currency: z.literal('RUB'),
  paymentMethod: z.literal(6).optional(),
  payload: z.literal(''), paymentLinkId: z.never().optional(), isTrial: z.never().optional(),
  nextChargeAt: timestamp.optional(),
  refundId: guid.optional(), refundStatus: z.enum(['Succeeded', 'Declined']).optional(),
  refundAmount: z.number().positive().optional(),
  refundedAmount: z.number().nonnegative().optional(), refundableAmount: z.number().nonnegative().optional(),
});
const created = z.object({
  paymentMethod: z.literal('Subscription'), transactionId: guid,
  merchantId: guid, status: z.literal('PENDING'), redirect: z.url(),
});
const cancelled = z.object({ subscriptionId: guid, status: z.literal('cancelled') });
const subscription = z.object({
  id: guid, status: subscriptionStatus, amount: positiveInt, currencyCode: z.literal('RUB'),
  merchantId: guid.optional(), description: z.string(), intervalUnit: z.string(), intervalCount: positiveInt,
  trialPeriodDays: z.literal(0).optional(), trialAmount: z.literal(0).optional(),
  lastChargeAt: timestamp.nullish(), nextChargeAt: timestamp.nullish(),
  chargeMetrics: z.object({
    chargesSuccess: z.int32().nonnegative(), totalAmount: z.number().nonnegative(),
    lastChargeAt: timestamp.nullish(), nextChargeAt: timestamp.nullish(),
  }).optional(),
});
const payment = z.object({
  id: guid, status: z.union([paymentStatus, z.literal('PENDING')]),
  // The documented TransactionStatusResponse spells this field "mechantId".
  mechantId: guid, merchantId: guid.optional(), subscriptionId: guid.optional(),
  paymentMethod: z.literal('Subscription'), paymentDetails: z.object({ amount: positiveInt, currency: z.literal('RUB') }),
  description: z.string(), payload: z.literal('').optional(), isTrial: z.never().optional(),
});

export type Order = {
  id: string; user_id: string; subscription_id: string; description: string; created_at: Date | string;
  amount: number; interval_unit: number; interval_count: number;
  status: z.infer<typeof subscriptionStatus>; revision: number;
};
export type Subscription = z.infer<typeof subscription>;
export type Notice = z.infer<typeof notification>;
export type PaymentStatus = z.infer<typeof paymentStatus>;

export function unverified() {
  return new HttpError(502, 'Не удалось подтвердить данные подписки', 'billing_unverified');
}

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export function testProvider(env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
  if (!fetchImpl || fetchImpl === globalThis.fetch || process.env.NODE_ENV?.trim().toLowerCase() === 'production') return null;
  const parsed = settings.safeParse(env);
  if (!parsed.success) return null;
  const config = parsed.data;
  const interval = config.KLAR_BILLING_INTERVAL;
  const count = config.KLAR_BILLING_INTERVAL_COUNT;
  if (count > countLimits[interval - 1]) return null;
  const merchant = config.KLAR_BILLING_TEST_MERCHANT_ID;
  const secret = config.KLAR_BILLING_TEST_SECRET;
  const send = fetchImpl;
  const offer = {
    price: config.KLAR_BILLING_PRICE_RUB, currency: 'RUB' as const,
    period: `${count} ${periodLabels[interval - 1]}`, limit: config.KLAR_BILLING_LIMIT,
  };

  async function request<T>(schema: z.ZodType<T>, method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    try {
      const response = await send(config.KLAR_BILLING_TEST_API + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(5_000),
        headers: { 'X-MerchantId': merchant, 'X-Secret': secret, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      if (response.status !== 200 || response.redirected) throw unverified();
      return schema.parse(await response.json());
    } catch {
      // Fetch errors and invalid upstream bodies can contain credentials or personal data.
      throw unverified();
    }
  }

  return {
    merchant, offer, interval, count, description: config.KLAR_BILLING_DESCRIPTION,
    notification(req: Request) {
      const authenticated = timingSafeEqual(digest(req.header('X-Secret') ?? ''), digest(secret));
      if (!authenticated || req.header('X-MerchantId') !== merchant)
        throw new HttpError(401, 'Не удалось проверить отправителя', 'billing_unauthorized');
      const parsed = notification.safeParse(req.body);
      const badEvent = new HttpError(400, 'Некорректное уведомление об оплате', 'billing_bad_event');
      if (req.method !== 'POST' || !req.is('application/json') || !parsed.success) throw badEvent;
      const n = parsed.data;
      if (!n.refundId && (n.refundAmount !== undefined || n.refundedAmount !== undefined
        || n.refundableAmount !== undefined)) throw badEvent;
      if (n.status.startsWith('SUBSCRIPTION_')) {
        if ((n.subscriptionId && n.subscriptionId !== n.id) || n.refundId || n.refundStatus) throw badEvent;
      } else {
        if (n.paymentMethod !== 6 || n.id === n.subscriptionId || !!n.refundId !== !!n.refundStatus) throw badEvent;
        if (n.refundId && (n.status === 'DISPUTED' || n.status === 'CANCELED')) throw badEvent;
        if (n.status === 'CONFIRMED' && !n.refundId && (!n.subscriptionId || !n.nextChargeAt)) throw badEvent;
        if (n.status === 'PARTIALLY_REFUNDED' && !n.refundId) throw badEvent;
        if (n.status === 'CHARGEBACKED' && n.refundStatus === 'Declined') throw badEvent;
        if (n.status === 'CONFIRMED' && (n.refundStatus === 'Succeeded' || n.refundedAmount)) throw badEvent;
      }
      return n;
    },
    async create(description: string, email: string) {
      const result = await request(created, 'POST', '/transaction/process', {
        paymentMethod: 6, description, metadata: { user_email: email },
        paymentDetails: { amount: offer.price, currency: offer.currency, interval, intervalCount: count },
      });
      const url = new URL(result.redirect);
      if (result.merchantId !== merchant || url.protocol !== 'https:' || !url.hostname.endsWith('.invalid')
        || url.username || url.password || url.port || result.redirect.includes(secret)) throw unverified();
      return result;
    },
    async cancel(id: string) {
      const result = await request(cancelled, 'POST', `/subscription/${id}/cancel`);
      if (result.subscriptionId !== id) throw unverified();
    },
    async subscription(order: Order) {
      const result = await request(subscription, 'GET', `/subscription/${order.subscription_id}`);
      if (result.id !== order.subscription_id || result.amount !== order.amount || result.description !== order.description
        || (result.merchantId && result.merchantId !== merchant) || result.intervalUnit !== units[order.interval_unit - 1]
        || result.intervalCount !== order.interval_count) throw unverified();
      return result;
    },
    async payment(order: Order, transactionId: string) {
      const result = await request(payment, 'GET', `/transaction/${transactionId}`);
      if (result.id !== transactionId || result.id === order.subscription_id || result.mechantId !== merchant
        || (result.merchantId && result.merchantId !== merchant)
        || (result.subscriptionId && result.subscriptionId !== order.subscription_id)
        || result.description !== order.description || result.paymentDetails.amount !== order.amount
        || result.status === 'PENDING') throw unverified();
      return result.status;
    },
  };
}
