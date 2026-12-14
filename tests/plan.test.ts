import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addScouted, emptyPlan, markSkipped, openTopics, parsePlan, skippedKeys, withPlan, type PlannedDistrict } from '../pipeline/plan.js';
import { loadPlannedDistricts, withDistricts } from '../src/build/articles.js';
import type { Taxonomy } from '../src/types/content.js';
import type { TopicsFile } from '../pipeline/types.js';

const readJson = async <T>(rel: string): Promise<T> => JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as T;
const taxonomy = await readJson<Taxonomy>('../content/taxonomy.json');
const topics = await readJson<TopicsFile>('../pipeline/topics.json');

const bounds = { low: { latitude: 41.38, longitude: 2.15 }, high: { latitude: 41.39, longitude: 2.17 } };
const gracia: PlannedDistrict = {
  slug: 'gracia', name: 'Gràcia', city: 'Barcelona', region: '', country: 'Spain', countryCode: 'ES',
  blurb: 'Small squares lined with vermouth bars and bakeries.', bounds, addedAt: '2026-12-14',
};

test('parsePlan keeps well-formed entries and drops the rest', () => {
  assert.deepEqual(parsePlan(null), emptyPlan());
  assert.deepEqual(parsePlan('nope'), emptyPlan());
  const plan = parsePlan({
    districts: [gracia, { slug: 'broken' }, { ...gracia, bounds: { low: {} } }],
    queue: [{ district: 'gracia', scenario: 'late-night', workingTitle: 'Late night in Gràcia', addedAt: '2026-12-14' }, { district: 'x' }],
    skipped: [{ district: 'a', scenario: 'b', at: '2026-12-14', reason: 'r' }, 7],
    lastScoutedAt: '2026-12-14',
  });
  assert.deepEqual(plan.districts.map((d) => d.slug), ['gracia']);
  assert.equal(plan.queue.length, 1);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.lastScoutedAt, '2026-12-14');
});

test('withPlan adds planned districts, their bounds and topics after the repo queue', () => {
  const plan = { ...emptyPlan(), districts: [gracia], queue: [{ district: 'gracia', scenario: 'late-night', workingTitle: 'Late night in Gràcia', addedAt: '2026-12-14', why: 'x' }] };
  const ctx = withPlan({ topics, taxonomy }, plan);
  const added = ctx.taxonomy.districts.at(-1)!;
  assert.equal(added.slug, 'gracia');
  assert.ok(!('bounds' in added) && !('addedAt' in added), 'taxonomy districts carry no plan-only fields');
  assert.deepEqual(ctx.topics.districtBounds.gracia, bounds);
  assert.deepEqual(ctx.topics.queue.at(-1), { district: 'gracia', scenario: 'late-night', workingTitle: 'Late night in Gràcia' });
  assert.equal(ctx.topics.queue.length, topics.queue.length + 1);
  assert.equal(taxonomy.districts.some((d) => d.slug === 'gracia'), false, 'input is not mutated');
});

test('withPlan never replaces a repo district', () => {
  const clash = { ...gracia, slug: 'mile-end', city: 'Elsewhere' };
  const ctx = withPlan({ topics, taxonomy }, { ...emptyPlan(), districts: [clash] });
  assert.equal(ctx.taxonomy.districts.filter((d) => d.slug === 'mile-end').length, 1);
  assert.equal(ctx.taxonomy.districts.find((d) => d.slug === 'mile-end')!.city, 'Montréal');
});

test('skipped and scouted topics are tracked without duplicates', () => {
  const topic = { district: 'gracia', scenario: 'late-night', workingTitle: 'Late night in Gràcia', addedAt: '2026-12-14' };
  let plan = addScouted(emptyPlan(), { districts: [gracia], topics: [topic] }, '2026-12-14');
  plan = addScouted(plan, { districts: [gracia], topics: [topic] }, '2026-12-15');
  assert.equal(plan.districts.length, 1);
  assert.equal(plan.queue.length, 1);
  assert.equal(plan.lastScoutedAt, '2026-12-15');
  plan = markSkipped(plan, topic, 'too few places', '2026-12-15');
  assert.ok(skippedKeys(plan).has('gracia:late-night'));
  assert.deepEqual(openTopics([topic], skippedKeys(plan)), []);
});

test('the build adds a planned neighbourhood only once it has a guide', async () => {
  const planned = await loadPlannedDistricts({ env: { BLOB_READ_WRITE_TOKEN: 't' }, makePlanDoc: () => ({ read: async () => ({ districts: [gracia] }) }) });
  assert.deepEqual(planned.map((d) => d.slug), ['gracia']);
  assert.equal(withDistricts(taxonomy, planned, []).districts.length, taxonomy.districts.length);
  assert.equal(withDistricts(taxonomy, planned, [{ district: 'gracia' }]).districts.at(-1)!.slug, 'gracia');
  assert.equal(withDistricts(taxonomy, planned).districts.length, taxonomy.districts.length + 1);
});

test('a plan read failure does not fail the build', async () => {
  const warnings: string[] = [];
  const planned = await loadPlannedDistricts({ env: { BLOB_READ_WRITE_TOKEN: 't' }, makePlanDoc: () => ({ read: async () => { throw new Error('boom'); } }), log: (m) => warnings.push(m) });
  assert.deepEqual(planned, []);
  assert.match(warnings[0], /boom/);
  assert.deepEqual(await loadPlannedDistricts({ env: {} }), []);
});
