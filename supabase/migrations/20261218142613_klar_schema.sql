-- Klar account, private archive and test-billing schema (schema klar).

-- backend/server/accounts/schema.sql
-- Dedicated, server-only schema. Do not expose it through the Supabase Data API.
create schema if not exists klar;
revoke all on schema klar from public;

create table if not exists klar.accounts (
  user_id uuid primary key,
  created_at timestamptz not null default now()
);

-- A row is either a time-limited reservation or a receipt pointing at an owned result.
create table if not exists klar.comparisons (
  user_id uuid not null references klar.accounts,
  operation_id uuid not null,
  fingerprint text not null,
  period_id text not null,
  units integer not null check (units > 0),
  lease uuid not null,
  expires_at timestamptz,
  result_id text,
  created_at timestamptz not null default now(),
  primary key(user_id, operation_id),
  check ((result_id is null) = (expires_at is not null))
);
create index if not exists comparisons_period on klar.comparisons(user_id, period_id);

-- Per-day ceilings apply across workers, including retries and failed model calls.
create table if not exists klar.daily_usage (
  day date not null default (now() at time zone 'UTC')::date,
  scope text not null,
  meter text not null,
  used bigint not null check (used >= 0),
  primary key(day, scope, meter)
);

-- No client grants or client policies. Only the server-side schema owner uses SQL.
alter table klar.accounts enable row level security;
alter table klar.comparisons enable row level security;
alter table klar.daily_usage enable row level security;
alter table klar.comparisons force row level security;
drop policy if exists own_comparison on klar.comparisons;
create policy own_comparison on klar.comparisons to current_user
  using (user_id = nullif(current_setting('klar.user_id', true),'')::uuid)
  with check (user_id = nullif(current_setting('klar.user_id', true),'')::uuid);

-- backend/server/accounts/files.sql
create table if not exists klar.documents (
  user_id uuid not null references klar.accounts(user_id),
  path text collate "C" not null,
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  -- Reports hashes JSON.stringify(report). Keep the original key order of just this subtree.
  report_json json,
  primary key (user_id, path),
  check (path ~ ('^(audits|experiments|summaries|batches)/' || user_id::text || '/[A-Za-z0-9_-]+[.]json$'))
);

create table if not exists klar.pdf_files (
  user_id uuid not null references klar.accounts(user_id),
  path text collate "C" not null check (path ~ '^reports/[a-f0-9]{64}[.]pdf$'),
  object_key text generated always as (user_id::text || '/' || path) stored,
  size_bytes integer not null check (size_bytes > 0),
  primary key (user_id, path)
);

-- Server role only. Even the schema owner must set the transaction's authenticated user.
revoke all on klar.documents, klar.pdf_files from public;
alter table klar.documents enable row level security;
alter table klar.pdf_files enable row level security;
alter table klar.documents force row level security;
alter table klar.pdf_files force row level security;
drop policy if exists own_document on klar.documents;
create policy own_document on klar.documents to current_user
  using (user_id = nullif(current_setting('klar.user_id', true),'')::uuid)
  with check (user_id = nullif(current_setting('klar.user_id', true),'')::uuid);
drop policy if exists own_pdf on klar.pdf_files;
create policy own_pdf on klar.pdf_files to current_user
  using (user_id = nullif(current_setting('klar.user_id', true),'')::uuid)
  with check (user_id = nullif(current_setting('klar.user_id', true),'')::uuid);

-- backend/server/billing/schema.sql
-- Test subscriptions only. Apply after accounts/schema.sql as the server role.
create table if not exists klar.billing_orders (
  id uuid primary key,
  user_id uuid not null references klar.accounts,
  merchant_id uuid not null,
  subscription_id uuid unique,
  description text not null,
  amount integer not null check (amount > 0),
  currency text not null check (currency = 'RUB'),
  interval_unit smallint not null check (interval_unit between 1 and 4),
  interval_count smallint not null check (interval_count between 1 and (array[31,4,12,3])[interval_unit]),
  allowance integer not null check (allowance > 0),
  status text not null check (status in ('Creating', 'PendingAgreement', 'Active', 'PastDue', 'Cancelled', 'Failed')),
  revision integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  check ((status = 'Creating') = (subscription_id is null))
);
create unique index if not exists billing_open_order on klar.billing_orders (user_id)
  where status not in ('Cancelled', 'Failed');
create index if not exists billing_user_orders on klar.billing_orders (user_id, created_at desc);

-- A subscription may have many payments. A payment can fund at most one quota period.
create table if not exists klar.billing_payments (
  transaction_id uuid primary key,
  order_id uuid not null references klar.billing_orders,
  status text not null check (status in ('CONFIRMED', 'CANCELED', 'CHARGEBACKED', 'DISPUTED', 'PARTIALLY_REFUNDED')),
  charge_number integer,
  paid_from timestamptz,
  paid_until timestamptz,
  unique (order_id, charge_number),
  unique (order_id, paid_until),
  check ((paid_from is null) = (paid_until is null)),
  check ((charge_number is null) = (paid_until is null)),
  check (charge_number > 0 and paid_until > paid_from),
  check (status <> 'CONFIRMED' or paid_until is not null)
);

-- Authenticated notifications only. No raw requests, credentials, payer data or URLs.
create table if not exists klar.billing_events (
  order_id uuid not null references klar.billing_orders,
  object_id uuid not null,
  status text not null check (status in (
    'SUBSCRIPTION_ACTIVATED','SUBSCRIPTION_PAST_DUE','SUBSCRIPTION_CANCELLED','SUBSCRIPTION_FAILED',
    'CONFIRMED','CANCELED','CHARGEBACKED','DISPUTED','PARTIALLY_REFUNDED'
  )),
  refund_id uuid,
  refund_status text check (refund_status in ('Succeeded', 'Declined')),
  next_charge_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  checked_at timestamptz,
  unique nulls not distinct (order_id, object_id, status, refund_id),
  check ((refund_id is null) = (refund_status is null))
);

revoke all on klar.billing_orders, klar.billing_payments, klar.billing_events from public;
alter table klar.billing_orders enable row level security;
alter table klar.billing_payments enable row level security;
alter table klar.billing_events enable row level security;

-- Private PDF bucket used by the server via SUPABASE_SECRET_KEY.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('klar-pdf', 'klar-pdf', false, 52428800, array['application/pdf'])
on conflict (id) do update
  set name = excluded.name,
      public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
