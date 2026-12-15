// Run records: each cron run writes runs/<start time>-<job>.json in Vercel Blob, so what a run did
// can be read long after Vercel has dropped its logs (Hobby keeps runtime logs for one hour).
//   - "running" is written before any work, so a run killed by the 300 s limit still shows up
//   - "finished" replaces it with the HTTP status and the JSON body the run returned
// Read them with GET /api/runs (?limit=N). Auth: Bearer ADMIN_SECRET, or CRON_SECRET if unset.
import * as blobSdk from '@vercel/blob';
import { blobAuth, listJsonPaths, readText, writeJson, type ArticleStoreOptions, type BlobSdk } from './store.js';
import { json, isAuthorized, safeError } from './http.js';
import { isRecord, type Env, type Log } from './types.js';

export const RUNS_PREFIX = 'runs/';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export type RunJob = 'pipeline' | 'plan';
export type RunState = 'running' | 'finished';

export interface RunRecord {
  job: RunJob;
  state: RunState;
  /** ISO time the run started; with job, it names the file. */
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  httpStatus?: number;
  /** The JSON body the run returned (already free of secrets: see safeError). */
  result?: unknown;
}

export interface RunLog {
  write(record: RunRecord): Promise<unknown>;
  /** Newest first. Files that are not valid records are left out. */
  recent(limit: number): Promise<RunRecord[]>;
}

/** runs/2026-12-15T11-00-03.120Z-pipeline.json: colons dropped, so names sort by start time. */
export const runPath = ({ startedAt, job }: Pick<RunRecord, 'startedAt' | 'job'>): string =>
  `${RUNS_PREFIX}${startedAt.replaceAll(':', '-')}-${job}.json`;

const isRunRecord = (value: unknown): value is RunRecord =>
  isRecord(value) && (value.job === 'pipeline' || value.job === 'plan') && typeof value.startedAt === 'string'
  && (value.state === 'running' || value.state === 'finished');

export function createRunLog({ sdk = blobSdk as BlobSdk, ...options }: ArticleStoreOptions = {}): RunLog {
  const access = blobAuth(options);

  async function readRecord(pathname: string): Promise<RunRecord | null> {
    try {
      const text = await readText(sdk, pathname, access);
      const value: unknown = text === null ? null : JSON.parse(text);
      return isRunRecord(value) ? value : null;
    } catch {
      return null; // one bad file must not hide the other runs
    }
  }

  return {
    write: (record) => writeJson(sdk, runPath(record), record, access),
    async recent(limit) {
      const paths = (await listJsonPaths(sdk, RUNS_PREFIX, access)).sort().reverse();
      let found: RunRecord[] = [];
      // Read in batches of what is still missing, so an unreadable file is replaced by an older run.
      for (let next = 0; found.length < limit && next < paths.length;) {
        const batch = paths.slice(next, next + limit - found.length);
        next += batch.length;
        const read = await Promise.all(batch.map(readRecord));
        found = [...found, ...read.filter((r): r is RunRecord => r !== null)];
      }
      return found;
    },
  };
}

export const runLogFromEnv = (env: Env = process.env): RunLog =>
  createRunLog({ token: env.BLOB_READ_WRITE_TOKEN, storeId: env.BLOB_STORE_ID, access: env.BLOB_ACCESS || 'private' });

const parseLimit = (value: string | null): number => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
};

export interface RunsHandlerOptions {
  env?: Env;
  makeRunLog?: (env: Env) => RunLog;
  log?: Log;
}

export function createRunsHandler({ env = process.env, makeRunLog = runLogFromEnv, log = (...a) => console.log('[runs]', ...a) }: RunsHandlerOptions = {}): (request: Request) => Promise<Response> {
  return async function handler(request) {
    if (!isAuthorized(request, env.ADMIN_SECRET || env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    if (request.method !== 'GET') return json(405, { ok: false, error: 'method not allowed' });
    try {
      const limit = parseLimit(new URL(request.url).searchParams.get('limit'));
      return json(200, { ok: true, runs: await makeRunLog(env).recent(limit) });
    } catch (err) {
      log(`failed: ${safeError(err)}`);
      return json(500, { ok: false, error: safeError(err) });
    }
  };
}
