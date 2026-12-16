import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { embedUrl, lunchPath, lunchTitle, readLunchDir, spotsIn, totalViews, validLunchCities, validateLunchCity, type LunchCity } from '../src/lib/lunch.js';
import { LUNCH_KIND, LUNCH_PREFIX, isLunchPost, legacyLunchBlobPath, loadLunchBlobs, lunchBlobPath, saveLunchBlob } from '../pipeline/lunch-store.js';
import { loadBlobArticles } from '../src/build/articles.js';
import { build } from '../src/build.js';
import { sampleBlob } from './fixtures/articles.js';
import { fakeBlob } from './store.test.js';
import { LunchCard, LunchCityPage } from '../src/pages/lunch.js';
import { citiesWithLunch, lunchFor } from '../src/lib/places.js';

const video = (id: string, extra: Partial<LunchCity['videos'][number]> = {}) => ({
  id, url: `https://www.tiktok.com/@cook/video/${id}`, author: 'cook', authorName: 'Cook', postedAt: '2026-12-03',
  views: 1000, likes: 50, spot: 'Noodle Bar', neighbourhood: 'Tenderloin', note: 'A noodle shop for a quick bowl.', ...extra,
});

const city = (extra: Partial<LunchCity> = {}): LunchCity => ({
  slug: 'san-francisco', city: 'San Francisco', country: 'United States', countryCode: 'US', query: 'lunch in my city San Francisco',
  fetchedAt: '2026-12-16', description: 'Lunch spots in San Francisco from TikTok.', intro: ['Para one.', 'Para two.'],
  videos: [video('7714895631109606687'), video('7714895631109606688', { spot: 'A, B', neighbourhood: null }), video('7714895631109606689', { spot: null, views: 5 })],
  ...extra,
});

test('a complete post is valid', () => {
  assert.deepEqual(validateLunchCity(city()), []);
});

test('the title names the trend and the city', () => {
  assert.equal(lunchTitle(city()), 'Lunch in my city | San Francisco');
  assert.equal(lunchPath(city()), '/guides/lunch-in-my-city-san-francisco/');
});

test('validation rejects thin posts, repeated ids and urls that do not match the id', () => {
  assert.deepEqual(validateLunchCity(city({ videos: [video('7714895631109606687')] })), [], 'one real trend video is enough');
  assert.ok(validateLunchCity(city({ videos: [] })).some((e) => e.includes('at least 1 video')));
  const repeat = city({ videos: [video('7714895631109606687'), video('7714895631109606687'), video('7714895631109606689')] });
  assert.ok(validateLunchCity(repeat).includes('videos repeat an id'));
  const wrongUrl = city({ videos: [video('7714895631109606687', { url: 'https://evil.example/video/7714895631109606687' }), video('7714895631109606688'), video('7714895631109606689')] });
  assert.ok(validateLunchCity(wrongUrl).some((e) => e.includes('url')));
  assert.ok(validateLunchCity({ slug: 'Bad Slug' }).length > 3);
  assert.deepEqual(validateLunchCity(null), ['not an object']);
});

test('spots are split, de-duplicated and views add up', () => {
  assert.deepEqual(spotsIn(city()), ['Noodle Bar', 'A', 'B']);
  assert.equal(totalViews(city()), 2005);
  assert.equal(embedUrl({ id: '123' }).startsWith('https://www.tiktok.com/player/v1/123'), true);
});

test('only valid posts are kept, sorted by city', () => {
  const logs: string[] = [];
  const cities = validLunchCities([city(), city({ slug: 'austin', city: 'Austin' }), city({ slug: 'thin', videos: [] }), 'junk'], (m) => logs.push(m));
  assert.deepEqual(cities.map((c) => c.slug), ['austin', 'san-francisco']);
  assert.equal(logs.length, 2);
});

test('a local folder is read, and broken files are reported', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lunch-'));
  await writeFile(join(dir, 'sf.json'), JSON.stringify(city()));
  await writeFile(join(dir, 'broken.json'), '{nope');
  await writeFile(join(dir, 'notes.txt'), 'ignored');
  const { items, errors } = await readLunchDir(dir);
  assert.equal(items.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^broken\.json/);
});

