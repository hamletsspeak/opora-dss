import type { McdmMethodId, McdmResult, MethodAgreement, RankItem, SessionState } from './types.js';
import { sessionToProblem } from './problem/fromSession.js';
import {
  ENGINE,
  robustnessSummary,
  sensitivityReport,
  solve,
  type MethodStats,
  type RunResult,
  type SensitivityReport,
} from './engine/index.js';
import type { DecisionProblem } from './problem/index.js';

export { mulberry32 } from './engine/rng.js';

export const DEFAULT_MCDM_SAMPLES = 2000;
export const DEFAULT_MCDM_SEED = 42;

function toRankItems(stats: MethodStats): RankItem[] {
  const byId = new Map(stats.alternatives.map((a) => [a.alternative_id, a]));
  return stats.ranking.map((id) => {
    const a = byId.get(id)!;
    return {
      alternativeId: a.alternative_id,
      name: a.name,
      expectedScore: a.mean_score,
      winRate: a.p_best,
      meanRank: a.mean_rank,
      pBest: a.p_best,
      pWorst: a.p_worst,
    };
  });
}

/**
 * Legacy response shape (`McdmResult`) computed by the v1 engine:
 * SessionState → DecisionProblem → solve(TOPSIS, + WSM/VIKOR on the same samples).
 */
export function runRobustMcdm(
  session: SessionState,
  samples = DEFAULT_MCDM_SAMPLES,
  seed = DEFAULT_MCDM_SEED,
): McdmResult {
  return runRobustMcdmDetailed(session, samples, seed).analysis;
}

export function runRobustMcdmDetailed(
  session: SessionState,
  samples = DEFAULT_MCDM_SAMPLES,
  seed = DEFAULT_MCDM_SEED,
): { analysis: McdmResult; run: RunResult; sensitivity: SensitivityReport; problem: DecisionProblem } {
  const { problem, log } = sessionToProblem(session, { iterations: samples, seed });
  const run = solve(problem, { extraMethods: [{ id: 'wsm' }, { id: 'vikor' }] });
  const [wsm, vikor] = run.secondary;
  const methods = { topsis: toRankItems(run.primary), wsm: toRankItems(wsm), vikor: toRankItems(vikor) };
  const meanRankByMethod: MethodAgreement['meanRankByMethod'] = {};
  const all: [McdmMethodId, MethodStats][] = [
    ['topsis', run.primary],
    ['wsm', wsm],
    ['vikor', vikor],
  ];
  for (const a of run.primary.alternatives) {
    meanRankByMethod[a.alternative_id] = { topsis: 0, wsm: 0, vikor: 0 };
    for (const [m, s] of all)
      meanRankByMethod[a.alternative_id][m] = s.alternatives.find((x) => x.alternative_id === a.alternative_id)!.mean_rank;
  }
  const pw = run.method_agreement?.pairwise ?? {};
  const names = new Map(problem.alternatives.map((a) => [a.alternative_id, a.name]));
  const sens = sensitivityReport(problem, { iterations: samples, seed });
  const robustness = robustnessSummary(run);
  const analysis: McdmResult = {
    ranking: methods.topsis,
    samples: run.iterations_effective,
    sensitivityNote: [...sens.summary.slice(1), robustness.at(-1) ?? ''].filter(Boolean).join(' '),
    weightMeans: Object.fromEntries(run.weight_stats.map((w) => [w.criterion_id, w.mean])),
    methods,
    agreement: {
      leaderMatchRate: run.method_agreement?.leader_match_rate ?? 1,
      pairwiseLeaderMatch: {
        topsis_wsm: pw.topsis_wsm ?? 1,
        topsis_vikor: pw.topsis_vikor ?? 1,
        wsm_vikor: pw.wsm_vikor ?? 1,
      },
      meanRankByMethod,
    },
    mcdmParams: { samples: run.iterations_effective, seed, mode: run.mode, engine: `${ENGINE.name}@${ENGINE.version}` },
    mode: { id: run.mode, number: run.mode_number, label: run.mode_label, m: run.uncertainty.m.description, w: run.uncertainty.w.description },
    robustness,
    sensitivity: {
      summary: sens.summary,
      critical: [
        ...sens.critical.filter((c) => c.type === 'weight' && c.flip_at !== null).slice(0, 3),
        ...sens.critical.filter((c) => c.type === 'evaluation' && c.flip_at !== null).slice(0, 3),
      ].map((c) => ({
          type: c.type,
          label: c.label,
          base_value: c.base_value,
          flip_at: c.flip_at,
          abs_delta: c.abs_delta,
          relative_delta: c.relative_delta,
          new_leader_names: (c.new_leader_ids ?? []).map((id) => names.get(id) ?? id),
        })),
      statements: Object.fromEntries(sens.weights.map((w) => [w.parameter.criterion_id, w.statements])),
    },
    conversionLog: log,
  };
  return { analysis, run, sensitivity: sens, problem };
}

export function analysisIssue(session: SessionState) {
  const { criteria, alternatives } = session;
  const issue = (message: string, ...path: (string | number)[]) => ({ message, path });
  for (const key of ['criteria', 'alternatives'] as const) {
    const rows = session[key];
    if (rows.length < 2) return issue('Нужны минимум два критерия и два варианта.', key);
    const ids = new Set<string>();
    for (const [i, row] of rows.entries()) {
      if (!row.id.trim() || ids.has(row.id)) return issue('Укажите уникальный идентификатор.', key, i, 'id');
      if (!row.name.trim()) return issue('Укажите название.', key, i, 'name');
      ids.add(row.id);
    }
  }
  const known = new Set(criteria.map(c => c.id));
  for (const [j, c] of criteria.entries()) {
    if (c.input?.confirmed === false)
      return issue('Уточните единицу или шкалу.', 'criteria', j, 'input');
  }
  for (const [i, a] of alternatives.entries()) {
    const bad = (id: string, message: string) => issue(message, 'alternatives', i, 'scores', id);
    for (const id of Object.keys(a.scores)) if (!known.has(id)) return bad(id, 'Неизвестный критерий.');
    for (const { id, input } of criteria) {
      const score = a.scores[id];
      if (Array.isArray(score) && (score.length !== 2 || score[0] > score[1]))
        return bad(id, 'Проверьте границы диапазона.');
      for (const n of Array.isArray(score) ? score : [score]) {
        if (!Number.isFinite(n)) return bad(id, 'Укажите число.');
        if ((input?.min != null && n < input.min) || (input?.max != null && n > input.max))
          return bad(id, 'Значение вне шкалы.');
        if (input?.options && !input.options.some(o => o.value === n)) return bad(id, 'Выберите значение шкалы.');
        if (input?.step) {
          const steps = (n - (input.min ?? 0)) / input.step;
          if (Math.abs(steps - Math.round(steps)) > 1e-7) return bad(id, 'Шаг шкалы — ' + input.step);
        }
      }
    }
  }
}

export function isAnalysisReady(session: SessionState): boolean {
  return !analysisIssue(session);
}
