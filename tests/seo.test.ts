import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageTitle, metaDescription, articleCrumbs, districtCrumbs, scenarioCrumbs, cityCrumbs, hubDescription, socialImage, TITLE_MAX, DESCRIPTION_MAX } from '../src/lib/seo.js';
import { collectionLd } from '../src/lib/schema.js';
import { sitemap } from '../src/build/feeds.js';
import type { District, Scenario, SiteConfig } from '../src/types/content.js';

const site = { name: 'Local Eatery', tagline: 'Field notes', url: 'https://localeatery.food', description: 'd', locale: 'en', author: { name: 'Desk', url: '/' }, publisher: { name: 'Local Eatery', logo: '/assets/logo.svg' } } as SiteConfig;
const district = { slug: 'north-beach', name: 'North Beach', city: 'San Francisco', region: 'CA', country: 'United States', countryCode: 'US', blurb: 'Italian bakeries and late bars.' } as District;
const scenario = { slug: 'late-night', label: 'Late-night food', short: 'Late night', blurb: 'Kitchens open after 10pm.' } as Scenario;

test('pageTitle adds the site name only when the result still fits', () => {
  assert.equal(pageTitle(site, '/guides/x/', 'Late Night in North Beach'), 'Late Night in North Beach | Local Eatery');
  const long = 'Late-Night Dining in North Beach: Where to Eat After 10pm';
  assert.equal(pageTitle(site, '/guides/x/', long), long);
  assert.ok(pageTitle(site, '/guides/x/', long).length <= TITLE_MAX);
});

test('pageTitle gives the home page the name and tagline', () => {
  assert.equal(pageTitle(site, '/', 'ignored'), 'Local Eatery — Field notes');
});

test('metaDescription keeps short text and trims long text at a word boundary', () => {
  assert.equal(metaDescription('Short and sweet.'), 'Short and sweet.');
  const long = 'word '.repeat(60).trim();
  const out = metaDescription(long);
  assert.ok(out.length <= DESCRIPTION_MAX, `${out.length}`);
  assert.ok(out.endsWith('…'));
  assert.ok(!out.includes('wor…'), 'does not cut inside a word');
});

test('article breadcrumbs go Home > City > Neighbourhood > Guide', () => {
  assert.deepEqual(articleCrumbs(district, 'Late Night in North Beach', '/guides/x/').map((c) => c.path), ['/', '/city/san-francisco/', '/district/north-beach/', '/guides/x/']);
});

test('hub breadcrumbs match the visible hierarchy', () => {
  assert.deepEqual(districtCrumbs(district).map((c) => c.name), ['Home', 'San Francisco', 'North Beach']);
  assert.deepEqual(scenarioCrumbs(scenario).map((c) => c.name), ['Home', 'Late night']);
  assert.deepEqual(cityCrumbs({ slug: 'san-francisco', name: 'San Francisco' }).map((c) => c.path), ['/', '/cities/', '/city/san-francisco/']);
});

test('hubDescription adds what the hub covers and stays within the limit', () => {
  const out = hubDescription(district.blurb, ['late night', 'first date', 'late night'], 'Situations covered:');
  assert.equal(out, 'Italian bakeries and late bars. Situations covered: late night and first date.');
  assert.equal(hubDescription('Kitchens open late.', ['North Beach', 'Mission District', 'Hayes Valley'], 'Neighbourhoods:'),
    'Kitchens open late. Neighbourhoods: North Beach, Mission District and Hayes Valley.');
  assert.equal(hubDescription(district.blurb, [], 'Situations covered:'), district.blurb);
  assert.ok(hubDescription('x '.repeat(100), ['a', 'b'], 'Situations covered:').length <= DESCRIPTION_MAX);
});

test('socialImage prefers the page image, then falls back to the square icon', () => {
  assert.deepEqual(socialImage(site, 'https://img/x.jpg'), { url: 'https://img/x.jpg', large: true });
  assert.deepEqual(socialImage(site, undefined), { url: 'https://localeatery.food/icon-512.png', large: false });
});

test('collectionLd uses the breadcrumbs it is given', () => {
  const ld = collectionLd(site, { name: 'North Beach', description: 'd', path: '/district/north-beach/', articles: [], crumbs: districtCrumbs(district) });
  const crumbs = (ld['@graph'] as { '@type': string; itemListElement?: { name: string }[] }[]).find((n) => n['@type'] === 'BreadcrumbList')!;
  assert.deepEqual(crumbs.itemListElement!.map((i) => i.name), ['Home', 'San Francisco', 'North Beach']);
});

test('sitemap leaves out noindex pages', () => {
  const xml = sitemap(site, [{ path: '/', lastmod: '2026-12-14' }, { path: '/district/empty/', lastmod: '2026-12-14', noindex: true }]);
  assert.ok(xml.includes('https://localeatery.food/'));
  assert.ok(!xml.includes('/district/empty/'));
});

test('guideTitle adds the year when it fits and is not already there', async () => {
  const { guideTitle } = await import('../src/lib/seo.js');
  assert.equal(guideTitle('Late-Night Food in Belltown, Seattle', '2026-12-18'), 'Late-Night Food in Belltown, Seattle (2026)');
  assert.equal(guideTitle('Best Late-Night Food in 2026', '2026-12-18'), 'Best Late-Night Food in 2026');
  const long = 'x'.repeat(55);
  assert.equal(guideTitle(long, '2026-12-18'), long);
});

test('title overrides keep only usable strings', async () => {
  const { parseTitleOverrides } = await import('../src/lib/seo.js');
  assert.deepEqual(parseTitleOverrides({ _comment: 'x', a: 'Good title', b: 42, c: '', d: 'y'.repeat(61) }), { a: 'Good title' });
  assert.deepEqual(parseTitleOverrides(null), {});
});
