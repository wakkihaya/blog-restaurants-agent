import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Article, Taxonomy } from '../src/types/content.js';
import { build } from '../src/build.js';
import { citySlug, citiesFrom, searchIndex } from '../src/lib/places.js';
import { prepareArticles } from '../src/build/articles.js';
import { sampleBlob } from './fixtures/articles.js';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as Taxonomy;
const district = (slug: string, city: string) => ({ slug, city, country: 'X', name: slug, region: '', countryCode: 'X', blurb: '' });

test('city slugs strip accents and group districts in taxonomy order', () => {
  assert.equal(citySlug({ city: 'Montréal' }), 'montreal');
  const cities = citiesFrom({ scenarios: [], districts: [district('a', 'Tokyo'), district('c', 'Montréal'), district('b', 'Tokyo')] });
  assert.deepEqual(cities.map((c) => [c.slug, c.districts.map((d) => d.slug)]), [['tokyo', ['a', 'b']], ['montreal', ['c']]]);
});

test('San Francisco is the first city', () => {
  assert.equal(citiesFrom(taxonomy)[0].slug, 'san-francisco');
});

test('search index lists guides with place names, ratings and anchors', () => {
  const article = JSON.parse(JSON.stringify({ slug: 's', title: 'T', district: 'mile-end', scenario: 'rainy-day', updatedAt: '2026-12-01', heroImage: 'h',
    places: [{ id: 'p', name: 'Café X', category: 'Café', rating: 4.6, reviewCount: 10, address: '1 St' }] })) as Article;
  const idx = searchIndex({ name: 'CT', url: 'https://x.test' } as never, prepareArticles([article]), taxonomy);
  assert.equal(idx.guides[0].city, 'Montréal');
  assert.equal(idx.guides[0].places[0].anchor, '#p');
  assert.equal(idx.guides[0].url, 'https://x.test/guides/s/');
});

test('build emits home finder, guides finder, city pages, cities index and search-index.json', async () => {
  const out = join(tmpdir(), `ct-search-${process.pid}`);
  const result = await build({ outDir: out, blob: await sampleBlob() });
  assert.equal(result.fromBlob, 3);
  const read = (p: string) => readFile(join(out, p), 'utf8');

  const home = await read('index.html');
  assert.match(home, /^<!DOCTYPE html>/);
  assert.match(home, /<form class="finder finder--jump[^"]*" action="\/guides\/" method="get"/);
  assert.match(home, /class="city-card[^"]*" [^>]*href="\/city\/san-francisco\/"/);
  assert.match(home, /Coming soon/); // SF has no guides yet

  const guides = await read('guides/index.html');
  assert.match(guides, /data-finder/);
  assert.match(guides, /class="place-hit"[^>]*data-district="mile-end"/);
  assert.match(guides, /Café Parapluie/); // place names are crawlable before JS runs

  for (const city of ['san-francisco', 'montreal', 'vancouver', 'tokyo']) {
    assert.match(await read(`city/${city}/index.html`), /by neighbourhood/);
  }
  assert.match(await read('cities/index.html'), /Cities and neighbourhoods/);
  const guide = await read('guides/mile-end-rainy-day-cafes/index.html');
  assert.doesNotMatch(guide, /How did we choose|places scanned on Google Maps/);
  // No method or data-source copy, no "How we pick" page; a Contact link in the footer.
  assert.doesNotMatch(guide, /How we pick|\/about\/|Ratings and review excerpts|retrieved \d{4}|ranked from Google Maps|Methodology/);
  assert.match(guide, /<a class="footer-contact" href="mailto:contact@demind-inc\.com">Contact us<\/a>/);
  await assert.rejects(read('about/index.html'));
  assert.match(await read('assets/site.css'), /\.city-card/); // SCSS compiled
  const idx = JSON.parse(await read('search-index.json')) as { guides: unknown[] };
  assert.equal(idx.guides.length, 3);
  const map = await read('sitemap.xml');
  assert.match(map, /\/city\/montreal\//);
  assert.match(map, /\/cities\//);
  // A hub with no guides yet is built but kept out of the index and the sitemap.
  assert.match(await read('city/san-francisco/index.html'), /<meta name="robots" content="noindex, follow"/);
  assert.doesNotMatch(map, /\/city\/san-francisco\//);
  assert.match(await read('city/montreal/index.html'), /<meta name="robots" content="index, follow/);
  assert.match(await read('robots.txt'), /Disallow: \/api\//);
  await rm(out, { recursive: true, force: true });
});
