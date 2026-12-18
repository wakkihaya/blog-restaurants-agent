import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeSnippet, outreachRows, parseArgs, toCsv } from '../pipeline/outreach.js';
import { FEATURED_BADGE_SVG } from '../src/build/favicon.js';

const site = 'https://localeatery.food';
const index = {
  guides: [
    { url: `${site}/guides/late-night-belltown/`, title: 'Late-Night Food in Belltown, Seattle', city: 'Seattle', district: 'Belltown', updatedAt: '2026-12-18',
      places: [{ name: 'Rob Roy', category: 'Bar', address: '2332 2nd Ave', anchor: '#rob-roy' }, { name: '' }, 'junk'] },
    { url: 'https://evil.example/guides/x/', title: 'x', city: 'Seattle', places: [{ name: 'Nope' }] },
    { url: `${site}/guides/dates-nyc/`, title: 'Date Night "NYC"', city: 'New York', district: 'SoHo', places: [{ name: '=HYPERLINK("x")', anchor: 'no-hash' }] },
  ],
};

test('one row per featured place on this site, linking to its spot in the guide', () => {
  const rows = outreachRows(index, site);
  assert.deepEqual(rows.map((r) => r.place), ['Rob Roy', '=HYPERLINK("x")']);
  assert.equal(rows[0].placeUrl, `${site}/guides/late-night-belltown/#rob-roy`);
  assert.equal(rows[1].placeUrl, `${site}/guides/dates-nyc/`, 'anchors must start with #');
  assert.deepEqual(outreachRows(index, site, 'seattle').map((r) => r.place), ['Rob Roy']);
  assert.deepEqual(outreachRows(null, site), []);
});

test('the CSV escapes quotes and neutralises spreadsheet formulas', () => {
  const csv = toCsv(outreachRows(index, site), site);
  assert.match(csv.split('\n')[0], /^place,category,address,city,district,guide,link,updated,message,badge_html$/);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.match(csv, /featured-badge\.svg/);
});

test('the badge links to the place and has a safe alt text', () => {
  const html = badgeSnippet(site, { placeUrl: `${site}/guides/a/#b`, guideTitle: 'Say "hi"' });
  assert.match(html, /^<a href="https:\/\/localeatery\.food\/guides\/a\/#b"><img src="https:\/\/localeatery\.food\/assets\/featured-badge\.svg" alt="Featured in Say &quot;hi&quot; on Local Eatery"/);
  assert.match(FEATURED_BADGE_SVG, /^<svg[^>]+aria-label="Featured on Local Eatery"/);
});

test('args: an https origin, optional city and output path', () => {
  assert.deepEqual(parseArgs(['--city', 'Tokyo'], site), { site, city: 'Tokyo', out: 'outreach/featured.csv' });
  assert.throws(() => parseArgs(['--site', 'http://x.com'], site), /https origin/);
});

test('badge HTML escapes quotes from the index', () => {
  const html = badgeSnippet(site, { placeUrl: `${site}/guides/a/#x" onmouseover="alert(1)`, guideTitle: '<b>"Hi"</b>' });
  assert.doesNotMatch(html, /" onmouseover/);
  assert.match(html, /alt="Featured in &lt;b&gt;&quot;Hi&quot;&lt;\/b&gt; on Local Eatery"/);
});
