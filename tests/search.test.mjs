import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/build.mjs';
import { citySlug, citiesFrom, searchIndex } from '../src/lib/places.mjs';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url)));

test('city slugs strip accents and group districts', () => {
  assert.equal(citySlug({ city: 'Montréal' }), 'montreal');
  const cities = citiesFrom({ districts: [{ slug: 'a', city: 'Tokyo', country: 'Japan' }, { slug: 'b', city: 'Tokyo', country: 'Japan' }, { slug: 'c', city: 'Montréal', country: 'Canada' }] });
  assert.deepEqual(cities.map((c) => [c.slug, c.districts.length]), [['tokyo', 2], ['montreal', 1]]);
});

test('search index lists guides with place names, ratings and anchors', () => {
  const article = { slug: 's', title: 'T', district: 'mile-end', scenario: 'rainy-day', updatedAt: '2026-12-01', places: [{ id: 'p', name: 'Café X', category: 'Café', rating: 4.6, reviewCount: 10, address: '1 St' }] };
  const idx = searchIndex({ name: 'CT', url: 'https://x.test' }, [article], taxonomy);
  assert.equal(idx.guides[0].city, 'Montréal');
  assert.equal(idx.guides[0].places[0].anchor, '#p');
  assert.equal(idx.guides[0].url, 'https://x.test/guides/s/');
});

test('build emits a searchable guides page, city pages and search-index.json', async () => {
  const out = join(tmpdir(), `ct-search-${process.pid}`);
  await build({ outDir: out });
  const guides = await readFile(join(out, 'guides/index.html'), 'utf8');
  assert.match(guides, /data-finder/);
  assert.match(guides, /class="place-hit"[^>]*data-district="mile-end"/);
  assert.match(guides, /Café Parapluie/); // place names are crawlable even before JS runs
  for (const city of ['montreal', 'vancouver', 'tokyo']) {
    assert.match(await readFile(join(out, `city/${city}/index.html`), 'utf8'), /by neighbourhood/);
  }
  const idx = JSON.parse(await readFile(join(out, 'search-index.json'), 'utf8'));
  assert.equal(idx.guides.length, 3);
  assert.match(await readFile(join(out, 'sitemap.xml'), 'utf8'), /\/city\/montreal\//);
  await rm(out, { recursive: true, force: true });
});
