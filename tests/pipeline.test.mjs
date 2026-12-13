import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { run, nextTopic } from '../pipeline/run.mjs';
import { createPlacesClient, PlacesError } from '../pipeline/places-client.mjs';
import { build } from '../src/build.mjs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('dry run drafts a valid article from fixtures, filtering closed and low-review places', async () => {
  const article = await run({ dryRun: true, today: '2026-12-13' });
  assert.equal(article.status, 'draft');
  const names = article.places.map((p) => p.name);
  assert.ok(!names.includes('Closed Café') && !names.includes('Tiny New Spot'));
  assert.equal(names[0], 'Café Prise Murale');
  assert.equal(names.at(-1), 'Comptoir Fairmount'); // penalised by "few outlets" in reviews/notes
  assert.equal(article.places[0].reviews[0].author, 'Sample Reviewer A');
  assert.equal(article.places[0].discoveredVia, 'maps-agent-tools');
  // MCP research notes are context only and must never be persisted.
  assert.ok(!JSON.stringify(article).includes('wifi holds up on video calls'));
  await rm(new URL('../content/drafts', import.meta.url), { recursive: true, force: true });
});

test('places client requires a key and sends the field mask', async () => {
  assert.throws(() => createPlacesClient({}), PlacesError);
  let seen;
  const client = createPlacesClient({ apiKey: 'test', fetchImpl: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ places: [{ id: '1' }] })); } });
  const res = await client.searchText({ query: 'cafe', bounds: {} });
  assert.equal(res.length, 1);
  assert.ok(seen.url.endsWith('/places:searchText'));
  assert.ok(seen.init.headers['X-Goog-FieldMask'].includes('places.rating'));
});

test('places client surfaces API errors', async () => {
  const client = createPlacesClient({ apiKey: 'k', fetchImpl: async () => new Response('denied', { status: 403 }) });
  await assert.rejects(client.getDetails('x'), (e) => e instanceof PlacesError && e.status === 403);
});

test('build emits pages, sitemap, llms.txt and parseable JSON-LD', async () => {
  const out = join(tmpdir(), `ct-build-${process.pid}`);
  const r = await build({ outDir: out });
  assert.equal(r.articles, 3);
  const html = await readFile(join(out, 'guides/mile-end-rainy-day-cafes/index.html'), 'utf8');
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.ok(ld['@graph'].length >= 4);
  assert.match(html, /<link rel="canonical"/);
  assert.match(await readFile(join(out, 'sitemap.xml'), 'utf8'), /mile-end-rainy-day-cafes/);
  assert.match(await readFile(join(out, 'llms.txt'), 'utf8'), /Quick|Café Parapluie/);
  await rm(out, { recursive: true, force: true });
});

test('writer prompt keeps facts and research notes separate', async () => {
  const { buildPrompt } = await import('../pipeline/draft.mjs');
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
