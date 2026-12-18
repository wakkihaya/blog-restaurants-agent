import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCronHandler, createPlanHandler, hasPlaceholders } from '../pipeline/cron.js';
import { isAuthorized, safeError } from '../pipeline/http.js';
import { createDraftsHandler } from '../pipeline/drafts.js';
import { createArticleStore, createJsonDoc, PLAN_PATH } from '../pipeline/store.js';
import { parsePlan } from '../pipeline/plan.js';
import type { SearchLlm } from '../pipeline/llm.js';
import { fixtureClients, type Clients } from '../pipeline/run.js';
import type { Env, Llm } from '../pipeline/types.js';
import type { StoredArticle } from '../pipeline/store.js';
import { fakeBlob } from './store.test.js';
import { createRunLog, type RunLog } from '../pipeline/runs.js';
import type { AudienceSource } from '../pipeline/audience.js';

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
const setup = (env: Env = {}, { noLlm = false, searchLlm = null as SearchLlm | null, clients = undefined as Clients | undefined, runLog = undefined as RunLog | undefined, audience = null as AudienceSource | null } = {}) => {
  const sdk = fakeBlob();
  const runs = runLog ?? createRunLog({ token: 't', sdk });
  const deploys: (string | undefined)[] = [];
  const options = {
    env: { CRON_SECRET: 'abc', BLOB_READ_WRITE_TOKEN: 't', VERCEL_DEPLOY_HOOK_URL: 'https://api.vercel.com/hook', ...env },
    makeClients: () => ({ ...(clients ?? fixtures), llm: noLlm ? null : fakeLlm }),
    makeStore: (e: Env) => createArticleStore({ token: e.BLOB_READ_WRITE_TOKEN, sdk }),
    makePlanDoc: (e: Env) => createJsonDoc(PLAN_PATH, { token: e.BLOB_READ_WRITE_TOKEN, sdk }),
    makeSearchLlm: () => searchLlm,
    makeAudience: () => audience,
    deploy: async (url: string | undefined) => { deploys.push(url); return { triggered: true } as const; },
    makeRunLog: () => runs,
    today: () => '2026-12-14',
    now: () => Date.parse('2026-12-14T11:00:00.000Z'),
    log: quiet,
  };
  const plan = createJsonDoc(PLAN_PATH, { token: 't', sdk });
  return { sdk, deploys, runs, handler: createCronHandler(options), planHandler: createPlanHandler(options), store: createArticleStore({ token: 't', sdk }), plan };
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

// Clients that find nothing, so every topic is skipped.
const emptyClients: Clients = {
  places: { searchText: async () => [], getDetails: async () => { throw new Error('none'); } },
  mcp: null,
};

test('a topic with too few places is recorded as skipped and the next one is tried', async () => {
  const { handler, plan } = setup({}, { clients: emptyClients });
  const body = await (await handler(req('Bearer abc'))).json();
  assert.equal(body.status, 'skipped');
  assert.deepEqual(body.skipped.map((s: { topic: string }) => s.topic), ['mission-district:laptop-friendly', 'inner-sunset:rainy-day']);
  const saved = parsePlan(await plan.read());
  assert.deepEqual(saved.skipped.map((s) => `${s.district}:${s.scenario}`), ['mission-district:laptop-friendly', 'inner-sunset:rainy-day']);
  // The next run moves on instead of retrying the same topics forever.
  const next = await (await handler(req('Bearer abc'))).json();
  assert.notEqual(next.skipped[0].topic, 'mission-district:laptop-friendly');
});

const scoutLlm = (topics: unknown[]): SearchLlm => ({ provider: 'gemini', ask: async () => ({ text: JSON.stringify({ topics }), sources: [], queries: ['q'], model: 'gemini-test' }) });
const gracia = { city: 'Barcelona', country: 'Spain', countryCode: 'ES', region: '', neighbourhood: 'Gràcia', blurb: 'Vermouth bars on small squares.', scenario: 'late-night', workingTitle: 'Late-night food in Gràcia', why: 'Festival season' };
const areaPlaces = { findArea: async () => ({ id: 'g', name: 'Gràcia', address: 'Barcelona', types: ['neighborhood'], viewport: { low: { latitude: 41.398, longitude: 2.15 }, high: { latitude: 41.408, longitude: 2.17 } } }) };

test('the plan run tops up the queue with scouted topics', async () => {
  const { planHandler, plan } = setup({ PLANNER_TARGET: '30' }, {
    searchLlm: scoutLlm([gracia, { ...gracia, scenario: 'first-date', workingTitle: 'First dates in Gràcia' }]),
    clients: { ...fixtures, places: { ...fixtures.places, ...areaPlaces } },
  });
  const body = await (await planHandler(req('Bearer abc'))).json();
  assert.equal(body.status, 'planned');
  assert.deepEqual(body.newDistricts, ['Gràcia, Barcelona']);
  assert.deepEqual(body.added.map((a: { topic: string }) => a.topic), ['gracia:late-night', 'gracia:first-date']);
  const saved = parsePlan(await plan.read());
  assert.equal(saved.queue.length, 2);
  assert.equal(saved.districts[0].bounds.low.latitude, 41.398);
});

test('the plan run steers the scout toward the cities readers come from', async () => {
  const prompts: string[] = [];
  const llm: SearchLlm = { provider: 'gemini', ask: async (p: string) => { prompts.push(p); return { text: JSON.stringify({ topics: [gracia] }), sources: [], queries: ['q'], model: 'gemini-test' }; } };
  const { planHandler } = setup({ PLANNER_TARGET: '30' }, {
    searchLlm: llm,
    clients: { ...fixtures, places: { ...fixtures.places, ...areaPlaces } },
    audience: { topCities: async () => [{ city: 'Barcelona', country: 'Spain', users: 80 }] },
  });
  const body = await (await planHandler(req('Bearer abc'))).json();
  assert.equal(body.status, 'planned');
  assert.deepEqual(body.audience, ['Barcelona, Spain (80)']);
  assert.match(prompts[0], /- Barcelona, Spain \(80 readers\)/);
});

test('an analytics failure is reported but never stops the plan run', async () => {
  const { planHandler } = setup({ PLANNER_TARGET: '30' }, {
    searchLlm: scoutLlm([gracia]),
    clients: { ...fixtures, places: { ...fixtures.places, ...areaPlaces } },
    audience: { topCities: async () => { throw new Error('GA report 403: no access'); } },
  });
  const body = await (await planHandler(req('Bearer abc'))).json();
  assert.equal(body.status, 'planned');
  assert.deepEqual(body.audience, []);
  assert.equal(body.audienceError, 'GA report 403: no access');
});

test('the plan run is idle when enough topics are queued, and off without a Gemini key', async () => {
  const idle = setup({}, { searchLlm: scoutLlm([gracia]) });
  assert.equal((await (await idle.planHandler(req('Bearer abc'))).json()).status, 'idle'); // repo queue already has 13 open
  const off = setup();
  assert.equal((await (await off.planHandler(req('Bearer abc'))).json()).status, 'disabled');
  assert.equal((await off.planHandler(req('Bearer nope'))).status, 401);
});

test('once the repo queue is used up, a plan run feeds the writing run a new neighbourhood', async () => {
  const { handler, planHandler, store, plan } = setup({ FOCUS_CITIES: 'off' }, {
    searchLlm: scoutLlm([gracia]),
    clients: { ...fixtures, places: { ...fixtures.places, ...areaPlaces } },
  });
  const { queue } = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../pipeline/topics.json', import.meta.url), 'utf8')) as { queue: { district: string; scenario: string }[] };
  await Promise.all(queue.map((t, i) => store.save('published', { slug: `done-${i}`, district: t.district, scenario: t.scenario })));
  // Writing runs never search themselves: with nothing queued they are idle.
  assert.equal((await (await handler(req('Bearer abc'))).json()).status, 'idle');
  assert.equal((await (await planHandler(req('Bearer abc'))).json()).status, 'planned');
  const body = await (await handler(req('Bearer abc'))).json();
  assert.equal(body.status, 'published', JSON.stringify(body));
  assert.deepEqual(body.topic, { district: 'gracia', scenario: 'late-night', workingTitle: 'Late-night food in Gràcia' });
  const article = (await store.load('published')).find((a) => a.slug === body.slug) as unknown as { district: string; places: { priceLevel: string }[] };
  assert.equal(article.district, 'gracia');
  assert.ok(article.places.every((p) => !p.priceLevel.includes('$')), 'Spanish guide uses euro price symbols');
  assert.equal(parsePlan(await plan.read()).districts[0].slug, 'gracia');
});

test('every writing run leaves a finished record with its result', async () => {
  const { handler, runs } = setup();
  const body = await (await handler(req('Bearer abc'))).json();
  const [run] = await runs.recent(5);
  assert.equal(run.job, 'pipeline');
  assert.equal(run.state, 'finished');
  assert.equal(run.startedAt, '2026-12-14T11:00:00.000Z');
  assert.equal(run.httpStatus, 200);
  assert.deepEqual(run.result, body);
});

test('a skipped run records which topics were skipped', async () => {
  const { handler, runs } = setup({}, { clients: emptyClients });
  await handler(req('Bearer abc'));
  const [run] = await runs.recent(5);
  const result = run.result as { status: string; skipped: { topic: string }[] };
  assert.equal(result.status, 'skipped');
  assert.equal(result.skipped.length, 2);
});

test('a failed run records the stage and the error', async () => {
  const { runs } = setup();
  const handler = createCronHandler({ env: { CRON_SECRET: 'abc' }, makeRunLog: () => runs, log: quiet });
  await handler(req('Bearer abc'));
  const [run] = await runs.recent(5);
  assert.equal(run.httpStatus, 500);
  assert.equal((run.result as { stage: string }).stage, 'setup');
});

test('a run is recorded as running before it starts work, so a timed-out run still shows up', async () => {
  const writes: string[] = [];
  const base = createRunLog({ token: 't', sdk: fakeBlob() });
  const spy: RunLog = { ...base, write: async (r) => { writes.push(r.state); return base.write(r); } };
  const { handler } = setup({}, { runLog: spy });
  await handler(req('Bearer abc'));
  assert.deepEqual(writes, ['running', 'finished']);
});

test('the plan run is recorded too', async () => {
  const { planHandler, runs } = setup();
  await planHandler(req('Bearer abc'));
  const [run] = await runs.recent(5);
  assert.equal(run.job, 'plan');
  assert.equal((run.result as { status: string }).status, 'disabled');
});

test('unauthorized calls leave no record, and a broken record store never fails the run', async () => {
  const { handler, runs } = setup();
  await handler(req('Bearer nope'));
  assert.equal((await runs.recent(5)).length, 0);

  const broken: RunLog = { write: async () => { throw new Error('blob down'); }, recent: async () => [] };
  const res = await setup({}, { runLog: broken }).handler(req('Bearer abc'));
  assert.equal((await res.json()).status, 'published');
});

test('with focus cities, the planner rejects a new city and reports the focus', async () => {
  const { planHandler, store } = setup({ FOCUS_CITIES: 'Tokyo' }, {
    searchLlm: scoutLlm([gracia]),
    clients: { ...fixtures, places: { ...fixtures.places, ...areaPlaces } },
  });
  const { queue } = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../pipeline/topics.json', import.meta.url), 'utf8')) as { queue: { district: string; scenario: string }[] };
  await Promise.all(queue.map((t, i) => store.save('published', { slug: `done-${i}`, district: t.district, scenario: t.scenario })));
  const body = await (await planHandler(req('Bearer abc'))).json();
  assert.deepEqual(body.focus, ['Tokyo']);
  assert.equal(body.added.length, 0);
  assert.match(body.rejected[0].reason, /outside the focus cities/);
});
