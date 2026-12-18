import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { readAppInfo } from './appInfo.js';
import { configFromEnv } from './deps.js';
import { createLogger, type LogLevel } from './http/logger.js';
import { accountModels } from './llm/registry.js';
import { clerkAuth } from './accounts/auth.js';
import { postgresDatabase } from './accounts/db.js';
import { supabaseObjects } from './accounts/files.js';
import { limitsFromEnv } from './accounts/usage.js';
import { createBilling } from './billing/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Secrets come only from the server environment or a local, git-ignored .env; values are never logged.
dotenv.config({ path: [path.join(root, '.env.local'), path.join(root, '.env')], quiet: true });

const env = process.env;
const logger = createLogger((env.LOG_LEVEL as LogLevel) || 'info');
const config = configFromEnv(env);
if (config.corsOrigins?.some(origin => !origin.startsWith('https://') || new URL(origin).origin !== origin))
  throw new Error('Укажите точные HTTPS origins в CORS_ORIGIN либо используйте один домен.');
const app = readAppInfo(root, env);
function required(name: string) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Укажите ${name}. Изолированная локальная версия: npm run dev:local`);
  return value;
}

const url = required('SUPABASE_URL');
const auth = clerkAuth(required('CLERK_PUBLISHABLE_KEY'), required('CLERK_SECRET_KEY'), env.CLERK_AUTHORIZED_PARTIES);
const db = postgresDatabase(required('KLAR_DATABASE_URL'), env.KLAR_DATABASE_CA);
const objects = supabaseObjects(url, required('SUPABASE_SECRET_KEY'), required('KLAR_PDF_BUCKET'));
const billing = createBilling(db, env);
const limits = limitsFromEnv(env);
const llm = accountModels(env);
if (llm.registry.defaultId === 'mock') throw new Error('Для тестового провайдера используйте npm run dev:local.');
if (limits.enabled && limits.totalTokens === 0)
  throw new Error('Задайте положительный дневной лимит KLAR_DAILY_TOKENS.');
for (const provider of llm.registry.list()) {
  if (provider.local || provider.kind === 'openrouter') continue;
  const prices = provider.pricing;
  if (!limits.dailyBudget || !prices || prices.currency !== limits.currency ||
      prices.input_per_1m <= 0 || prices.output_per_1m <= 0 || !provider.endpoint?.startsWith('https://'))
    throw new Error('Для внешних моделей нужны HTTPS, цены и дневной бюджет в одной валюте.');
}

const server = createApp({ app, llm, logger, config }, { auth, db, objects, limits, billing });
const port = Number(env.PORT || 8787);
const host = env.HOST || '127.0.0.1';

const listener = server.listen(port, host, () => {
  logger.info('started', {
    url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`,
    version: app.version,
    commit: app.commit?.slice(0, 12) ?? null,
    storage: 'postgres',
    llm_default: llm.registry.defaultId,
    llm_configured: llm.registry.list().filter((p) => p.configured).map((p) => p.id),
    llm_config_errors: llm.registry.configErrors,
  });
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  logger.info('stopping', { signal });
  listener.close(() => void db.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
});
