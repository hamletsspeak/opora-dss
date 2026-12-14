import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import type { Request } from 'express';
import type { AuditRecord, McdmResult } from '../../shared/types.js';
import { HttpError } from '../http/middleware.js';
import type { ReportData } from './data.js';
import { saveAtomic } from './service.js';
import { readJson, reverseTime, type PrivateFiles } from '../storage.js';

export interface SavedComparison {
  audit: AuditRecord & { analysis: McdmResult };
  report: ReportData;
}

// A random browser key isolates chat history without sending credentials in URLs.
export function workspace(req: Request, required = false) {
  const key = req.header('X-Klar-Workspace');
  if (!key && required) throw new HttpError(400, 'Укажите X-Klar-Workspace');
  if (!key) return 'legacy';
  if (!/^[0-9a-f]{64}$/.test(key)) throw new HttpError(400, 'Неверный ключ истории');
  return createHash('sha256').update(key).digest('hex');
}

const auditId = /^audit_\d{13}_[0-9a-f]{32}$/;

export class ComparisonArchive {
  private readonly memory = new Map<string, SavedComparison>();

  constructor(private readonly dir: string | null, private readonly files?: PrivateFiles) {}

  private file(owner: string, id: string) {
    return 'audits/' + owner + '/' + reverseTime(id.split('_')[1]) + '-' + id + '.json';
  }

  async put(owner: string, value: SavedComparison) {
    const id = value.audit.id;
    if (!auditId.test(id)) throw new Error('Invalid audit id');
    if (this.files) return this.files.save(this.file(owner, id), JSON.stringify(value));
    if (this.dir) {
      await saveAtomic(path.join(this.dir, 'audits', owner, id + '.json'), JSON.stringify(value));
    } else {
      this.memory.set(owner + '/' + id, value);
      if (this.memory.size > 500) this.memory.delete(this.memory.keys().next().value!);
    }
  }

  async get(owner: string, id: string): Promise<SavedComparison | undefined> {
    if (!auditId.test(id)) return;
    if (this.files) return (await readJson<SavedComparison>(this.files, this.file(owner, id))) ?? undefined;
    if (!this.dir) return this.memory.get(owner + '/' + id);
    try {
      return JSON.parse(await readFile(path.join(this.dir, 'audits', owner, id + '.json'), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }

  async list(owner: string) {
    if (this.files) {
      const paths = await this.files.paths('audits/' + owner + '/', 20);
      const items = await Promise.all(paths.map((file) => readJson<SavedComparison>(this.files!, file)));
      return items.flatMap((item) => item ? [item.audit] : []);
    }
    if (!this.dir)
      return [...this.memory]
        .reverse()
        .filter(([key]) => key.startsWith(owner + '/'))
        .slice(0, 20)
        .map(([, item]) => item.audit);
    let files: string[];
    try {
      files = await readdir(path.join(this.dir, 'audits', owner));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const ids = files
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .filter((id) => auditId.test(id))
      .sort()
      .reverse()
      .slice(0, 20);
    const result = await Promise.all(ids.map((id) => this.get(owner, id)));
    return result.flatMap((item) => (item ? [item.audit] : []));
  }
}
