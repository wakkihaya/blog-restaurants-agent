import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DFS_ENDPOINT, PLACE_REGEXES, placeRegexes, emptyBank, loadKeywordBank, maxCost, mergeBank, mineKeywords, openKeywords, parseBank, parseRanked, rankedRequest, scenarioOf,
  type KeywordRow,
} from '../pipeline/keywords.js';
import { parseArgs } from '../pipeline/mine-keywords.js';
import { scout, scoutPrompt } from '../pipeline/scout.js';
import type { Taxonomy } from '../src/types/content.js';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as Taxonomy;
const meta = { source: 'theinfatuation.com', location: 'us', fetchedAt: '2026-12-14' };
const item = (keyword: string, volume: number, rank = 5) => ({
  keyword_data: { keyword, keyword_info: { search_volume: volume }, keyword_properties: { keyword_difficulty: 20 } },
  ranked_serp_element: { serp_item: { rank_group: rank, url: 'https://www.theinfatuation.com/new-york/guides/late-night' } },
});
const ok = (items: unknown[], cost = 0.0168) => ({ tasks: [{ status_code: 20000, cost, result: [{ items }] }] });
const row = (keyword: string, volume: number, scenario = 'late-night'): KeywordRow =>
  ({ keyword, scenario, volume, difficulty: 20, position: 5, url: '', ...meta });

test('situations are recognised from search wording', () => {
  assert.equal(scenarioOf('late night food nyc'), 'late-night');
  assert.equal(scenarioOf('Dog Friendly Restaurants Austin'), 'with-dogs');
  assert.equal(scenarioOf('cafes to work from in london'), 'laptop-friendly');
  assert.equal(scenarioOf('romantic restaurants chicago'), 'first-date');
  assert.equal(scenarioOf('best pizza nyc'), null);
  assert.equal(scenarioOf('bread alone bakery'), null, 'brand names are not situations');
});

test('a usable search names a city and is not a near-me search', async () => {
  const { namesCity } = await import('../pipeline/keywords.js');
  assert.equal(namesCity('late night food nyc'), true);
  assert.equal(namesCity('romantic restaurants in chicago'), true);
  assert.equal(namesCity('restaurants open late'), false);
  assert.equal(namesCity('late night food near me nyc'), false);
  assert.equal(namesCity('lasagna late night'), false, 'whole words only');
  const filters = (rankedRequest('a.com', 'us', 10).filters as unknown[]).filter(Array.isArray) as unknown[][];
  assert.deepEqual(filters.slice(4).map((f) => f[1]), ['regex', 'not_regex'], 'city and near-me checks run on DataForSEO');
});

test('the request filters on DataForSEO\'s side and caps rows', () => {
  const req = rankedRequest('theinfatuation.com', 'us', 9999);
  assert.equal(req.limit, 500);
  assert.equal(req.location_code, 2840);
  const filters = (req.filters as unknown[]).filter(Array.isArray);
  assert.deepEqual(filters.slice(0, 3), [
    ['keyword_data.keyword_info.search_volume', '>=', 30],
    ['keyword_data.keyword_properties.keyword_difficulty', '<=', 35],
    ['ranked_serp_element.serp_item.rank_group', '<=', 30],
  ]);
  assert.equal((filters[3] as unknown[])[1], 'regex', 'situation words are matched before rows are billed');
  assert.throws(() => rankedRequest('not a domain', 'us', 10), /domain/);
  assert.throws(() => rankedRequest('a.com', 'mars', 10), /location/);
  assert.equal(maxCost(2, 150, 1).toFixed(3), '0.060');
  assert.equal(maxCost(2, 150).toFixed(3), (0.06 * PLACE_REGEXES.length).toFixed(3), 'one request per place pattern');
});

test('responses are parsed defensively; off-topic rows dropped', () => {
  const parsed = parseRanked(ok([item('Late Night Food NYC!', 2400), item('best pizza nyc', 9000), item('late night food', 40500), { junk: true }, item('open late diner', Number.NaN)]), meta);
  assert.deepEqual(parsed.rows.map((r) => [r.keyword, r.scenario, r.volume]), [['late night food nyc', 'late-night', 2400]]);
  assert.equal(parsed.cost, 0.0168);
  assert.match(parseRanked({ tasks: [{ status_code: 40200, status_message: 'Payment Required.', cost: 0 }] }, meta).error!, /40200 Payment Required/);
  assert.equal(parseRanked(null, meta).rows.length, 0);
});

