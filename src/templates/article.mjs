import { esc, icon, img, join, formatDate, stars, compactNumber, mapsSearchUrl, tilt } from '../lib/util.mjs';
import { articleCard, breadcrumbs, ctxFor, miniMap } from './components.mjs';

const initials = (name) => name.replace(/[^A-Za-zÀ-ÿ ]/g, '').trim().charAt(0).toUpperCase() || '·';

function review(r, key) {
  return `<figure class="review" style="--rot:${tilt(key, 0.9).toFixed(2)}deg">
    <div class="review__head"><span class="review__avatar" aria-hidden="true">${esc(initials(r.author))}</span>
      <div><div class="review__author">${esc(r.author)}</div><div class="review__when">${esc(r.relativeTime)}</div></div></div>
    <blockquote>${esc(r.text)}</blockquote>
    <figcaption class="review__head" style="justify-content:space-between">${stars(r.rating)}<span class="review__source">via Google Maps</span></figcaption>
  </figure>`;
}

function placeEntry(p, i) {
  return `<section class="place reveal" id="${p.id}" aria-labelledby="${p.id}-h">
  <div class="place__head">
    <span class="place__rank" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
    <div><span class="place__category">${esc(p.category)}</span><h2 id="${p.id}-h">${i + 1}. ${esc(p.name)}</h2>
      <div class="chips">${join(p.attributes, (a) => `<span class="chip chip--ok">${icon('check')} ${esc(a)}</span>`)}</div></div>
  </div>
  <div class="place__grid">
    <figure class="place__photo tape" style="--rot:${tilt(p.id, 1.8).toFixed(2)}deg;--tape-rot:${tilt(p.name, 6).toFixed(1)}deg">
      <img src="${img(p.image, 800, 600)}" alt="${esc(p.imageAlt)}" loading="lazy" width="800" height="600">
      <figcaption>${esc(p.caption)}</figcaption>
    </figure>
    <aside class="facts" aria-label="Google Maps details for ${esc(p.name)}">
      <div class="facts__rating"><span class="facts__score">${p.rating.toFixed(1)}</span>${stars(p.rating)}<span class="facts__count">${compactNumber(p.reviewCount)} Google reviews</span></div>
      <dl>
        <dt>${icon('pin')} Address</dt><dd>${esc(p.address)}</dd>
        <dt>${icon('clock')} Hours</dt><dd>${esc(p.hours)}</dd>
        <dt>${icon('search')} Price</dt><dd>${esc(p.priceLevel)}${p.priceNote ? ` · ${esc(p.priceNote)}` : ''}</dd>
        <dt>${icon('star')} Fit score</dt><dd><span class="fit-meter"><span class="fit-meter__bar"><span style="width:${p.fitScore}%"></span></span><span class="mono">${p.fitScore}</span></span></dd>
      </dl>
      <a class="btn btn--primary" href="${esc(mapsSearchUrl(p))}" rel="noopener" target="_blank">Open in Google Maps ${icon('external')}</a>
    </aside>
  </div>
  <div class="why">
    <h3>${icon('lightbulb')} Why it works ${esc(p.scenarioPhrase)}</h3>
    ${join(p.whyItFits, (para) => `<p>${esc(para)}</p>`)}
    <div class="tip"><strong>tip</strong><span>${esc(p.tip)}</span></div>
  </div>
  <div class="reviews">${join(p.reviews, (r, j) => review(r, `${p.id}-${j}`))}</div>
  <p class="attribution">Ratings, review count and excerpts: Google Maps, retrieved ${esc(p.retrievedAt)}.</p>
</section>`;
}

