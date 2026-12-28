import { z } from 'zod';
import type { Alternative, Criterion, SessionState } from '../../shared/types.js';
import { analysisIssue } from '../../shared/mcdm.js';
import { HttpError } from '../http/middleware.js';

const score = z.union([z.number(), z.tuple([z.number(), z.number()])]);
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !!v.trim() && !Object.hasOwn(Object.prototype, v));
const bound = z.number().min(-1e15).max(1e15);
const inputSchema = z
  .strictObject({
    kind: z.enum(['number', 'money', 'percent', 'rating']),
    confirmed: z.boolean().optional(),
    unit: z.string().trim().min(1).max(32).optional(),
    currency: z.enum(['RUB', 'USD', 'EUR']).optional(),
    min: bound.optional(),
    max: bound.optional(),
    step: bound.positive().optional(),
    options: z
      .array(z.strictObject({ label: z.string().trim().min(1).max(60), value: bound }))
      .min(2)
      .max(30)
      .optional(),
  })
  .refine((v) => {
    if (v.currency && v.kind !== 'money') return false;
    if (v.confirmed !== true && [v.min, v.max, v.step, v.options].some((x) => x != null)) return false;
    if (v.min != null && v.max != null && (v.min >= v.max || (v.step ?? 0) > v.max - v.min)) return false;
    if (v.options)
      return (
        v.kind === 'rating' &&
        new Set(v.options.map((o) => o.value)).size === v.options.length &&
        new Set(v.options.map((o) => o.label)).size === v.options.length &&
        v.options.every((o) => o.value >= (v.min ?? -Infinity) && o.value <= (v.max ?? Infinity))
      );
    return v.kind !== 'rating' || v.confirmed === false || (v.min != null && v.max != null);
  }, 'Подтвердите шкалу и проверьте её границы.');

export const sessionSchema = z.object({
  context: z.string(),
  criteria: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(200),
        input: inputSchema.optional(),
        direction: z.enum(['min', 'max']),
        importance: z.enum(['low', 'medium', 'high', 'unknown']),
        weight: z.number().optional(),
        weightUncertain: z.boolean().optional(),
        valueHint: score.nullish().transform((v) => v ?? undefined),
      }),
    )
    .max(200),
  alternatives: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1).max(200),
        scores: z.record(id, score),
      }),
    )
    .max(500),
  missing: z.array(z.string()),
  readyForAnalysis: z.boolean(),
  usedDemoData: z.boolean(),
});

export const messagesSchema = z
  .array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string(),
    }),
  )
  .optional();

function slugId(name: string, i: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
  return base || `alt_${i + 1}`;
}

function parseScoreToken(tok: string): number | [number, number] | null {
  const t = tok.trim().replace(',', '.');
  if (!t) return null;
  const range = t.match(/^(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)$/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return [a, b];
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Parse paste lines: `Name: c1, c2, …` (criteria order). */
export function parseAlternativesPaste(
  text: string,
  criteria: Criterion[],
): { alternatives: Alternative[]; error?: string } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) {
    return { alternatives: [], error: 'Вставьте хотя бы одну строку.' };
  }
  if (criteria.length < 2) {
    return {
      alternatives: [],
      error: 'Сначала нужны критерии — расскажите, что важно.',
    };
  }
  if (lines.length > 500) return { alternatives: [], error: 'Максимум 500 вариантов.' };
  const alternatives: Alternative[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^(.+?)\s*[:：]\s*(.+)$/);
    if (!m) {
      return {
        alternatives: [],
        error: `Строка ${i + 1}: формат «Название: значение1, значение2, …»`,
      };
    }
    const name = m[1].trim();
    const parts = m[2]
      .split(/[,;|]/)
      .map((p) => p.trim());
    if (parts.length !== criteria.length) {
      return {
        alternatives: [],
        error: `«${name}»: нужно ${criteria.length} значений (по числу критериев), сейчас ${parts.length}.`,
      };
    }
    const scores: Alternative['scores'] = {};
    for (let j = 0; j < criteria.length; j++) {
      const v = parseScoreToken(parts[j]);
      if (v == null) {
        return {
          alternatives: [],
          error: `«${name}»: не разобрал значение «${parts[j]}».`,
        };
      }
      scores[criteria[j].id] = v;
    }
    const base = slugId(name, i);
    let id = base;
    let suffix = 1;
    while (alternatives.some((a) => a.id === id)) id = base + '_' + ++suffix;
    alternatives.push({ id, name, scores });
  }
  if (alternatives.length < 2) {
    return {
      alternatives: [],
      error: 'Нужны минимум два варианта для сравнения.',
    };
  }
  return { alternatives };
}

export function requireReady(session: SessionState) {
  const issue = analysisIssue(session);
  if (issue) throw new HttpError(422, issue.message, 'not_ready', [issue]);
}

export function withAlternatives(session: SessionState, data: string | Alternative[]) {
  const { alternatives, error } =
    typeof data === 'string'
      ? parseAlternativesPaste(data, session.criteria)
      : { alternatives: data, error: undefined };
  if (error) throw new HttpError(422, error, 'invalid_alternatives');
  const next = {
    ...session,
    alternatives,
    usedDemoData: false,
    missing: [],
  };
  requireReady(next);
  next.readyForAnalysis = true;
  return {
    session: next,
    canAnalyze: next.readyForAnalysis,
    reply: `Принял ваши варианты (${alternatives.map((a) => a.name).join(', ')}). Проверьте критерии в разделе «Ваша задача» и подтвердите данные перед сравнением.`,
  };
}
