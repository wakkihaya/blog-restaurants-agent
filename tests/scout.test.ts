import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { areaBounds, parseProposals, regionsFor, REGIONS, scout, scoutPrompt, slugify } from '../pipeline/scout.js';
import { createSearchLlm, FALLBACK_SEARCH_MODEL, type SearchLlm } from '../pipeline/llm.js';
import { createPlacesClient } from '../pipeline/places-client.js';
import { currencySymbol } from '../pipeline/run.js';
import type { Taxonomy } from '../src/types/content.js';
import type { AreaMatch } from '../pipeline/types.js';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as Taxonomy;
const scenarios = new Set(taxonomy.scenarios.map((s) => s.slug));

const proposal = (over: Record<string, unknown> = {}) => ({
  city: 'Barcelona', country: 'Spain', countryCode: 'es', region: '', neighbourhood: 'Gràcia',
  blurb: 'Small squares lined with vermouth bars.', scenario: 'late-night', workingTitle: 'Late-night food in Gràcia',
  why: 'Festa Major de Gràcia ...', ...over,
});

// ~1.1 km x 1.7 km around Gràcia
const smallViewport = { low: { latitude: 41.398, longitude: 2.150 }, high: { latitude: 41.408, longitude: 2.170 } };
const area = (over: Partial<AreaMatch> = {}): AreaMatch => ({ id: 'ChIJ-gracia', name: 'Gràcia', address: 'Gràcia, Barcelona, Spain', types: ['sublocality_level_1', 'political'], viewport: smallViewport, ...over });

test('regions rotate by day and always give two different ones', () => {
  const a = regionsFor('2026-12-14');
  const b = regionsFor('2026-12-15');
  assert.equal(a.length, 2);
  assert.notEqual(a[0], a[1]);
  assert.notDeepEqual(a, b);
  const seen = new Set(Array.from({ length: REGIONS.length }, (_, i) => regionsFor(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))[0]));
  assert.equal(seen.size, REGIONS.length, 'every region comes up over a full cycle');
});

test('the prompt lists situations, coverage and asks for JSON', () => {
  const prompt = scoutPrompt({ taxonomy, doneKeys: new Set(['mile-end:rainy-day']), today: '2026-12-14', count: 7 });
  assert.match(prompt, /Find 7 topics/);
  assert.match(prompt, /- late-night:/);
  assert.match(prompt, /Montréal, Canada: Mile End \(done: rainy-day\)/);
  assert.match(prompt, /Return JSON only/);
  assert.match(prompt, /"food festivals and events .+ December 2026"/, 'names concrete searches for the month');
});

test('proposals are validated and cleaned before they can reach the site', () => {
  const out = parseProposals({ topics: [
    proposal({ blurb: '<script>x</script>  Vermouth\nbars.' }),
    proposal({ scenario: 'brunch' }),
    proposal({ countryCode: 'ESP' }),
    proposal({ neighbourhood: '' }),
    'junk',
  ] }, scenarios);
  assert.equal(out.length, 1);
  assert.equal(out[0].countryCode, 'ES');
  assert.doesNotMatch(out[0].blurb, /[<>\n]/);
  assert.deepEqual(parseProposals({}, scenarios), []);
});

test('area bounds widen tiny neighbourhoods and reject whole cities', () => {
  const tiny = areaBounds({ low: { latitude: 41.4, longitude: 2.15 }, high: { latitude: 41.4005, longitude: 2.1505 } })!;
  assert.ok((tiny.high.latitude - tiny.low.latitude) * 111.32 >= 0.79, 'at least ~0.8 km tall');
  assert.deepEqual(areaBounds(smallViewport)!.low.latitude, 41.398);
  assert.equal(areaBounds({ low: { latitude: 41.3, longitude: 2.05 }, high: { latitude: 41.47, longitude: 2.23 } }), null);
});

const fakeLlm = (topics: unknown[]): SearchLlm & { prompts: string[] } => {
  const prompts: string[] = [];
  return { provider: 'gemini', prompts, ask: async (p) => { prompts.push(p); return { text: `Here you go:\n${JSON.stringify({ topics })}`, sources: [{ title: 'event', uri: 'https://example.com' }], queries: ['barcelona events january'], model: 'gemini-test' }; } };
};

