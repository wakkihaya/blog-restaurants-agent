// /guides/ — every guide, filterable by city, neighbourhood and situation, and searchable by
// place name. All cards and place rows are server-rendered (crawlable, works without JS);
// the script only hides/shows them and keeps the filters in the URL.
import type { BuiltArticle, City, Place, Taxonomy, ArticleContext } from '../types/content.js';
import { citiesFrom, citySlug } from '../lib/places.js';
import { ArticleCard, Breadcrumbs, Icon, Script, ctxFor } from '../components/ui.js';
import { Finder } from '../components/finder.js';

const norm = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

function PlaceHit({ article, place, ctx }: { article: BuiltArticle; place: Place; ctx: ArticleContext }) {
  const text = norm([place.name, place.category, place.address, ctx.district.name, ctx.district.city].join(' '));
  return (
    <li class="place-hit" data-city={citySlug(ctx.district)} data-district={ctx.district.slug} data-scenario={article.scenario} data-text={text} hidden>
      <a href={`/guides/${article.slug}/#${place.id}`}>
        <span class="place-hit__name">{place.name}</span>
        <span class="place-hit__meta mono">{place.rating.toFixed(1)}★ · {place.category} · {ctx.district.name}, {ctx.district.city}</span>
        <span class="place-hit__guide">in “{article.title}”</span>
      </a>
    </li>
  );
}

function GuideHit({ article, ctx, i }: { article: BuiltArticle; ctx: ArticleContext; i: number }) {
  const text = norm([article.title, article.description, ctx.district.name, ctx.district.city, ctx.scenario.label,
    ...article.places.map((p) => `${p.name} ${p.category}`)].join(' '));
  return (
    <div class="guide-hit" data-city={citySlug(ctx.district)} data-district={article.district} data-scenario={article.scenario} data-text={text}>
      <ArticleCard article={article} ctx={ctx} i={i} />
    </div>
  );
}

const FILTER_SCRIPT = `(() => {
  const form = document.querySelector('[data-finder]');
  const guides = [...document.querySelectorAll('.guide-hit')];
  const places = [...document.querySelectorAll('.place-hit')];
  const status = document.querySelector('[data-status]');
  const empty = document.querySelector('[data-empty]');
  const placesWrap = document.querySelector('[data-places-wrap]');
  const districtSel = form.district;
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '');
  const match = (el, f) => (!f.city || el.dataset.city === f.city) && (!f.district || el.dataset.district === f.district)
    && (!f.scenario || el.dataset.scenario === f.scenario) && f.terms.every((t) => el.dataset.text.includes(t));
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function read() {
    const d = new FormData(form);
    return { q: String(d.get('q') || '').trim(), city: d.get('city') || '', district: d.get('district') || '', scenario: d.get('scenario') || '' };
  }
  function apply(push) {
    const f = read();
    f.terms = norm(f.q).split(/\\s+/).filter(Boolean);
    [...districtSel.options].forEach((o) => { o.hidden = !!(f.city && o.dataset.city && o.dataset.city !== f.city); });
    let shown = 0;
    guides.forEach((g) => { const ok = match(g, f); g.hidden = !ok; if (ok) { shown++; g.querySelector('.card')?.classList.add('is-in'); } });
    let hits = 0;
    places.forEach((p) => { const ok = f.terms.length > 0 && match(p, f); p.hidden = !ok; hits += ok; });
    placesWrap.hidden = hits === 0;
    empty.hidden = shown > 0 || hits > 0;
    status.textContent = plural(shown, 'guide') + (f.terms.length ? ' · ' + plural(hits, 'place') : '');
    if (push) {
      const params = new URLSearchParams(Object.entries(f).filter(([k, v]) => k !== 'terms' && v));
      history.replaceState(null, '', params.size ? '?' + params : location.pathname);
    }
  }
  const params = new URLSearchParams(location.search);
  for (const [k, v] of params) { const el = form.elements[k]; if (el && k !== 'scenario') el.value = v; }
  const sc = params.get('scenario');
  if (sc) form.querySelector('input[name=scenario][value="' + CSS.escape(sc) + '"]')?.click();
  form.addEventListener('input', (e) => {
    if (e.target === districtSel && districtSel.value) form.city.value = districtSel.selectedOptions[0].dataset.city;
    if (e.target === form.city && districtSel.value && districtSel.selectedOptions[0].dataset.city !== form.city.value) districtSel.value = '';
    apply(true);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  apply(false);
})();`;

export function GuidesPage({ articles, taxonomy }: { articles: BuiltArticle[]; taxonomy: Taxonomy }) {
  const cities: City[] = citiesFrom(taxonomy);
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'Find a guide', path: '/guides/' }]} />
      <header class="hub-hero wrap">
        <span class="eyebrow">All guides</span>
        <h1>Find a guide</h1>
        <p class="hub-hero__lede">Pick a city, a neighbourhood or a situation, or search for a café or restaurant by name.</p>
      </header>
      <div class="wrap section-pad">
        <Finder cities={cities} scenarios={taxonomy.scenarios} mode="filter" />
        <p class="finder__status mono" aria-live="polite" data-status>{articles.length} guides</p>
        <section aria-label="Matching places" class="place-hits" data-places-wrap hidden>
          <h2 class="eyebrow">Matching places</h2>
          <ul class="place-hits__list">
            {articles.flatMap((a) => { const ctx = ctxFor(a, taxonomy); return a.places.map((p) => <PlaceHit key={`${a.slug}-${p.id}`} article={a} place={p} ctx={ctx} />); })}
          </ul>
        </section>
        <div class="hub-grid finder-grid" data-guides>
          {articles.map((a, i) => <GuideHit key={a.slug} article={a} ctx={ctxFor(a, taxonomy)} i={i} />)}
        </div>
        <div class="empty" data-empty hidden>
          <Icon name="search" />
          <h2>No guides match yet</h2>
          <p>Try another neighbourhood or situation. New guides are added every week.</p>
        </div>
      </div>
      <Script code={FILTER_SCRIPT} />
    </>
  );
}
