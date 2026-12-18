import type { Database, Query } from '../accounts/db.js';
import { HttpError } from '../http/middleware.js';
import { type Notice, type Order, type PaymentStatus, type Subscription, testProvider, unverified } from './platega.js';

type Provider = NonNullable<ReturnType<typeof testProvider>>;
type Event = {
  status: Notice['status']; refund_id: string | null; refund_status: string | null;
  next_charge_at: Date | string | null; checked_at: Date | string | null;
};

export async function lockAccount(q: Query, userId: string) {
  const [account] = await q('select user_id from klar.accounts where user_id=$1 for update', [userId]);
  if (!account) throw new HttpError(404, 'Аккаунт не найден', 'billing_account_missing');
}

// Persist the authenticated signal before the network round trip. Unchecked negative
// events put the affected payment on hold even if the status API is temporarily down.
export async function record(db: Database, provider: Provider, n: Notice) {
  const subscriptionEvent = n.status.startsWith('SUBSCRIPTION_');
  const subscriptionId = subscriptionEvent ? n.id : n.subscriptionId;
  const [order] = await db.query<Order>(
    `select o.* from klar.billing_orders o left join klar.billing_payments p on p.transaction_id=$3
     where o.merchant_id=$1 and o.subscription_id is not null
       and (o.subscription_id=$2 or ($2 is null and p.order_id=o.id))
       and (p.order_id is null or p.order_id=o.id)`, [provider.merchant, subscriptionId ?? null, n.id]);
  const mismatch = new HttpError(409, 'Уведомление не соответствует заказу', 'billing_mismatch');
  if (!order || order.amount !== n.amount || subscriptionEvent !== (n.id === order.subscription_id)) throw mismatch;
  await db.transaction(async q => {
    await lockAccount(q, order.user_id);
    const [saved] = await q(
      `insert into klar.billing_events as e (order_id, object_id, status, refund_id, refund_status, next_charge_at)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (order_id,object_id,status,refund_id) do update set checked_at=null
       where e.next_charge_at is not distinct from excluded.next_charge_at
         and e.refund_status is not distinct from excluded.refund_status returning object_id`,
      [order.id, n.id, n.status, n.refundId ?? null, n.refundStatus ?? null,
        n.status === 'CONFIRMED' && !n.refundId ? n.nextChargeAt?.toISOString() : null]);
    if (!saved) throw mismatch;
    await q('update klar.billing_orders set revision=revision+1 where id=$1', [order.id]);
  });
  return { orderId: order.id, transactionId: subscriptionEvent ? null : n.id };
}

// Only the latest successful charge can be dated from GET /subscription. Never
// manufacture a month or start a period at webhook arrival time.
function period(order: Order, sub: Subscription, end: Date) {
  const { chargeMetrics: metrics, lastChargeAt: start, nextChargeAt } = sub;
  const maxDays = [1, 7, 31, 366][order.interval_unit - 1] * order.interval_count;
  // Provider timestamps may have second precision.
  const earliest = Math.floor(new Date(order.created_at).getTime() / 1000) * 1000;
  if (sub.status !== 'Active' || !metrics?.chargesSuccess || !start || start.getTime() > Date.now()
    || start.getTime() < earliest
    || metrics.totalAmount !== order.amount * metrics.chargesSuccess
    || metrics.lastChargeAt?.getTime() !== start.getTime()
    || metrics.nextChargeAt?.getTime() !== end.getTime() || nextChargeAt?.getTime() !== end.getTime()
    || end <= start || end.getTime() - start.getTime() > maxDays * 86_400_000) throw unverified();
  return { start, number: metrics.chargesSuccess };
}

