// JSON fields used by the chat. The repository checks compatibility in integration/.
export type Direction = 'min' | 'max';
export type Importance = 'high' | 'medium' | 'low' | 'unknown';

export interface CriterionInput {
  kind: 'number' | 'money' | 'percent' | 'rating';
  unit?: string;
  currency?: 'RUB' | 'USD' | 'EUR';
  min?: number;
  max?: number;
  step?: number;
  confirmed?: boolean;
  options?: { label: string; value: number }[];
}

export interface Criterion {
  input?: CriterionInput;
  id: string;
  name: string;
  direction: Direction;
  /** Exact weight 0..1 if known */
  weight?: number;
  weightUncertain?: boolean;
  importance: Importance;
  /** Optional preferred value / interval for filtering — mainly for display */
  valueHint?: number | [number, number];
}

export interface Alternative {
  id: string;
  name: string;
  /** criterionId -> crisp or interval score */
  scores: Record<string, number | [number, number]>;
}

export interface SessionState {
  context: string;
  criteria: Criterion[];
  alternatives: Alternative[];
  missing: string[];
  readyForAnalysis: boolean;
  usedDemoData: boolean;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface RankItem {
  alternativeId: string;
  name: string;
  expectedScore: number;
  winRate: number;
  meanRank: number;
  pBest: number;
  pWorst: number;
}

export interface MethodAgreement {
  leaderMatchRate: number;
}

export interface RankingSensitivity {
  critical: {
    label: string;
    base_value: number;
    flip_at: number | null;
    new_leader_names: string[];
  }[];
}
