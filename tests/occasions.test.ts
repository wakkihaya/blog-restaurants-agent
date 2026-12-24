// Dated occasions (Christmas, New Year's Eve, Valentine's Day...): calendar -> scout -> plan -> writer -> page title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { findOccasion, OCCASIONS, openOccasions, upcomingOccasions } from '../pipeline/occasions.js';
import { scout, scoutPrompt } from '../pipeline/scout.js';
import { addScouted, emptyPlan, markSkipped, parsePlan, skippedKeys, withoutPast, withPlan, type PlannedTopic } from '../pipeline/plan.js';
import { articleSlug, buildPrompt } from '../pipeline/draft.js';
import { byPromise, fixtureClients, generateDraft, loadContext } from '../pipeline/run.js';
import { guideTitle } from '../src/lib/seo.js';
import type { Candidate } from '../pipeline/types.js';
import { topicKey, type Taxonomy } from '../src/types/content.js';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { DistrictPage } from '../src/pages/hubs.js';
import type { SearchLlm } from '../pipeline/llm.js';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as Taxonomy;
const slugs = (today: string) => upcomingOccasions(today).map((o) => `${o.slug} ${o.date}`);

test('occasions are offered 10 to 60 days ahead, soonest first, across the year end', () => {
  assert.deepEqual(slugs('2026-12-24'), ['lunar-new-year 2027-02-06', 'valentines-day 2027-02-14']);
  assert.deepEqual(slugs('2026-11-10'), ['thanksgiving 2026-11-26', 'christmas 2026-12-25', 'new-years-eve 2026-12-31']);
  assert.ok(slugs('2026-12-15').includes('christmas 2026-12-25'), 'exactly 10 days ahead');
  assert.ok(!slugs('2026-12-16').some((s) => s.startsWith('christmas')), 'too late to be indexed');
  assert.deepEqual(slugs('2026-05-01'), []);
});

test('every occasion uses real situations', () => {
  const known = new Set(taxonomy.scenarios.map((s) => s.slug));
  for (const o of OCCASIONS) assert.ok(o.scenarios.length && o.scenarios.every((s) => known.has(s)), o.slug);
  assert.equal(findOccasion('christmas')?.name, 'Christmas');
  assert.equal(findOccasion('nope'), undefined);
});

const valentine: PlannedTopic = { district: 'mile-end', scenario: 'first-date', workingTitle: "Valentine's Day in Mile End", addedAt: '2026-12-24', occasion: 'valentines-day', occasionDate: '2027-02-14' };

test('an occasion stops being offered once it has enough guides this year', () => {
  const queue = Array.from({ length: 12 }, (_, i) => ({ ...valentine, district: `d${i}` }));
  assert.deepEqual(openOccasions('2026-12-24', queue).map((o) => o.slug), ['lunar-new-year']);
  const lastYear = queue.map((t) => ({ ...t, occasionDate: '2026-02-14' }));
  assert.equal(openOccasions('2026-12-24', lastYear).length, 2);
});

