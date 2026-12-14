import cors from 'cors';
import express, { type Express } from 'express';
import { ENGINE } from '../shared/engine/index.js';
import { SCHEMA_VERSION } from '../shared/problem/index.js';
import type { AppDeps } from './deps.js';
import { accessLog, apiToken, errorHandler, HttpError, requestId, securityHeaders } from './http/middleware.js';
import { legacyRouter } from './routes/legacy.js';
import { v1Router } from './routes/v1.js';
import { ecommerceRouter } from './routes/ecommerce.js';
import { benchmarkRouter } from './routes/benchmark.js';
import { Reports } from './reports/service.js';

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.config.trustProxy) app.set('trust proxy', 1);
  app.use(requestId());
  app.use(accessLog(deps.logger));
  app.use(securityHeaders());
  if (deps.config.corsOrigins)
    app.use('/api', cors({ origin: deps.config.corsOrigins.includes('*') ? true : deps.config.corsOrigins, methods: ['GET', 'POST'] }));

  app.get('/api/health', (_req, res) => {
    const def = deps.llm.registry.get(deps.llm.registry.defaultId);
    res.json({
      ok: true,
      status: 'ok',
      version: deps.app.version,
      commit: deps.app.commit,
      engine: ENGINE,
      schema_version: SCHEMA_VERSION,
      uptime_s: Math.round((Date.now() - deps.startedAt.getTime()) / 1000),
      storage: { kind: deps.files ? 'blob' : deps.store.kind },
      llm: {
        default: deps.llm.registry.defaultId,
        default_configured: def?.info.configured ?? false,
        fallback: deps.llm.registry.fallback,
        providers: deps.llm.registry.list().map((p) => ({ id: p.id, configured: p.configured, model: p.model, local: p.local })),
        config_errors: deps.llm.registry.configErrors,
      },
      // legacy fields used by the original UI
      model: def?.info.model ?? null,
      hasKey: def?.info.configured ?? false,
    });
  });

  app.use('/api', apiToken(deps.config.apiToken));
  if (deps.files) {
    app.use('/api', (req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      // The public deployment has no shared archive or public operator logs.
      if (req.path === '/v1/llm/calls' && !deps.config.apiToken)
        throw new HttpError(403, 'Журнал доступен только администратору');
      next();
    });
  }
  app.use('/api/v1/ecommerce', ecommerceRouter(deps));
  app.use('/api/v1/llm-benchmark', benchmarkRouter(deps));
  const reports = new Reports(deps.config.dataDir, deps.logger, deps.files);
  app.use('/api/v1', v1Router(deps, reports));
  app.use('/api', legacyRouter(deps, reports));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Неизвестный маршрут API', 'not_found')));

  app.use((_req, _res, next) => next(new HttpError(404, 'Сервер обслуживает только API', 'not_found')));

  app.use(errorHandler(deps.logger));
  return app;
}
