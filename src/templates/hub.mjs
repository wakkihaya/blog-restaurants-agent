import { esc, icon, join, img } from '../lib/util.mjs';
import { articleCard, breadcrumbs, ctxFor } from './components.mjs';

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

export function districtsIndex({ taxonomy, articles }) {
  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Districts', path: '/districts/' }])}
<header class="hub-hero wrap"><span class="eyebrow">Neighbourhood index</span><h1>Districts we cover</h1>
<p style="font-size:1.08rem">We write about neighbourhoods, not cities. A district is small enough to walk between every place in a guide.</p></header>
<div class="wrap district-list" style="padding-bottom:var(--section-gap)">${join(taxonomy.districts, (d) => {
    const n = articles.filter((a) => a.district === d.slug).length;
    return `<a class="district" href="/district/${d.slug}/"><img src="${img(`district-${d.slug}`, 800, 600)}" alt="Street scene in ${esc(d.name)}" loading="lazy" width="800" height="600"><div class="district__body"><span class="mono" style="color:var(--tape)">${esc(d.city)} · ${n} guide${n === 1 ? '' : 's'}</span><h3>${esc(d.name)}</h3><p>${esc(d.blurb)}</p></div></a>`;
  })}</div>`;
}

export function aboutPage({ site }) {
  const steps = [
    ['01 · Topic', 'A scheduled job picks the next pair of district and situation from the topic queue, e.g. "Mile End" × "rainy day".'],
    ['02 · Search', 'It runs several Text Search queries against the Google Maps Places API, biased to the district boundary, and collects 40–80 candidates.'],
    ['03 · Details', 'For each candidate it fetches Place Details: rating, review count, price level, opening hours, attributes such as dog-friendliness or outdoor seating, and up to five recent reviews.'],
    ['04 · Score', 'A Bayesian-adjusted rating (so 4.9 from 12 reviews does not beat 4.7 from 900) is combined with situation signals: attributes plus how often reviews mention things like "cozy", "stayed for hours" or "water bowl".'],
    ['05 · Draft', 'The top five to seven places, with their data and review excerpts, are handed to a language model that drafts the guide in our house style. Facts come only from the data.'],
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
