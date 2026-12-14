import { randomBytes } from 'node:crypto';
import express, { type Request, type Router } from 'express';
import { z } from 'zod';
import { buildAuditRecord } from '../../shared/audit.js';
import { applyDemoSuppliers } from '../../shared/demo.js';
import { DEFAULT_MCDM_SAMPLES, DEFAULT_MCDM_SEED, isAnalysisReady, runRobustMcdmDetailed } from '../../shared/mcdm.js';
import { emptySession, type SessionState } from '../../shared/types.js';
import { runAgentTurn } from '../agent.js';
import type { AppDeps } from '../deps.js';
import { asyncRoute, HttpError, rateLimit } from '../http/middleware.js';
import { explainRun } from '../llm/explain.js';
import { ComparisonArchive, workspace } from '../reports/archive.js';
import { reportSection, type ReportData } from '../reports/data.js';
import type { Reports } from '../reports/service.js';
import { messagesSchema, sessionSchema, withAlternatives } from './session.js';

function readySession(input: unknown): SessionState {
  const session = sessionSchema.parse(input);
  if (!isAnalysisReady(session))
    throw new HttpError(422, 'Нужны минимум два критерия и два варианта с оценками.', 'not_ready');
  return { ...session, readyForAnalysis: true };
}

export function legacyRouter(deps: AppDeps, reports: Reports): Router {
  const r = express.Router();
  const json = express.json({ limit: deps.config.jsonLimit });
  const llmLimit = rateLimit(deps.config.llmRatePerMinute);
  const archive = new ComparisonArchive(deps.config.dataDir, deps.files);
  const ownerOf = (req: Request) => workspace(req, Boolean(deps.files));

  r.post(
    '/chat',
    llmLimit,
    json,
    asyncRoute(async (req, res) => {
      const { message, session, messages } = z
        .object({
          message: z.string().trim().min(1).max(8000),
          messages: messagesSchema,
          session: sessionSchema.optional(),
        })
        .parse(req.body);
      res.json(
        await runAgentTurn({
          llm: deps.llm,
          messages: messages ?? [],
          session: session ?? emptySession(),
          userText: message,
        }),
      );
    }),
  );

  const demo = (req: Request, res: express.Response) => {
    const session = applyDemoSuppliers(sessionSchema.optional().parse(req.body?.session) ?? emptySession());
    res.json({ session, canAnalyze: isAnalysisReady(session), reply: 'Загружены демо-поставщики. Можно запускать анализ.' });
  };
  r.post('/demo', json, demo);
  r.get('/demo', demo);
  r.post('/alternatives', json, (req, res) => {
    const b = z.object({ session: sessionSchema, text: z.string().max(200000) }).parse(req.body);
    res.json(withAlternatives(b.session, b.text));
  });
  r.post('/confirm', json, (req, res) => {
    res.json({ session: readySession(req.body?.session) });
  });

  // One calculation, one server-owned snapshot. Old audit imports are recalculated without an LLM call.
  r.post(
    ['/analyze', '/audit'],
    llmLimit,
    json,
    asyncRoute(async (req, res) => {
      const owner = ownerOf(req);
      const importing = req.path === '/audit';
      const input = importing ? (req.body?.audit ?? req.body) : req.body;
      const session = readySession(input?.session);
      const messages = messagesSchema.parse(input.messages);
      const params = importing ? (input.mcdmParams ?? input) : input;
      const samples = z.number().int().positive().max(20000).default(DEFAULT_MCDM_SAMPLES).parse(params.samples);
      const seed = z.number().int().min(0).max(4294967295).default(DEFAULT_MCDM_SEED).parse(params.seed);
      const { analysis, run, sensitivity, problem } = runRobustMcdmDetailed(session, samples, seed);
      const explanation = importing ? undefined : await explainRun(deps.llm, run, sensitivity);
      const ts = Date.now();
      const id = 'audit_' + ts + '_' + randomBytes(16).toString('hex');
      const audit = {
        ...buildAuditRecord({ id, ts, session, analysis, explanation: explanation?.text, messages }),
        analysis,
      };
      const report: ReportData = {
        id,
        created: new Date(ts).toISOString(),
        title: problem.context.title,
        demo: session.usedDemoData,
        sections: [reportSection(problem, run)],
        explanation: explanation?.text,
      };
      await archive.put(owner, { audit, report });
      const pdf = await reports.prepare(report);
      if (importing) {
        res.json({ audit, ok: true, report: pdf });
        return;
      }
      res.json({
        analysis,
        explanation: explanation?.text,
        explanation_meta: explanation && {
          source: explanation.source,
          provider_notice: explanation.provider_notice,
          rejected: explanation.rejected,
          provider: explanation.llm?.provider ?? null,
          model: explanation.llm?.model ?? null,
        },
        audit,
        report: pdf,
      });
    }),
  );

  async function getSaved(req: Request, id: string) {
    const item = await archive.get(ownerOf(req), id);
    if (!item) throw new HttpError(404, 'Сравнение не найдено', 'not_found');
    return item;
  }

  r.get(
    '/audit',
    asyncRoute(async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      if (typeof req.query.id === 'string') {
        res.json({ audit: (await getSaved(req, req.query.id)).audit });
        return;
      }
      const items = await archive.list(ownerOf(req));
      res.json({
        audits:
          req.query.summary === '1'
            ? items.map(({ id, ts, session, ranking }) => ({ id, ts, context: session.context, ranking }))
            : items,
      });
    }),
  );
  r.get(
    '/audit/:id/export',
    asyncRoute(async (req, res) => {
      const { audit, report } = await getSaved(req, String(req.params.id));
      if (req.query.format === 'pdf') return reports.download(res, report);
      if (req.query.format && req.query.format !== 'json') throw new HttpError(400, 'Выберите JSON или PDF');
      res
        .set('Cache-Control', 'private, no-store')
        .attachment('klar-' + audit.id + '.json')
        .json(audit);
    }),
  );
  return r;
}
