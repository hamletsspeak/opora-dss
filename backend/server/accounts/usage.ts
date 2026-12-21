import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../http/middleware.js';
import type { CallPurpose } from '../llm/callLog.js';
import type { CompletionRequest, ProviderInfo } from '../llm/types.js';
import type { Database, Query } from './db.js';

type Entitlement = (q: Query, userId: string) => Promise<{ periodId: string; limit: number } | null>;

interface LimitedQuota {
  kind: 'free' | 'paid';
  limit: number;
  remaining: number;
}
const unlimited = { kind: 'unlimited', limit: null, remaining: null } as const;
export type Quota = LimitedQuota | typeof unlimited;

export class QuotaExceeded extends HttpError {
  constructor(readonly quota: LimitedQuota) {
    super(402, quota.remaining > 0
      ? 'В пакете больше задач, чем доступно сравнений.'
      : quota.kind === 'free' ? 'Бесплатные сравнения закончились' : 'Лимит сравнений исчерпан', 'quota_exhausted');
  }
}

const cap = z.coerce.number().int().min(0).max(1_000_000_000);
export function limitsFromEnv(env: Record<string, string | undefined>) {
  return {
    enabled: z.enum(['on', 'off']).default(env.NODE_ENV === 'production' ? 'on' : 'off').parse(env.KLAR_REQUEST_LIMITS) === 'on',
    userTokens: cap.default(150_000).parse(env.KLAR_USER_DAILY_TOKENS),
    totalTokens: cap.default(0).parse(env.KLAR_DAILY_TOKENS),
    chatCalls: cap.default(30).parse(env.KLAR_DAILY_CHAT_CALLS),
    labJobs: cap.default(20).parse(env.KLAR_DAILY_LAB_JOBS),
    dailyBudget: cap.default(0).parse(env.KLAR_DAILY_BUDGET),
    currency: env.KLAR_BUDGET_CURRENCY?.trim(),
  };
}
type Limits = ReturnType<typeof limitsFromEnv>;
type Lease = { key: string; nonce: string; units: number };

// Each counter is advanced inside the calling transaction, including the global ceiling.
async function consume(q: Query, scope: string, meter: string, delta: number, limit: number) {
  const rows = await q(
    `insert into klar.daily_usage as d (scope, meter, used)
     select $1, $2, $3::bigint where $3::bigint <= $4::bigint
     on conflict (day, scope, meter) do update set used=d.used+excluded.used
     where d.used+excluded.used <= $4::bigint returning used`,
    [scope, meter, delta, limit],
  );
  if (!rows.length)
    throw new HttpError(429, 'Достигнут дневной лимит нагрузки. Попробуйте позже.', 'daily_limit');
}

/** One instance per authenticated request. PostgreSQL serializes users across API workers. */
export class Usage {
  private lease?: Lease;

  constructor(
    readonly db: Database,
    readonly userId: string,
    private readonly entitlement: Entitlement,
    private readonly limits: Limits,
  ) {}

  private async lock(q: Query) {
    const rows = await q('select user_id from klar.accounts where user_id=$1 for update', [this.userId]);
    if (!rows.length) throw new HttpError(403, 'Аккаунт недоступен');
    await q(`delete from klar.comparisons where user_id=$1 and expires_at <= now()`, [this.userId]);
  }

  private async balance(q: Query) {
    // Keep replay receipts separate so re-enabling quotas never charges past unlimited runs.
    if (!this.limits.enabled) return { quota: unlimited, period: 'unlimited' };
    const access = await this.entitlement(q, this.userId);
    const period = access ? `paid:${access.periodId}` : 'free';
    const limit = access?.limit ?? 3;
    const [{ used }] = await q<{ used: number }>(
      `select coalesce(sum(units),0)::int as used from klar.comparisons
       where user_id=$1 and period_id=$2 and (expires_at is null or expires_at > now())`,
      [this.userId, period],
    );
    const quota: Quota = { kind: access ? 'paid' : 'free', limit, remaining: Math.max(0, limit - used) };
    return { quota, period };
  }

  async current(): Promise<Quota> {
    return this.db.transaction(async q => {
      await this.lock(q);
      return (await this.balance(q)).quota;
    });
  }

