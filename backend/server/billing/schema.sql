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
