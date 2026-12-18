// Standalone, loopback-only process. No dotenv, external database, model or payment credentials.
import { randomBytes } from 'node:crypto';
import { createApp } from '../server/app.js';
import { readAppInfo } from '../server/appInfo.js';
import { configFromEnv } from '../server/deps.js';
import { memoryDatabase } from '../server/accounts/local-db.js';
import { limitsFromEnv } from '../server/accounts/usage.js';
import { createBilling } from '../server/billing/index.js';
import { accountModels } from '../server/llm/registry.js';
import { createLogger } from '../server/http/logger.js';

if (process.env.NODE_ENV === 'production') throw new Error('Доступ с тестовыми аккаунтами запрещён в production.');
const users = ['anna@example.test', 'ivan@example.test'].map((email, i) => ({
  email,
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  token: randomBytes(32).toString('hex'),
}));
const db = await memoryDatabase();
const pdf = new Map<string, Buffer>();
const api = createApp({
  app: readAppInfo(process.cwd(), {}), llm: accountModels({ LLM_PROVIDER: 'mock' }),
  config: configFromEnv({}), logger: createLogger('warn'),
}, {
  auth: {
    config: { mode: 'local' },
    localLogin: email => users.find(u => u.email === email)?.token,
    async verify(token) {
      const user = users.find(u => u.token === token);
      return user ? { id: user.id, email: user.email } : null;
    },
  },
  db,
  limits: limitsFromEnv({ KLAR_REQUEST_LIMITS: process.env.KLAR_REQUEST_LIMITS, KLAR_DAILY_TOKENS: '500000' }),
  objects: {
    async read(key) { return pdf.get(key) ?? null; },
    async save(key, body) { pdf.set(key, body); },
  },
  billing: createBilling(db, {}),
});
const port = Number(process.env.KLAR_PREVIEW_PORT || 8787);
const server = api.listen(port, '127.0.0.1', () =>
  console.log(`Klar · http://127.0.0.1:${port}/api/health · тестовые данные до остановки сервера`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  server.close(() => void db.close());
});
