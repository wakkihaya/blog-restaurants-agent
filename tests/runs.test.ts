import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunLog, createRunsHandler, runPath, type RunRecord } from '../pipeline/runs.js';
import { fakeBlob } from './store.test.js';

const quiet = () => {};
const rec = (job: RunRecord['job'], startedAt: string, extra: Partial<RunRecord> = {}): RunRecord => ({ job, startedAt, state: 'finished', ...extra });
const req = (auth: string | null, url = 'https://x/api/runs', method = 'GET'): Request =>
  new Request(url, { method, headers: auth ? { authorization: auth } : {} });

test('a run is stored under runs/ by start time and job, so names sort by time', () => {
  assert.equal(runPath(rec('pipeline', '2026-12-15T11:00:03.120Z')), 'runs/2026-12-15T11-00-03.120Z-pipeline.json');
  assert.equal(runPath(rec('plan', '2026-12-15T09:00:00.000Z')), 'runs/2026-12-15T09-00-00.000Z-plan.json');
});

test('writing the finished record replaces the running one', async () => {
  const sdk = fakeBlob();
  const runs = createRunLog({ token: 't', sdk });
  const started = rec('pipeline', '2026-12-15T11:00:00.000Z', { state: 'running' });
  await runs.write(started);
  await runs.write({ ...started, state: 'finished', httpStatus: 200, result: { status: 'skipped' } });
  const [only, ...rest] = await runs.recent(10);
  assert.equal(rest.length, 0);
  assert.equal(only.state, 'finished');
  assert.deepEqual(only.result, { status: 'skipped' });
});

test('recent() returns the newest runs first, up to the limit, and skips unreadable files', async () => {
  const sdk = fakeBlob();
  const runs = createRunLog({ token: 't', sdk });
  for (const hour of ['09', '11', '12', '10']) await runs.write(rec('pipeline', `2026-12-15T${hour}:00:00.000Z`));
  sdk.files.set('runs/2026-12-15T13-00-00.000Z-pipeline.json', 'not json');
  assert.deepEqual((await runs.recent(3)).map((r) => r.startedAt.slice(11, 13)), ['12', '11', '10']);
});

test('runs endpoint needs the admin secret and lists newest first', async () => {
  const sdk = fakeBlob();
  const runs = createRunLog({ token: 't', sdk });
  for (const hour of ['11', '12', '13']) await runs.write(rec('pipeline', `2026-12-15T${hour}:00:00.000Z`));
  const handler = createRunsHandler({ env: { CRON_SECRET: 'abc', BLOB_READ_WRITE_TOKEN: 't' }, makeRunLog: () => runs, log: quiet });

  assert.equal((await handler(req('Bearer no'))).status, 401);
  const body = await (await handler(req('Bearer abc'))).json();
  assert.deepEqual(body.runs.map((r: RunRecord) => r.startedAt.slice(11, 13)), ['13', '12', '11']);
  const limited = await (await handler(req('Bearer abc', 'https://x/api/runs?limit=1'))).json();
  assert.equal(limited.runs.length, 1);
  assert.equal((await handler(req('Bearer abc', 'https://x/api/runs', 'POST'))).status, 405);
});

test('runs endpoint prefers ADMIN_SECRET when it is set', async () => {
  const handler = createRunsHandler({ env: { CRON_SECRET: 'abc', ADMIN_SECRET: 'adm' }, makeRunLog: () => createRunLog({ token: 't', sdk: fakeBlob() }), log: quiet });
  assert.equal((await handler(req('Bearer abc'))).status, 401);
  assert.equal((await handler(req('Bearer adm'))).status, 200);
});

test('runs endpoint reports a missing Blob store as an error, not a crash', async () => {
  const handler = createRunsHandler({ env: { CRON_SECRET: 'abc' }, log: quiet });
  const res = await handler(req('Bearer abc'));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /BLOB_READ_WRITE_TOKEN/);
});
