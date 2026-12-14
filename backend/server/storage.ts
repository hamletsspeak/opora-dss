import { get, list, put } from '@vercel/blob';
import { ID_RE, summarize } from './experiments/runner.js';
import type { RunStore } from './experiments/store.js';
import type { BatchRecord, ExperimentRecord, ExperimentSummary } from './experiments/types.js';

export interface PrivateFiles {
  save(key: string, body: Buffer | string): Promise<void>;
  read(key: string): Promise<Buffer | null>;
  paths(prefix: string, limit: number): Promise<string[]>;
}

export function blobFiles(environment = 'production'): PrivateFiles {
  const root = 'klar/' + environment + '/';
  return {
    async save(key, body) {
      await put(root + key, body, {
        access: 'private',
        contentType: key.endsWith('.pdf') ? 'application/pdf' : 'application/json',
        allowOverwrite: true,
        addRandomSuffix: false,
      });
    },
    async read(key) {
      const file = await get(root + key, { access: 'private', useCache: false });
      if (!file || file.statusCode !== 200) return null;
      return Buffer.from(await new Response(file.stream).arrayBuffer());
    },
    async paths(prefix, limit) {
      const { blobs } = await list({ prefix: root + prefix, limit });
      return blobs.map(({ pathname }) => pathname.slice(root.length));
    },
  };
}

// Blob lists paths lexicographically. Reverse the fixed-width time portion of each ID
// to read the latest records without scanning the entire archive.
export function reverseTime(digits: string) {
  return digits.replace(/\d/g, (digit) => String(9 - Number(digit)));
}

export async function readJson<T>(files: PrivateFiles, path: string): Promise<T | null> {
  const body = await files.read(path);
  return body ? JSON.parse(body.toString('utf8')) as T : null;
}

export class BlobRunStore implements RunStore {
  readonly kind = 'blob';
  readonly location = null;

  constructor(private readonly files: PrivateFiles, private readonly owner: string) {}

  private path(dir: string, id: string) {
    if (!ID_RE.test(id)) throw new Error('Invalid record id');
    return dir + '/' + this.owner + '/' + reverseTime(id.split('_')[1]) + '-' + id + '.json';
  }

  private async recent<T>(dir: string, limit: number): Promise<T[]> {
    const paths = await this.files.paths(dir + '/' + this.owner + '/', Math.floor(limit));
    const results: T[] = [];
    for (let i = 0; i < paths.length; i += 8) {
      const page = await Promise.all(paths.slice(i, i + 8).map(path => readJson<T>(this.files, path)));
      for (const item of page) if (item) results.push(item);
    }
    return results;
  }

  async save(rec: ExperimentRecord) {
    const id = rec.experiment_id;
    await this.files.save(this.path('experiments', id), JSON.stringify(rec));
    // A history page only needs the ranking summary, not the full simulation.
    await this.files.save(this.path('summaries', id), JSON.stringify(summarize(rec)));
  }

  async get(id: string) {
    return ID_RE.test(id) ? readJson<ExperimentRecord>(this.files, this.path('experiments', id)) : null;
  }

  list(limit = 100) {
    return this.recent<ExperimentSummary>('summaries', limit);
  }

  saveBatch(batch: BatchRecord) {
    return this.files.save(this.path('batches', batch.batch_id), JSON.stringify(batch));
  }

  async getBatch(id: string) {
    return ID_RE.test(id) ? readJson<BatchRecord>(this.files, this.path('batches', id)) : null;
  }

  listBatches(limit = 50) {
    return this.recent<BatchRecord>('batches', limit);
  }
}
