import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';

export type Query = <T extends object = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Database {
  query: Query;
  transaction<T>(fn: (q: Query) => Promise<T>): Promise<T>;
}

export interface Connection extends Database {
  close(): Promise<void>;
}

// PostgreSQL reuses connections across users. SET LOCAL expires at COMMIT/ROLLBACK.
export function ownedDatabase(db: Database, userId: string): Database {
  const transaction: Database['transaction'] = fn => db.transaction(async q => {
    await q(`select set_config('klar.user_id', $1, true)`, [userId]);
    return fn(q);
  });
  return { transaction, query: (sql, params) => transaction(q => q(sql, params)) };
}

// Only the explicit migration script and the isolated local database apply DDL.
export async function schemaSql() {
  const parts = ['./schema.sql', './files.sql', '../billing/schema.sql'];
  return (await Promise.all(parts.map(file => readFile(new URL(file, import.meta.url), 'utf8')))).join('\n');
}

export function postgresDatabase(connectionString: string, ca?: string): Connection {
  const url = URL.parse(connectionString);
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || url.search || url.hash)
    throw new Error('Для KLAR_DATABASE_URL нужен адрес PostgreSQL без параметров. TLS настраивается сервером.');
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: true, ca: ca?.replaceAll('\\n', '\n') || undefined },
    connectionTimeoutMillis: 8_000,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 30_000,
    max: 5,
  });
  pool.on('error', () => console.error('Потеряно неактивное соединение с базой Klar'));
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async transaction(fn) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await fn(async (sql, params) => (await client.query(sql, params)).rows);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          broken = true;
        }
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}