  // No calculation, provider call or PDF rendering inside the reservation transaction.
  async reserve(key: string | undefined, fingerprint: string, units: number, laboratory: boolean) {
    if (!z.uuid().safeParse(key).success)
      throw new HttpError(400, 'Укажите UUID операции в Idempotency-Key', 'operation_key_required');
    const reservation = await this.db.transaction(async q => {
      await this.lock(q);
      const [old] = await q<{ fingerprint: string; result_id: string | null }>(
        `select fingerprint, result_id from klar.comparisons where user_id=$1 and operation_id=$2`,
        [this.userId, key],
      );
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw new HttpError(409, 'Для изменённой задачи нужен новый ключ операции.', 'operation_conflict');
        if (!old.result_id)
          throw new HttpError(409, 'Сравнение ещё выполняется. Повторите запрос позже.', 'operation_pending');
        return { resultId: old.result_id };
      }
      const { quota, period } = await this.balance(q);
      if (quota.kind !== 'unlimited') {
        if (quota.remaining < units) throw new QuotaExceeded(quota);
        if (laboratory) await consume(q, this.userId, 'lab', units, this.limits.labJobs);
      }
      const nonce = randomUUID();
      await q(
        `insert into klar.comparisons (user_id, operation_id, fingerprint, period_id, units, lease, expires_at)
         values ($1,$2,$3,$4,$5,$6,now()+interval '15 minutes')`,
        [this.userId, key, fingerprint, period, units, nonce],
      );
      return { nonce };
    });
    if (reservation.nonce) this.lease = { key: key!, nonce: reservation.nonce, units };
    return reservation.resultId;
  }

  // Save the result and change the reservation to a receipt in the same commit.
  async finish(resultId: string, units: number, save: (q: Query) => Promise<void>): Promise<Quota> {
    const lease = this.lease;
    if (!lease || units < 1 || units > lease.units) throw new Error('Invalid comparison reservation');
    const quota = await this.db.transaction(async q => {
      await this.lock(q);
      const rows = await q(
        `update klar.comparisons set units=$4, result_id=$5, expires_at=null
         where user_id=$1 and operation_id=$2 and lease=$3 and result_id is null returning operation_id`,
        [this.userId, lease.key, lease.nonce, units, resultId],
      );
      if (!rows.length) throw new HttpError(409, 'Время расчёта истекло. Повторите запрос.', 'operation_expired');
      await save(q);
      return (await this.balance(q)).quota;
    });
    this.lease = undefined;
    return quota;
  }

  async release() {
    if (!this.lease) return;
    await this.db.query(
      `delete from klar.comparisons where user_id=$1 and operation_id=$2 and lease=$3 and result_id is null`,
      [this.userId, this.lease.key, this.lease.nonce],
    );
    this.lease = undefined;
  }

  private async available(q: Query) {
    await this.lock(q);
    if (this.lease) {
      const active = await q(`select 1 from klar.comparisons where user_id=$1 and operation_id=$2 and lease=$3 and result_id is null`,
        [this.userId, this.lease.key, this.lease.nonce]);
      if (!active.length) throw new HttpError(409, 'Время расчёта истекло.', 'operation_expired');
    } else {
      const { quota } = await this.balance(q);
      if (quota.kind !== 'unlimited' && quota.remaining < 1) throw new QuotaExceeded(quota);
    }
  }

  async labJob() {
    if (!this.limits.enabled) return;
    await this.db.transaction(async q => {
      await this.available(q);
      await consume(q, this.userId, 'lab', 1, this.limits.labJobs);
    });
  }

  async offlineChat() {
    if (!this.limits.enabled) return;
    await this.db.transaction(async q => {
      await this.available(q);
      await consume(q, this.userId, 'chat', 1, this.limits.chatCalls);
    });
  }

  // Charge each actual attempt (including retries and fallbacks) before dispatch.
  // Reserve conservatively by UTF-8 bytes + framing and the full output allowance.
  async beforeModel(provider: ProviderInfo, request: CompletionRequest, purpose: CallPurpose) {
    const input = Buffer.byteLength(JSON.stringify(request.messages)) + 256;
    const output = request.maxTokens ?? 1500;
    if (input > 64_000 || output > 6000)
      throw new HttpError(413, 'Слишком большой запрос к модели. Сократите описание.', 'model_size');
    await this.db.transaction(async q => {
      await this.available(q);
      if (this.limits.enabled) {
        if (purpose === 'chat' || purpose === 'formalize')
          await consume(q, this.userId, 'chat', 1, this.limits.chatCalls);
        await consume(q, this.userId, 'tokens', input + output, this.limits.userTokens);
        await consume(q, 'all', 'tokens', input + output, this.limits.totalTokens);
      }
      const prices = provider.pricing;
      const freeRouter = provider.kind === 'openrouter' && prices?.input_per_1m === 0 && prices.output_per_1m === 0;
      if (!provider.local && !freeRouter) {
        if (!prices || prices.currency !== this.limits.currency || prices.input_per_1m <= 0 ||
            prices.output_per_1m <= 0 || !this.limits.dailyBudget)
          throw new HttpError(503, 'Для модели не настроен бюджет. Обратитесь к администратору.', 'model_budget');
        const micros = Math.ceil(input * prices.input_per_1m + output * prices.output_per_1m);
        await consume(q, 'all', 'cost:' + prices.currency, micros, this.limits.dailyBudget * 1_000_000);
      }
    });
  }
}