test('posts are stored with the guides in articles/published/, tagged by kind', async () => {
  const sdk = fakeBlob();
  const env = { BLOB_READ_WRITE_TOKEN: 't' };
  await saveLunchBlob(city(), env, sdk);
  await saveLunchBlob(city({ slug: 'austin', city: 'Austin' }), env, sdk);
  await sdk.put('articles/published/x.json', '{"slug":"x"}', { token: 't', access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
  assert.deepEqual([...sdk.files.keys()].filter((k) => k.startsWith(LUNCH_PREFIX)).sort(), ['articles/published/lunch-in-my-city-austin.json', 'articles/published/lunch-in-my-city-san-francisco.json']);
  const stored = JSON.parse(sdk.files.get('articles/published/lunch-in-my-city-austin.json')!);
  assert.equal(stored.kind, LUNCH_KIND);
  assert.ok(isLunchPost(stored) && !isLunchPost({ slug: 'x' }) && !isLunchPost(null));
  const loaded = validLunchCities(await loadLunchBlobs(env, sdk));
  assert.deepEqual(loaded.map((c) => c.slug), ['austin', 'san-francisco']);
  assert.deepEqual(await loadLunchBlobs({}, sdk), [], 'no credentials, no posts');
  assert.throws(() => lunchBlobPath('../x'));
});

test('legacy copies in lunch-in-my-city/ are still read, lose to the new copy, and are removed on save', async () => {
  const sdk = fakeBlob();
  const env = { BLOB_READ_WRITE_TOKEN: 't' };
  const put = (path: string, value: unknown) => sdk.put(path, JSON.stringify(value), { token: 't', access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
  await put(legacyLunchBlobPath('austin'), city({ slug: 'austin', city: 'Austin' }));
  await put(legacyLunchBlobPath('san-francisco'), city({ description: 'old copy' }));
  await put(lunchBlobPath('san-francisco'), { ...city({ description: 'new copy' }), kind: LUNCH_KIND });
  const loaded = validLunchCities(await loadLunchBlobs(env, sdk));
  assert.deepEqual(loaded.map((c) => [c.slug, c.description]), [['austin', city().description], ['san-francisco', 'new copy']]);
  await saveLunchBlob(city({ slug: 'austin', city: 'Austin' }), env, sdk);
  assert.equal(sdk.files.has(legacyLunchBlobPath('austin')), false);
  assert.equal(sdk.files.has(lunchBlobPath('austin')), true);
});

test('the guide loader skips lunch posts that share articles/published/', async () => {
  const logs: string[] = [];
  const taxonomy = { scenarios: [], districts: [] };
  const got = await loadBlobArticles(taxonomy, { env: { BLOB_READ_WRITE_TOKEN: 't' }, makeStore: () => ({ load: async () => [{ ...city(), kind: LUNCH_KIND }] }), log: (m) => logs.push(m) });
  assert.deepEqual(got, []);
  assert.deepEqual(logs, [], 'no "invalid article" warning for lunch posts');
});

test('the build emits lunch pages from Blob and survives a Blob error', async () => {
  const out = await mkdtemp(join(tmpdir(), 'lunch-build-'));
  const base = await sampleBlob();
  await build({ outDir: out, blob: { ...base, loadLunch: async () => [city(), city({ slug: 'austin', city: 'Austin' })] } });
  const page = await readFile(join(out, 'guides/lunch-in-my-city-san-francisco/index.html'), 'utf8');
  assert.ok(page.includes('Lunch in my city | San Francisco'));
  assert.ok((await readFile(join(out, 'sitemap.xml'), 'utf8')).includes('/guides/lunch-in-my-city-austin/'));
  const austinCity = await readFile(join(out, 'city/austin/index.html'), 'utf8');
  assert.ok(austinCity.includes('/guides/lunch-in-my-city-austin/'), 'a city with only a lunch post gets a city page');
  assert.ok(!austinCity.includes('noindex'));
  assert.ok((await readFile(join(out, 'city/san-francisco/index.html'), 'utf8')).includes('/guides/lunch-in-my-city-san-francisco/'));
  assert.ok((await readFile(join(out, 'cities/index.html'), 'utf8')).includes('/city/austin/'));
  assert.ok(!(await readFile(join(out, 'index.html'), 'utf8')).includes('/lunch-in-my-city/'), 'no separate section');
  const out2 = await mkdtemp(join(tmpdir(), 'lunch-build-'));
  const logs: string[] = [];
  await build({ outDir: out2, blob: { ...base, log: (m) => logs.push(m), loadLunch: async () => { throw new Error('blob down'); } } });
  assert.ok(logs.some((m) => m.includes('blob down')));
  await assert.rejects(readFile(join(out2, 'guides/lunch-in-my-city-san-francisco/index.html'), 'utf8'));
});

test('lunch-only cities are added after the taxonomy cities', () => {
  const taxonomy = { scenarios: [], districts: [{ slug: 'mission', name: 'Mission', city: 'San Francisco', region: 'CA', country: 'United States', countryCode: 'US', blurb: '' }] };
  const lunch = [city(), city({ slug: 'washington-dc', city: 'Washington, D.C.' })];
  const cities = citiesWithLunch(taxonomy, lunch);
  assert.deepEqual(cities.map((c) => c.slug), ['san-francisco', 'washington-d-c']);
  assert.equal(cities[1].districts.length, 0);
  assert.deepEqual(lunchFor(lunch, cities[0]).map((l) => l.slug), ['san-francisco']);
});

test('pages embed each video and link the other cities', () => {
  const sf = city();
  const austin = city({ slug: 'austin', city: 'Austin' });
  const html = render(h(LunchCityPage, { city: sf, cities: [austin, sf] }));
  assert.ok(html.includes('<h1>Lunch in my city | San Francisco</h1>'));
  assert.equal(html.match(/<iframe/g)?.length, 3);
  assert.ok(html.includes('loading="lazy"'));
  assert.ok(html.includes('href="/guides/lunch-in-my-city-austin/"'));
  assert.ok(!html.includes('href="/guides/lunch-in-my-city-san-francisco/"'), 'does not link to itself');
  assert.ok(html.includes('href="/city/san-francisco/"'), 'breadcrumb goes to the city');
  const card = render(h(LunchCard, { city: austin }));
  assert.ok(card.includes('Lunch in my city | Austin') && card.includes('/guides/lunch-in-my-city-austin/'));
});

test('a city can have several articles, each titled by its angle', async () => {
  const general = city();
  const angled = city({ slug: 'san-francisco-dumplings', angle: 'Dumpling counters' });
  const other = city({ slug: 'austin-tacos', city: 'Austin', angle: 'Taco trucks' });
  assert.equal(lunchTitle(angled), 'Lunch in my city | San Francisco: Dumpling counters');
  assert.equal(lunchPath(angled), '/guides/lunch-in-my-city-san-francisco-dumplings/');
  assert.deepEqual(validateLunchCity(angled), []);
  assert.ok(validateLunchCity(city({ angle: 'x'.repeat(61) })).some((e) => e.includes('angle')));
  const taxonomy = { scenarios: [], districts: [] };
  assert.deepEqual(citiesWithLunch(taxonomy, [angled, general, other]).map((c) => c.slug), ['san-francisco', 'austin'], 'one hub per city');
  assert.deepEqual(lunchFor([angled, general], { slug: 'san-francisco' }).map((l) => l.slug), ['san-francisco', 'san-francisco-dumplings'], 'general article first');
  const html = render(h(LunchCityPage, { city: general, cities: [general, angled, other] }));
  assert.match(html, /More lunch in San Francisco/);
  assert.match(html, /href="\/guides\/lunch-in-my-city-san-francisco-dumplings\/"[^>]*>Dumpling counters</);
  assert.match(html, /href="\/guides\/lunch-in-my-city-austin-tacos\/"[^>]*>Austin</);

  const out = await mkdtemp(join(tmpdir(), 'lunch-angles-'));
  await build({ outDir: out, blob: { ...sampleBlob(), loadLunch: async () => [general, angled] } });
  const hub = await readFile(join(out, 'city/san-francisco/index.html'), 'utf8');
  assert.match(hub, /Lunch in my city \| San Francisco<\/h3>/);
  assert.match(hub, /Lunch in my city \| San Francisco: Dumpling counters<\/h3>/);
  await readFile(join(out, 'guides/lunch-in-my-city-san-francisco-dumplings/index.html'), 'utf8');
});
