import { PGlite } from '@electric-sql/pglite';
import { schemaSql, type Connection, type Query } from './db.js';

// Development and tests only. Never opens a directory or a production connection.
export async function memoryDatabase(): Promise<Connection> {
  const db = new PGlite();
  await db.exec(await schemaSql());
  const query: Query = async <T extends object>(sql: string, params?: unknown[]) =>
    (await db.query<T>(sql, params)).rows;
  return {
    query,
    transaction: fn => db.transaction(tx =>
      fn(async <T extends object>(sql: string, params?: unknown[]) => (await tx.query<T>(sql, params)).rows)),
    close: () => db.close(),
  };
}