test('scout keeps verified new neighbourhoods and reuses known ones', async () => {
  const llm = fakeLlm([
    proposal(),
    proposal({ neighbourhood: 'Mile End', city: 'Montréal', country: 'Canada', countryCode: 'CA', scenario: 'late-night' }),
    proposal({ neighbourhood: 'Mile End', city: 'Montréal', country: 'Canada', countryCode: 'CA', scenario: 'rainy-day' }),
    proposal({ neighbourhood: 'Atlantis', city: 'Nowhere' }),
    proposal({ neighbourhood: 'Barcelona', city: 'Barcelona', scenario: 'solo-dining' }),
    proposal({ neighbourhood: 'Shibuya Mall', city: 'Tokyo', scenario: 'solo-dining' }),
    proposal({ neighbourhood: 'Kichijoji', city: 'Tokyo', country: 'Japan', countryCode: 'JP', scenario: 'with-dogs' }),
  ]);
  const lookups: string[] = [];
  const places = {
    findArea: async (q: string) => {
      lookups.push(q);
      if (q.startsWith('Atlantis')) return null;
      if (q.startsWith('Barcelona')) return area({ types: ['locality', 'political'], viewport: { low: { latitude: 41.3, longitude: 2.05 }, high: { latitude: 41.47, longitude: 2.23 } } });
      if (q.startsWith('Shibuya Mall')) return area({ types: ['shopping_mall', 'point_of_interest'] });
      if (q.startsWith('Kichijoji')) throw new Error('Places 503');
      return area();
    },
  };
  const result = await scout({ llm, places, taxonomy, doneKeys: new Set(['mile-end:rainy-day']), count: 5, today: '2026-12-14' });

  assert.match(llm.prompts[0], /Find 8 topics/, 'asks for spares');
  assert.deepEqual(result.topics.map((t) => `${t.district}:${t.scenario}`), ['gracia:late-night', 'mile-end:late-night']);
  assert.deepEqual(result.districts.map((d) => d.slug), ['gracia']);
  assert.equal(result.districts[0].placeId, 'ChIJ-gracia');
  assert.equal(result.districts[0].countryCode, 'ES');
  assert.ok(!lookups.some((q) => q.startsWith('Mile End')), 'known neighbourhoods are not looked up again');
  const reasons = Object.fromEntries(result.rejected.map((r) => [r.proposal.split(',')[0], r.reason]));
  assert.match(reasons['Mile End'], /already covered/);
  assert.match(reasons.Atlantis, /not found/);
  assert.match(reasons.Barcelona, /too large/);
  assert.match(reasons['Shibuya Mall'], /not a neighbourhood/);
  assert.match(reasons.Kichijoji, /lookup failed: Places 503/);
  assert.equal(result.sources.length, 1);
});

test('scout stops at the requested count and avoids slug clashes', async () => {
  const llm = fakeLlm([
    proposal({ neighbourhood: 'Mile End', city: 'London', country: 'United Kingdom', countryCode: 'GB' }),
    proposal({ neighbourhood: 'Gràcia', scenario: 'first-date' }),
  ]);
  const result = await scout({ llm, places: { findArea: async () => area() }, taxonomy, doneKeys: new Set(), count: 1, today: '2026-12-14' });
  assert.deepEqual(result.topics.map((t) => t.district), ['mile-end-london']);
});

test('createSearchLlm turns on Google Search and returns the sources', async () => {
  assert.equal(createSearchLlm({}), null);
  let body: { tools?: unknown[]; generationConfig?: Record<string, unknown> } = {};
  let url = '';
  const llm = createSearchLlm({ GEMINI_API_KEY: 'k', PLANNER_MODEL: 'gemini-x' }, {
    fetchImpl: async (u, init) => {
      url = u;
      body = JSON.parse(String(init?.body));
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"topics":[]}' }] }, groundingMetadata: { webSearchQueries: ['q1', 7], groundingChunks: [{ web: { uri: 'https://a', title: 'A' } }, {}] } }] });
    },
  })!;
  const answer = await llm.ask('find topics');
  assert.match(url, /models\/gemini-x:generateContent/);
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.equal(body.generationConfig?.responseMimeType, undefined, 'JSON mode cannot be combined with grounding');
  assert.deepEqual(answer, { text: '{"topics":[]}', sources: [{ uri: 'https://a', title: 'A' }], queries: ['q1'], model: 'gemini-x' });
});

const geminiOk = (text = '{"topics":[]}') => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
const timeoutError = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');
const modelOf = (url: string) => decodeURIComponent(url.split('/models/')[1].split(':')[0]);

test('a slow search model is not retried: the fallback model answers', async () => {
  const called: string[] = [];
  const llm = createSearchLlm({ GEMINI_API_KEY: 'k' }, {
    sleep: async () => {},
    fetchImpl: async (url, init) => {
      called.push(modelOf(url));
      assert.ok(init?.signal instanceof AbortSignal, 'every call carries a timeout signal');
      if (modelOf(url) === 'gemini-flash-latest') throw timeoutError();
      return geminiOk();
    },
  })!;
  const answer = await llm.ask('x');
  assert.deepEqual(called, ['gemini-flash-latest', FALLBACK_SEARCH_MODEL]);
  assert.equal(answer.model, FALLBACK_SEARCH_MODEL);
});

