import { createClient, StorageApiError } from '@supabase/supabase-js';
import type { PrivateFiles } from '../storage.js';
import type { Query } from './db.js';

export interface PdfObjects {
  save(key: string, body: Buffer): Promise<void>;
  read(key: string): Promise<Buffer | null>;
}

export function supabaseObjects(url: string, secret: string, bucket: string): PdfObjects {
  const origin = new URL(url);
  if (origin.protocol !== 'https:' || origin.origin !== url.replace(/\/$/, '') || !bucket || secret.startsWith('sb_publishable_'))
    throw new Error('Invalid Supabase Storage configuration');
  const { storage } = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) }),
    },
  });

  async function privateBucket() {
    const { data, error } = await storage.getBucket(bucket);
    if (error || data?.id !== bucket || data.public !== false) throw new Error('Private PDF bucket unavailable');
    return storage.from(bucket);
  }

  return {
    async save(key, body) {
      const files = await privateBucket();
      const { error } = await files.upload(key, body, { contentType: 'application/pdf', cacheControl: '0', upsert: true });
      if (error) throw new Error('PDF upload failed');
    },
    async read(key) {
      const files = await privateBucket();
      const { data, error } = await files.download(key);
      if (error) {
        if (error instanceof StorageApiError) {
          const missing = error.status === 404 || (error.status === 400 && error.statusCode === '404');
          if (error.code === 'NoSuchKey' || (!error.code && missing)) return null;
        }
        throw new Error('PDF download failed');
      }
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const pdfPath = /^reports\/[a-f0-9]{64}\.pdf$/;

export function accountFiles(query: Query, userId: string, objects: PdfObjects): PrivateFiles {
  if (!uuid.test(userId)) throw new Error('Invalid account id');
  const documentPath = new RegExp(`^(audits|experiments|summaries|batches)/${userId}/[A-Za-z0-9_-]+\\.json$`);

  return {
    async save(key, body) {
      if (pdfPath.test(key)) {
        if (!Buffer.isBuffer(body) || !body.length) throw new Error('Invalid PDF buffer');
        const [account] = await query('select 1 from klar.accounts where user_id = $1', [userId]);
        if (!account) throw new Error('Unknown account');
        await objects.save(`${userId}/${key}`, body);
        await query(
          `insert into klar.pdf_files (user_id, path, size_bytes) values ($1, $2, $3)
           on conflict (user_id, path) do update set size_bytes = excluded.size_bytes`,
          [userId, key, body.length],
        );
        return;
      }
      if (!documentPath.test(key) || typeof body !== 'string') throw new Error('Invalid account document');
      // Bind the original string once so both casts see the same input in pg and PGlite.
      await query(
        `insert into klar.documents (user_id, path, body, report_json)
         values ($1, $2, $3::text::jsonb, case when starts_with($2, 'audits/') then $3::text::json -> 'report' end)
         on conflict (user_id, path) do update set body = excluded.body, report_json = excluded.report_json`,
        [userId, key, body],
      );
    },
    async read(key) {
      if (pdfPath.test(key)) {
        const [file] = await query<{ object_key: string; size_bytes: number }>(
          'select object_key, size_bytes from klar.pdf_files where user_id = $1 and path = $2',
          [userId, key],
        );
        if (!file || file.object_key !== `${userId}/${key}`) return null;
        const body = await objects.read(file.object_key);
        if (body && body.length !== file.size_bytes) throw new Error('PDF size mismatch');
        return body;
      }
      if (!documentPath.test(key)) return null;
      const [row] = await query<{ body: Record<string, unknown>; report_json: object | null }>(
        'select body, report_json from klar.documents where user_id = $1 and path = $2',
        [userId, key],
      );
      if (!row) return null;
      if (row.report_json !== null) row.body.report = row.report_json;
      return Buffer.from(JSON.stringify(row.body));
    },
    async paths(prefix, limit) {
      if (!Number.isSafeInteger(limit) || limit < 1) return [];
      // The archive and run store already reverse the timestamp in each path.
      const rows = await query<{ path: string }>(
        `select path from klar.documents where user_id = $1 and starts_with(path, $2)
         union all
         select path from klar.pdf_files where user_id = $1 and starts_with(path, $2)
         order by path asc limit $3`,
        [userId, prefix, limit],
      );
      return rows.map(({ path }) => path);
    },
  };
}
