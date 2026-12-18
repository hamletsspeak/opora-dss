import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import type { Database, Query } from '../accounts/db.js';
import { HttpError } from '../http/middleware.js';
import { testProvider, unverified, type Order, type PaymentStatus } from './platega.js';
import { lockAccount, record, synchronize } from './reconcile.js';

type Profile = {
  status: 'unavailable' | 'inactive' | 'pending' | 'active' | 'cancelled' | 'expired';
  validUntil: string | null;
  offer: { price: number; currency: 'RUB'; period: string; limit: number } | null;
};
type Current = {
  id: string; status: Order['status'] | 'Creating'; subscription_id: string | null;
  allowance: number; transaction_id: string | null; payment_status: PaymentStatus | null;
  paid_until: Date | string | null; paid: boolean; expired: boolean;
};

async function current(q: Query, userId: string, merchant: string) {
  const [row] = await q<Current>(
    `select o.id,o.status,o.subscription_id,o.allowance,p.transaction_id,p.status as payment_status,p.paid_until,
       p.paid_until <= statement_timestamp() as expired,
       (p.status='CONFIRMED' and o.status in ('Active','PastDue','Cancelled')
        and p.paid_from <= statement_timestamp() and p.paid_until > statement_timestamp()
        and not exists (
          select 1 from klar.billing_events e where e.order_id=o.id and e.object_id=p.transaction_id
            and e.checked_at is null and e.status in ('CANCELED','CHARGEBACKED','DISPUTED','PARTIALLY_REFUNDED')
            and e.refund_status is distinct from 'Declined'
        )) as paid
     from klar.billing_orders o left join lateral (
       select * from klar.billing_payments where order_id=o.id and paid_until is not null
       order by paid_until desc limit 1
     ) p on true
     where o.user_id=$1 and o.merchant_id=$2 order by o.created_at desc limit 1`, [userId, merchant]);
  return row;
}

function busy() {
  return new HttpError(409, 'Подписка уже оформлена или ожидает проверки', 'billing_pending');
}

export function createBilling(db: Database, env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
  const provider = testProvider(env, fetchImpl);
  function requireProvider() {
    if (!provider) throw new HttpError(503, 'Подписка недоступна', 'billing_unavailable');
    return provider;
  }

  return {
    enabled: !!provider,
    async profile(userId: string): Promise<Profile> {
      if (!provider) return { status: 'unavailable', validUntil: null, offer: null };
      const row = await current(db.query, userId, provider.merchant);
      const offer = { ...provider.offer };
      if (!row || row.status === 'Failed') return { status: 'inactive', validUntil: null, offer };
      const validUntil = row.paid_until && (row.paid || row.expired) && row.payment_status === 'CONFIRMED'
        ? new Date(row.paid_until).toISOString() : null;
      const status = row.expired ? 'expired' : row.status === 'Cancelled' ? 'cancelled' : row.paid ? 'active' : 'pending';
      return { status, validUntil, offer };
    },
    async entitlement(q: Query, userId: string): Promise<{ periodId: string; limit: number } | null> {
      if (!provider) return null;
      const row = await current(q, userId, provider.merchant);
      return row?.paid && row.transaction_id ? { periodId: row.transaction_id, limit: row.allowance } : null;
    },
    async checkout(userId: string, email: string): Promise<{ redirect: string }> {
      const api = requireProvider();
      if (!z.email().safeParse(email).success)
        throw new HttpError(400, 'Проверьте адрес электронной почты', 'billing_email');
      const id = randomUUID();
      const description = `${api.description} #${id}`;
      await db.transaction(async q => {
        await lockAccount(q, userId);
        const [created] = await q(
          `insert into klar.billing_orders
             (id,user_id,merchant_id,description,amount,currency,interval_unit,interval_count,allowance,status)
           select $1,$2,$3,$4,$5,'RUB',$6,$7,$8,'Creating'
           where not exists (
             select 1 from klar.billing_orders o join klar.billing_payments p on p.order_id=o.id
             where o.user_id=$2 and p.paid_until > statement_timestamp()
           ) on conflict do nothing returning id`,
          [id, userId, api.merchant, description, api.offer.price, api.interval, api.count, api.offer.limit]);
        if (!created) throw busy();
      });
      // The create endpoint has no documented idempotency key. If the result is
      // unknown keep the reservation for review; never automatically POST again.
      const result = await api.create(description, email);
      try {
        const [saved] = await db.query(
          `update klar.billing_orders set subscription_id=$2,status='PendingAgreement'
           where id=$1 and status='Creating' returning id`, [id, result.transactionId]);
        if (!saved) throw unverified();
      } catch {
        throw unverified();
      }
      return { redirect: result.redirect };
    },
    async cancel(userId: string): Promise<void> {
      const api = requireProvider();
      const row = await current(db.query, userId, api.merchant);
      if (!row || row.status === 'Cancelled' || row.status === 'Failed') return;
      if (!row.subscription_id) throw busy();
      await api.cancel(row.subscription_id);
      await db.transaction(async q => {
        await lockAccount(q, userId);
        await q(`update klar.billing_orders set status='Cancelled', revision=revision+1
                 where id=$1 and user_id=$2 and status not in ('Failed','Cancelled')`, [row.id, userId]);
      });
    },
    async webhook(req: Request): Promise<void> {
      const api = requireProvider();
      const { orderId, transactionId } = await record(db, api, api.notification(req));
      await synchronize(db, api, orderId, transactionId);
    },
    // Server-only retry for known notifications and the current paid period.
    // Never infer a new transaction ID from subscription totals.
    async reconcile(userId: string): Promise<void> {
      const api = requireProvider();
      const row = await current(db.query, userId, api.merchant);
      if (!row) return;
      if (!row.subscription_id) throw busy();
      await synchronize(db, api, row.id, null);
      const ids = await db.query<{ object_id: string }>(
        `select distinct object_id from klar.billing_events where order_id=$1 and object_id<>$2
           and (checked_at is null or object_id=$3 or next_charge_at > statement_timestamp())`,
        [row.id, row.subscription_id, row.transaction_id]);
      for (const { object_id } of ids) await synchronize(db, api, row.id, object_id);
    },
  };
}