test('an overloaded model is retried once before falling back', async () => {
  const called: string[] = [];
  const llm = createSearchLlm({ GEMINI_API_KEY: 'k', PLANNER_MODEL: 'gemini-big' }, {
    sleep: async () => {},
    fetchImpl: async (url) => { called.push(modelOf(url)); return modelOf(url) === 'gemini-big' ? new Response('high demand', { status: 503 }) : geminiOk(); },
  })!;
  assert.equal((await llm.ask('x')).model, FALLBACK_SEARCH_MODEL);
  assert.deepEqual(called, ['gemini-big', 'gemini-big', FALLBACK_SEARCH_MODEL]);
});

test('search errors: clear timeout message, no retry on bad requests, and a hard time budget', async () => {
  const slow = createSearchLlm({ GEMINI_API_KEY: 'k' }, { timeoutMs: 20_000, fetchImpl: async () => { throw timeoutError(); } })!;
  await assert.rejects(slow.ask('x'), /timed out after 20 s/);
  let calls = 0;
  const bad = createSearchLlm({ GEMINI_API_KEY: 'k' }, { fetchImpl: async () => { calls++; return new Response('bad key', { status: 400 }); } })!;
  await assert.rejects(bad.ask('x'), /400/);
  assert.equal(calls, 1);
  const offline = createSearchLlm({ GEMINI_API_KEY: 'k' }, { fetchImpl: async () => { throw new TypeError('fetch failed'); } })!;
  await assert.rejects(offline.ask('x'), /fetch failed/);
  // Clock already past the budget: no call is made at all.
  let t = 0;
  const late = createSearchLlm({ GEMINI_API_KEY: 'k' }, { deadlineMs: 1000, now: () => (t += 2000), fetchImpl: async () => { throw new Error('must not be called'); } })!;
  await assert.rejects(late.ask('x'), /no time left/);
});

test('findArea asks for viewport and types and reads one match', async () => {
  let mask = '';
  const client = createPlacesClient({ apiKey: 'k', fetchImpl: async (_u, init) => {
    mask = new Headers(init?.headers).get('X-Goog-FieldMask') ?? '';
    return Response.json({ places: [{ id: 'p1', displayName: { text: 'Gràcia' }, formattedAddress: 'Barcelona', types: ['neighborhood', 3], viewport: smallViewport }] });
  } });
  const found = await client.findArea!('Gràcia, Barcelona, Spain');
  assert.match(mask, /places\.viewport/);
  assert.deepEqual(found, { id: 'p1', name: 'Gràcia', address: 'Barcelona', types: ['neighborhood'], viewport: smallViewport });
  const none = createPlacesClient({ apiKey: 'k', fetchImpl: async () => Response.json({}) });
  assert.equal(await none.findArea!('x'), null);
});

test('slugs transliterate letters NFKD leaves alone', () => {
  assert.equal(slugify('Śródmieście Południowe'), 'srodmiescie-poludniowe');
  assert.equal(slugify('Nørrebro'), 'norrebro');
  assert.equal(slugify('Dorćol'), 'dorcol');
});

test('price symbols follow the country', () => {
  assert.equal(currencySymbol('JP'), '¥');
  assert.equal(currencySymbol('ES'), '€');
  assert.equal(currencySymbol('GB'), '£');
  assert.equal(currencySymbol('CA'), '$');
});

test('reader cities from analytics lead the prompt and get their own searches', () => {
  const audience = [
    { city: 'Tokyo', country: 'Japan', users: 120 },
    { city: 'London', country: 'United Kingdom', users: 45 },
  ];
  const prompt = scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 6, audience });
  assert.match(prompt, /- Tokyo, Japan \(120 readers\)\n- London, United Kingdom \(45 readers\)/);
  assert.match(prompt, /At least 3 of the 6 topics must be in these reader cities/);
  assert.match(prompt, /"food events and new openings Tokyo December 2026"/);
  const plain = scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 6 });
  assert.doesNotMatch(plain, /reader cities/i);
});

test('with both real searches and reader cities, one topic can count toward both', () => {
  const audience = [{ city: 'Tokyo', country: 'Japan', users: 120 }];
  const keywords = [{ keyword: 'cafes to work in shibuya', scenario: 'laptop-friendly', volume: 900, difficulty: 20, position: 3, url: 'https://example.com/a', source: 'test', location: 'jp', fetchedAt: '2026-12-01' }];
  const prompt = scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 6, audience, keywords });
  assert.ok(prompt.indexOf('SEARCHES PEOPLE ALREADY MAKE') < prompt.indexOf('READERS'), 'searches come first, so "above" is right');
  assert.match(prompt, /counts toward both/);
  assert.doesNotMatch(scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-14', count: 6, audience }), /counts toward both/);
});
