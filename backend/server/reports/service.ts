import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Response } from 'express';
import { HttpError } from '../http/middleware.js';
import type { Logger } from '../http/logger.js';
import type { ReportData } from './data.js';
import type { PrivateFiles } from '../storage.js';

const script = fileURLToPath(new URL('./render.py', import.meta.url));
const windows = process.platform === 'win32';
const venv = path.resolve(path.dirname(script), '../../.venv', windows ? 'Scripts/python.exe' : 'bin/python');

function render(data: string): Promise<Buffer> {
  const python = process.env.REPORT_PYTHON || (existsSync(venv) ? venv : windows ? 'python' : 'python3');
  return new Promise((resolve, reject) => {
    const child = execFile(
      python,
      ['-I', script],
      {
        encoding: 'buffer',
        timeout: 30_000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
      },
      (err, output) => {
        if (err || output.subarray(0, 5).toString() !== '%PDF-') reject(err ?? new Error('Invalid PDF'));
        else resolve(output);
      },
    );
    child.stdin!.on('error', reject);
    child.stdin!.end(data, 'utf8');
  });
}

export async function saveAtomic(file: string, content: Buffer | string) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { mode: 0o600 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

/** Cache by the actual report input. A later explanation invalidates the previous PDF. */
export class Reports {
  private readonly cache = new Map<string, Buffer>();
  private readonly pending = new Map<string, Promise<Buffer>>();
  // Sessions have separate files and caches, but share one bounded renderer.
  private static queue = Promise.resolve();

  constructor(
    private readonly dir: string | null,
    private readonly logger: Logger,
    private readonly files?: PrivateFiles,
  ) {}

  private async create(key: string, json: string) {
    const file = this.dir && path.join(this.dir, 'reports', key + '.pdf');
    if (file) {
      try {
        return await readFile(file);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    } else {
      const existing = this.cache.get(key);
      if (existing) return existing;
      const saved = await this.files?.read('reports/' + key + '.pdf');
      if (saved) return saved;
    }
    const result = await render(json);
    if (file) await saveAtomic(file, result);
    else {
      await this.files?.save('reports/' + key + '.pdf', result);
      this.cache.set(key, result);
      if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value!);
    }
    return result;
  }

  private pdf(data: ReportData) {
    if (!data.sections.length) throw new HttpError(422, 'В эксперименте нет успешных расчётов', 'no_run');
    const json = JSON.stringify(data);
    const key = createHash('sha256').update('klar-pdf-v1').update(json).digest('hex');
    const existing = this.pending.get(key);
    if (existing) return existing;
    // Serialize the short-lived Python processes, including multiple concurrent batch imports.
    const task = Reports.queue
      .then(() => this.create(key, json))
      .catch((error: unknown) => {
        this.logger.warn('pdf_failed', { id: data.id, code: (error as NodeJS.ErrnoException).code ?? 'render' });
        throw new HttpError(503, 'PDF временно недоступен. Результат сохранён, повторите скачивание позже.', 'pdf_unavailable');
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    Reports.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  async prepare(data: ReportData) {
    if (!data.sections.length) return { status: 'no_run' };
    try {
      await this.pdf(data);
      return { status: 'ready' };
    } catch {
      // A broken renderer must never discard a completed calculation.
      return { status: 'error' };
    }
  }

  async download(res: Response, data: ReportData) {
    const pdf = await this.pdf(data);
    res.set('Cache-Control', 'private, no-store');
    res.attachment(`klar-${data.id}.pdf`).type('application/pdf').send(pdf);
  }
}
