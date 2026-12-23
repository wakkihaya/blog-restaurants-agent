// Search wording on published pages: title overrides, one page per city, and neighbourhood hubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/build.js';
import { searchRules } from '../pipeline/draft.js';
import { scout } from '../pipeline/scout.js';
import { withLunchTitles } from '../src/lib/lunch.js';
import { citiesWithLunch, citySlug, lunchFor } from '../src/lib/places.js';
import { districtDescription, districtSummary, districtTitle, uniquePlaces } from '../src/lib/district.js';
import { TITLE_MAX, parseTitleOverrides } from '../src/lib/seo.js';
import type { LunchCity } from '../src/lib/lunch.js';
import type { BuiltArticle, District, Taxonomy } from '../src/types/content.js';
import { sampleArticles, sampleBlob } from './fixtures/articles.js';

const readJson = async <T>(rel: string): Promise<T> => JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as T;
const taxonomy = await readJson<Taxonomy>('../content/taxonomy.json');
const district = (slug: string, city: string, name = slug): District => ({ slug, name, city, region: '', country: 'United States', countryCode: 'US', blurb: 'Bars and taco counters.' });
const lunch = (slug: string, city: string): LunchCity => ({
  slug, city, country: 'United States', countryCode: 'US', query: 'q', fetchedAt: '2026-12-16', description: 'Lunch spots.', intro: ['One.'],
  videos: [{ id: '7714895631109606687', url: 'https://www.tiktok.com/@cook/video/7714895631109606687', author: 'cook', authorName: 'Cook', postedAt: '2026-12-03', views: 1, likes: 1, spot: null, neighbourhood: null, note: 'n' }],
});

test('"New York" and "New York City" are one city page', () => {
  assert.equal(citySlug({ city: 'New York City' }), 'new-york');
  assert.equal(citySlug({ city: 'Kansas City' }), 'kansas-city');
  const posts = [lunch('new-york', 'New York City')];
  const cities = citiesWithLunch({ scenarios: [], districts: [district('soho', 'New York')] }, posts);
  assert.deepEqual(cities.map((c) => c.slug), ['new-york']);
  assert.equal(lunchFor(posts, cities[0]).length, 1);
});

test('the old New York City page redirects', async () => {
  const { redirects } = await readJson<{ redirects: { source: string; destination: string; permanent: boolean }[] }>('../vercel.json');
  for (const source of ['/city/new-york-city', '/city/new-york-city/']) {
    assert.deepEqual(redirects.find((r) => r.source === source), { source, destination: '/city/new-york/', permanent: true });
  }
});

test('every hand-written title is usable and unique', async () => {
  const raw = await readJson<Record<string, string>>('../content/seo-titles.json');
  const slugs = Object.keys(raw).filter((k) => !k.startsWith('_'));
  assert.equal(Object.keys(parseTitleOverrides(raw)).length, slugs.length, `every title is at most ${TITLE_MAX} characters`);
  assert.equal(new Set(slugs.map((s) => raw[s])).size, slugs.length);
});

test('lunch posts take hand-written titles by page slug and keep the trend title otherwise', () => {
  const [dallas, austin] = withLunchTitles([lunch('dallas', 'Dallas'), lunch('austin', 'Austin')], { 'lunch-in-my-city-dallas': 'Best Lunch in Dallas' });
  assert.equal(dallas.seoTitle, 'Best Lunch in Dallas');
  assert.equal('seoTitle' in austin, false);
});

test('every situation has search wording, and the writer is told to use it', () => {
  assert.ok(taxonomy.scenarios.every((s) => s.search));
  const laptop = taxonomy.scenarios.find((s) => s.slug === 'laptop-friendly')!;
  assert.match(searchRules({ name: 'Soho', city: 'New York' }, laptop, 5), /"laptop-friendly cafes"/);
});

test('neighbourhood copy names the real places, once each', async () => {
  const [a] = await sampleArticles() as BuiltArticle[];
  const d = taxonomy.districts.find((x) => x.slug === a.district)!;
  const twice = [a, { ...a, slug: 'other' }];
  assert.equal(uniquePlaces(twice).length, a.places.length);
  assert.equal(districtTitle(d), `Where to Eat in ${d.name}, ${d.city}`);
  const summary = districtSummary(d, twice, taxonomy);
  assert.ok(summary.includes(a.places[0].name));
  assert.ok(summary.includes(`${a.places.length} places`));
  const tied = [{ ...a, places: a.places.map((p) => ({ ...p, rating: 4.7 })) }];
  assert.match(districtSummary(d, tied, taxonomy), /4\.7, shared by \d+ places/, 'a tie never names one winner');
  assert.ok(districtDescription(d, twice).length <= 158);
  assert.equal(districtSummary(d, [], taxonomy), '');
  assert.equal(districtDescription(d, []), d.blurb);
});

test('the build uses the lunch title in <title> only and fills neighbourhood pages', async () => {
  const out = await mkdtemp(join(tmpdir(), 'titles-'));
  await build({ outDir: out, blob: { ...await sampleBlob(), loadLunch: async () => [lunch('dallas', 'Dallas')] } });
  const page = await readFile(join(out, 'guides/lunch-in-my-city-dallas/index.html'), 'utf8');
  const title = (await readJson<Record<string, string>>('../content/seo-titles.json'))['lunch-in-my-city-dallas'];
  assert.ok(page.includes(`<title>${title}`));
  assert.ok(page.includes('<h1>Lunch in my city | Dallas</h1>'));
  const hub = await readFile(join(out, 'district/mile-end/index.html'), 'utf8');
  assert.match(hub, /<h1>Where to Eat in Mile End, Montréal<\/h1>/);
  assert.match(hub, /href="\/guides\/mile-end-rainy-day-cafes\/#/);
  assert.match(hub, /Rainy-day cafes in Mile End/);
});

test('the scout reuses a New York neighbourhood proposed under "New York City"', async () => {
  const known: Taxonomy = { scenarios: taxonomy.scenarios, districts: [district('soho', 'New York', 'SoHo')] };
  const topics = [{ city: 'New York City', country: 'United States', countryCode: 'US', region: 'NY', neighbourhood: 'SoHo', blurb: 'Cafes on cast-iron streets.', scenario: 'solo-dining', workingTitle: 'Solo dining in SoHo', why: 'winter' }];
  const result = await scout({
    llm: { provider: 'gemini', ask: async () => ({ text: JSON.stringify({ topics }), queries: [], sources: [], model: 'gemini-test' }) } as never,
    places: { findArea: async () => { throw new Error('known neighbourhoods are not looked up'); } } as never,
    taxonomy: known, doneKeys: new Set(), count: 1, today: '2026-12-23',
  });
  assert.deepEqual(result.topics.map((t) => t.district), ['soho']);
  assert.deepEqual(result.districts, []);
});
