import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import type { Article, SiteConfig, Taxonomy } from '../src/types/content.js';
import { validateArticle } from '../src/lib/validate.js';
import { articleLd } from '../src/lib/schema.js';
import { loadBlobArticles, mergeArticles, relatedFor } from '../src/build/articles.js';

const readJson = async <T>(rel: string): Promise<T> => JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as T;
const taxonomy = await readJson<Taxonomy>('../content/taxonomy.json');
const site = await readJson<SiteConfig>('../site.config.json');
const dir = new URL('../content/articles/', import.meta.url);
const articles: Article[] = await Promise.all((await readdir(dir)).map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8')) as Article));

for (const a of articles) {
  test(`${a.slug} passes validation`, () => assert.deepEqual(validateArticle(a, taxonomy), []));

  test(`${a.slug} JSON-LD has Article, ItemList, FAQPage, BreadcrumbList and no third-party ratings`, () => {
    const district = taxonomy.districts.find((d) => d.slug === a.district)!;
    const scenario = taxonomy.scenarios.find((s) => s.slug === a.scenario)!;
    const ld = articleLd(site, { ...a, heroImageUrl: 'https://x/y.jpg' }, { district, scenario, path: `/guides/${a.slug}/` });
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
  const merged = mergeArticles([good], [{ ...good, title: 'Blob wins' }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, 'Blob wins');
  assert.ok(merged[0].heroImageUrl);
});

test('related guides prefer the same neighbourhood, then the same situation', () => {
  const built = mergeArticles(articles, []);
  const [first] = built;
  const twin = { ...first, slug: 'twin', scenario: 'late-night' };
  const related = relatedFor(first, [...built, twin]);
  assert.equal(related[0].slug, 'twin');
  assert.ok(!related.some((a) => a.slug === first.slug));
});
