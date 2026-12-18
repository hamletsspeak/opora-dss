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
