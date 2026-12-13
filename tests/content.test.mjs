import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { validateArticle } from '../src/lib/validate.mjs';
import { articleLd } from '../src/lib/schema.mjs';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url)));
const site = JSON.parse(await readFile(new URL('../site.config.json', import.meta.url)));
const dir = new URL('../content/articles/', import.meta.url);
const articles = await Promise.all((await readdir(dir)).map(async (f) => JSON.parse(await readFile(new URL(f, dir)))));

for (const a of articles) {
  test(`${a.slug} passes validation`, () => assert.deepEqual(validateArticle(a, taxonomy), []));

  test(`${a.slug} JSON-LD has Article, ItemList, FAQPage, BreadcrumbList and no third-party ratings`, () => {
    const ctx = { district: taxonomy.districts.find((d) => d.slug === a.district), scenario: taxonomy.scenarios.find((s) => s.slug === a.scenario), path: `/guides/${a.slug}/` };
    const ld = articleLd(site, { ...a, heroImageUrl: 'https://x/y.jpg' }, ctx);
    const types = ld['@graph'].map((n) => n['@type']);
    for (const t of ['Article', 'ItemList', 'FAQPage', 'BreadcrumbList']) assert.ok(types.includes(t), t);
    const json = JSON.stringify(ld);
    assert.ok(!json.includes('aggregateRating') && !json.includes('"review"'));
  });
}

test('validator reports missing fields and unknown taxonomy', () => {
  assert.ok(validateArticle({}, taxonomy).length > 0);
  const bad = { ...articles[0], scenario: 'nope', slug: 'Bad Slug' };
  const errors = validateArticle(bad, taxonomy);
  assert.ok(errors.some((e) => e.includes('unknown scenario')));
  assert.ok(errors.some((e) => e.includes('kebab-case')));
});
