import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { MAX_SPOTS, enrichLunchCity, nameMatches, pickSpots, parseLunchProse, spotCandidates, toSpotFacts } from '../pipeline/enrich-lunch.js';
import { looseVideos, validateLunchCity, type LunchCity, type LunchVideo } from '../src/lib/lunch.js';
import { LunchCityPage } from '../src/pages/lunch.js';
import { compactNumber } from '../src/lib/util.js';
import type { PlaceDetails, PlacesClient } from '../pipeline/types.js';

const quiet = () => {};
const video = (id: string, spot: string | null, neighbourhood: string | null = '10th'): LunchVideo => ({
  id, url: `https://www.tiktok.com/@cook/video/${id}`, author: 'cook', authorName: 'Cook', postedAt: '2026-12-03',
  views: 1000, likes: 10, spot, neighbourhood, note: 'A good lunch.',
});
const paris = (): LunchCity => ({
  slug: 'paris', city: 'Paris', country: 'France', countryCode: 'FR', query: 'lunch in my city Paris', fetchedAt: '2026-12-16',
  description: 'Old.', intro: ['Old intro.'],
  videos: [video('1000000001', 'Back to Back'), video('1000000002', 'Laimargos, Back to Back'), video('1000000003', 'Le Petit Hong Kong'), video('1000000004', null)],
});
const details = (id: string, name: string, extra: Partial<PlaceDetails> = {}): PlaceDetails => ({
  id, displayName: { text: name }, location: { latitude: 48.87, longitude: 2.35 }, rating: 4.6, userRatingCount: 120, priceLevel: 'PRICE_LEVEL_INEXPENSIVE',
  shortFormattedAddress: '1 Rue de Chabrol', primaryTypeDisplayName: { text: 'Hamburger restaurant' }, googleMapsUri: 'https://maps.google.com/?cid=1',
  photos: [{ name: `places/${id}/photos/abc`, authorAttributions: [{ displayName: 'Ana', uri: 'https://maps.google.com/contrib/1' }] }],
  reviews: [{ rating: 5, text: { text: 'Great burger.' }, authorAttribution: { displayName: 'Bo' }, relativePublishTimeDescription: 'a week ago' }, { rating: 4, text: { text: '' } }],
  ...extra,
} as PlaceDetails);

test('spot candidates split shared videos and keep every video that features a spot', () => {
  assert.deepEqual(spotCandidates(paris()).map((c) => [c.name, c.videoIds]), [
    ['Back to Back', ['1000000001', '1000000002']], ['Laimargos', ['1000000002']], ['Le Petit Hong Kong', ['1000000003']],
  ]);
});

test('names must share nearly every distinctive word', () => {
  assert.ok(nameMatches('Rotisserie Segar', 'Rôtisserie Segar'));
  assert.ok(nameMatches('Honobono Bento', 'HONOBONO Bento'));
  assert.ok(nameMatches('Le Grand Cafe', 'Le Grand Café'));
  assert.equal(nameMatches('Le Petit Hong Kong', 'Hong Kong'), false);
  assert.equal(nameMatches('Back to Back', 'Café de Flore'), false);
});

test('Google facts keep review attribution and drop empty reviews', () => {
  const facts = toSpotFacts(details('ChIJ1', 'Back to Back'), { name: 'Back to Back', neighbourhood: null, videoIds: ['1000000001'] }, { currency: '€', retrievedAt: '2026-12-16' })!;
  assert.equal(facts.id, 'back-to-back');
  assert.equal(facts.priceLevel, '€');
  assert.deepEqual(facts.reviews, [{ author: 'Bo', rating: 5, relativeTime: 'a week ago', text: 'Great burger.' }]);
  assert.deepEqual(facts.photoAuthor, { name: 'Ana', uri: 'https://maps.google.com/contrib/1' });
  assert.equal(toSpotFacts(details('ChIJ2', 'X', { rating: undefined }), { name: 'X', neighbourhood: null, videoIds: [] }, { currency: '€', retrievedAt: 'd' }), null, 'no rating, no spot');
});

const prose = (ids: string[]) => ({
  description: 'Where to eat lunch in Paris.', quickAnswer: 'Go to Back to Back.', intro: 'One paragraph only.',
  spots: Object.fromEntries(ids.map((id) => [id, { summary: `About ${id}.`, bestFor: 'A quick burger' }])),
  faq: [{ q: 'Cheap lunch?', a: 'Back to Back.' }], closing: { heading: 'Go hungry', body: 'One closing paragraph.' },
});

test('writer output: single strings become paragraphs, missing spots are rejected', () => {
  const p = parseLunchProse(prose(['a']), ['a']);
  assert.deepEqual(p.intro, ['One paragraph only.']);
  assert.deepEqual(p.spots.a.summary, ['About a.']);
  assert.deepEqual(p.closing.body, ['One closing paragraph.']);
  assert.throws(() => parseLunchProse(prose(['a']), ['a', 'b']), /spot write-up/);
  assert.throws(() => parseLunchProse({ ...prose([]), faq: [{ q: 'x' }] }, []), /faq/);
});

