import type { RunResult } from '../../shared/engine/types.js';
import type { DecisionProblem } from '../../shared/problem/schema.js';
import type { ExperimentRecord } from '../experiments/types.js';
import { plainExplanation } from '../llm/explain.js';

export function reportSection(problem: DecisionProblem, run: RunResult) {
  const criteria = new Map(problem.criteria.map((c) => [c.criterion_id, c]));
  const alternatives = new Map(run.primary.alternatives.map((a) => [a.alternative_id, a]));
  return {
    method: run.primary.method.id.toUpperCase(),
    mode: run.mode,
    iterations: run.iterations_effective,
    seed: run.settings.seed,
    excluded: new Set(run.excluded.map((row) => row.alternative_id)).size,
    leaders: run.primary.leader_ids.map((id) => alternatives.get(id)!.name),
    ranking: run.primary.ranking.map((id) => {
      const row = alternatives.get(id)!;
      return { name: row.name, best: row.p_best, rank: row.mean_rank };
    }),
    weights: run.weight_stats
      .map((w) => {
        const c = criteria.get(w.criterion_id)!;
        return { name: c.name, direction: c.direction, mean: w.mean };
      })
      .sort((a, b) => b.mean - a.mean),
    agreement: run.method_agreement?.leader_match_rate,
  };
}

export interface ReportData {
  id: string;
  created: string;
  title: string;
  demo: boolean;
  sections: (ReturnType<typeof reportSection> & { summary?: string })[];
  explanation?: string;
  failedModes?: string[];
}

export function experimentReport(rec: ExperimentRecord): ReportData {
  return {
    id: rec.experiment_id,
    created: rec.passport.created_at,
    title: rec.problem.context.title,
    demo: rec.problem.alternatives.every((a) => a.provenance === 'synthetic'),
    sections: rec.runs.flatMap((r) =>
      r.result
        ? [
            {
              ...reportSection(rec.problem, r.result),
              summary:
                rec.explanation && (rec.runs.length === 1 || rec.explanation_mode === r.mode)
                  ? rec.explanation.text
                  : plainExplanation(r.result),
            },
          ]
        : [],
    ),
    failedModes: rec.runs.filter((r) => !r.result).map((r) => r.mode),
  };
}
