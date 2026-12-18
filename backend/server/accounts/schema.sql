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
