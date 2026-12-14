import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCronHandler, hasPlaceholders } from '../pipeline/cron.js';
import { isAuthorized, safeError } from '../pipeline/http.js';
import { createDraftsHandler } from '../pipeline/drafts.js';
import { createArticleStore } from '../pipeline/store.js';
import { fixtureClients, type Clients } from '../pipeline/run.js';
import type { Env, Llm } from '../pipeline/types.js';
import type { StoredArticle } from '../pipeline/store.js';
import { fakeBlob } from './store.test.js';

const req = (auth: string | null, url = 'https://x/api/cron/pipeline', method = 'GET'): Request =>
  new Request(url, { method, headers: auth ? { authorization: auth } : {} });
const quiet = () => {};
// Stand-in writer: returns valid JSON prose so the article has no [DRAFT] placeholders.
const fakeLlm: Llm = {
  provider: 'fake',
  generate: async (prompt: string) => {
    const ids = [...prompt.matchAll(/"id":\s*"([^"]+)"/g)].map((m) => m[1]);
    return JSON.stringify({
      title: 'Rainy day cafés in the Inner Sunset', description: 'Where to sit out the fog and rain in the Inner Sunset.',
      quickAnswer: 'Head for a warm café with lots of seating.', intro: ['Intro one.', 'Intro two.'],
      places: Object.fromEntries([...new Set(ids)].map((id) => [id, { whyItFits: ['Warm and roomy.', 'Plenty of seats.'], tip: 'Go early.', bestFor: 'Reading', caption: 'Cosy corner' }])),
      faq: [{ q: 'Is it busy?', a: 'On weekends.' }, { q: 'Wi-Fi?', a: 'Yes.' }, { q: 'Parking?', a: 'Street only.' }, { q: 'Dogs?', a: 'Some.' }],
      closing: { heading: 'Which one?', body: ['Bring an umbrella.', 'Then pick one.'] },
    });
  },
};

let fixtures: Clients;
test.before(async () => { fixtures = await fixtureClients(); });
const setup = (env: Env = {}, { noLlm = false } = {}) => {
  const sdk = fakeBlob();
  const deploys: (string | undefined)[] = [];
  const handler = createCronHandler({
    env: { CRON_SECRET: 'abc', BLOB_READ_WRITE_TOKEN: 't', VERCEL_DEPLOY_HOOK_URL: 'https://api.vercel.com/hook', ...env },
    makeClients: () => ({ ...fixtures, llm: noLlm ? null : fakeLlm }),
    makeStore: (e) => createArticleStore({ token: e.BLOB_READ_WRITE_TOKEN, sdk }),
    deploy: async (url) => { deploys.push(url); return { triggered: true }; },
    log: quiet,
  });
  return { sdk, deploys, handler, store: createArticleStore({ token: 't', sdk }) };
};

test('auth requires a configured secret and an exact bearer match', () => {
  assert.equal(isAuthorized(req('Bearer s3cret-value-123'), undefined), false);
  assert.equal(isAuthorized(req('Bearer wrong'), 's3cret-value-123'), false);
  assert.equal(isAuthorized(req('Bearer s3cret-value-123'), 's3cret-value-123'), true);
});

test('errors returned to callers never include key-shaped text', () => {
  const msg = safeError(new Error('Places 403 for key AIzaSyA1234567890abcdefghijk and Bearer xyz\nstack...'));
  assert.doesNotMatch(msg, /AIza|xyz|stack/);
});

test('unauthorized requests never touch storage or Maps', async () => {
  let touched = false;
  const handler = createCronHandler({ env: { CRON_SECRET: 'abc' }, makeStore: () => { touched = true; throw new Error('must not be called'); }, log: quiet });
  assert.equal((await handler(req('Bearer nope'))).status, 401);
  assert.equal(touched, false);
});

test('publishes the next topic to Blob and triggers a deploy by default', async () => {
  const { handler, store, deploys } = setup();
  await store.save('published', { slug: 'x', district: 'mission-district', scenario: 'laptop-friendly' }); // already live
  const body = await (await handler(req('Bearer abc'))).json();
  assert.equal(body.status, 'published');
  assert.equal(body.topic.district, 'inner-sunset'); // skipped the published Mission topic
  const [saved] = (await store.load('published')).filter((a) => a.slug === body.slug) as (StoredArticle & { dataSource?: string })[];
  assert.equal(saved.status, 'published');
  assert.equal(saved.dataSource, 'google-places');
  assert.deepEqual(deploys, ['https://api.vercel.com/hook']);
});

test('AUTO_PUBLISH=0 saves a pending draft and does not deploy', async () => {
  const { handler, store, deploys } = setup({ AUTO_PUBLISH: '0' });
  const body = await (await handler(req('Bearer abc'))).json();
  assert.equal(body.status, 'pending-review');
  assert.equal((await store.load('pending')).length, 1);
  assert.equal(deploys.length, 0);
});

test('placeholder copy (no writer) is held for review even with auto-publish on', async () => {
  const { handler, store, deploys } = setup({}, { noLlm: true });
  const body = await (await handler(req('Bearer abc'))).json();
  assert.equal(body.status, 'pending-review');
  assert.ok(hasPlaceholders((await store.load('pending'))[0]));
  assert.equal(deploys.length, 0);
});

test('a missing Blob store returns a readable error with the stage', async () => {
  const handler = createCronHandler({ env: { CRON_SECRET: 'abc' }, log: quiet });
  const res = await handler(req('Bearer abc'));
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.equal(body.stage, 'setup');
  assert.match(body.error, /BLOB_READ_WRITE_TOKEN/);
  assert.ok(Array.isArray(body.blobSettingsSeen));
});

test('drafts endpoint lists, shows, publishes and discards pending drafts', async () => {
  const sdk = fakeBlob();
  const store = createArticleStore({ token: 't', sdk });
  const deploys: number[] = [];
  const handler = createDraftsHandler({
    env: { CRON_SECRET: 'abc', BLOB_READ_WRITE_TOKEN: 't' },
    makeStore: () => store, deploy: async () => { deploys.push(1); return { triggered: true }; }, log: quiet,
  });
  await store.save('pending', { slug: 'a', title: 'A', district: 'd', scenario: 's', places: [{ name: 'P' }] });
  await store.save('pending', { slug: 'b', title: 'B', district: 'd', scenario: 's', places: [] });
  const u = (q = '') => `https://x/api/drafts${q}`;

  assert.equal((await handler(req('Bearer no', u()))).status, 401);
  assert.deepEqual((await (await handler(req('Bearer abc', u()))).json()).drafts.map((d: { slug: string }) => d.slug), ['a', 'b']);
  assert.equal((await (await handler(req('Bearer abc', u('?slug=a')))).json()).draft.title, 'A');
  assert.equal((await handler(req('Bearer abc', u('?slug=zz')))).status, 404);
  assert.equal((await handler(req('Bearer abc', u('?slug=../x')))).status, 400);
  assert.equal((await handler(req('Bearer abc', u(), 'POST'))).status, 400);

  assert.equal((await (await handler(req('Bearer abc', u('?slug=a'), 'POST'))).json()).status, 'published');
  assert.deepEqual([(await store.load('published')).length, deploys.length], [1, 1]);
  assert.equal((await (await handler(req('Bearer abc', u('?slug=b'), 'DELETE'))).json()).status, 'discarded');
  assert.equal((await store.load('pending')).length, 0);
  assert.equal((await handler(req('Bearer abc', u('?slug=b'), 'PUT'))).status, 405);
});
