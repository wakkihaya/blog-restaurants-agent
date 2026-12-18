// A topic aimed at a real Google search keeps that search all the way to the article:
// plan queue -> topic -> prompt (title rules) -> slug and keywords.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { emptyPlan, parsePlan, withPlan } from '../pipeline/plan.js';
import { articleSlug, buildPrompt, searchRules } from '../pipeline/draft.js';
import type { Taxonomy } from '../src/types/content.js';
import type { TopicsFile } from '../pipeline/types.js';

const readJson = async <T>(rel: string): Promise<T> => JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as T;
const taxonomy = await readJson<Taxonomy>('../content/taxonomy.json');
const topics = await readJson<TopicsFile>('../pipeline/topics.json');

const village = { name: 'Greenwich Village', city: 'New York' };
const firstDate = { label: 'First Date Spots' };

test('withPlan carries a queued topic\'s keyword into the pipeline queue', () => {
  const plan = parsePlan({
    ...emptyPlan(),
    queue: [
      { district: 'greenwich-village', scenario: 'first-date', workingTitle: 'Romantic restaurants NYC', addedAt: '2026-12-18', keyword: 'nyc restaurants romantic' },
      { district: 'mile-end', scenario: 'rainy-day', workingTitle: 'Rainy day cafés in Mile End', addedAt: '2026-12-18' },
    ],
  });
  const queue = withPlan({ topics, taxonomy }, plan).topics.queue.slice(-2);
  assert.equal(queue[0].keyword, 'nyc restaurants romantic');
  assert.equal('keyword' in queue[1], false);
});

test('parsePlan drops a topic whose keyword is not a string', () => {
  const plan = parsePlan({ ...emptyPlan(), queue: [{ district: 'a', scenario: 'b', workingTitle: 'c', addedAt: '2026-12-18', keyword: 42 }] });
  assert.equal(plan.queue.length, 0);
});

test('articleSlug uses the search, adding the neighbourhood when the search is city-wide', () => {
  assert.equal(articleSlug({ workingTitle: 'x', keyword: 'nyc restaurants romantic' }, village), 'nyc-restaurants-romantic-greenwich-village');
  assert.equal(articleSlug({ workingTitle: 'x', keyword: 'dog friendly brunch kitsilano' }, { name: 'Kitsilano' }), 'dog-friendly-brunch-kitsilano');
  assert.equal(articleSlug({ workingTitle: 'Rainy day cafés in Mile End' }, { name: 'Mile End' }), 'rainy-day-cafes-in-mile-end');
});

test('articleSlug caps long searches at ten words', () => {
  const slug = articleSlug({ workingTitle: 'x', keyword: 'one two three four five six seven eight nine ten eleven' }, { name: 'Soho' });
  assert.equal(slug.split('-').length, 10);
});

test('searchRules asks for the count and, with a target search, its wording in title, description and first FAQ', () => {
  const plain = searchRules(village, firstDate, 8);
  assert.match(plain, /number of places \(8\)/);
  assert.doesNotMatch(plain, /TARGET SEARCH/);
  const aimed = searchRules(village, firstDate, 8, 'nyc restaurants romantic');
  assert.match(aimed, /people type "nyc restaurants romantic"/);
  assert.match(aimed, /first FAQ question/);
});

test('buildPrompt includes the target search only when the topic has one', () => {
  const places = [{ id: 'a', googlePlaceId: 'p1', name: 'A', reviews: [] }];
  assert.match(buildPrompt({ district: village, scenario: firstDate, places, keyword: 'nyc restaurants romantic' }), /TARGET SEARCH/);
  assert.doesNotMatch(buildPrompt({ district: village, scenario: firstDate, places }), /TARGET SEARCH/);
});

test('articleSlug always keeps the neighbourhood, so long city-wide searches cannot collide', () => {
  const kw = 'best romantic restaurants for date night in new york city';
  const a = articleSlug({ workingTitle: 'x', keyword: kw }, { name: 'West Village' });
  const b = articleSlug({ workingTitle: 'x', keyword: kw }, { name: 'Soho' });
  assert.notEqual(a, b);
  assert.ok(a.endsWith('-west-village') && a.split('-').length === 10);
  assert.equal(articleSlug({ workingTitle: 'x', keyword: 'late night food barcelona' }, { name: 'Bar' }), 'late-night-food-barcelona-bar', 'whole words only');
});
