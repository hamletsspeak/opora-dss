// The editor sends the full JSON back to the API. Only the server validates it.
export interface DecisionProblem {
  metadata: Record<string, unknown>;
}

interface RunResult {
  mode_label: string;
  iterations_effective: number;
  settings: { seed: number };
  uncertainty: unknown;
  primary: {
    ranking: string[];
    alternatives: {
      alternative_id: string;
      name: string;
      mean_score: number;
      mean_rank: number;
      p_best: number;
      p_worst: number;
    }[];
  };
}

export interface SensitivityReport {
  summary: string[];
  notes: string[];
  critical: {
    label: string;
    base_value: number;
    flip_at: number | null;
    abs_delta: number | null;
    new_leader_ids: string[] | null;
  }[];
  weights: {
    parameter: { criterion_id: string; label: string };
    analytic: boolean;
    scheme: string;
    statements: string[];
    segments: { from: number; to: number; leader_ids: string[] }[];
    change_points: unknown[];
  }[];
}

export interface Provider {
  id: string;
  title: string;
  model: string;
  configured: boolean;
}
export interface LabExperiment {
  report?: { status: "ready" | "error" | "no_run" };
  experiment_id: string;
  problem: DecisionProblem;
  runs: {
    mode: string;
    status: string;
    issues: { message: string }[];
    result: RunResult | null;
  }[];
  passport: unknown;
  comparison: unknown;
  verification?: { same_result: boolean } | null;
}