test('mining sends the key, stops on HTTP errors and totals the cost', async () => {
  const seen: RequestInit[] = [];
  const res = await mineKeywords({
    auth: 'abc', targets: ['theinfatuation.com', 'eater.com'], location: 'us', limit: 100, now: () => new Date('2026-12-14T00:00:00Z'),
    fetchImpl: async (url, init) => { assert.equal(url, DFS_ENDPOINT); seen.push(init!); return Response.json(ok([item('late night eats sf', 300)], 0.01)); },
  });
  assert.equal((seen[0].headers as Record<string, string>).Authorization, 'Basic abc');
  const n = PLACE_REGEXES.length;
  assert.equal(seen.length, 2 * n, 'one request per target and place pattern');
  assert.equal(JSON.parse(String(seen[n].body))[0].target, 'eater.com');
  assert.deepEqual(new Set(seen.slice(0, n).map((i) => JSON.parse(String(i.body))[0].filters[8][2])).size, n, 'each request uses a different place pattern');
  assert.equal(res.rows.length, 2 * n);
  assert.equal(res.cost.toFixed(4), (0.01 * 2 * n).toFixed(4));
  await assert.rejects(mineKeywords({ auth: 'x', targets: ['a.com'], location: 'us', limit: 1, fetchImpl: async () => new Response('nope', { status: 401 }) }), /401/);
});

test('the bank merges by keyword, sorts by volume and hands out unclaimed searches', async () => {
  const bank = mergeBank(mergeBank(emptyBank(), [row('a late night', 200), row('b late night', 900)]), [row('a late night', 500)]);
  assert.deepEqual(bank.keywords.map((r) => [r.keyword, r.volume]), [['b late night', 900], ['a late night', 500]]);
  assert.deepEqual(openKeywords(bank, new Set(['b late night']), 5).map((r) => r.keyword), ['a late night']);
  assert.deepEqual(parseBank({ keywords: [row('late night food nyc', 1), row('x', 1), { keyword: 1 }] }).keywords.length, 1, 'rows must still name a place');
  assert.deepEqual((await loadKeywordBank(new URL('file:///nonexistent/keywords.json'))).keywords, []);
  assert.ok(Array.isArray((await loadKeywordBank()).keywords), 'the committed bank parses');
});

test('CLI args: dry run by default, small caps on targets and rows', () => {
  assert.deepEqual(parseArgs(['theinfatuation.com', '--limit', '50', '--location', 'UK']), { targets: ['theinfatuation.com'], location: 'uk', limit: 50, go: false });
  assert.equal(parseArgs(['a.com', '--go']).go, true);
  assert.throws(() => parseArgs([]), /domain/);
  assert.throws(() => parseArgs(['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com']), /at most 5/);
  assert.throws(() => parseArgs(['a.com', '--limit', '0']), /limit/);
});

test('the planner is shown open searches and records the one a topic answers', async () => {
  const keywords = [row('late night food lisbon', 1300), row('dog friendly cafes lisbon', 400, 'with-dogs')];
  const prompt = scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 3, keywords });
  assert.match(prompt, /SEARCHES PEOPLE ALREADY MAKE/);
  assert.match(prompt, /"late night food lisbon" \(1,300\/month, US\) -> late-night/);
  assert.doesNotMatch(scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 3 }), /SEARCHES PEOPLE/);

  const topic = (neighbourhood: string, scenario: string, keyword: string) => ({
    city: 'Lisbon', country: 'Portugal', countryCode: 'PT', region: '', neighbourhood, blurb: 'Steep lanes of tascas.', scenario, workingTitle: `${scenario} in ${neighbourhood}`, why: 'x', keyword,
  });
  const result = await scout({
    taxonomy, doneKeys: new Set(), count: 3, today: '2026-12-14', keywords,
    llm: { provider: 'gemini', ask: async () => ({ text: JSON.stringify({ topics: [topic('Bairro Alto', 'late-night', 'Late Night Food Lisbon'), topic('Alfama', 'with-dogs', 'invented search')] }), sources: [], queries: ['q'], model: 'm' }) },
    places: { findArea: async (q: string) => ({ id: q, name: q, address: q, types: ['neighborhood'], viewport: { low: { latitude: 38.71, longitude: -9.15 }, high: { latitude: 38.72, longitude: -9.14 } } }) },
  });
  assert.equal(result.topics[0].keyword, 'late night food lisbon', 'matched case-insensitively');
  assert.equal(result.topics[1].keyword, undefined, 'searches we did not offer are dropped');
});

