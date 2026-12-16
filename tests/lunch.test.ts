import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { LUNCH_DIR, embedUrl, loadLunchCities, lunchPath, lunchTitle, spotsIn, totalViews, validateLunchCity, type LunchCity } from '../src/lib/lunch.js';
import { LunchCityPage, LunchIndexPage } from '../src/pages/lunch.js';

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
  assert.equal(lunchPath(city()), '/lunch-in-my-city/san-francisco/');
});

test('validation rejects thin posts, repeated ids and urls that do not match the id', () => {
  const thin = city({ videos: [video('7714895631109606687')] });
  assert.ok(validateLunchCity(thin).some((e) => e.includes('at least 3 videos')));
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

test('loading skips bad files and sorts by city', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lunch-'));
  await mkdir(join(root, LUNCH_DIR), { recursive: true });
  await writeFile(join(root, LUNCH_DIR, 'sf.json'), JSON.stringify(city()));
  await writeFile(join(root, LUNCH_DIR, 'austin.json'), JSON.stringify(city({ slug: 'austin', city: 'Austin' })));
  await writeFile(join(root, LUNCH_DIR, 'broken.json'), '{nope');
  await writeFile(join(root, LUNCH_DIR, 'thin.json'), JSON.stringify(city({ slug: 'thin', videos: [] })));
  const logs: string[] = [];
  const cities = await loadLunchCities(root, (m) => logs.push(m));
  assert.deepEqual(cities.map((c) => c.slug), ['austin', 'san-francisco']);
  assert.equal(logs.length, 2);
  assert.deepEqual(await loadLunchCities(join(root, 'missing')), []);
});

test('pages embed each video and link the other cities', () => {
  const sf = city();
  const austin = city({ slug: 'austin', city: 'Austin' });
  const html = render(h(LunchCityPage, { city: sf, cities: [austin, sf] }));
  assert.ok(html.includes('<h1>Lunch in my city | San Francisco</h1>'));
  assert.equal(html.match(/<iframe/g)?.length, 3);
  assert.ok(html.includes('loading="lazy"'));
  assert.ok(html.includes('href="/lunch-in-my-city/austin/"'));
  assert.ok(!html.includes('href="/lunch-in-my-city/san-francisco/"'), 'does not link to itself');
  const index = render(h(LunchIndexPage, { cities: [austin, sf] }));
  assert.ok(index.includes('Lunch in my city | Austin'));
  assert.ok(index.includes('2 cities so far'));
});

test('every committed post is valid', async () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files = (await readdir(join(root, LUNCH_DIR)).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const data = JSON.parse(await readFile(join(root, LUNCH_DIR, f), 'utf8'));
    assert.deepEqual(validateLunchCity(data), [], f);
    assert.equal(`${data.slug}.json`, f, 'file name matches slug');
  }
});
