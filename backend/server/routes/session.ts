import { z } from 'zod';
import type { Alternative, Criterion, SessionState } from '../../shared/types.js';
import { isAnalysisReady } from '../../shared/mcdm.js';
import { HttpError } from '../http/middleware.js';

const score = z.union([z.number(), z.tuple([z.number(), z.number()])]);
const id = z.string().min(1).max(128);

export const sessionSchema = z.object({
  context: z.string(),
  criteria: z
    .array(
      z.object({
        id,
        name: z.string().trim().min(1),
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
        name: z.string().trim().min(1),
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
    return a <= b ? [a, b] : [b, a];
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Parse paste lines: `Name: c1, c2, …` (criteria order). */
function parseAlternativesPaste(text: string, criteria: Criterion[]): { alternatives: Alternative[]; error?: string } {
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
      .map((p) => p.trim())
      .filter(Boolean);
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

export function withAlternatives(session: SessionState, text: string) {
  const { alternatives, error } = parseAlternativesPaste(text, session.criteria);
  if (error) throw new HttpError(422, error, 'invalid_alternatives');
  const next = {
    ...session,
    alternatives,
    usedDemoData: false,
    missing: session.missing.filter((m) => !/альтернатив|вариант/i.test(m)),
  };
  next.readyForAnalysis = isAnalysisReady(next);
  return {
    session: next,
    canAnalyze: next.readyForAnalysis,
    reply: `Принял ваши варианты (${alternatives.map((a) => a.name).join(', ')}). Проверьте критерии в разделе «Ваша задача» и подтвердите данные перед сравнением.`,
  };
}
