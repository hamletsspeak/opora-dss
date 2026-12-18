import express from 'express';
import { z } from 'zod';
import type { createBilling } from '../billing/index.js';
import type { AppDeps } from '../deps.js';
import { HttpError, rateLimit } from '../http/middleware.js';
import { LlmService } from '../llm/service.js';
import { ComparisonArchive } from '../reports/archive.js';
import { Reports } from '../reports/service.js';
import { BlobRunStore } from '../storage.js';
import type { Auth } from './auth.js';
import { ownedDatabase, type Database, type Query } from './db.js';
import { accountFiles, type PdfObjects } from './files.js';
import { attachSession } from './session.js';
import { Usage, type limitsFromEnv } from './usage.js';

export interface Accounts {
  auth: Auth;
  db: Database;
  objects: PdfObjects;
  billing: ReturnType<typeof createBilling>;
  limits: ReturnType<typeof limitsFromEnv>;
}

export function accountRouter(deps: AppDeps, accounts: Accounts) {
  const { auth, db, objects, billing, limits } = accounts;
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/health', async (_req, res) => {
    try {
      await db.query('select 1 from klar.accounts limit 0');
      res.json({ ok: true, status: 'ok' });
    } catch {
      res.status(503).json({ ok: false, status: 'unavailable' });
    }
  });
  router.get('/auth/config', (_req, res) => res.json(auth.config));

  if (auth.config.mode === 'local' && auth.localLogin) {
    const login = auth.localLogin;
    router.post('/auth/local', express.json({ limit: '1kb' }), (req, res) => {
      const token = login(z.object({ email: z.email() }).parse(req.body).email);
      if (!token) throw new HttpError(401, 'Неизвестный тестовый аккаунт.');
      res.json({ token });
    });
  }
  if (billing.enabled) {
    router.post('/billing/webhook', express.json({ limit: '32kb' }), async (req, res) => {
      await billing.webhook(req);
      res.sendStatus(200);
    });
  }

  router.use(rateLimit(180), async (req, res, next) => {
    const token = /^Bearer ([^\s,]{1,8192})$/i.exec(req.header('authorization') ?? '')?.[1];
    const identity = token && await auth.verify(token);
    if (!identity) throw new HttpError(401, 'Подтвердите адрес почты и войдите в аккаунт.', 'unauthorized');
    const { id } = identity;
    await db.query('insert into klar.accounts (user_id) values ($1) on conflict do nothing', [id]);
    const owned = ownedDatabase(db, id);
    const usage = new Usage(owned, id, (q, user) => billing.entitlement(q, user), limits);
    const workspace = (query: Query) => {
      const files = accountFiles(query, id, objects);
      return { owner: id, store: new BlobRunStore(files, id), archive: new ComparisonArchive(null, files) };
    };
    const llm = new LlmService(deps.llm.registry, deps.llm.log, {
      ...deps.llm.opts,
      beforeAttempt: (provider, request, purpose) => usage.beforeModel(provider, request, purpose),
    });
    attachSession(req, {
      ...workspace(owned.query),
      account: { usage, writer: workspace },
      llm,
      reports: new Reports(null, deps.logger, accountFiles(owned.query, id, objects)),
    });
    res.locals.identity = identity;
    res.locals.usage = usage;
    next();
  });

  router.get('/me', async (_req, res) => {
    const { identity, usage } = res.locals;
    const profile = await billing.profile(identity.id);
    res.json({ ...identity, quota: await usage.current(), billing: profile });
  });
  const payments = rateLimit(5);
  router.post('/billing/checkout', payments, async (_req, res) => {
    const { id, email } = res.locals.identity;
    res.json(await billing.checkout(id, email));
  });
  router.post('/billing/cancel', payments, async (_req, res) => {
    await billing.cancel(res.locals.identity.id);
    res.json({ ok: true });
  });
  return router;
}