function fakePlaces(): PlacesClient & { queries: string[] } {
  const queries: string[] = [];
  const byName: Record<string, PlaceDetails> = { 'Back to Back': details('ChIJb2b', 'Back to Back'), Laimargos: details('ChIJlai', 'Laimargos') };
  return {
    queries,
    findArea: async () => ({ id: 'area', name: 'Paris', address: '', types: [], viewport: { low: { latitude: 48.8, longitude: 2.2 }, high: { latitude: 48.9, longitude: 2.4 } } }),
    searchText: async ({ query }) => {
      queries.push(query);
      if (query.startsWith('Le Petit Hong Kong')) return [{ id: 'ChIJhk', displayName: { text: 'Hong Kong' } }];
      const name = Object.keys(byName).find((n) => query.startsWith(n));
      return name ? [{ id: byName[name].id, displayName: { text: name } }] : [];
    },
    getDetails: async (id) => Object.values(byName).find((d) => d.id === id)!,
  };
}

test('enrichment matches spots on Google Maps, writes the article and passes validation', async () => {
  const places = fakePlaces();
  let prompt = '';
  const llm = { provider: 'test', generate: async (p: string) => { prompt = p; return JSON.stringify(prose(['back-to-back', 'laimargos'])); } };
  const out = await enrichLunchCity(paris(), { places, llm, today: '2026-12-17', log: quiet });
  assert.deepEqual(validateLunchCity(out), []);
  assert.deepEqual(out.spots!.map((s) => [s.name, s.videoIds]), [['Back to Back', ['1000000001', '1000000002']], ['Laimargos', ['1000000002']]]);
  assert.equal(out.updatedAt, '2026-12-17');
  assert.equal(out.description, 'Where to eat lunch in Paris.');
  assert.ok(places.queries.includes('Back to Back 10th Paris'));
  assert.match(prompt, /Never quote review text/);
  assert.deepEqual(looseVideos(out).map((v) => v.id), ['1000000003', '1000000004'], 'unmatched spots stay as videos');
});

test('invalid writer output fails the city instead of publishing it', async () => {
  const llm = { provider: 'test', generate: async () => '{"description":"x"}' };
  await assert.rejects(enrichLunchCity(paris(), { places: fakePlaces(), llm, today: '2026-12-17', log: quiet }));
});

test('validation checks enriched parts', () => {
  const bad = { ...paris(), spots: [{ id: 'x', videoIds: ['999'] }], faq: [{ q: 'only q' }] };
  const errors = validateLunchCity(bad);
  assert.ok(errors.some((e) => e.includes('spots[0].name')));
  assert.ok(errors.some((e) => e.includes('videoIds must name videos')));
  assert.ok(errors.includes('faq entries need q and a'));
});

test('an enriched post renders as an article with Google facts, reviews and the videos', async () => {
  const llm = { provider: 'test', generate: async () => JSON.stringify(prose(['back-to-back', 'laimargos'])) };
  const city = await enrichLunchCity(paris(), { places: fakePlaces(), llm, today: '2026-12-17', log: quiet });
  const html = render(h(LunchCityPage, { city, cities: [city] }));
  assert.match(html, /Quick answer/);
  assert.match(html, /id="back-to-back"/);
  assert.match(html, /4\.6/);
  assert.match(html, /Great burger\./);
  assert.match(html, /via Google Maps/);
  assert.match(html, /More lunch videos from Paris/);
  assert.match(html, /Frequently asked questions/);
  assert.equal((html.match(/tiktok\.com\/player\/v1\//g) ?? []).length, 4, 'a video naming two spots plays once');
});

test('large view counts read as millions', () => {
  assert.equal(compactNumber(5_706_600), '5.7M');
  assert.equal(compactNumber(999_400), '999.4k');
  assert.equal(compactNumber(950), '950');
});

test('names in other scripts match too', () => {
  assert.ok(nameMatches('왕비집 명동점', '왕비집 명동점'));
  assert.ok(nameMatches('一蘭 渋谷店', '一蘭 渋谷店 (Ichiran)'));
  assert.equal(nameMatches('왕비집', '명동교자'), false);
});

test('articles keep at most ten spots, places with their own video first', () => {
  const roundup = video('2000000000', Array.from({ length: 12 }, (_, i) => `R${i}`).join(', '));
  const own = video('2000000001', 'Solo');
  const spots = [
    ...Array.from({ length: 12 }, (_, i) => ({ name: `R${i}`, videoIds: ['2000000000'], reviewCount: 1000 - i })),
    { name: 'Solo', videoIds: ['2000000001'], reviewCount: 5 },
  ];
  const kept = pickSpots(spots, { videos: [roundup, own] });
  assert.equal(kept.length, MAX_SPOTS);
  assert.ok(kept.some((s) => s.name === 'Solo'), 'the place with its own video stays despite few reviews');
  assert.deepEqual(kept.map((s) => s.name).slice(0, 3), ['R0', 'R1', 'R2'], 'original order kept');
});

test('an article without an angle gets one from the writer, distinct from the city\'s others', async () => {
  let prompt = '';
  const llm = { provider: 'test', generate: async (p: string) => { prompt = p; return JSON.stringify({ ...prose(['back-to-back', 'laimargos']), angle: 'Burgers and Greek' }); } };
  const out = await enrichLunchCity(paris(), { places: fakePlaces(), llm, today: '2026-12-17', log: quiet, otherAngles: ['Sandwich counters'] });
  assert.equal(out.angle, 'Burgers and Greek');
  assert.match(prompt, /"angle"/);
  assert.match(prompt, /"Sandwich counters"/);
  const kept = await enrichLunchCity({ ...paris(), angle: 'Fixed' }, { places: fakePlaces(), llm, today: '2026-12-17', log: quiet });
  assert.equal(kept.angle, 'Fixed', 'an existing angle is never replaced');
});