test('the prompt lists upcoming occasions, and nothing when there are none', () => {
  const base = { taxonomy, doneKeys: new Set(['mile-end:first-date:valentines-day']), today: '2026-12-24', count: 6 };
  const prompt = scoutPrompt({ ...base, occasions: upcomingOccasions('2026-12-24') });
  assert.match(prompt, /- valentines-day: Valentine's Day, 2027-02-14/);
  assert.match(prompt, /Mile End \(done: first-date for valentines-day\)/);
  assert.doesNotMatch(scoutPrompt(base), /UPCOMING OCCASIONS/);
});

const proposal = (over: Record<string, unknown>) => ({
  city: 'Montréal', country: 'Canada', countryCode: 'CA', region: 'QC', neighbourhood: 'Mile End', blurb: 'Bagels.',
  scenario: 'first-date', workingTitle: "Valentine's Day dates in Mile End", why: 'x', occasion: 'valentines-day', ...over,
});
const llm = (topics: unknown[]): SearchLlm => ({ provider: 'gemini', ask: async () => ({ text: JSON.stringify({ topics }), sources: [], queries: ['q'], model: 'm' }) });

test('scout keeps valid occasion topics beside the year-round guide and rejects bad ones', async () => {
  const run = (topics: unknown[]) => scout({
    llm: llm(topics), places: { findArea: async () => null }, taxonomy, doneKeys: new Set(['mile-end:first-date']), count: 6, today: '2026-12-24',
    occasions: upcomingOccasions('2026-12-24'),
  });
  const ok = await run([proposal({ keyword: 'date night montreal' })]);
  assert.deepEqual(ok.topics.map((t) => [topicKey(t), t.occasionDate, t.keyword]), [['mile-end:first-date:valentines-day', '2027-02-14', undefined]]);
  const bad = await run([
    proposal({ occasion: 'christmas' }), proposal({ scenario: 'laptop-friendly' }),
    proposal({ city: 'Tokyo', country: 'Japan', countryCode: 'JP', neighbourhood: 'Shimokitazawa', occasion: 'lunar-new-year', scenario: 'late-night' }),
  ]);
  assert.equal(bad.topics.length, 0);
  assert.ok(bad.rejected.every((r) => /occasion/.test(r.reason)), JSON.stringify(bad.rejected));
});

test('scout takes at most two occasion topics a run', async () => {
  const topics = ['Mile End', 'Mission District', 'Hayes Valley'].map((neighbourhood, i) =>
    proposal({ neighbourhood, ...(i ? { city: 'San Francisco', country: 'United States', countryCode: 'US' } : {}) }));
  const r = await scout({ llm: llm(topics), places: { findArea: async () => null }, taxonomy, doneKeys: new Set(), count: 6, today: '2026-12-24', occasions: upcomingOccasions('2026-12-24') });
  assert.equal(r.topics.length, 2);
  assert.match(r.rejected[0].reason, /enough occasion topics/);
});

test('the plan carries the occasion and leaves out topics whose date has passed', async () => {
  const context = await loadContext();
  const plan = addScouted(parsePlan({ ...emptyPlan(), queue: [valentine] }), { districts: [], topics: [{ ...valentine, occasion: undefined, occasionDate: undefined }] }, '2026-12-24');
  assert.equal(plan.queue.length, 2, 'the year-round pair is a different topic');
  const occasionsOn = (today: string) => withPlan(context, withoutPast(plan, today)).topics.queue.filter((t) => t.occasion);
  assert.deepEqual(occasionsOn('2027-02-14').map((t) => t.occasion), ['valentines-day']);
  assert.equal(occasionsOn('2027-02-15').length, 0);
  const skipped = parsePlan(markSkipped(plan, valentine, 'r', '2026-12-25'));
  assert.deepEqual([...skippedKeys(skipped)], ['mile-end:first-date:valentines-day']);
  assert.equal(skippedKeys(withoutPast(skipped, '2027-02-15')).size, 0, 'a skipped occasion can be tried again next year');
  assert.equal(parsePlan({ ...emptyPlan(), queue: [{ ...valentine, occasionDate: undefined }] }).queue.length, 0, 'an occasion needs its date');
});

test('the writer names the occasion and must not promise holiday hours', () => {
  const input = { district: { name: 'Mile End', city: 'Montréal' }, scenario: { label: 'First date' }, places: [] };
  const prompt = buildPrompt({ ...input, occasion: 'valentines-day' });
  assert.match(prompt, /OCCASION: .*Valentine's Day/);
  assert.match(prompt, /never say or imply a place is open/i);
  assert.doesNotMatch(buildPrompt(input), /OCCASION/);
});

test('occasion guides get their own URL and no year in the title', () => {
  assert.equal(articleSlug(valentine, { name: 'Mile End', slug: 'mile-end-london' }), 'valentines-day-first-date-mile-end-london');
  assert.equal(guideTitle("Valentine's Day in Mile End", '2026-12-24', 'valentines-day'), "Valentine's Day in Mile End");
});

test('a generated guide keeps its occasion and searches Maps for it', async () => {
  const fixtures = await fixtureClients();
  const queries: string[] = [];
  const mcp = { callTool: async (name: string, args: Record<string, unknown>) => { queries.push(String(args.text_query)); return fixtures.mcp!.callTool(name, args); } };
  const topic = { ...valentine, scenario: 'laptop-friendly' };
  const result = await generateDraft({ clients: { ...fixtures, mcp, llm: null }, topic, context: await loadContext(), today: '2026-12-24', log: () => {} });
  assert.equal(result?.article.occasion, 'valentines-day');
  assert.equal(topicKey(result!.article), 'mile-end:laptop-friendly:valentines-day');
  assert.match(queries[0], /Mile End, Montréal.*Valentine's/);
  const textQueries: string[] = [];
  const places = { ...fixtures.places, searchText: async (o: Parameters<typeof fixtures.places.searchText>[0]) => { textQueries.push(o.query); return fixtures.places.searchText(o); } };
  await generateDraft({ clients: { places, mcp: null, llm: null }, topic, context: await loadContext(), today: '2026-12-24', log: () => {} });
  assert.match(textQueries[0], /Mile End, Montréal.*Valentine's/, 'also without the Maps agent tools');
});

test('places found by the occasion search are checked first', () => {
  const c = (id: string, foundBy: string[]) : [string, Candidate] => [id, { id, foundBy, notes: [], mapsLinks: {}, source: 'maps-agent-tools' }];
  const found = new Map([c('usual', ['a', 'b']), c('festive', ['lead'])]);
  assert.deepEqual(byPromise(found, 'lead').map((x) => x.id), ['festive', 'usual']);
  assert.deepEqual(byPromise(found).map((x) => x.id), ['usual', 'festive']);
});

test('a neighbourhood page tells an occasion guide from the year-round one', async () => {
  const guide = JSON.parse(await readFile(new URL('./fixtures/articles/mile-end-rainy-day-cafes.json', import.meta.url), 'utf8'));
  const seasonal = { ...guide, slug: 'christmas-rainy-day-mile-end', title: 'Christmas Cafes in Mile End', occasion: 'christmas' };
  const district = taxonomy.districts.find((d) => d.slug === 'mile-end')!;
  const html = render(h(DistrictPage, { district, articles: [guide, seasonal], allArticles: [guide, seasonal], taxonomy, crumbs: [] }));
  assert.match(html, /<h2 id="christmas-rainy-day-mile-end-h">Christmas Cafes in Mile End<\/h2>/);
});
