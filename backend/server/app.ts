import cors from 'cors';
import express, { type Express } from 'express';
import { accountRouter, type Accounts } from './accounts/router.js';
import type { AppDeps } from './deps.js';
import { accessLog, errorHandler, HttpError, requestId, securityHeaders } from './http/middleware.js';
import { legacyRouter } from './routes/legacy.js';
import { v1Router } from './routes/v1.js';
import { ecommerceRouter } from './routes/ecommerce.js';
import { benchmarkRouter } from './routes/benchmark.js';

export function httpApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.config.trustProxy) app.set('trust proxy', 1);
  app.use(requestId());
  app.use(accessLog(deps.logger));
  app.use(securityHeaders());
  if (deps.config.corsOrigins)
    app.use('/api', cors({ origin: deps.config.corsOrigins, methods: ['GET', 'POST'] }));
  return app;
}

export function mountTools(app: Express, deps: AppDeps): Express {
  app.use('/api/v1/ecommerce', ecommerceRouter(deps));
  app.use('/api/v1/llm-benchmark', benchmarkRouter(deps));
  app.use('/api/v1', v1Router(deps));
  app.use('/api', legacyRouter(deps));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Неизвестный маршрут API', 'not_found')));

  app.use((_req, _res, next) => next(new HttpError(404, 'Сервер обслуживает только API', 'not_found')));

  app.use(errorHandler(deps.logger));
  return app;
}

export function createApp(deps: AppDeps, accounts: Accounts): Express {
  const app = httpApp(deps);
  app.use('/api', accountRouter(deps, accounts));
  return mountTools(app, accounts.limits.enabled ? deps : { ...deps, config: { ...deps.config, llmRatePerMinute: 0 } });
}
