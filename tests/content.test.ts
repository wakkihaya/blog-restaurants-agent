import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Article, SiteConfig, Taxonomy } from '../src/types/content.js';
import { validateArticle } from '../src/lib/validate.js';
import { articleLd } from '../src/lib/schema.js';
import { loadBlobArticles, prepareArticles, relatedFor } from '../src/build/articles.js';
import { sampleArticles } from './fixtures/articles.js';

const readJson = async <T>(rel: string): Promise<T> => JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as T;
const taxonomy = await readJson<Taxonomy>('../content/taxonomy.json');
const site = await readJson<SiteConfig>('../site.config.json');
const articles: Article[] = await sampleArticles();

for (const a of articles) {
  test(`${a.slug} passes validation`, () => assert.deepEqual(validateArticle(a, taxonomy), []));

  test(`${a.slug} JSON-LD has Article, ItemList, FAQPage, BreadcrumbList and no third-party ratings`, () => {
    const district = taxonomy.districts.find((d) => d.slug === a.district)!;
    const scenario = taxonomy.scenarios.find((s) => s.slug === a.scenario)!;
    const ld = articleLd(site, { ...a, heroImageUrl: 'https://x/y.jpg', heroSrc: 'https://x/y.jpg' }, { district, scenario, path: `/guides/${a.slug}/` });
    const types = (ld['@graph'] as { '@type': string }[]).map((n) => n['@type']);
    for (const t of ['Article', 'ItemList', 'FAQPage', 'BreadcrumbList']) assert.ok(types.includes(t), t);
    const json = JSON.stringify(ld);
    assert.ok(!json.includes('aggregateRating') && !json.includes('"review"'));
  });
}

test('validator reports missing fields and unknown taxonomy', () => {
  assert.ok(validateArticle({}, taxonomy).length > 0);
  assert.ok(validateArticle(null, taxonomy).length > 0);
  const errors = validateArticle({ ...articles[0], scenario: 'nope', slug: 'Bad Slug' }, taxonomy);
  assert.ok(errors.some((e) => e.includes('unknown scenario')));
  assert.ok(errors.some((e) => e.includes('kebab-case')));
});

test('build merges Blob-published articles and skips invalid ones', async () => {
  const good = articles.find((a) => a.slug === 'mile-end-rainy-day-cafes')!;
  const warnings: string[] = [];
  const store = { load: async () => [{ ...good, slug: 'from-blob' }, { slug: 'broken' }] };
  const remote = await loadBlobArticles(taxonomy, { env: { BLOB_READ_WRITE_TOKEN: 't' }, makeStore: () => store, log: (m) => warnings.push(m) });
  assert.deepEqual(remote.map((a) => a.slug), ['from-blob']);
  assert.equal(warnings.length, 1);
  assert.deepEqual(await loadBlobArticles(taxonomy, { env: {} }), []);
  const merged = prepareArticles([good, { ...good, title: 'Later copy wins' }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, 'Later copy wins');
  assert.ok(merged[0].heroImageUrl);
});

test('related guides come only from the same city, same neighbourhood first', () => {
  const [mileEnd] = prepareArticles(articles.filter((a) => a.district === 'mile-end'));
  const g = (slug: string, district: string, scenario = 'late-night') => ({ ...mileEnd, slug, district, scenario });
  const all = [
    mileEnd,
    g('other-city', 'kitsilano'),                 // Vancouver: never shown on a Montréal guide
    g('same-city-other-hood', 'plateau', 'rainy-day'),
    g('same-hood', 'mile-end'),
  ];
  const montreal = { ...taxonomy, districts: [...taxonomy.districts, { ...taxonomy.districts.find((d) => d.slug === 'mile-end')!, slug: 'plateau', name: 'Plateau' }] };
  assert.deepEqual(relatedFor(mileEnd, all, montreal).map((a) => a.slug), ['same-hood', 'same-city-other-hood']);
  // A city with a single guide shows no related section at all.
  assert.deepEqual(relatedFor(mileEnd, [mileEnd, g('other-city', 'kitsilano')], taxonomy), []);
});

test('with a photo signer, guides use real place photos; without one, placeholders', async () => {
  const { photoSigner } = await import('../pipeline/photo.js');
  const [base] = articles;
  const withRefs: Article = {
    ...base,
    places: base.places.map((p, i) => i === 0 ? p : { ...p, googlePlaceId: `ChIJplace${i}abcdef`, photoName: `places/ChIJplace${i}abcdef/photos/PHOTO${i}abcdefghij`, photoAuthor: { name: `Ana ${i}`, uri: 'https://maps.google.com/contrib/1' } }),
  };
  const [built] = prepareArticles([withRefs], photoSigner('s'));
  assert.equal(built.places[0].photoSrc, undefined, 'no place id: placeholder');
  assert.match(built.places[1].photoSrc!, /^\/api\/photo\?p=ChIJplace1abcdef&.*w=800/);
  assert.match(built.heroSrc, /p=ChIJplace1abcdef.*w=800/, 'hero is the first place with a photo');
  assert.match(built.heroImageUrl, /w=1200/);
  assert.deepEqual(built.heroCredit, { name: 'Ana 1', uri: 'https://maps.google.com/contrib/1' });
  const ld = articleLd(site, built, { district: taxonomy.districts.find((d) => d.slug === built.district)!, scenario: taxonomy.scenarios.find((s) => s.slug === built.scenario)!, path: '/x/' });
  assert.ok(JSON.stringify(ld).includes(`${site.url}/api/photo?`), 'structured data image is absolute');
  const [plain] = prepareArticles([withRefs], null);
  assert.match(plain.heroSrc, /picsum/);
  assert.equal(plain.places[1].photoSrc, undefined);
});
