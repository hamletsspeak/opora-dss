import { postgresDatabase, schemaSql } from '../server/accounts/db.js';

// This command has no dotenv fallback and cannot select the running server's DB by accident.
const url = process.env.KLAR_STAGING_DATABASE_URL;
if (!url || process.env.NODE_ENV === 'production') throw new Error('Требуется KLAR_STAGING_DATABASE_URL вне production.');
const db = postgresDatabase(url, process.env.KLAR_DATABASE_CA);
try {
  const sql = await schemaSql();
  await db.transaction(async query => { await query(sql); });
  console.log('Схема klar подготовлена на тестовом сервере.');
} finally {
  await db.close();
}