async function applyPayment(q: Query, order: Order, sub: Subscription, id: string, status: PaymentStatus) {
  const [prior] = await q<{ order_id: string; status: PaymentStatus; paid_until: Date | string | null }>(
    'select order_id,status,paid_until from klar.billing_payments where transaction_id=$1', [id]);
  if (prior && prior.order_id !== order.id) throw unverified();
  if (prior?.status === 'CHARGEBACKED') return;
  const events = await q<Event>('select * from klar.billing_events where order_id=$1 and object_id=$2', [order.id, id]);
  if (status !== 'CHARGEBACKED') {
    if (events.some(e => e.status === 'CHARGEBACKED')) throw unverified();
    if (prior?.status === 'PARTIALLY_REFUNDED') return;
    if (status !== 'PARTIALLY_REFUNDED'
      && events.some(e => e.status === 'PARTIALLY_REFUNDED' && e.refund_status === 'Succeeded')) throw unverified();
  }

  let window: { start: Date; number: number; end: Date } | undefined;
  if (status === 'CONFIRMED') {
    const confirmation = events.find(e => e.status === 'CONFIRMED' && !e.refund_id);
    if (events.some(e => e.status === 'DISPUTED' && !e.checked_at) && confirmation?.checked_at !== null)
      throw unverified();
    if (!confirmation?.next_charge_at) return;
    const end = new Date(confirmation.next_charge_at);
    if (prior?.paid_until) {
      // Reinstatement after DISPUTED keeps the same quota ID and original dates.
      if (new Date(prior.paid_until).getTime() !== end.getTime()) throw unverified();
    } else {
      if (end.getTime() <= Date.now() || order.status === 'Cancelled' || order.status === 'Failed') return;
      window = { ...period(order, sub, end), end };
      const [overlap] = await q(
        `select 1 from klar.billing_payments where order_id=$1 and (paid_until > $2 or charge_number >= $3)`,
        [order.id, window.start.toISOString(), window.number]);
      if (overlap) throw unverified();
    }
  }
  const [payment] = await q(prior
    ? `update klar.billing_payments set status=$3, charge_number=coalesce(charge_number,$4),
         paid_from=coalesce(paid_from,$5), paid_until=coalesce(paid_until,$6)
       where transaction_id=$1 and order_id=$2 returning transaction_id`
    : `insert into klar.billing_payments (transaction_id,order_id,status,charge_number,paid_from,paid_until)
       values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning transaction_id`,
    [id, order.id, status, window?.number ?? null, window?.start.toISOString() ?? null, window?.end.toISOString() ?? null]);
  if (!payment) throw unverified();
}

export async function synchronize(db: Database, provider: Provider, orderId: string, transactionId: string | null) {
  // Keep the API outside quota/account locks. A racing notification or cancellation
  // invalidates this snapshot, so a stale GET cannot overwrite a later decision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const [order] = await db.query<Order>(
      'select * from klar.billing_orders where id=$1 and merchant_id=$2 and subscription_id is not null',
      [orderId, provider.merchant]);
    if (!order) throw unverified();
    const [sub, payment] = await Promise.all([
      provider.subscription(order), transactionId ? provider.payment(order, transactionId) : null,
    ]);
    const saved = await db.transaction(async q => {
      await lockAccount(q, order.user_id);
      const [updated] = await q<Order>(
        `update klar.billing_orders set revision=revision+1,
           status=case when status in ('Cancelled','Failed') then status else $3 end
         where id=$1 and revision=$2 returning *`, [order.id, order.revision, sub.status]);
      if (!updated) return false;
      if (updated.status !== 'Cancelled' && updated.status !== 'Failed') {
        const [closing] = await q(`select 1 from klar.billing_events where order_id=$1 and object_id=$2
          and status in ('SUBSCRIPTION_CANCELLED','SUBSCRIPTION_FAILED')`, [orderId, sub.id]);
        if (closing) throw unverified();
      }
      if (transactionId && payment) await applyPayment(q, updated, sub, transactionId, payment);
      await q(`update klar.billing_events set checked_at=clock_timestamp()
               where order_id=$1 and object_id=$2 and checked_at is null`, [orderId, transactionId ?? sub.id]);
      return true;
    });
    if (saved) return;
  }
  throw new HttpError(503, 'Состояние подписки изменилось, повторите проверку', 'billing_retry');
}
