import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLunchHandler, lunchBatchErrors, MAX_POSTS_PER_REQUEST } from '../pipeline/lunch-api.js';
import type { LunchCity } from '../src/lib/lunch.js';

const quiet = () => {};
const video = (id: string) => ({ id, url: `https://www.tiktok.com/@cook/video/${id}`, author: 'cook', authorName: 'Cook', postedAt: '2026-12-03', views: 10, likes: 1, spot: null, neighbourhood: null, note: 'A lunch spot.' });
const post = (slug: string): LunchCity => ({
  slug, city: slug, country: 'X', countryCode: 'XX', query: 'q', fetchedAt: '2026-12-16', description: 'd', intro: ['p'],
  videos: [video('1000000001'), video('1000000002'), video('1000000003')],
});
const req = (method: string, body?: unknown, auth = 'Bearer s3cret', url = 'https://x/api/lunch'): Request =>
  new Request(url, { method, headers: { authorization: auth, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });

function setup() {
  const saved: LunchCity[] = [];
  const deploys: (string | undefined)[] = [];
  const removed: string[] = [];
  const handler = createLunchHandler({
    env: { CRON_SECRET: 's3cret', VERCEL_DEPLOY_HOOK_URL: 'https://api.vercel.com/hook' },
    save: async (c) => { saved.push(c); },
    load: async () => [...saved, { slug: 'broken' }].filter((p) => !removed.includes(p.slug)),
    remove: async (slug) => { removed.push(slug); },
    deploy: async (u) => { deploys.push(u); return { triggered: true }; },
    log: quiet,
  });
  return { handler, saved, deploys, removed };
}

test('the endpoint refuses callers without the secret', async () => {
  const { handler, saved } = setup();
  assert.equal((await handler(req('POST', [post('a')], 'Bearer nope'))).status, 401);
  assert.equal(saved.length, 0);
  const noSecret = createLunchHandler({ env: {}, log: quiet });
  assert.equal((await noSecret(req('GET'))).status, 401);
});

test('a valid batch is saved, and deploy=1 calls the Deploy Hook', async () => {
  const { handler, saved, deploys } = setup();
  const res = await handler(req('POST', [post('a'), post('b')], undefined, 'https://x/api/lunch?deploy=1'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.saved, ['a', 'b']);
  assert.deepEqual(body.deploy, { triggered: true });
  assert.deepEqual(saved.map((c) => c.slug), ['a', 'b']);
  assert.equal(deploys.length, 1);
  assert.equal((await handler(req('POST', post('c')))).status, 200, 'a single post works too');
});

test('one invalid post means nothing is saved', async () => {
  const { handler, saved } = setup();
  const res = await handler(req('POST', [post('a'), { ...post('b'), videos: [] }]));
  assert.equal(res.status, 400);
  assert.match((await res.json()).details.join(' '), /^b: needs at least 1 video/);
  assert.equal(saved.length, 0);
  assert.equal((await handler(req('POST', '{nope'))).status, 400);
  assert.equal((await handler(req('PUT', [post('a')]))).status, 405);
});

test('batch checks: empty, too many, repeated slugs', () => {
  assert.deepEqual(lunchBatchErrors([]), ['no posts in the request body']);
  assert.match(lunchBatchErrors(Array.from({ length: MAX_POSTS_PER_REQUEST + 1 }, (_, i) => post(`c${i}`)))[0], /at most/);
  assert.deepEqual(lunchBatchErrors([post('a'), post('a')]), ['repeated slugs: a']);
});

test('GET lists what is in Blob and flags invalid posts', async () => {
  const { handler } = setup();
  await handler(req('POST', [post('a')]));
  const body = await (await handler(req('GET'))).json();
  assert.equal(body.count, 2);
  assert.deepEqual(body.posts.map((p: { slug: string; valid: boolean }) => [p.slug, p.valid]), [['a', true], ['broken', false]]);
});

test('prune=1 removes stored posts that are not in the upload', async () => {
  const { handler, removed } = setup();
  await handler(req('POST', [post('a'), post('b')]));
  const res = await handler(req('POST', [post('a')], undefined, 'https://x/api/lunch?prune=1'));
  assert.deepEqual((await res.json()).removed, ['b', 'broken']);
  assert.deepEqual(removed, ['b', 'broken']);
  const plain = await (await handler(req('POST', [post('a')]))).json();
  assert.deepEqual(plain.removed, [], 'nothing removed without prune');
});