function compareTable(places) {
  const rows = join(places, (p, i) => `<tr><td>${i + 1}</td><td><a href="#${p.id}">${esc(p.name)}</a></td><td>${p.rating.toFixed(1)}★</td><td>${p.reviewCount}</td><td>${esc(p.priceLevel)}</td><td>${esc(p.bestFor)}</td></tr>`);
  return `<div class="compare-wrap"><table class="compare"><caption class="visually-hidden">Comparison of all places</caption>
    <thead><tr><th>#</th><th>Place</th><th>Google rating</th><th>Reviews</th><th>Price</th><th>Best for</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function articlePage({ article, taxonomy, related }) {
  const { scenario, district } = ctxFor(article, taxonomy);
  const m = article.methodology;
  const toc = [...article.places.map((p) => ({ id: p.id, label: p.name })), { id: 'compare', label: 'Side-by-side' }, { id: 'faq', label: 'FAQ' }];

  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: `${district.name}, ${district.city}`, path: `/district/${district.slug}/` }, { name: scenario.short, path: `/scenario/${scenario.slug}/` }])}
<article>
<header class="article-hero">
  <div class="wrap article-hero__grid">
    <div>
      <div class="chips" style="margin-bottom:1.25rem"><a class="chip chip--scenario" href="/scenario/${scenario.slug}/">${icon(scenario.icon)} ${esc(scenario.label)}</a><a class="chip" href="/district/${district.slug}/">${icon('pin')} ${esc(district.name)}, ${esc(district.city)}</a></div>
      <h1>${esc(article.title)}</h1>
      <p class="article-hero__dek">${esc(article.description)}</p>
      <div class="byline">
        <span>${icon('user')} ${esc(article.author)}</span>
        <span>${icon('calendar')} Updated <time datetime="${article.updatedAt}">${formatDate(article.updatedAt)}</time></span>
        <span>${icon('clock')} ${article.readingMinutes} min read</span>
      </div>
    </div>
    <div class="article-hero__art" aria-hidden="true">
      <div class="swatch"></div>
      <div class="photo"><img src="${img(article.heroImage, 900, 720)}" alt="" width="900" height="720"></div>
      <span class="caption">${esc(article.heroCaption)}</span>
    </div>
  </div>
</header>

<div class="wrap wrap--narrow">
  <section class="answer-box tape" aria-labelledby="quick-answer">
    <span class="answer-box__label" id="quick-answer">${icon('check')} Quick answer</span>
    <p>${esc(article.quickAnswer)}</p>
    <ol>${join(article.places, (p) => `<li><span><a href="#${p.id}">${esc(p.name)}</a> — ${esc(p.bestFor)}</span></li>`)}</ol>
  </section>
</div>

<div class="wrap layout">
  <div class="prose">
    ${join(article.intro, (para, i) => `<p${i === 0 ? ' class="lead"' : ''}>${esc(para)}</p>`)}

    <h2 id="method">How did we choose these ${article.places.length} places?</h2>
    <p>${esc(m.summary)}</p>
    <div class="method">
      <div class="method__stat"><strong>${m.placesScanned}</strong><span>places scanned on Google Maps</span></div>
      <div class="method__stat"><strong>${m.reviewsRead.toLocaleString('en')}</strong><span>reviews analysed</span></div>
      <div class="method__stat"><strong>${m.minRating}+</strong><span>minimum rating</span></div>
      <div class="method__stat"><strong>${m.minReviews}+</strong><span>minimum reviews</span></div>
    </div>
    <ul class="signal-list">${join(m.signals, (s) => `<li>${icon('check')} ${esc(s)}</li>`)}</ul>

    ${join(article.places, placeEntry)}

    <h2 id="compare">How do they compare side by side?</h2>
    ${compareTable(article.places)}

    <h2 id="faq">Frequently asked questions</h2>
    <div class="faq">${join(article.faq, (f, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`)}</div>

    <h2 id="closing">${esc(article.closing.heading)}</h2>
    ${join(article.closing.body, (para) => `<p>${esc(para)}</p>`)}
  </div>

  <div class="aside">
    <nav class="toc" aria-label="On this page"><h2>On this page</h2><ol>${join(toc, (t) => `<li><a href="#${t.id}">${esc(t.label)}</a></li>`)}</ol></nav>
    <div class="mini-map tape tape--corner"><h2>Where they are</h2>${miniMap(article.places)}<p class="mini-map__note">all within a ${esc(m.walkRadius)} walk</p></div>
  </div>
</div>
</article>

${related.length ? `<section class="related torn-top" style="background:var(--torn)" aria-labelledby="related-h"><div class="wrap">
  <div class="section-head"><div><span class="eyebrow">Keep exploring</span><h2 id="related-h">More situational guides</h2></div></div>
  <div class="feature-grid">${join(related, (a, i) => articleCard(a, ctxFor(a, taxonomy), '', i))}</div>
</div></section>` : ''}`;
}
