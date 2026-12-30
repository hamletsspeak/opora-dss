import { randomBytes } from 'node:crypto';
import express, { type Request, type Router } from 'express';
import { z } from 'zod';
import { sessionToProblem } from '../../shared/problem/fromSession.js';
import { buildAuditRecord } from '../../shared/audit.js';
import { prepareSupplierDemo } from '../../shared/demo.js';
import { DEFAULT_MCDM_SAMPLES, DEFAULT_MCDM_SEED, runRobustMcdmDetailed } from '../../shared/mcdm.js';
import { emptySession, type SessionState } from '../../shared/types.js';
import { runAgentTurn } from '../agent.js';
import type { AppDeps } from '../deps.js';
import { asyncRoute, HttpError, rateLimit } from '../http/middleware.js';
import { explainRun } from '../llm/explain.js';
import { OpenRouterFree } from '../llm/providers/openrouter.js';
import type { LlmService, ProviderSelection } from '../llm/service.js';
import type { SavedComparison } from '../reports/archive.js';
import { compare, sessionFor } from '../accounts/session.js';
import { reportSection, type ReportData } from '../reports/data.js';
import { messagesSchema, sessionSchema, requireReady, withAlternatives } from './session.js';

const selectionSchema = z.object({
  provider: z.string().min(1).max(32).optional(),
  model: z.string().min(1).max(200).optional(),
});

async function dialogSelection(llm: LlmService, body: unknown): Promise<ProviderSelection> {
  const { provider, model } = selectionSchema.parse(body);
  if (!provider && !model && llm.registry.defaultId !== 'openrouter') return {};
  const selected = !provider && model ? undefined : llm.registry.get(provider ?? llm.registry.defaultId);
  if (selected && selected.info.configured && selected.info.kind !== 'mock') {
    if (selected instanceof OpenRouterFree) {
      const variant = await selected.forModel(model);
      if (variant) return { provider: variant };
    } else if (!model) return { provider };
  }
  throw new HttpError(400, 'Модель недоступна. Выберите другую модель.', 'provider_unavailable');
}

function readySession(input: unknown): SessionState {
  const session = sessionSchema.parse(input);
  requireReady(session);
  return { ...session, readyForAnalysis: true };
}

export function legacyRouter(deps: AppDeps): Router {
  const r = express.Router();
  const json = express.json({ limit: deps.config.jsonLimit });
  const llmLimit = rateLimit(deps.config.llmRatePerMinute);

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
      const { llm, account } = sessionFor(req);
      const selection = await dialogSelection(llm, req.body);
      const offline = account && llm.registry.defaultId === 'mock';
      if (offline) await account.usage.offlineChat();
      const reply = await runAgentTurn({
        llm: offline ? null : llm,
        selection,
        messages: messages ?? [],
        session: session ?? emptySession(),
        userText: message,
      });
      res.json(reply);
    }),
  );

  const demo = (req: Request, res: express.Response) => {
    const session = sessionSchema.optional().parse(req.body?.session) ?? emptySession();
    res.json(prepareSupplierDemo(session));
  };
  r.post('/demo', json, demo);
  r.get('/demo', demo);
  r.post('/alternatives', json, (req, res) => {
    const b = z.strictObject({
      session: sessionSchema,
      text: z.string().max(200000).optional(),
      alternatives: sessionSchema.shape.alternatives.optional(),
    }).refine(v => (v.text == null) !== (v.alternatives == null)).parse(req.body);
    res.json(withAlternatives(b.session, b.alternatives ?? b.text!));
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
      const importing = /^\/audit\/?$/i.test(req.path);
      const input = importing ? (req.body?.audit ?? req.body) : req.body;
      const session = readySession(input?.session);
      const messages = messagesSchema.parse(input.messages);
      const params = importing ? (input.mcdmParams ?? input) : input;
      const samples = z.number().int().positive().max(20000).default(DEFAULT_MCDM_SAMPLES).parse(params.samples);
      const seed = z.number().int().min(0).max(4294967295).default(DEFAULT_MCDM_SEED).parse(params.seed);
      const { llm, reports } = sessionFor(req);
      const { result, quota } = await compare<SavedComparison>(req, {
        compute: async () => {
          const { analysis, run, sensitivity, problem } = runRobustMcdmDetailed(session, samples, seed);
          const explanation = importing ? undefined : await explainRun(llm, run, sensitivity, await dialogSelection(llm, input));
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
          const explanationMeta = explanation && {
            source: explanation.source, provider_notice: explanation.provider_notice, rejected: explanation.rejected,
            provider: explanation.llm?.provider ?? null, model: explanation.llm?.model ?? null,
          };
          return { audit, report, explanationMeta };
        },
        id: item => item.audit.id,
        save: ({ archive, owner }, item) => archive.put(owner, item),
        load: id => getSaved(req, id),
      });
      const { audit, report } = result;
      const pdf = await reports.prepare(report);
      if (importing) {
        res.json({ audit, ok: true, report: pdf, quota });
        return;
      }
      res.json({
        analysis: audit.analysis,
        explanation: report.explanation,
        explanation_meta: result.explanationMeta,
        quota,
        audit,
        report: pdf,
      });
    }),
  );

  async function getSaved(req: Request, id: string) {
    const { archive, owner } = sessionFor(req);
    const item = await archive.get(owner, id);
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
      const { archive, owner } = sessionFor(req);
      const items = await archive.list(owner);
      res.json({
        audits:
          req.query.summary === '1'
            ? items.map(({ id, ts, session, ranking }) => ({ id, ts, context: session.context, ranking }))
            : items,
      });
    }),
  );
  r.get(
    '/audit/:id/problem',
    asyncRoute(async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const { audit } = await getSaved(req, String(req.params.id));
      const { problem } = sessionToProblem(audit.session, {
        iterations: audit.mcdmParams.samples,
        seed: audit.mcdmParams.seed,
      });
      res.json({ problem });
    }),
  );

  r.get(
    '/audit/:id/export',
    asyncRoute(async (req, res) => {
      const { audit, report } = await getSaved(req, String(req.params.id));
      if (req.query.format === 'pdf') return sessionFor(req).reports.download(res, report);
      if (req.query.format && req.query.format !== 'json') throw new HttpError(400, 'Выберите JSON или PDF');
      res
        .set('Cache-Control', 'private, no-store')
        .attachment('klar-' + audit.id + '.json')
        .json(audit);
    }),
  );
  return r;
}
