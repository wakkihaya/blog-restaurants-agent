import { esc, icon, img, join } from '../lib/util.mjs';
import { articleCard, ctxFor } from './components.mjs';

const VARIANTS = ['card--lead', 'card--side', 'card--wide'];

export function homePage({ site, articles, taxonomy, queue }) {
  const lead = articles[0];
  const leadPlace = lead?.places[0];
  const leadCtx = lead ? ctxFor(lead, taxonomy) : null;

  const hero = `<section class="hero">
  <div class="wrap hero__grid">
    <div>
      <span class="hero__scribble">not another "best 50 in the city" list</span>
      <h1 class="hero__title">Where to eat <em>right now</em>, for <em>this exact</em> situation.</h1>
      <p class="hero__lede">${esc(site.description)}</p>
      <div class="hero__actions">
        <a class="btn btn--primary" href="#situations">Pick a situation ${icon('arrow')}</a>
        <a class="btn btn--ghost" href="/about/">How we rank places</a>
      </div>
    </div>
    <div class="collage" aria-hidden="true">
      <div class="collage__paint"></div>
      <div class="collage__piece collage__photo-a"><img src="${img('corner-cafe-rain', 700, 640)}" alt="" width="700" height="640"></div>
      <div class="collage__piece collage__kraft"><span>Mile End<br>on a wet<br>Tuesday</span></div>
      <div class="collage__piece collage__photo-b"><img src="${img('corner-dog-brunch', 600, 520)}" alt="" width="600" height="520"></div>
      ${leadPlace ? `<div class="collage__piece collage__ticket tape tape--corner"><span class="mono">No. 01 · ${esc(leadCtx.district.name)}</span><strong>${esc(leadPlace.name)}</strong><span class="mono">${leadPlace.rating.toFixed(1)}★ · ${leadPlace.reviewCount} Google reviews</span></div>` : ''}
      <div class="collage__stamp">Checked<br>against<br>Google Maps</div>
    </div>
  </div>
</section>`;

  const featured = `<section class="section torn-top" style="background:var(--torn)" aria-labelledby="latest">
  <div class="wrap">
    <div class="section-head"><div><span class="eyebrow">Latest field notes</span><h2 id="latest">Fresh from the pipeline</h2></div><span class="hand">updated weekly</span></div>
    <div class="feature-grid">${join(articles.slice(0, 3), (a, i) => articleCard(a, ctxFor(a, taxonomy), VARIANTS[i % 3], i))}</div>
  </div>
</section>`;

  const counts = (slug) => articles.filter((a) => a.scenario === slug).length;
  const scenarios = `<section class="section section--kraft" id="situations" aria-labelledby="sit-h">
  <div class="wrap">
    <div class="section-head"><div><span class="eyebrow" style="color:var(--tape)">Browse by situation</span><h2 id="sit-h">What's the moment?</h2></div></div>
    <div class="scenario-grid">${join(taxonomy.scenarios, (s, i) => `<a class="scenario reveal" style="--i:${i}" href="/scenario/${s.slug}/">${icon(s.icon)}<h3>${esc(s.label)}</h3><p>${esc(s.blurb)}</p><span class="scenario__count">${counts(s.slug) ? `${counts(s.slug)} guide${counts(s.slug) > 1 ? 's' : ''}` : 'in the queue'}</span></a>`)}</div>
  </div>
</section>`;

  const districts = `<section class="section" aria-labelledby="dist-h">
  <div class="wrap">
    <div class="section-head"><div><span class="eyebrow">Browse by district</span><h2 id="dist-h">Neighbourhoods, not whole cities</h2></div><a class="btn btn--ghost" href="/districts/">All districts ${icon('arrow')}</a></div>
    <div class="district-list">${join(taxonomy.districts, (d, i) => `<a class="district reveal" style="--i:${i}" href="/district/${d.slug}/"><img src="${img(`district-${d.slug}`, 800, 600)}" alt="Street scene in ${esc(d.name)}, ${esc(d.city)}" loading="lazy" width="800" height="600"><div class="district__body"><span class="mono" style="color:var(--tape)">${esc(d.city)}, ${esc(d.country)}</span><h3>${esc(d.name)}</h3><p>${esc(d.blurb)}</p></div></a>`)}</div>
  </div>
</section>`;

  const queueSection = `<section class="section section--charcoal" aria-labelledby="queue-h">
  <div class="wrap queue">
    <div>
      <span class="eyebrow" style="color:var(--tape)">On the schedule</span>
      <h2 id="queue-h">Next up from the scheduled search</h2>
      <p style="opacity:.85">Every week a job queries Google Maps for one district and one situation, scores each candidate on rating, review volume and situation-specific signals, and drafts a guide for an editor to check.</p>
      <a class="btn btn--primary" href="/about/">Read the method ${icon('arrow')}</a>
    </div>
    <ol class="queue__list">${join(queue, (q) => `<li class="queue__item"><span class="mono">${esc(q.week)}</span><span>${esc(q.title)}</span><span class="queue__status">${esc(q.status)}</span></li>`)}</ol>
  </div>
</section>`;

  return hero + featured + scenarios + districts + queueSection;
}