test('open searches: one per city and situation; claiming one closes its group', () => {
  const bank = mergeBank(emptyBank(), [
    row('late night eats atlanta', 4400), row('late night food in atlanta', 4400), row('late night diner nyc', 2900),
    row('late night food manhattan', 1000), row('dog friendly restaurants atlanta', 2900, 'with-dogs'),
  ]);
  assert.deepEqual(openKeywords(bank, new Set(), 10).map((r) => r.keyword), ['late night eats atlanta', 'dog friendly restaurants atlanta', 'late night diner nyc']);
  assert.deepEqual(openKeywords(bank, new Set(['late night food in atlanta', 'late night diner nyc']), 10).map((r) => r.keyword), ['dog friendly restaurants atlanta'], 'nyc and manhattan are one city');
});

test('neighbourhood searches count as places and fold into their city', async () => {
  const { namesCity, cityOf, areaOf } = await import('../pipeline/keywords.js');
  assert.equal(namesCity('dog friendly brunch kitsilano'), true);
  assert.equal(areaOf('late night food west village'), 'west village');
  assert.equal(cityOf('late night food west village'), 'new york');
  assert.equal(areaOf('late night food nyc'), null);
  assert.equal(namesCity('diego chicago restaurant dinner late night weekend brunch'), false, 'glued-together searches are dropped');
  assert.equal(scenarioOf('cozy cafes shimokitazawa'), 'rainy-day');
});

test('open searches: neighbourhood first, unknown difficulty last, each area its own group', async () => {
  const { difficultyKnown } = await import('../pipeline/keywords.js');
  assert.equal(difficultyKnown({ difficulty: 0, volume: 4400 }), false, 'a 0 at high volume means no data');
  assert.equal(difficultyKnown({ difficulty: 0, volume: 90 }), true);
  const bank = mergeBank(emptyBank(), [
    { ...row('late night food atlanta', 4400), difficulty: 0 },
    row('late night food chicago', 2400),
    row('late night food west loop', 90),
    row('late night food wicker park', 50),
  ]);
  assert.deepEqual(openKeywords(bank, new Set(), 10).map((r) => r.keyword),
    ['late night food west loop', 'late night food wicker park', 'late night food chicago', 'late night food atlanta']);
});

test('place names are split into patterns DataForSEO accepts, losing none', () => {
  assert.ok(PLACE_REGEXES.length > 1);
  assert.ok(PLACE_REGEXES.every((r) => r.length <= 600));
  assert.deepEqual(placeRegexes(['aa', 'bb', 'cc'], 12), ['\\b(aa|bb)\\b', '\\b(cc)\\b']);
  const all = PLACE_REGEXES.flatMap((r) => r.slice(3, -3).split('|'));
  assert.ok(all.includes('kitsilano') && all.includes('new york'));
});

test('only searches about eating or drinking out are usable', async () => {
  const { usableKeyword } = await import('../pipeline/keywords.js');
  assert.equal(usableKeyword('late night food williamsburg'), true);
  assert.equal(usableKeyword('romantic restaurants in greenwich village'), true);
  assert.equal(usableKeyword('24 hour spa koreatown'), false);
  assert.equal(usableKeyword('midnight sun castro'), false);
  assert.equal(usableKeyword('date night ideas boston'), false);
});

test('a city named in the search wins over the neighbourhood\'s usual city', async () => {
  const { cityOf } = await import('../pipeline/keywords.js');
  assert.equal(cityOf('romantic restaurants chelsea london'), 'london');
  assert.equal(cityOf('romantic restaurants chelsea'), 'new york');
  const bank = mergeBank(emptyBank(), [row('late night food chelsea london', 90), row('late night food chelsea', 80)]);
  assert.equal(openKeywords(bank, new Set(['late night food chelsea']), 10).length, 1, 'London Chelsea is its own group');
});
