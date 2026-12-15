import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { run, nextTopic } from '../pipeline/run.js';
import { createPlacesClient, PlacesError } from '../pipeline/places-client.js';
import { build } from '../src/build.js';
import { sampleBlob } from './fixtures/articles.js';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('dry run drafts a valid article from fixtures, filtering closed and low-review places', async () => {
  const article = await run({ dryRun: true, today: '2026-12-13' });
  assert.ok(article, 'dry run should produce an article');
  assert.equal(article.status, 'draft');
  const names = article.places.map((p) => p.name);
  assert.ok(!names.includes('Closed Café') && !names.includes('Tiny New Spot'));
  assert.equal(names[0], 'Café Prise Murale');
  assert.equal(names.at(-1), 'Comptoir Fairmount'); // penalised by "few outlets" in reviews/notes
  assert.equal(article.places[0].reviews[0].author, 'Sample Reviewer A');
  assert.equal(article.places[0].discoveredVia, 'maps-agent-tools');
  // MCP research notes are context only and must never be persisted.
  assert.ok(!JSON.stringify(article).includes('wifi holds up on video calls'));
  await rm(new URL('../.drafts', import.meta.url), { recursive: true, force: true });
});

test('places client requires a key and sends the field mask', async () => {
  assert.throws(() => createPlacesClient({}), PlacesError);
  let seen: { url: string; init?: RequestInit } | undefined;
  const client = createPlacesClient({ apiKey: 'test', fetchImpl: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ places: [{ id: '1' }] })); } });
  const res = await client.searchText({ query: 'cafe', bounds: {} });
  assert.equal(res.length, 1);
  assert.ok(seen?.url.endsWith('/places:searchText'));
  assert.ok((seen?.init?.headers as Record<string, string>)['X-Goog-FieldMask'].includes('places.rating'));
});

test('places client surfaces API errors', async () => {
  const client = createPlacesClient({ apiKey: 'k', fetchImpl: async () => new Response('denied', { status: 403 }) });
  await assert.rejects(client.getDetails('x'), (e) => e instanceof PlacesError && e.status === 403);
});

test('build emits pages, sitemap, llms.txt and parseable JSON-LD', async () => {
  const out = join(tmpdir(), `ct-build-${process.pid}`);
  const r = await build({ outDir: out, blob: await sampleBlob() });
  assert.equal(r.articles, 3);
  const html = await readFile(join(out, 'guides/mile-end-rainy-day-cafes/index.html'), 'utf8');
  const ldMatch = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
  assert.ok(ldMatch, 'page should embed JSON-LD');
  const ld = JSON.parse(ldMatch[1]);
  assert.ok(ld['@graph'].length >= 4);
  assert.match(html, /<link rel="canonical"/);
  assert.match(await readFile(join(out, 'sitemap.xml'), 'utf8'), /mile-end-rainy-day-cafes/);
  assert.match(await readFile(join(out, 'llms.txt'), 'utf8'), /Quick|Café Parapluie/);
  await rm(out, { recursive: true, force: true });
});

test('writer prompt keeps facts and research notes separate', async () => {
  const { buildPrompt } = await import('../pipeline/draft.js');
  const prompt = buildPrompt({
    district: { name: 'Mile End', city: 'Montréal' }, scenario: { label: 'Working remotely' },
    places: [{ id: 'a', googlePlaceId: 'pa', name: 'A', rating: 4.6, reviews: [{ text: 'great' }] }],
    researchNotes: new Map([['pa', ['Visitors say outlets everywhere.']]]),
  });
  assert.match(prompt, /FACTS: \[\{"id":"a"/);
  assert.match(prompt, /- a: Visitors say outlets everywhere\./);
  assert.match(prompt, /never take numbers, hours or prices from them/);
});

test('nextTopic skips published and pending topics', () => {
  const q = [{ district: 'a', scenario: 'x' }, { district: 'b', scenario: 'y' }];
  assert.deepEqual(nextTopic(q, new Set(['a:x'])), q[1]);
  assert.equal(nextTopic(q, new Set(['a:x', 'b:y'])), undefined);
});

test('every queued topic has taxonomy, scenario signals and district bounds', async () => {
  const { readFile } = await import('node:fs/promises');
  const topics = JSON.parse(await readFile(new URL('../pipeline/topics.json', import.meta.url), 'utf8')) as {
    queue: { district: string; scenario: string }[]; scenarioSignals: Record<string, unknown>; districtBounds: Record<string, unknown>;
  };
  const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as {
    districts: { slug: string }[]; scenarios: { slug: string }[];
  };
  const missing = topics.queue.filter((t) =>
    !topics.scenarioSignals[t.scenario] || !topics.districtBounds[t.district] ||
    !taxonomy.districts.some((d) => d.slug === t.district) || !taxonomy.scenarios.some((s) => s.slug === t.scenario));
  assert.deepEqual(missing, []);
});

test('place details: most promising first, in batches, stopping once enough places pass', async () => {
  const { fetchUntilEnough, byPromise, DETAILS_BATCH, MAX_DETAILS } = await import('../pipeline/run.js');
  const cand = (id: string, foundBy: number, notes = 0) =>
    [id, { id, source: 'places-text-search' as const, mapsLinks: {}, notes: Array(notes).fill('n'), foundBy: Array(foundBy).fill('q') }] as const;
  const candidates = new Map([cand('weak', 1), ...Array.from({ length: 30 }, (_, i) => cand(`p${i}`, 1)), cand('strong', 3), cand('noted', 1, 2)]);
  assert.deepEqual(byPromise(candidates).slice(0, 3).map((c) => c.id), ['strong', 'noted', 'weak'], 'more searches, then notes, then discovery order');

  const asked: string[] = [];
  const places = { searchText: async () => [], getDetails: async (id: string) => { asked.push(id); return { id }; } } as never;
  // Every place passes: one batch is enough for a 5-place guide.
  const quick = await fetchUntilEnough(places, candidates, (e) => e.map((x) => ({ ...x, score: 1, reasons: [] })).slice(0, 5) as never, 5, () => {});
  assert.equal(quick.fetched, DETAILS_BATCH);
  assert.equal(asked.length, DETAILS_BATCH);
  // Nothing passes: stops at the cap instead of fetching all 33.
  asked.length = 0;
  const none = await fetchUntilEnough(places, candidates, () => [], 5, () => {});
  assert.equal(none.fetched, MAX_DETAILS);
  assert.equal(asked.length, MAX_DETAILS);
});
