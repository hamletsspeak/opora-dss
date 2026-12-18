import type { Request } from 'express';
import { canonicalJson } from '../../shared/canonical.js';
import type { RunStore } from '../experiments/store.js';
import { HttpError } from '../http/middleware.js';
import { sha256 } from '../llm/callLog.js';
import type { LlmService } from '../llm/service.js';
import type { ComparisonArchive } from '../reports/archive.js';
import type { Reports } from '../reports/service.js';
import type { Query } from './db.js';
import type { Usage } from './usage.js';

export interface Workspace {
  owner: string;
  archive: ComparisonArchive;
  store: RunStore;
}

export interface Session extends Workspace {
  llm: LlmService;
  reports: Reports;
  // The archived API tests inject independent file and Blob stores without accounts.
  account?: { usage: Usage; writer: (query: Query) => Workspace };
}

const sessions = new WeakMap<Request, Session>();

export function attachSession(req: Request, session: Session) {
  sessions.set(req, session);
}

export function sessionFor(req: Request) {
  const session = sessions.get(req);
  if (!session) throw new HttpError(401, 'Войдите в аккаунт.', 'unauthorized');
  return session;
}

interface Calculation<T> {
  compute: () => T | Promise<T>;
  load: (id: string) => Promise<T>;
  id: (result: T) => string;
  save: (workspace: Workspace, result: T) => Promise<void>;
  units?: (result: T) => number;
  laboratory?: boolean;
  requested?: number;
}

/** Replays read the owned record; no duplicate model request or second copy of the user's data. */
export async function compare<T>(req: Request, op: Calculation<T>) {
  const session = sessionFor(req);
  if (!session.account) {
    const result = await op.compute();
    await op.save(session, result);
    return { result, quota: undefined };
  }
  const { usage, writer } = session.account;
  const hash = sha256(canonicalJson([req.baseUrl + req.path, req.body ?? null]));
  const prior = await usage.reserve(req.header('Idempotency-Key'), hash, op.requested ?? 1, !!op.laboratory);
  if (prior) return { result: await op.load(prior), quota: await usage.current() };
  try {
    const result = await op.compute();
    const units = op.units?.(result) ?? 1;
    if (!units) {
      await usage.release();
      return { result, quota: await usage.current() };
    }
    const quota = await usage.finish(op.id(result), units, q => op.save(writer(q), result));
    return { result, quota };
  } catch (error) {
    // A disconnected database is recovered by the lease deadline. A lost COMMIT
    // acknowledgement is safe: release only deletes *uncommitted* reservations.
    await usage.release().catch(() => undefined);
    throw error;
  }
}
