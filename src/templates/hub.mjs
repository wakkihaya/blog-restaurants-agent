import { esc, icon, join, img } from '../lib/util.mjs';
import { articleCard, breadcrumbs, ctxFor } from './components.mjs';
import { citiesFrom } from '../lib/places.mjs';

const emptyState = (what) => `<div class="empty">${icon('calendar')}<h2>Nothing published here yet</h2>
  <p style="margin-inline:auto">${esc(what)} is in the pipeline queue. The scheduled job will publish it once enough places pass the rating and review thresholds.</p>
  <a class="btn btn--ghost" href="/">Back to the latest guides</a></div>`;

export function hubPage({ title, eyebrow, iconName, intro, articles, taxonomy, path }) {
  const cards = articles.length ? join(articles, (a, i) => articleCard(a, ctxFor(a, taxonomy), '', i)) : emptyState(title);
  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: title, path }])}
<header class="hub-hero wrap">
  ${iconName ? icon(iconName) : ''}
  <span class="eyebrow" style="display:block;margin-top:.75rem">${esc(eyebrow)}</span>
  <h1>${esc(title)}</h1>
  <p style="font-size:1.08rem">${esc(intro)}</p>
</header>
<div class="wrap hub-grid">${cards}</div>`;
}

const districtTile = (d, n) => `<a class="district" href="/district/${d.slug}/"><img src="${img(`district-${d.slug}`, 800, 600)}" alt="Street scene in ${esc(d.name)}" loading="lazy" width="800" height="600"><div class="district__body"><span class="mono" style="color:var(--tape)">${esc(d.city)} · ${n} guide${n === 1 ? '' : 's'}</span><h3>${esc(d.name)}</h3><p>${esc(d.blurb)}</p></div></a>`;

const countFor = (articles, d) => articles.filter((a) => a.district === d.slug).length;

export function districtsIndex({ taxonomy, articles }) {
  const groups = join(citiesFrom(taxonomy), (c) => `<section class="city-group" aria-labelledby="city-${c.slug}">
    <div class="section-head"><div><span class="eyebrow">${esc(c.country)}</span><h2 id="city-${c.slug}"><a href="/city/${c.slug}/">${esc(c.name)}</a></h2></div>
    <a class="btn btn--ghost" href="/guides/?city=${c.slug}">Search ${esc(c.name)} ${icon('arrow')}</a></div>
    <div class="district-list">${join(c.districts, (d) => districtTile(d, countFor(articles, d)))}</div></section>`);
  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Districts', path: '/districts/' }])}
<header class="hub-hero wrap"><span class="eyebrow">Neighbourhood index</span><h1>Districts we cover</h1>
<p style="font-size:1.08rem">We write about neighbourhoods, not cities. A district is small enough to walk between every place in a guide.</p></header>
<div class="wrap" style="padding-bottom:var(--section-gap);display:grid;gap:var(--space-lg)">${groups}</div>`;
}

export function cityPage({ city, taxonomy, articles }) {
  const list = articles.filter((a) => city.districts.some((d) => d.slug === a.district));
  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Districts', path: '/districts/' }, { name: city.name, path: `/city/${city.slug}/` }])}
<header class="hub-hero wrap">${icon('pin')}<span class="eyebrow" style="display:block;margin-top:.75rem">${esc(city.country)}</span>
<h1>${esc(city.name)}, by neighbourhood</h1>
<p style="font-size:1.08rem">${list.length} situational guide${list.length === 1 ? '' : 's'} across ${city.districts.length} district${city.districts.length === 1 ? '' : 's'} of ${esc(city.name)}.</p>
<div class="chips" style="margin-top:1rem"><a class="btn btn--primary" href="/guides/?city=${city.slug}">Search ${esc(city.name)} ${icon('search')}</a></div></header>
<div class="wrap district-list" style="margin-bottom:var(--space-lg)">${join(city.districts, (d) => districtTile(d, countFor(articles, d)))}</div>
<div class="wrap hub-grid">${list.length ? join(list, (a, i) => articleCard(a, ctxFor(a, taxonomy), '', i)) : emptyState(city.name)}</div>`;
}

export function aboutPage({ site }) {
  const steps = [
    ['01 · Topic', 'A scheduled job picks the next pair of district and situation from the topic queue, e.g. "Mile End" × "rainy day".'],
    ['02 · Discover', 'An agent asks Google Maps situation-specific questions inside the district — "cafés where people stay for hours when it rains", "brunch with a covered patio that welcomes dogs" — and collects candidates plus what visitors say about each.'],
    ['03 · Verify', 'For every candidate we fetch the listing itself from Google Maps: rating, review count, price, opening hours, attributes such as dogs allowed, and recent reviews. Places that fail a hard requirement (a dog guide needs "dogs allowed") are dropped.'],
    ['04 · Score', 'A Bayesian-adjusted rating (so 4.9 from 12 reviews does not beat 4.7 from 900) is combined with situation signals: matching attributes, what reviews and visitors mention, and how many of the situation searches surfaced the place.'],
    ['05 · Draft', 'A language model drafts the guide from the verified listing data, using the visitor insights only to decide what matters. Ratings, hours and prices come from the listing, never from the model.'],
    ['06 · Check', 'An editor checks the draft against Google Maps, removes anything stale, and publishes. Each guide is re-checked on a schedule and shows its last-updated date.'],
  ];
  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: 'How we pick', path: '/about/' }])}
<header class="hub-hero wrap wrap--narrow"><span class="eyebrow">Methodology</span><h1>How we pick places</h1>
<p style="font-size:1.08rem">${esc(site.name)} answers one narrow question per guide: where should I go in this neighbourhood, in this situation? Here is exactly how each list is built.</p></header>
<div class="wrap wrap--narrow" style="padding-bottom:var(--section-gap)">
  <div class="about-grid">${join(steps, ([h, t], i) => `<div class="step reveal" style="--i:${i}"><span class="mono">${esc(h)}</span><p style="margin:.6rem 0 0">${esc(t)}</p></div>`)}</div>
  <h2>What we don't do</h2>
  <ul class="signal-list">
    <li>${icon('check')} We don't accept payment for placement.</li>
    <li>${icon('check')} We don't publish a place with fewer than the minimum review count, however good it looks.</li>
    <li>${icon('check')} We don't rewrite reviews. Excerpts are quoted from Google Maps with the reviewer's display name, and link back to the listing.</li>
  </ul>
</div>`;
}
